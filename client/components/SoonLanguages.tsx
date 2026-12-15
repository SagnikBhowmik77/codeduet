'use client';

import { useT } from '@/lib/i18n';

// The languages that cannot run yet, shown but not selectable, at the end of a language picker.
// Take one out of this list when it can run.
export function SoonLanguages() {
  const t = useT();
  return (
    <optgroup label={t('Coming soon')}>
      {['C++', 'Java', 'Go'].map((l) => (
        <option key={l} disabled>
          {l}
        </option>
      ))}
    </optgroup>
  );
}
