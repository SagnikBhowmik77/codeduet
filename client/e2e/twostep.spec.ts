import { createHmac, randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

// Step 9Q: two-step sign-in. A throwaway account turns it on from /security (codes computed here
// as an authenticator app would), signs in again and is asked for a code at /mfa, then turns it
// off. Both pages are scanned with axe. The account is deleted at the end.
// Phase 5: the 3-step setup with backup codes; the status card and recent sign-ins; a lost phone
// (a backup code at /mfa turns it off and leads back into the setup); then set up again, turned off.

const EMAIL = 'cd.e2e.twostep@example.com';

function admin() {
  for (const f of [resolve(__dirname, '../../server/.env'), resolve(__dirname, '../.env.local')]) if (existsSync(f)) process.loadEnvFile(f);
  const url = process.env.SUPABASE_URL!;
  const headers = { apikey: process.env.SUPABASE_SERVICE_ROLE_KEY!, authorization: `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY!}`, 'content-type': 'application/json' };
  return {
    async remove() {
      const list = await (await fetch(`${url}/auth/v1/admin/users?per_page=1000`, { headers })).json();
      for (const u of list.users.filter((x: { email: string }) => x.email === EMAIL)) await fetch(`${url}/auth/v1/admin/users/${u.id}`, { method: 'DELETE', headers });
    },
    async create(password: string) {
      const r = await fetch(`${url}/auth/v1/admin/users`, { method: 'POST', headers, body: JSON.stringify({ email: EMAIL, password, email_confirm: true, user_metadata: { role: 'student', full_name: 'E2E Twostep' } }) });
      if (!r.ok) throw new Error(`could not create the test account: ${r.status}`);
    },
  };
}

// RFC 6238 (what an authenticator app shows).
function totp(secret: string, at = Date.now()) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const c of secret.replace(/=+$/, '').toUpperCase()) bits += alphabet.indexOf(c).toString(2).padStart(5, '0');
  const key = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 30000)));
  const h = createHmac('sha1', key).update(counter).digest();
  const o = h[h.length - 1] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

