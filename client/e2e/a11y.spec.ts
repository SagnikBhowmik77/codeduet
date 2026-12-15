import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Browser, type Page } from '@playwright/test';

// Step 9L: an automatic accessibility scan (axe-core, WCAG 2.1 A and AA rules) of every page, in each
// theme (dark, light, high contrast) and each language (English, Hindi), signed out and signed in,
// plus the live room on a desktop and on a phone. A rule broken anywhere fails the test with the
// page, the rule and the elements that break it.

const API = 'http://localhost:8780';
const AUTH = resolve(__dirname, '.auth');
const users = () => JSON.parse(readFileSync(resolve(AUTH, 'users.json'), 'utf8')) as Record<'mentor' | 'student', { id: string; token: string }>;

const THEMES = ['dark', 'light', 'contrast'] as const;
const LANGS = ['en', 'hi'] as const;
const PUBLIC = ['/', '/login', '/signup', '/design-system', '/privacy', '/terms', '/no-such-page'];
const MENTOR = ['/dashboard', '/mentors', '/leaderboard', '/progress', '/snippets', '/questions', '/resources', '/homework', '/practice', '/search', '/security', '/notifications', '/safety', '/settings', '/mentor-profile', '/calendar', '/bookings'];
const STUDENT = ['/dashboard', '/progress', '/resources', '/homework', '/practice', '/search', '/security', '/bookings'];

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

async function context(browser: Browser, theme: string, lang: string, role?: 'mentor' | 'student', phone = false) {
  const ctx = await browser.newContext({
    // Scan the settled colours, not a button halfway through its fade from disabled to enabled.
    reducedMotion: 'reduce',
    ...(role ? { storageState: resolve(AUTH, `${role}.json`) } : {}),
    ...(phone ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : {}),
  });
  const url = 'http://localhost:5250';
  await ctx.addCookies([
    { name: 'cd_theme', value: theme, url },
    { name: 'cd_lang', value: lang, url },
  ]);
  return ctx;
}

// What axe finds, as lines a person can read in the test output.
async function scan(page: Page, where: string) {
  await expect(page.locator('#main')).toBeVisible();
  await expect(page.getByText(/Loading|लोड हो/).first()).toBeHidden({ timeout: 20_000 }).catch(() => {});
  await page.waitForTimeout(500);
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  return violations.map((v) => `${where} · ${v.id} (${v.impact}): ${v.help}\n    ${v.nodes.slice(0, 4).map((n) => n.target.join(' ')).join('\n    ')}`);
}

for (const theme of THEMES) {
  for (const lang of LANGS) {
    test(`pages pass axe · ${theme} · ${lang}`, async ({ browser }) => {
      // Every public, mentor and student page in one test: about two minutes on a dev server.
      test.setTimeout(240_000);
      const found: string[] = [];
      for (const [role, paths] of [[undefined, PUBLIC], ['mentor', MENTOR], ['student', STUDENT]] as const) {
        const ctx = await context(browser, theme, lang, role);
        const page = await ctx.newPage();
        for (const path of paths) {
          await page.goto(path);
          await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
          await expect(page.locator('html')).toHaveAttribute('lang', lang);
          found.push(...(await scan(page, `${role ?? 'signed out'} ${path}`)));
        }
        await ctx.close();
      }
      expect(found, found.join('\n')).toEqual([]);
    });
  }
}

test('the live room passes axe, on a desktop and on a phone', async ({ browser }) => {
  const u = users();
  const { session } = await api(u.mentor.token, 'POST', '/sessions', { title: 'E2E a11y session', language: 'javascript', durationMinutes: 30 });
  await api(u.student.token, 'POST', `/sessions/invite/${session.joinCode}/join`);
  await api(u.mentor.token, 'POST', `/sessions/${session.id}/start`);
  const found: string[] = [];
  try {
    for (const theme of THEMES) {
      for (const phone of [false, true]) {
        const ctx = await context(browser, theme, theme === 'light' ? 'hi' : 'en', 'student', phone);
        const page = await ctx.newPage();
        await page.goto(`/session/${session.id}`);
        found.push(...(await scan(page, `room lobby · ${theme}${phone ? ' · phone' : ''}`)));
        await page.getByRole('button', { name: /Go into the room|रूम में जाएँ/ }).click();
        await expect(page.locator('.monaco-editor').first()).toBeAttached({ timeout: 30_000 });
        if (phone) {
          // One panel at a time: Code, Call, Chat as tabs, reachable with the arrow keys.
          const tabs = page.getByRole('tablist', { name: /Room panels|रूम के पैनल/ }).getByRole('tab');
          await expect(tabs).toHaveCount(3);
          await expect(tabs.first()).toHaveAttribute('aria-selected', 'true');
          await tabs.first().focus();
          await page.keyboard.press('ArrowRight');
          await page.keyboard.press('ArrowRight');
          await expect(tabs.nth(2)).toHaveAttribute('aria-selected', 'true');
          await expect(page.getByRole('log')).toBeVisible();
        }
        found.push(...(await scan(page, `room · ${theme}${phone ? ' · phone' : ''}`)));
        if (!phone) {
          // Step 9N: the whiteboard open over the code.
          await page.getByRole('button', { name: /Whiteboard|व्हाइटबोर्ड/ }).click();
          await expect(page.locator('canvas.excalidraw__canvas.interactive')).toBeVisible({ timeout: 30_000 });
          found.push(...(await scan(page, `room whiteboard · ${theme}`)));
        }
        await ctx.close();
      }
    }
  } finally {
    await api(u.mentor.token, 'POST', `/sessions/${session.id}/end`).catch(() => {});
  }
  expect(found, found.join('\n')).toEqual([]);
});
