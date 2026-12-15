import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

// Step 9R: a practice interview with the AI interviewer, end to end with real Gemini (two calls:
// the question and the score). The student starts one, runs the starter in the browser, takes a
// hint, explains, hands it in and reads the report on the rubric. Both screens are scanned with axe.
// Phase 5: the redesign (orb, hint counter, a confirm dialog, the shared report), and practising
// with tests when the AI is not there (no AI calls).

const AUTH = resolve(__dirname, '.auth');
const users = () => JSON.parse(readFileSync(resolve(AUTH, 'users.json'), 'utf8')) as Record<'student', { id: string }>;

// Earlier runs today would count against the daily limit: clear the e2e student's attempts.
async function clearAttempts(userId: string) {
  for (const f of [resolve(__dirname, '../../server/.env'), resolve(__dirname, '../.env.local')]) if (existsSync(f)) process.loadEnvFile(f);
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY!;
  await fetch(`${process.env.SUPABASE_URL}/rest/v1/practice_interviews?user_id=eq.${userId}`, { method: 'DELETE', headers: { apikey: key, authorization: `Bearer ${key}` } });
}

async function axe(page: Page) {
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).exclude('.monaco-editor').analyze();
  expect(violations.map((v) => `${v.id}: ${v.help} ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
}

test('practice interview: question, run, hint, hand in, report', async ({ browser }) => {
  test.setTimeout(240_000);
  await clearAttempts(users().student.id);
  const ctx = await browser.newContext({ storageState: resolve(AUTH, 'student.json') });
  const page = await ctx.newPage();
  page.on('dialog', (d) => void d.accept());
  try {
    await page.goto('/dashboard');
    await page.getByRole('main').getByRole('link', { name: /Practice interview/ }).click();
    await expect(page).toHaveURL(/\/practice$/);
    await expect(page.getByText(/^5 of 5 practice interviews left today$/)).toBeVisible();
    await expect(page.getByText(/^Resets (today|tomorrow) at /)).toBeVisible();
    await page.getByRole('radio', { name: 'Python' }).check({ force: true });
    await page.getByRole('combobox', { name: 'Topic' }).selectOption('arrays');
    await page.getByRole('radio', { name: /^Easy/ }).check({ force: true });
    await page.getByRole('button', { name: 'Start the interview' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Writing your question…' })).toBeVisible();

    await expect(page).toHaveURL(/\/practice\/[0-9a-f-]{36}$/, { timeout: 90_000 });
    await expect(page.getByRole('heading', { name: 'The question' })).toBeVisible();
    await expect(page.getByText('AI interview', { exact: true })).toBeVisible();
    await expect(page.getByRole('timer')).toHaveText(/left/);
    await expect(page.locator('.monaco-editor')).toBeVisible({ timeout: 60_000 });
    await page.getByRole('button', { name: 'Run', exact: true }).click();
    await expect(page.getByLabel('Output')).not.toHaveText('Running…', { timeout: 60_000 });
    await expect(page.getByText('3 hints left')).toBeVisible();
    await expect(page.getByText('Each hint lowers your problem-solving score a little.')).toBeVisible();
    await page.getByRole('button', { name: 'Show a hint' }).click();
    await expect(page.getByText('2 hints left')).toBeVisible({ timeout: 90_000 });
    await expect(page.locator('[aria-labelledby="hints-h"] ol li')).toHaveCount(1);
    await expect(page.getByRole('button', { name: 'Show the next hint' })).toBeVisible();
    await page.getByLabel(/Explain your approach/).fill('I have not solved it yet; I would loop over the array once.');
    await expect(page.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible({ timeout: 10_000 });
    await axe(page);

    await page.getByRole('button', { name: 'Hand in for scoring' }).click();
    await expect(page.getByRole('dialog', { name: 'Hand it in for scoring?' })).toBeVisible();
    await page.getByRole('button', { name: 'Hand it in', exact: true }).click();
    await expect(page.getByRole('img', { name: /^Scores: Problem solving \d/ })).toBeVisible({ timeout: 120_000 });
    await expect(page.getByText(/\/ 5 average/)).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Your report' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'What a strong answer looks like' })).toBeVisible();
    await axe(page);

    await page.getByRole('link', { name: 'Practise again' }).click();
    await expect(page.getByText(/^4 of 5 practice interviews left today$/)).toBeVisible();
  } finally {
    await ctx.close();
    await clearAttempts(users().student.id);
  }
});

test('practising with tests, no AI: a right answer passes, a wrong one shows what it printed', async ({ browser }) => {
  test.setTimeout(150_000);
  const ctx = await browser.newContext({ storageState: resolve(AUTH, 'student.json') });
  const page = await ctx.newPage();
  try {
    await page.goto('/practice');
    await page.getByRole('link', { name: /Practise with tests/ }).first().click();
    await expect(page).toHaveURL(/\/practice\/library$/);
    await page.getByRole('button', { name: /Climbing stairs/ }).click();
    await expect(page.getByRole('heading', { name: 'Climbing stairs' })).toBeVisible();
    await expect(page.locator('.monaco-editor')).toBeVisible({ timeout: 60_000 });
    // The answer is kept on this device: put one there and open the problem again.
    await page.evaluate(() => localStorage.setItem('cd_practice_python_bank-stairs', 'n = int(input())\nprint(n)\n'));
    await page.reload();
    await page.getByRole('button', { name: /Climbing stairs/ }).click();
    await expect(page.locator('.monaco-editor')).toBeVisible({ timeout: 60_000 });
    await page.getByRole('button', { name: 'Run the tests' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'tests pass.' })).toHaveText('2 of 4 tests pass.', { timeout: 60_000 });
    await expect(page.getByText('Wrong output:')).toHaveCount(2);
    await axe(page);

    await page.evaluate(() => localStorage.setItem('cd_practice_javascript_bank-stairs', 'const n = Number(readline());\nlet a = 1, b = 1;\nfor (let i = 1; i < n; i++) [a, b] = [b, a + b];\nconsole.log(b);\n'));
    await page.getByRole('radio', { name: 'JavaScript' }).click();
    await expect(page.locator('.monaco-editor')).toContainText('readline', { timeout: 30_000 });
    await page.getByRole('button', { name: 'Run the tests' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'tests pass.' })).toHaveText('All 4 tests pass.', { timeout: 60_000 });
  } finally {
    await ctx.close();
  }
});
