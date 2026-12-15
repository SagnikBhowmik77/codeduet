'use client';

import { useEffect, useState } from 'react';
import { getHealth, type Health } from '@/lib/api-url';
import { useT } from '@/lib/i18n';

type State = { kind: 'loading' } | { kind: 'ok'; health: Health } | { kind: 'down'; message: string };

// Small live check that the web app can reach the API (shown on the landing page during setup).
export function ApiStatus() {
  const tr = useT();
  const [state, setState] = useState<State>({ kind: 'loading' });

  useEffect(() => {
    const controller = new AbortController();
    getHealth(controller.signal)
      .then((health) => setState({ kind: 'ok', health }))
      .catch((err: Error) => {
        if (err.name !== 'AbortError') setState({ kind: 'down', message: err.message });
      });
    return () => controller.abort();
  }, []);

  const dot =
    state.kind === 'ok' ? 'bg-student' : state.kind === 'down' ? 'bg-red-400' : 'bg-ink-500 animate-pulse';
  const text =
    state.kind === 'ok'
      ? tr(state.health.supabase ? 'API online · Supabase connected' : 'API online · Supabase not set up yet')
      : state.kind === 'down'
        ? tr('API unreachable ({0})', state.message)
        : tr('Checking API…');

  return (
    <p className="inline-flex items-center gap-2 rounded-full border border-ink-700 bg-ink-900 px-3 py-1 text-xs text-ink-300">
      <span className={`h-2 w-2 rounded-full ${dot}`} aria-hidden />
      <span data-testid="api-status">{text}</span>
    </p>
  );
}
