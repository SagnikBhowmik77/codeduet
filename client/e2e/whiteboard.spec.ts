import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Browser, type Page } from '@playwright/test';

// Step 9N: the shared whiteboard in two browsers. The mentor draws a box, the student sees the
// board and draws an ellipse, the mentor selects everything and deletes it (which only works if the
// student's ellipse reached the mentor's board), the student draws again, the session ends, and
// the board is there in the replay and the export.

const API = 'http://localhost:8780';
const AUTH = resolve(__dirname, '.auth');
const SHOTS = process.env.E2E_SHOTS; // a folder for screenshots, if wanted
const users = () => JSON.parse(readFileSync(resolve(AUTH, 'users.json'), 'utf8')) as Record<'mentor' | 'student', { id: string; token: string }>;

async function api(token: string, method: string, path: string, body?: unknown) {
  const r = await fetch(`${API}/api${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await r.json();
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${JSON.stringify(json)}`);
  return json;
}

async function open(browser: Browser, role: 'mentor' | 'student', sessionId: string) {
  const context = await browser.newContext({ storageState: resolve(AUTH, `${role}.json`), viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  await page.goto(`/session/${sessionId}`);
  await page.getByRole('button', { name: /Go into the room/ }).click();
  await expect(page.locator('.monaco-editor').first()).toBeAttached({ timeout: 30_000 });
  return page;
}

async function openBoard(page: Page) {
  await page.getByRole('button', { name: /Whiteboard/ }).click();
  await expect(page.locator('canvas.excalidraw__canvas.interactive')).toBeVisible({ timeout: 30_000 });
}

// Picks a tool and drags a shape on the board (right of the style panel Excalidraw shows on the left).
async function draw(page: Page, tool: 'rectangle' | 'ellipse', from: [number, number], to: [number, number]) {
  await page.locator(`[data-testid="toolbar-${tool}"]`).click({ force: true }); // the icon sits over the radio
  const box = (await page.locator('canvas.excalidraw__canvas.interactive').boundingBox())!;
  await page.mouse.move(box.x + from[0], box.y + from[1]);
  await page.mouse.down();
  await page.mouse.move(box.x + to[0], box.y + to[1], { steps: 8 });
  await page.mouse.up();
}

const types = async (token: string, id: string) =>
  ((await api(token, 'GET', `/sessions/${id}/board`)).elements as { type: string }[]).map((e) => e.type).sort().join(',');

test('the whiteboard: draw together, saved, in the replay and the export', async ({ browser }) => {
  const u = users();
  const { session } = await api(u.mentor.token, 'POST', '/sessions', { title: 'E2E whiteboard session', language: 'javascript', durationMinutes: 30 });
  await api(u.student.token, 'POST', `/sessions/invite/${session.joinCode}/join`);
  await api(u.mentor.token, 'POST', `/sessions/${session.id}/start`);
  const mentor = await open(browser, 'mentor', session.id);
  const student = await open(browser, 'student', session.id);
  const found: string[] = [];
  try {
    await openBoard(mentor);
    await draw(mentor, 'rectangle', [350, 150], [520, 260]);
    await expect.poll(() => types(u.mentor.token, session.id), { timeout: 20_000 }).toBe('rectangle');

    await openBoard(student);
    await draw(student, 'ellipse', [600, 150], [780, 280]);
    await expect.poll(() => types(u.mentor.token, session.id), { timeout: 20_000 }).toBe('ellipse,rectangle');
    if (SHOTS) await mentor.screenshot({ path: resolve(SHOTS, 'board-mentor.png') });
    const { violations } = await new AxeBuilder({ page: mentor }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
    found.push(...violations.map((v) => `room with the board open · ${v.id}: ${v.help}\n    ${v.nodes.slice(0, 4).map((n) => n.target.join(' ')).join('\n    ')}`));

    // Select all on the mentor's board and delete: both shapes go, so the ellipse had arrived.
    await mentor.locator('[data-testid="toolbar-selection"]').click({ force: true });
    await mentor.locator('canvas.excalidraw__canvas.interactive').click({ position: { x: 900, y: 300 } });
    await mentor.keyboard.press('Control+a');
    await mentor.keyboard.press('Delete');
    await expect.poll(() => types(u.mentor.token, session.id), { timeout: 20_000 }).toBe('');

    await draw(student, 'rectangle', [400, 180], [600, 300]);
    await expect.poll(() => types(u.mentor.token, session.id), { timeout: 20_000 }).toBe('rectangle');
    await api(u.mentor.token, 'POST', `/sessions/${session.id}/end`);

    // The replay shows the board in step with the playhead: at the start nothing, at the end the rectangle left.
    await mentor.goto(`/session/${session.id}?view=replay`);
    await mentor.getByRole('button', { name: 'Whiteboard', exact: true }).click();
    await expect(mentor.getByRole('region', { name: 'Whiteboard' }).locator('canvas').first()).toBeVisible({ timeout: 30_000 });
    await expect(mentor.getByText('Nothing was on the board yet at this moment.')).toBeVisible();
    await mentor.goto(`/session/${session.id}?view=replay&t=999999999`);
    await mentor.getByRole('button', { name: 'Whiteboard', exact: true }).click();
    await expect(mentor.getByText('1 of 1 shapes at this moment')).toBeVisible({ timeout: 30_000 });

    // The export has it as a picture, and as an .svg to download.
    await student.goto(`/session/${session.id}/export`);
    await expect(student.getByRole('heading', { name: 'Whiteboard', exact: true })).toBeVisible({ timeout: 30_000 });
    await expect(student.getByRole('img', { name: 'The whiteboard at the end of the session' }).locator('svg')).toBeAttached();
    await expect(student.getByRole('button', { name: 'Download the whiteboard (.svg)' })).toBeVisible();
    if (SHOTS) await student.screenshot({ path: resolve(SHOTS, 'board-export.png'), fullPage: true });
  } finally {
    await api(u.mentor.token, 'POST', `/sessions/${session.id}/end`).catch(() => {});
    await mentor.context().close();
    await student.context().close();
  }
  expect(found, found.join('\n')).toEqual([]);
});
