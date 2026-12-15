'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useId, useRef, useState } from 'react';
import { useLang, useT } from '@/lib/i18n';
import { applyTheme, parseTheme, saveLang, THEME_COOKIE, type Lang, type ThemePref } from '@/lib/prefs';

// Step 9L: the display menu in every page header: theme (match the device, dark, light, high
// contrast) and language (English, Hindi). Saved on this device.

const THEME_LABELS: Record<ThemePref, string> = { system: 'Match my device', dark: 'Dark', light: 'Light', contrast: 'High contrast' };
// Each language is named in its own script, so it can be found whichever one is showing.
const LANG_LABELS: Record<Lang, string> = { en: 'English', hi: 'हिन्दी' };

function readThemeCookie(): ThemePref {
  const m = document.cookie.match(new RegExp(`(?:^|; )${THEME_COOKIE}=([^;]*)`));
  return parseTheme(m?.[1]);
}

export function DisplayMenu() {
  const t = useT();
  const lang = useLang();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [theme, setTheme] = useState<ThemePref>('system');
  const box = useRef<HTMLDivElement>(null);
  const id = useId();

  useEffect(() => setTheme(readThemeCookie()), []);
  // Closes on Escape or a click outside.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    const onDown = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', onDown);
    };
  }, [open]);

  const pickTheme = (p: ThemePref) => {
    setTheme(p);
    applyTheme(p);
  };
  const pickLang = (l: Lang) => {
    if (l === lang) return;
    saveLang(l);
    document.documentElement.lang = l;
    router.refresh(); // the layout reads the cookie and passes the language down
  };

  return (
    <div ref={box} className="relative">
      <button
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-controls={id}
        aria-label={t('Display: theme and language')}
        title={t('Display: theme and language')}
        className="relative grid size-10 place-items-center rounded-xl text-ink-300 transition-colors duration-fast ease-out hover:bg-ink-800 hover:text-ink-100 aria-expanded:bg-ink-800 aria-expanded:text-ink-100"
      >
        <svg aria-hidden width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
          <circle cx="12" cy="12" r="9" />
          <path d="M12 3a9 9 0 0 1 0 18z" fill="currentColor" />
        </svg>
      </button>
      {open && (
        <div id={id} className="absolute right-0 top-full z-dropdown mt-2 w-60 animate-fade-up rounded-2xl border border-line-strong bg-overlay p-3 text-sm shadow-float">
          <fieldset>
            <legend className="mb-1.5 text-xs font-semibold uppercase tracking-wider text-ink-500">{t('Theme')}</legend>
            {(Object.keys(THEME_LABELS) as ThemePref[]).map((p) => (
              <label key={p} className="flex cursor-pointer items-center gap-2 rounded-md px-1.5 py-1 hover:bg-ink-800">
                <input type="radio" name={`${id}-theme`} checked={theme === p} onChange={() => pickTheme(p)} className="accent-mentor" />
                {t(THEME_LABELS[p])}
              </label>
            ))}
          </fieldset>
          <fieldset className="mt-3">
            <legend className="mb-1.5 text-xs font-semibold uppercase tracking-wider text-ink-500">{t('Language')}</legend>
            {(Object.keys(LANG_LABELS) as Lang[]).map((l) => (
              <label key={l} lang={l} className="flex cursor-pointer items-center gap-2 rounded-md px-1.5 py-1 hover:bg-ink-800">
                <input type="radio" name={`${id}-lang`} checked={lang === l} onChange={() => pickLang(l)} className="accent-mentor" />
                {LANG_LABELS[l]}
              </label>
            ))}
          </fieldset>
        </div>
      )}
    </div>
  );
}

// Step 9L: the first thing a keyboard reaches on every page.
export function SkipLink() {
  const tr = useT();
  return (
    <a
      href="#main"
      className="sr-only rounded-lg bg-mentor px-3 py-2 text-sm font-medium text-ink-950 focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[100]"
    >
      {tr('Skip to main content')}
    </a>
  );
}
