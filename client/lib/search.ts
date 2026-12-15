'use client';

import { useEffect, useState } from 'react';

// Session search (step 9O; redesigned in phase 5): what the search box and ⌘K suggest, and which
// words of a question to mark in a result. The search itself is by meaning (searchApi.query), so a
// result need not contain the words asked; the marks only help the eye where it does.

export const SEARCH_EXAMPLES = [
  'When did we cover two pointers?',
  'Where did I get stuck on recursion?',
  'Which session had the hash map problem?',
  'What did my mentor say about time complexity?',
  'When did we talk about binary search?',
];

// One example at a time, changing every few seconds (not while the user prefers less motion).
export function useRotatingExample(on = true, every = 3500) {
  const [i, setI] = useState(0);
  useEffect(() => {
    if (!on || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const id = window.setInterval(() => setI((n) => (n + 1) % SEARCH_EXAMPLES.length), every);
    return () => window.clearInterval(id);
  }, [on, every]);
  return SEARCH_EXAMPLES[i];
}

const STOP = new Set(
  'the and for are was were did does with what when where which who how why that this have has had you your our about from into over then than just only also can could would should will there their them they its it’s i me my we us of to in on at by as is be do so or an a not no yes'.split(' '),
);

// The words of a question worth marking: three letters or more, not the little ones.
export function searchTerms(q: string) {
  return [...new Set(q.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [])].filter((w) => !STOP.has(w));
}

// Splits text into plain and marked parts (a word that starts with one of the terms is marked).
export function markTerms(text: string, terms: string[]): { text: string; mark: boolean }[] {
  if (!terms.length) return [{ text, mark: false }];
  const esc = terms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).sort((a, b) => b.length - a.length);
  const re = new RegExp(`(?<![\\p{L}\\p{N}])(${esc.join('|')})[\\p{L}\\p{N}]*`, 'giu');
  const out: { text: string; mark: boolean }[] = [];
  let last = 0;
  for (const m of text.matchAll(re)) {
    if (m.index! > last) out.push({ text: text.slice(last, m.index), mark: false });
    out.push({ text: m[0], mark: true });
    last = m.index! + m[0].length;
  }
  if (last < text.length) out.push({ text: text.slice(last), mark: false });
  return out;
}
