import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

// Step 9O: search past sessions. A finished session gets a chat about two pointers at minute 20
// (written straight into the database, as the chat would have), is indexed by the server with
// real Gemini embeddings, and the student finds it from the search page in their own words; the
// result opens the replay at that minute. The page is scanned with axe with the results showing.

const API = 'http://localhost:8780';
const AUTH = resolve(__dirname, '.auth');
const users = () => JSON.parse(readFileSync(resolve(AUTH, 'users.json'), 'utf8')) as Record<'mentor' | 'student', { id: string; token: string }>;

function db() {
  for (const f of [resolve(__dirname, '../../server/.env'), resolve(__dirname, '../.env.local')]) if (existsSync(f)) process.loadEnvFile(f);
  const url = process.env.SUPABASE_URL!;
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY!;
  return (table: string, body: unknown) =>
    fetch(`${url}/rest/v1/${table}`, { method: 'POST', headers: { apikey: secret, authorization: `Bearer ${secret}`, 'content-type': 'application/json', prefer: 'return=minimal' }, body: JSON.stringify(body) });
}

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

test('search: ask in your own words, open the replay at that moment', async ({ browser }) => {
  const u = users();
  const insert = db();
  const { session } = await api(u.mentor.token, 'POST', '/sessions', { title: 'E2E search session', language: 'python', durationMinutes: 60 });
  await api(u.student.token, 'POST', `/sessions/invite/${session.joinCode}/join`);
  const { session: live } = await api(u.mentor.token, 'POST', `/sessions/${session.id}/start`);
  const at = (min: number) => new Date(Date.parse(live.startedAt) + min * 60_000).toISOString();
  await insert('messages', { session_id: session.id, sender_id: u.student.id, kind: 'text', body: 'for pair sum I put one pointer at each end of the sorted array and move them inward', created_at: at(20) });
  await insert('messages', { session_id: session.id, sender_id: u.mentor.id, kind: 'text', body: 'yes, that is the two pointers technique, O(n)', created_at: at(21) });
  await api(u.mentor.token, 'POST', `/sessions/${session.id}/end`);
  // The server indexes a session a few seconds after it ends.
  await expect
    .poll(async () => ((await api(u.student.token, 'GET', `/search?q=${encodeURIComponent('two pointers')}`)).results as { sessionId: string }[]).some((r) => r.sessionId === session.id), { timeout: 60_000, intervals: [2000] })
    .toBe(true);

  const ctx = await browser.newContext({ storageState: resolve(AUTH, 'student.json') });
  const page = await ctx.newPage();
  try {
    await page.goto('/dashboard');
    await page.getByRole('main').getByRole('link', { name: /Search sessions/ }).click();
    await expect(page).toHaveURL(/\/search$/);
    await page.getByRole('searchbox', { name: 'Search your sessions' }).fill('when did we cover two pointers?');
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    const first = page.getByRole('listitem').filter({ hasText: 'E2E search session' }).first();
    await expect(first).toBeVisible({ timeout: 30_000 });
    await expect(first).toContainText('Chat');
    await expect(first).toContainText('at 20:00');
    await expect(first).toContainText('with E2E Mentor');
    const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
    expect(violations.map((v) => `${v.id}: ${v.help} ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);

    await first.getByRole('link', { name: /Jump to 20:00/ }).click();
    await expect(page).toHaveURL(new RegExp(`/session/${session.id}\\?view=replay&t=${20 * 60_000}`));
    await expect(page.getByRole('region', { name: 'Replay' })).toBeVisible({ timeout: 30_000 });
  } finally {
    await ctx.close();
  }
});
