import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium, type FullConfig } from '@playwright/test';

// Step 9K: creates two throwaway users (a mentor and a student) with the Supabase service role,
// turns their email notifications off, signs each in through the real login page and saves the
// browser's sign-in for the tests. Passwords are random and never written anywhere. The returned
// function runs after the tests and deletes the users (their sessions and messages go with them).
//
// Needs server/.env (SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY) and client/.env.local
// (NEXT_PUBLIC_SUPABASE_ANON_KEY), the same files the app runs on.

const API = 'http://localhost:8780';
export const AUTH_DIR = resolve(__dirname, '.auth');
const EMAIL = (role: string) => `cd.e2e.${role}@example.com`;
const ROLES = [
  { role: 'mentor', name: 'E2E Mentor' },
  { role: 'student', name: 'E2E Student' },
] as const;

function env() {
  for (const f of [resolve(__dirname, '../../server/.env'), resolve(__dirname, '../.env.local')]) if (existsSync(f)) process.loadEnvFile(f);
  const url = process.env.SUPABASE_URL;
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !secret || !anon) throw new Error('e2e: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY (server/.env) and NEXT_PUBLIC_SUPABASE_ANON_KEY (client/.env.local) are needed');
  return { url, secret, anon, admin: { apikey: secret, authorization: `Bearer ${secret}`, 'content-type': 'application/json' } };
}

async function deleteTestUsers(e: ReturnType<typeof env>) {
  const list = (await fetch(`${e.url}/auth/v1/admin/users?per_page=1000`, { headers: e.admin }).then((r) => r.json())) as { users: { id: string; email: string }[] };
  for (const u of list.users.filter((x) => /^cd\.e2e\.(mentor|student)@example\.com$/.test(x.email))) {
    await fetch(`${e.url}/auth/v1/admin/users/${u.id}`, { method: 'DELETE', headers: e.admin });
  }
}

export default async function globalSetup(config: FullConfig) {
  const e = env();
  await deleteTestUsers(e); // left over from a run that was stopped
  mkdirSync(AUTH_DIR, { recursive: true });
  const users: Record<string, { id: string; token: string }> = {};
  const passwords: Record<string, string> = {};

  for (const { role, name } of ROLES) {
    const password = randomBytes(18).toString('base64url');
    const made = await fetch(`${e.url}/auth/v1/admin/users`, {
      method: 'POST',
      headers: e.admin,
      body: JSON.stringify({ email: EMAIL(role), password, email_confirm: true, user_metadata: { role, full_name: name } }),
    });
    const body = (await made.json()) as { id?: string };
    if (!made.ok || !body.id) throw new Error(`e2e: could not create the ${role} test user (${made.status})`);
    const signIn = await fetch(`${e.url}/auth/v1/token?grant_type=password`, {
      method: 'POST',
      headers: { apikey: e.anon, 'content-type': 'application/json' },
      body: JSON.stringify({ email: EMAIL(role), password }),
    }).then((r) => r.json() as Promise<{ access_token?: string }>);
    if (!signIn.access_token) throw new Error(`e2e: the ${role} test user could not sign in`);
    users[role] = { id: body.id, token: signIn.access_token };
    passwords[role] = password;
    // No emails to example.com.
    await fetch(`${API}/api/notifications/prefs`, {
      method: 'PUT',
      headers: { authorization: `Bearer ${signIn.access_token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ email: false, mutedKinds: [] }),
    });
  }
  writeFileSync(resolve(AUTH_DIR, 'users.json'), JSON.stringify(users));

  // Sign in through the login page, as a person would, and keep the cookies.
  const use = config.projects[0]?.use ?? {};
  const browser = await chromium.launch({ channel: use.channel ?? 'msedge' });
  try {
    for (const { role } of ROLES) {
      const context = await browser.newContext();
      const page = await context.newPage();
      await page.goto(`${use.baseURL ?? 'http://localhost:5250'}/login`);
      await page.getByLabel('Email').fill(EMAIL(role));
      await page.getByLabel('Password', { exact: true }).fill(passwords[role]);
      await page.getByRole('button', { name: 'Log in' }).click();
      await page.waitForURL('**/dashboard', { timeout: 60_000 });
      await context.storageState({ path: resolve(AUTH_DIR, `${role}.json`) });
      await context.close();
    }
  } finally {
    await browser.close();
  }

  return async () => {
    await deleteTestUsers(e);
  };
}
