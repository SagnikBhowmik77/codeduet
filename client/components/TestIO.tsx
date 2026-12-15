'use client';

import { useT } from '@/lib/i18n';
import { cn } from './ui/Button';

// Input, expected output and (after a run) what the program printed, side by side.
export function TestIO({ name, input, expected, actual, state }: { name: string; input: string; expected: string; actual?: string; state?: 'pass' | 'fail' }) {
  const tr = useT();
  const cols = actual !== undefined ? 'sm:grid-cols-3' : 'sm:grid-cols-2';
  return (
    <div className="rounded-xl border border-line bg-ink-950/50 p-3 text-xs">
      <p className="mb-2 flex items-center gap-1.5 font-medium text-ink-100">
        {state && (
          <span aria-hidden="true" className={cn('grid size-4 place-items-center rounded-full text-[10px] font-bold', state === 'pass' ? 'bg-success/15 text-success' : 'bg-red-300/15 text-red-300')}>
            {state === 'pass' ? '✓' : '✕'}
          </span>
        )}
        {state && <span className="sr-only">{state === 'pass' ? tr('Passed') : tr('Wrong output')}:</span>}
        {name}
      </p>
      <dl className={cn('grid gap-2', cols)}>
        <div className="min-w-0">
          <dt className="mb-1 text-ink-500">{tr('Input')}</dt>
          <dd>
            <pre className="max-h-28 overflow-auto whitespace-pre-wrap rounded-lg bg-ink-900 px-2 py-1.5 font-mono text-ink-300">{input || '—'}</pre>
          </dd>
        </div>
        <div className="min-w-0">
          <dt className="mb-1 text-ink-500">{tr('Expected')}</dt>
          <dd>
            <pre className="max-h-28 overflow-auto whitespace-pre-wrap rounded-lg bg-ink-900 px-2 py-1.5 font-mono text-ink-300">{expected || '—'}</pre>
          </dd>
        </div>
        {actual !== undefined && (
          <div className="min-w-0">
            <dt className="mb-1 text-ink-500">{tr('Printed')}</dt>
            <dd>
              <pre className={cn('max-h-28 overflow-auto whitespace-pre-wrap rounded-lg bg-ink-900 px-2 py-1.5 font-mono', state === 'fail' ? 'text-red-300' : 'text-ink-300')}>{actual || '—'}</pre>
            </dd>
          </div>
        )}
      </dl>
    </div>
  );
}
