import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { chromium, expect, test } from '@playwright/test';

// Step 9P: installable app and Web Push, in real Google Chrome (Playwright's own Chromium has no
// push service). The app is installable (manifest, icons, service worker); the student turns push
// on from the notification settings, gets a real test push through Google's push service, and
// turns it off again. The settings are scanned with axe. Chrome refuses push in incognito-like
// contexts, so this uses a real (throwaway) profile with the student's sign-in cookies.

const AUTH = resolve(__dirname, '.auth');

test('installable, and push on, tested and off from the settings', async ({ baseURL }) => {
  test.setTimeout(180_000);
  const ctx = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), 'cd-push-')), { channel: 'chrome', headless: true, baseURL, permissions: ['notifications'] });
  await ctx.addCookies(JSON.parse(readFileSync(resolve(AUTH, 'student.json'), 'utf8')).cookies);
  const page = await ctx.newPage();
  try {
    await page.goto('/notifications');
    const install = await page.evaluate(async () => {
      const m = await fetch('/manifest.webmanifest').then((r) => r.json());
      const icons = await Promise.all(m.icons.map((i: { src: string }) => fetch(i.src).then((r) => r.headers.get('content-type'))));
      const reg = await navigator.serviceWorker.ready;
      return { display: m.display, icons, sw: Boolean(reg.active), linked: Boolean(document.querySelector('link[rel="manifest"]')) };
    });
    expect(install).toEqual({ display: 'standalone', icons: ['image/png', 'image/png', 'image/png'], sw: true, linked: true });

    const device = page.getByRole('heading', { name: 'Push on this device' }).locator('..');
    // Start from off, whatever an earlier run left behind.
    if (await device.getByRole('button', { name: 'Turn off on this device' }).isVisible()) {
      await device.getByRole('button', { name: 'Turn off on this device' }).click();
      await expect(device.getByRole('status')).toHaveText('Push is off for this device.');
    }
    await device.getByRole('button', { name: 'Turn on for this device' }).click();
    // A fresh Chrome profile's first sign-up with Google's push service can take 30 s or more.
    await expect(device.getByRole('status')).toHaveText('Push is on for this device.', { timeout: 90_000 });
    await expect(page.getByRole('switch', { name: /Push notifications to my devices/ })).toBeChecked();

    await device.getByRole('button', { name: 'Send a test' }).click();
    await expect(device.getByRole('status')).toHaveText('Sent to 1 device.');
    await expect
      .poll(() => page.evaluate(async () => (await (await navigator.serviceWorker.ready).getNotifications()).map((n) => n.title)), { timeout: 30_000 })
      .toContain('Test notification');

    const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
    expect(violations.map((v) => `${v.id}: ${v.help} ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);

    await device.getByRole('button', { name: 'Turn off on this device' }).click();
    await expect(device.getByRole('status')).toHaveText('Push is off for this device.');
    expect(await page.evaluate(async () => Boolean(await (await navigator.serviceWorker.ready).pushManager.getSubscription()))).toBe(false);
  } finally {
    await ctx.close();
  }
});
