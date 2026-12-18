'use client';

import { useT } from '@/lib/i18n';
import { LANGUAGE_INFO, LANGUAGES } from '@/lib/languages';

// The options of a language picker: every language that runs (lib/languages.ts).
export function LanguageOptions() {
  const t = useT();
  return (
    <>
      {LANGUAGES.map((l) => (
        <option key={l} value={l}>
          {t(LANGUAGE_INFO[l].label)}
        </option>
      ))}
    </>
  );
}

// The languages that cannot run yet, shown but not selectable, at the end of a language picker.
// Take one out of this list when it can run.
export function SoonLanguages() {
  const t = useT();
  return (
    <optgroup label={t('Coming soon')}>
      {['Go', 'Java', 'Rust', 'C#'].map((l) => (
        <option key={l} disabled>
          {l}
        </option>
      ))}
    </optgroup>
  );
}
