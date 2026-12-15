'use client';

import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { getHealth } from '@/lib/api-url';
import { useT } from '@/lib/i18n';

// The free API server sleeps after 15 quiet minutes and needs about a minute to start. Requests
// wait for it meanwhile, so without a word the app would just look stuck. One health check per
// tab: if it has not answered after a moment, say so, and say when it is ready.
const SLOW_MS = 2500;
const GIVE_UP_MS = 150_000;
// Pages that work without the server.
const QUIET = ['/', '/privacy', '/terms', '/design-system'];

let answered = false; // once per tab

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

export function ServerWaking() {
  const tr = useT();
  const quiet = QUIET.includes(usePathname());
  const [state, setState] = useState<'hidden' | 'waking' | 'ready' | 'down'>('hidden');

  useEffect(() => {
    if (quiet || answered) return;
    const controller = new AbortController();
    const { signal } = controller;
    let shown = false;
    const slow = setTimeout(() => {
      shown = true;
      setState('waking');
    }, SLOW_MS);
    // A request that never gets an answer must not keep the notice up for ever.
    const giveUp = setTimeout(() => {
      controller.abort();
      setState('down');
    }, GIVE_UP_MS);

    void (async () => {
      while (!signal.aborted) {
        try {
          await getHealth(signal);
          answered = true;
          clearTimeout(slow);
          clearTimeout(giveUp);
          if (!signal.aborted && shown) setState('ready');
          return;
        } catch {
          await sleep(3000); // no connection, or the host answered for a server that is not up yet
        }
      }
    })();

    return () => {
      clearTimeout(slow);
      clearTimeout(giveUp);
      controller.abort();
      setState('hidden');
    };
  }, [quiet]);

  useEffect(() => {
    if (state !== 'ready') return;
    const t = setTimeout(() => setState('hidden'), 2500);
    return () => clearTimeout(t);
  }, [state]);

  // The live region is always there, so screen readers announce the text when it appears.
  return (
    <div role="status" className="pointer-events-none fixed inset-x-0 bottom-5 z-50 flex justify-center px-4">
      {state !== 'hidden' && (
        <p className="flex max-w-full items-center gap-3 rounded-xl border border-line-strong bg-overlay px-4 py-3 text-sm text-ink-100 shadow-float">
          <span aria-hidden className={`size-2 shrink-0 rounded-full ${state === 'ready' ? 'bg-success' : state === 'down' ? 'bg-red-400' : 'bg-amber-300 motion-safe:animate-pulse'}`} />
          {state === 'waking' && tr('Waking up the server. This can take about a minute.')}
          {state === 'ready' && tr('The server is ready.')}
          {state === 'down' && tr('The server is not answering. Check your connection, then reload the page.')}
        </p>
      )}
    </div>
  );
}
