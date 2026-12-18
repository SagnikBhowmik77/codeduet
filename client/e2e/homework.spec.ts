import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

// Step 9M: homework from start to finish in two browsers. The mentor sets it through the form, the
// student writes the code and hands it in (graded on a hidden test in their browser), the mentor
// runs it again, comments on a line and asks for changes, the student fixes it, the mentor marks it
// done. Both homework pages are also scanned with axe.

const API = 'http://localhost:8780';
const AUTH = resolve(__dirname, '.auth');
const users = () => JSON.parse(readFileSync(resolve(AUTH, 'users.json'), 'utf8')) as Record<'mentor' | 'student', { id: string; token: string }>;

async function api(token: string, method: string, path: string, body?: unknown) {
  const r = await fetch(`${API}/api${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = r.status === 204 ? null : await r.json();
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${JSON.stringify(json)}`);
  return json;
}

// Replaces the code in the editor the way typing would (the change event fires, so the draft saves).
async function setCode(page: Page, code: string) {
  await expect(page.locator('.monaco-editor').first()).toBeAttached({ timeout: 30_000 });
  await page.evaluate((c) => {
    const m = (window as unknown as { monaco: { editor: { getModels: () => { uri: { path: string }; setValue: (v: string) => void }[] } } }).monaco;
    m.editor.getModels().find((x) => x.uri.path.includes('draft'))!.setValue(c);
  }, code);
}

async function axe(page: Page, where: string) {
  await page.waitForTimeout(500);
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  return violations.map((v) => `${where} · ${v.id}: ${v.help}\n    ${v.nodes.slice(0, 4).map((n) => n.target.join(' ')).join('\n    ')}`);
}

const BUGGY = 'const [a, b] = readline().split(" ").map(Number);\nconsole.log(Math.abs(a + b));\n';
const FIXED = 'const [a, b] = readline().split(" ").map(Number);\nconsole.log(a + b);\n';

test('homework: set, hand in, review, fix, done', async ({ browser }) => {
  const u = users();
  const { session } = await api(u.mentor.token, 'POST', '/sessions', { title: 'E2E homework session', language: 'javascript', durationMinutes: 30 });
  await api(u.student.token, 'POST', `/sessions/invite/${session.joinCode}/join`);
  await api(u.mentor.token, 'POST', `/sessions/${session.id}/start`);
  const mentorCtx = await browser.newContext({ storageState: resolve(AUTH, 'mentor.json') });
  const studentCtx = await browser.newContext({ storageState: resolve(AUTH, 'student.json') });
  const mentor = await mentorCtx.newPage();
  const student = await studentCtx.newPage();
  const found: string[] = [];
  let id = '';
  try {
    // The mentor sets it from the form the student's progress page links to.
    await mentor.goto(`/homework?studentId=${u.student.id}&new=1`);
    const form = mentor.locator('form[aria-labelledby="set-homework"]');
    await expect(form).toBeVisible();
    await form.getByLabel('Language').selectOption('javascript');
    await form.getByLabel('Title').fill('E2E sum');
    await form.getByLabel('The problem, as the student will see it').fill('Read two numbers on one line and print their sum.');
    await form.getByLabel('Test 1 input').fill('1 2');
    await form.getByLabel('Test 1 expected output').fill('3');
    await form.getByLabel('Test 2 input').fill('-5 2');
    await form.getByLabel('Test 2 expected output').fill('-3');
    await form.getByRole('button', { name: 'Set homework', exact: true }).click();
    await mentor.waitForURL(/\/homework\/[0-9a-f-]{36}$/);
    id = mentor.url().split('/').pop()!;
    found.push(...(await axe(mentor, 'mentor /homework/<id>, nothing handed in')));

    // The student sees it in their list, writes code with a bug, tries the example, hands it in.
    await student.goto('/homework');
    await student.getByRole('link', { name: /E2E sum/ }).click();
    await expect(student.getByText('Plus 1 hidden tests that grade the hand-in.')).toBeVisible();
    await expect(student.getByText('-3')).toHaveCount(0); // the hidden expected output never reaches this browser
    await setCode(student, BUGGY);
    await expect(student.getByText('Saved', { exact: true })).toBeVisible();
    await student.getByRole('button', { name: 'Try the examples' }).click();
    await expect(student.getByRole('list', { name: 'Example results' })).toContainText('✓');
    await student.getByRole('button', { name: 'Hand in' }).click();
    await expect(student.getByText('Handed in: 1 of 2 tests passed. Your mentor has been told.')).toBeVisible({ timeout: 30_000 });
    found.push(...(await axe(student, 'student /homework/<id>, handed in')));

    // The mentor's open page shows the hand-in by itself (no refresh); they check it in their own
    // browser, comment on line 2 and ask for changes.
    await expect(mentor.getByRole('heading', { name: '1 of 2 tests passed' })).toBeVisible({ timeout: 15_000 });
    await mentor.getByRole('button', { name: 'Run it myself' }).click();
    await expect(mentor.getByText('Your run agrees: 1 of 2 passed.')).toBeVisible({ timeout: 30_000 });
    await mentor.getByLabel('Comment on line').fill('2');
    await mentor.getByLabel('Comment', { exact: true }).fill('Math.abs flips a negative sum');
    await mentor.getByRole('button', { name: 'Add comment' }).click();
    await expect(mentor.getByText('Math.abs flips a negative sum')).toBeVisible();
    await mentor.getByRole('button', { name: 'Ask for changes' }).click();
    await expect(mentor.getByText('Changes asked. The student has been told.')).toBeVisible();
    found.push(...(await axe(mentor, 'mentor /homework/<id>, reviewing')));

    // The student reads the comment, replies, fixes the code and hands it in again.
    await student.reload();
    await expect(student.getByText('Changes asked', { exact: true })).toBeVisible();
    await student.getByRole('button', { name: /Version 1/ }).click();
    await expect(student.getByText('Math.abs flips a negative sum')).toBeVisible();
    await student.getByLabel('Reply to the comment on line 2').fill('Fixed, thanks');
    await student.getByRole('button', { name: 'Send' }).click();
    await expect(student.getByText('Fixed, thanks')).toBeVisible();
    await student.getByRole('button', { name: 'Back to my code' }).click();
    await setCode(student, FIXED);
    await student.getByRole('button', { name: 'Hand in' }).click();
    await expect(student.getByText('Handed in: 2 of 2 tests passed. Your mentor has been told.')).toBeVisible({ timeout: 30_000 });

    // The mentor marks it done; the student's list says so.
    await mentor.reload();
    await expect(mentor.getByRole('heading', { name: '2 of 2 tests passed' })).toBeVisible();
    await mentor.getByRole('button', { name: 'Mark as done' }).click();
    await expect(mentor.getByText('Marked as done. The student has been told.')).toBeVisible();
    await student.goto('/homework');
    await expect(student.getByRole('link', { name: /E2E sum/ })).toContainText('Done');
    await expect(student.getByRole('link', { name: /E2E sum/ })).toContainText('2 of 2 tests passed');
    found.push(...(await axe(student, 'student /homework')));
  } finally {
    if (id) await api(u.mentor.token, 'DELETE', `/homework/${id}`).catch(() => {});
    await api(u.mentor.token, 'POST', `/sessions/${session.id}/end`).catch(() => {});
    await mentorCtx.close();
    await studentCtx.close();
  }
  expect(found, found.join('\n')).toEqual([]);
});
