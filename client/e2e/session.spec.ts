import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test, type Browser, type Page } from '@playwright/test';

// Step 9K: one real session between two browsers, a mentor and a student, each with its own
// sign-in: both enter the room and see each other, chat, shared code, a video call (fake camera),
// voice only passed to the other side, and ending the session.

const API = 'http://localhost:8780';
const AUTH = resolve(__dirname, '.auth');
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
  const context = await browser.newContext({ storageState: resolve(AUTH, `${role}.json`) });
  const page = await context.newPage();
  await page.goto(`/session/${sessionId}`);
  await page.getByRole('button', { name: /Go into the room/ }).click();
  return page;
}

const hereDots = (page: Page) => page.getByLabel('People in this session').getByLabel('in the room', { exact: true });

test('a mentor and a student in one session', async ({ browser }) => {
  const u = users();
  const { session } = await api(u.mentor.token, 'POST', '/sessions', { title: 'E2E session', language: 'javascript', durationMinutes: 30 });
  await api(u.student.token, 'POST', `/sessions/invite/${session.joinCode}/join`);
  await api(u.mentor.token, 'POST', `/sessions/${session.id}/start`);

  const mentor = await open(browser, 'mentor', session.id);
  const student = await open(browser, 'student', session.id);

  await test.step('both are shown in the room', async () => {
    await expect(hereDots(mentor)).toHaveCount(2);
    await expect(hereDots(student)).toHaveCount(2);
  });

  await test.step('a chat message reaches the other person', async () => {
    const box = student.getByRole('textbox', { name: 'Message' });
    await box.fill('hello from the student');
    await box.press('Enter');
    await expect(mentor.getByText('hello from the student')).toBeVisible();
  });

  await test.step('code typed by the mentor appears for the student', async () => {
    const marker = `e2e_${Date.now()}`;
    await mentor.locator('.monaco-editor').first().click();
    await mentor.keyboard.press('Control+End');
    await mentor.keyboard.type(`\nconst ${marker} = 1;`);
    await expect(student.locator('.monaco-editor .view-lines').first()).toContainText(marker);
  });

  await test.step('a video call connects', async () => {
    await mentor.getByRole('button', { name: 'Join video call' }).click();
    await student.getByRole('button', { name: 'Join video call' }).click();
    // The connection button names the quality once the call is connected and measured.
    const measured = /(Good|Fair|Weak) connection/;
    await expect(mentor.getByRole('button', { name: measured })).toBeVisible({ timeout: 30_000 });
    await expect(student.getByRole('button', { name: measured })).toBeVisible({ timeout: 30_000 });
  });

  await test.step('both browsers report call quality to the health dashboard', async () => {
    // global-setup loaded the service role from server/.env.
    const headers = { apikey: process.env.SUPABASE_SERVICE_ROLE_KEY!, authorization: `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY}` };
    await expect
      .poll(
        async () => {
          const rows = (await fetch(`${process.env.SUPABASE_URL}/rest/v1/call_quality?select=user_id&session_id=eq.${session.id}`, { headers }).then((r) => r.json())) as { user_id: string }[];
          return new Set(rows.map((r) => r.user_id)).size;
        },
        { timeout: 20_000 },
      )
      .toBe(2);
  });

  await test.step('voice only is shown to the other person', async () => {
    await mentor.getByRole('button', { name: /connection/i }).click();
    await mentor.getByRole('button', { name: 'Switch to voice only' }).click();
    await expect(student.getByText(/Voice only: .*video is paused/)).toBeVisible();
    await mentor.getByRole('button', { name: 'Turn my video back on' }).click();
    await expect(student.getByText(/Voice only: .*video is paused/)).toBeHidden();
  });

  await test.step('the mentor ends the session for both', async () => {
    await mentor.getByRole('button', { name: 'End session' }).click();
    await mentor.getByRole('dialog').getByRole('button', { name: 'End for both' }).click();
    await expect(student.getByRole('heading', { name: 'Session ended' }).first()).toBeVisible();
    await expect(mentor.getByRole('heading', { name: 'Session ended' }).first()).toBeVisible();
  });
});

test('someone without a seat cannot open the session page', async ({ browser }) => {
  const context = await browser.newContext(); // signed out
  const page = await context.newPage();
  await page.goto('/session/00000000-0000-0000-0000-000000000000');
  await expect(page).toHaveURL(/\/login/);
});
