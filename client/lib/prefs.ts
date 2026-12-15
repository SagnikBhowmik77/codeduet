// Step 9L: display preferences, kept in cookies on this device so the server renders the page in
// the right theme and language from the first byte (no flash). Shared by the root layout (server)
// and the display menu (browser).

export const THEMES = ['system', 'dark', 'light', 'contrast'] as const;
export type ThemePref = (typeof THEMES)[number];
export type Theme = Exclude<ThemePref, 'system'>;

export const LANGS = ['en', 'hi'] as const;
export type Lang = (typeof LANGS)[number];

export const THEME_COOKIE = 'cd_theme';
export const LANG_COOKIE = 'cd_lang';
const YEAR = 60 * 60 * 24 * 365;

export function parseTheme(v: string | undefined | null): ThemePref {
  return THEMES.includes(v as ThemePref) ? (v as ThemePref) : 'system';
}

// No cookie yet: Hindi if the browser lists Hindi before English, otherwise English.
export function parseLang(v: string | undefined | null, acceptLanguage?: string | null): Lang {
  if (LANGS.includes(v as Lang)) return v as Lang;
  const order = (acceptLanguage ?? '').toLowerCase().split(',').map((x) => x.trim().slice(0, 2));
  const hi = order.indexOf('hi');
  const en = order.indexOf('en');
  return hi !== -1 && (en === -1 || hi < en) ? 'hi' : 'en';
}

// ── in the browser ──

function writeCookie(name: string, value: string) {
  document.cookie = `${name}=${value}; path=/; max-age=${YEAR}; samesite=lax`;
}

// The theme actually showing: "system" resolved from the device's settings.
export function resolvedTheme(): Theme {
  if (typeof document === 'undefined') return 'dark';
  const set = document.documentElement.dataset.theme as Theme | undefined;
  if (set) return set;
  if (window.matchMedia('(prefers-contrast: more)').matches) return 'contrast';
  return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}

export const THEME_EVENT = 'codeduet:theme';

export function applyTheme(pref: ThemePref) {
  writeCookie(THEME_COOKIE, pref);
  if (pref === 'system') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = pref;
  window.dispatchEvent(new Event(THEME_EVENT));
}

export function saveLang(lang: Lang) {
  writeCookie(LANG_COOKIE, lang);
}

// Calls back when the theme showing changes: chosen in the menu, or the device setting changed.
export function onThemeChange(cb: () => void) {
  const queries = ['(prefers-color-scheme: light)', '(prefers-contrast: more)'].map((q) => window.matchMedia(q));
  queries.forEach((q) => q.addEventListener('change', cb));
  window.addEventListener(THEME_EVENT, cb);
  return () => {
    queries.forEach((q) => q.removeEventListener('change', cb));
    window.removeEventListener(THEME_EVENT, cb);
  };
}
