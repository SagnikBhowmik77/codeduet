'use client';

import { useCallback, useEffect, useState } from 'react';
import { practiceApi, type PracticeProblem, type PracticeState, type Session } from '@/lib/api';
import { aiErrorText } from '@/lib/assist';
import { formatWhen } from '@/lib/format';
import { useSocketEvent } from '@/lib/socket';
import { useT } from '@/lib/i18n';

// Practice problems after the session (step 9E): written by the AI from what the session covered,
// once (by whoever asks first); the mentor may have them rewritten a couple of times.

const POLL_MS = 4000;
const LEVEL = {
  easy: 'bg-student-soft text-student',
  medium: 'bg-amber-400/15 text-amber-300',
  hard: 'bg-red-500/15 text-red-300',
} as const;

type Load = { kind: 'loading' } | { kind: 'error'; message: string } | { kind: 'ready'; state: PracticeState };

const MORE_ERRORS: Record<string, string> = {
  not_ended: 'Practice problems are written once the session has ended.',
  mentor_only: 'Only the mentor can have them rewritten.',
  practice_limit: 'They have been rewritten as many times as they can be.',
  too_little: 'Nothing was said or coded in this session, so there is nothing to practise.',
};
const errorText = (e: unknown) => MORE_ERRORS[(e as { code?: string })?.code ?? ''] ?? aiErrorText(e);

export function Practice({ session: s }: { session: Session }) {
  const tr = useT();
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [asking, setAsking] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const refresh = useCallback(
    () =>
      practiceApi
        .get(s.id)
        .then((state) => setLoad({ kind: 'ready', state }))
        .catch((e) => setLoad((cur) => (cur.kind === 'ready' ? cur : { kind: 'error', message: errorText(e) }))),
    [s.id],
  );
  useEffect(() => {
    void refresh();
  }, [refresh]);
  useSocketEvent<{ sessionId: string }>('practice:ready', (m) => {
    if (m.sessionId === s.id) void refresh();
  });
  const writingElsewhere = load.kind === 'ready' && load.state.writing && !asking;
  useEffect(() => {
    if (!writingElsewhere) return;
    const t = setInterval(() => void refresh(), POLL_MS);
    return () => clearInterval(t);
  }, [writingElsewhere, refresh]);

  async function generate(regenerate: boolean) {
    setAsking(true);
    setActionError(null);
    try {
      setLoad({ kind: 'ready', state: await practiceApi.generate(s.id, regenerate) });
    } catch (e) {
      setActionError(errorText(e));
      void refresh();
    } finally {
      setAsking(false);
    }
  }

  if (load.kind === 'loading') return <p className="text-sm text-ink-500">{tr("Loading…")}</p>;
  if (load.kind === 'error') return <p role="alert" className="text-sm text-red-300">{tr(load.message)}</p>;
  const st = load.state;
  const writing = asking || st.writing;
  const p = st.practice;

  return (
    <div className="flex flex-col gap-4">
      {!p && (
        <div className="flex flex-col items-start gap-3 rounded-lg border border-dashed border-ink-700 p-4">
          {!st.aiConfigured ? (
            <p className="text-sm text-ink-300">{tr("AI is not set up on this server yet.")}</p>
          ) : writing ? (
            <p className="text-sm text-ink-300" aria-live="polite">{tr("Writing practice problems… this takes up to half a minute.")}</p>
          ) : (
            <>
              <p className="text-sm text-ink-300">{tr("Get 3 to 5 practice problems built from this session: its topics, where it got hard, and the code you wrote. Each one reads input and prints output, so you can try it with Run and Tests in your next session.")}</p>
              <button
                onClick={() => generate(false)}
                disabled={!st.canGenerate}
                className="rounded-lg bg-mentor px-4 py-2 text-sm font-medium text-ink-950 transition hover:brightness-110 disabled:opacity-50"
              >{tr("Write practice problems")}</button>
              <p className="text-[11px] text-ink-500">{tr("Written by Google Gemini (free tier) from this session’s chat, code and transcript.")}</p>
            </>
          )}
        </div>
      )}
      {p && (
        <>
          {writing && <p className="text-xs text-ink-500">{tr("Writing new ones…")}</p>}
          <ol className="flex flex-col gap-3">
            {p.problems.map((x, i) => (
              <li key={i}>
                <ProblemCard n={i + 1} problem={x} />
              </li>
            ))}
          </ol>
          <div className="flex flex-wrap items-center gap-2 border-t border-ink-800 pt-3">
            {s.myRole === 'mentor' && st.aiConfigured && (
              <button
                onClick={() => generate(true)}
                disabled={!st.canRegenerate || writing}
                className="rounded-lg border border-ink-700 px-3 py-1.5 text-xs text-ink-100 hover:border-ink-500 disabled:opacity-50"
              >{tr("Rewrite ·")}{' '}{st.generationsLeft}{' '}{tr("left")}</button>
            )}
            <p className="ml-auto text-[11px] text-ink-500">{tr("Written by Google Gemini (")}{p.model}) · {formatWhen(p.updatedAt)}{tr(". AI can get things wrong; check the examples.")}</p>
          </div>
        </>
      )}
      {actionError && (
        <p className="text-sm text-red-300" role="alert">
          {actionError}
        </p>
      )}
    </div>
  );
}

function ProblemCard({ n, problem: x }: { n: number; problem: PracticeProblem }) {
  const tr = useT();
  const [copied, setCopied] = useState(false);
  const text = [
    `${n}. ${x.title} (${x.difficulty}, ${x.topic})`,
    '',
    x.statement,
    ...x.examples.flatMap((e, i) => ['', `Example ${i + 1}`, 'Input:', e.input, 'Output:', e.output]),
  ].join('\n');
  return (
    <article className="flex flex-col gap-2 rounded-lg border border-ink-800 p-3">
      <header className="flex flex-wrap items-center gap-2">
        <h3 className="font-medium text-ink-100">
          {n}. {x.title}
        </h3>
        <span className={`rounded px-1.5 py-0.5 text-[10px] uppercase tracking-wider ${LEVEL[x.difficulty]}`}>{x.difficulty}</span>
        {x.topic && <span className="rounded bg-ink-800 px-1.5 py-0.5 text-[11px] text-ink-300">{x.topic}</span>}
        <button
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(text);
              setCopied(true);
              setTimeout(() => setCopied(false), 2000);
            } catch {}
          }}
          className="ml-auto text-[11px] text-ink-500 hover:text-ink-300"
        >
          {copied ? tr("Copied") : tr("Copy")}
        </button>
      </header>
      <p className="whitespace-pre-wrap text-sm leading-relaxed text-ink-300">{x.statement}</p>
      {x.examples.length > 0 && (
        <div className="grid gap-2 sm:grid-cols-2">
          {x.examples.map((e, i) => (
            <div key={i} className="grid grid-cols-2 gap-1 rounded bg-ink-950 p-2 text-xs">
              <span className="text-[10px] uppercase tracking-wider text-ink-500">{tr("Input")}</span>
              <span className="text-[10px] uppercase tracking-wider text-ink-500">{tr("Output")}</span>
              <pre className="whitespace-pre-wrap font-mono text-ink-100">{e.input || '(nothing)'}</pre>
              <pre className="whitespace-pre-wrap font-mono text-ink-100">{e.output}</pre>
            </div>
          ))}
        </div>
      )}
      {x.hint && (
        <details className="text-xs text-ink-500">
          <summary className="cursor-pointer hover:text-ink-300">{tr("Hint")}</summary>
          <p className="mt-1 text-ink-300">{x.hint}</p>
        </details>
      )}
    </article>
  );
}