async function axe(page: Page) {
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(violations.map((v) => `${v.id}: ${v.help} ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
}

async function logIn(page: Page, password: string) {
  await page.goto('/login');
  await page.getByLabel('Email').fill(EMAIL);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Log in' }).click();
}

test('two-step sign-in: set up, asked for at sign-in, turned off', async ({ browser }) => {
  test.setTimeout(240_000);
  const db = admin();
  const password = randomBytes(18).toString('base64url');
  await db.remove();
  await db.create(password);
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  try {
    await logIn(page, password);
    await expect(page).toHaveURL(/\/dashboard/);
    await page.getByRole('main').getByRole('link', { name: /Security/ }).click();
    await expect(page.getByText('Off. Your password alone signs you in.')).toBeVisible();

    await page.getByRole('button', { name: 'Set up two-step sign-in' }).click();
    await expect(page.getByRole('img', { name: 'QR code to add CodeDuet to your authenticator app' })).toBeVisible();
    await axe(page);
    const secret = (await page.locator('code').innerText()).trim();
    // Phase 5: a 3-step stepper; the sixth digit sends the code.
    await page.getByRole('button', { name: 'Next', exact: true }).click();
    await page.getByLabel('2. Type the 6-digit code the app shows:').fill(totp(secret));
    // Step 3: backup codes (when this server keeps them), saved before going on.
    const saved = page.getByRole('checkbox', { name: 'I’ve saved these' });
    const done = page.getByRole('button', { name: 'Done', exact: true });
    const codes = page.getByRole('list', { name: 'Backup codes' }).getByRole('listitem');
    await expect(codes).toHaveCount(10);
    const backup = (await codes.allInnerTexts()).map((c) => c.trim());
    expect(backup.every((c) => /^[a-z2-9]{5}-[a-z2-9]{5}$/.test(c))).toBe(true);
    await axe(page);
    // Done waits for the box to be ticked.
    await expect(done).toBeDisabled();
    await saved.click();
    await done.click();
    await expect(page.getByRole('status').filter({ hasText: 'Two-step sign-in is on.' })).toBeVisible();
    await expect(page.getByText('Each sign-in asks for a code from your authenticator app.')).toBeVisible();

    // A new sign-in: the password is not enough.
    await ctx.clearCookies();
    await logIn(page, password);
    await expect(page).toHaveURL(/\/mfa\?next=/);
    await expect(page.getByRole('heading', { name: 'Enter your code' })).toBeVisible();
    await axe(page);
    // Pages are kept from it until the code is in.
    await page.goto('/dashboard');
    await expect(page).toHaveURL(/\/mfa\?next=%2Fdashboard/);
    // The sixth digit sends the code.
    await page.getByLabel('6-digit code').fill(String((Number(totp(secret)) + 1) % 1_000_000).padStart(6, '0'));
    await expect(page.getByRole('alert').filter({ hasText: 'That code did not work.' })).toBeVisible();
    // A fresh code (the next 30-second window, so it was never used before).
    await page.waitForTimeout(30_000 - (Date.now() % 30_000) + 500);
    await page.getByLabel('6-digit code').fill(totp(secret));
    await expect(page).toHaveURL(/\/dashboard/);

    // The security card: all 10 codes left, and this sign-in listed as made with a code.
    await page.goto('/security');
    await expect(page.getByText('10 of 10 left')).toBeVisible();
    await expect(page.locator('#signins-h').locator('..').getByText('With code').first()).toBeVisible();
    // The device is the browser, not the Next server that refreshed the session.
    await expect(page.locator('#signins-h').locator('..').getByText(/^(Edge|Chrome) · /).first()).toBeVisible();
    await expect(page.locator('#signins-h').locator('..').getByText('Unknown device')).toHaveCount(0);

    // A lost phone: a backup code (typed in capitals, without the dash) instead of the app code.
    await ctx.clearCookies();
    await logIn(page, password);
    await expect(page).toHaveURL(/\/mfa\?next=/);
    await page.getByRole('button', { name: 'Lost your phone? Use a backup code' }).click();
    await expect(page.getByRole('heading', { name: 'Use a backup code' })).toBeVisible();
    await axe(page);
    await page.getByLabel('Backup code').fill('abcde-fghjk');
    await page.getByRole('button', { name: 'Use backup code' }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'That backup code did not work.' })).toBeVisible();
    await page.getByLabel('Backup code').fill(backup[3].replace('-', '').toUpperCase());
    await page.getByRole('button', { name: 'Use backup code' }).click();
    await expect(page).toHaveURL(/\/security\?recovered=1/);
    await expect(page.getByText('You signed in with a backup code, so two-step sign-in is off now.')).toBeVisible();
    // Straight into the setup again, on the new phone.
    await expect(page.getByRole('img', { name: 'QR code to add CodeDuet to your authenticator app' })).toBeVisible();
    const secret2 = (await page.locator('code').innerText()).trim();
    await page.getByRole('button', { name: 'Next', exact: true }).click();
    await page.getByLabel('2. Type the 6-digit code the app shows:').fill(totp(secret2));
    await expect(codes).toHaveCount(10);
    // New codes: the old ones are gone.
    expect((await codes.allInnerTexts()).map((c) => c.trim())).not.toContain(backup[0]);
    await saved.click();
    await done.click();
    await expect(page.getByText('Each sign-in asks for a code from your authenticator app.')).toBeVisible();

    await page.getByRole('button', { name: 'Turn off two-step sign-in' }).click();
    await page.getByRole('button', { name: 'Yes, turn it off' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Two-step sign-in is off.' })).toBeVisible();
    await expect(page.getByText('Off. Your password alone signs you in.')).toBeVisible();
  } finally {
    await ctx.close();
    await db.remove();
  }
});
