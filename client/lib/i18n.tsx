'use client';

import { createContext, useContext, useMemo } from 'react';
import { makeT, type T } from './translate';
export type { T };
import type { Lang } from './prefs';

// Step 9L: the interface in English and Hindi. The English text is the key: t('Join video call')
// gives the Hindi when Hindi is on and a translation exists, otherwise the English. Values are
// put in with numbered places: t('Waiting for {0} to join the call', name).
// The Hindi strings come from the layout (server), only when Hindi is on, so English visitors
// never download them; switching language refreshes the layout, which sends the new set.

const I18n = createContext<{ lang: Lang; t: T }>({ lang: 'en', t: makeT(null) });

export function I18nProvider({ lang, dict, children }: { lang: Lang; dict: Record<string, string> | null; children: React.ReactNode }) {
  const value = useMemo(() => ({ lang, t: makeT(dict) }), [lang, dict]);
  return <I18n.Provider value={value}>{children}</I18n.Provider>;
}

export const useT = () => useContext(I18n).t;
export const useLang = () => useContext(I18n).lang;
