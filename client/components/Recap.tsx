'use client';

import { ArrowRight, Check, CheckCircle2, Code2, Copy, Mountain, RotateCcw, Sparkles, type LucideIcon } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { recapApi, type ApiError, type RecapContent, type RecapState, type Session } from '@/lib/api';
import { formatWhen } from '@/lib/format';
import { useSocketEvent } from '@/lib/socket';
import { useT } from '@/lib/i18n';
import { FormError } from './AuthShell';
import { noteFinishedSession } from './Pwa';
import { Button, cn } from './ui/Button';
import { Skeleton } from './ui/Data';
import { EmptyState, ErrorState } from './ui/States';

const ERRORS: Record<string, string> = {
  session_not_found: 'You are not part of this session.',
  not_ended: 'The recap can be written once the session has ended.',
  recap_not_configured: 'The AI recap is not set up on this server yet.',
  ai_not_configured: 'The AI recap is not set up on this server yet.',
  mentor_only: 'Only the mentor can have the recap rewritten.',
  recap_limit: 'The recap has been rewritten as many times as it can be.',
  too_little: 'Nothing was said or coded in this session, so there is nothing to recap.',
  ai_rate_limited: 'The AI is busy (free tier limit). Try again in a minute.',
  ai_unavailable: 'The AI service is not answering right now. Try again in a little while.',
  ai_model_unavailable: 'The AI model is not available right now. Try again later.',
  ai_timeout: 'The AI took too long to answer. Try again.',
  ai_blocked: 'The AI declined to write a recap for this session.',
  ai_bad_answer: 'The AI answer could not be used. Try again.',
  ai_key_invalid: 'The server’s AI key is not working. Ask whoever runs this app to check it.',
};
const POLL_MS = 4000; // while someone else's recap is being written, in case the "ready" event is missed

type Load = { kind: 'loading' } | { kind: 'error'; message: string } | { kind: 'ready'; state: RecapState };

const errorText = (e: unknown) => {
  const err = e as ApiError;
  return ERRORS[err?.code] ?? err?.message ?? 'Something went wrong.';
};

// The AI recap of a finished session: a summary, what was covered, and what to do next.
export function Recap({ session: s }: { session: Session }) {
  const tr = useT();
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [asking, setAsking] = useState(false); // our own request is running
  const [actionError, setActionError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const refresh = useCallback(
    () =>
      recapApi
        .get(s.id)
        .then((state) => setLoad({ kind: 'ready', state }))
        .catch((e) => setLoad((cur) => (cur.kind === 'ready' ? cur : { kind: 'error', message: errorText(e) }))),
    [s.id],
  );

  useEffect(() => {
    void refresh();
  }, [refresh]);
  // A recap means a finished session: the install offer may now show (Pwa.tsx).
  useEffect(() => {
    if (s.status === 'ended') noteFinishedSession();
  }, [s.status]);

  // The other person's request finished (or ours, from another tab).
  useSocketEvent<{ sessionId: string }>('recap:ready', (m) => {
    if (m.sessionId === s.id) void refresh();
  });

  const writingElsewhere = load.kind === 'ready' && load.state.writing && !asking;
  useEffect(() => {
    if (!writingElsewhere) return;
    const timer = setInterval(() => void refresh(), POLL_MS);
    return () => clearInterval(timer);
  }, [writingElsewhere, refresh]);

  async function generate(regenerate: boolean) {
    setAsking(true);
    setActionError(null);
    try {
      setLoad({ kind: 'ready', state: await recapApi.generate(s.id, regenerate) });
    } catch (e) {
      setActionError(errorText(e));
      void refresh();
    } finally {
      setAsking(false);
    }
  }

  if (load.kind === 'loading') return (
      <div role="status" aria-label={tr("Loading the recap…")} className="flex flex-col gap-3">
        <Skeleton className="h-4 w-11/12" />
        <Skeleton className="h-4 w-4/5" />
        <Skeleton className="h-28 rounded-xl" />
      </div>
    );
  if (load.kind === 'error') return <ErrorState title={tr(load.message)} onRetry={() => void refresh()} />;

  const st = load.state;
  const writing = asking || st.writing;
  const recap = st.recap;

  async function copy() {
    if (!recap) return;
    try {
      await navigator.clipboard.writeText(asText(s, recap.content));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setActionError('Could not copy to the clipboard.');
    }
  }

  return (
    <div className="flex flex-col gap-4">
      {!recap &&
        (!st.aiConfigured ? (
          <EmptyState kind="book" title={tr("The AI recap is not set up on this server yet.")} />
        ) : writing ? (
          <div className="rounded-2xl border border-accent/30 bg-accent/[0.06] p-5">
            <Writing />
          </div>
        ) : (
          <EmptyState
            kind="book"
            title={tr("Turn this session into notes")}
            body={tr("Have AI read this session’s chat and code and write a short recap: what you covered, what went well, where it got hard, and what to practise next.")}
            action={
              <div className="flex max-w-md flex-col items-center gap-3">
                <Button onClick={() => generate(false)} disabled={!st.canGenerate}>
                  <Sparkles aria-hidden="true" />
                  {tr("Write the recap")}
                </Button>
                <p className="text-xs text-ink-500">{tr("Written by Google Gemini (free tier). The chat and the code of this session are sent to Google to write it.")}</p>
              </div>
            }
          />
        ))}

      {recap && (
        <article className="flex flex-col gap-4" aria-busy={writing}>
          {writing && <Writing again />}
          <p className="max-w-prose text-[15px] leading-relaxed text-ink-100">{recap.content.summary}</p>
          {recap.content.topics.length > 0 && (
            <ul className="flex flex-wrap gap-1.5" aria-label={tr("Topics")}>
              {recap.content.topics.map((x, i) => (
                <li key={i} className="rounded-md border border-accent/30 bg-accent/10 px-2 py-0.5 text-xs text-ink-100">
                  {x}
                </li>
              ))}
            </ul>
          )}
          <div className="grid gap-3 xl:grid-cols-2">
            <Section icon={CheckCircle2} tone="text-success" title={tr("Done in this session")} items={recap.content.accomplished} />
            <Section icon={Mountain} tone="text-amber-300" title={tr("Where it got hard")} items={recap.content.struggles} />
            <Section icon={ArrowRight} tone="text-accent" title={tr("Next steps")} items={recap.content.nextSteps} />
            <Section icon={Code2} tone="text-student" title={tr("About the code")} items={recap.content.codeFeedback} />
          </div>

          <div className="flex flex-wrap items-center gap-2 border-t border-line pt-4">
            <Button size="sm" variant="secondary" onClick={copy}>
              {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
              {copied ? tr("Copied") : tr("Copy as text")}
            </Button>
            {s.myRole === 'mentor' && st.aiConfigured && (
              <Button size="sm" variant="ghost" onClick={() => generate(true)} disabled={!st.canRegenerate || writing} title={st.canRegenerate ? tr("Have it written again from scratch") : tr("No rewrites left")}>
                <RotateCcw aria-hidden="true" />
                {tr("Rewrite ({0} left)", st.generationsLeft)}
              </Button>
            )}
            <p className="basis-full text-xs text-ink-500">{tr("Written by Google Gemini ({0}) from this session’s chat and code, {1}. AI can get things wrong.", recap.model, formatWhen(recap.updatedAt))}</p>
          </div>
        </article>
      )}

      <FormError message={actionError} />
    </div>
  );
}

function Writing({ again }: { again?: boolean }) {
  const tr = useT();
  return (
    <p className="flex items-center gap-2 text-sm text-ink-300" role="status">
      <span className="h-3 w-3 animate-spin rounded-full border-2 border-mentor border-t-transparent" aria-hidden="true" />
      {again ? tr("Rewriting the recap…") : tr("Writing the recap… this takes up to a minute.")}
    </p>
  );
}

function Section({ icon: Icon, tone, title, items }: { icon: LucideIcon; tone: string; title: string; items: string[] }) {
  if (!items.length) return null;
  return (
    <section className="flex flex-col gap-3 rounded-xl border border-line bg-ink-800/30 p-4">
      <h3 className="flex items-center gap-2 text-sm font-semibold text-ink-100">
        <Icon className={cn('size-4 shrink-0', tone)} aria-hidden="true" />
        {title}
      </h3>
      <ul className="flex list-disc flex-col gap-1.5 pl-5 text-sm leading-relaxed text-ink-300 marker:text-ink-500">
        {items.map((x, i) => (
          <li key={i}>{x}</li>
        ))}
      </ul>
    </section>
  );
}

// Plain text for pasting into notes or a message.
function asText(s: Session, c: RecapContent) {
  const list = (title: string, items: string[]) => (items.length ? `\n${title}\n${items.map((x) => `- ${x}`).join('\n')}\n` : '');
  return [
    `${s.title} — session recap`,
    '',
    c.summary,
    list('Topics', c.topics),
    list('Done in this session', c.accomplished),
    list('Where it got hard', c.struggles),
    list('Next steps', c.nextSteps),
    list('About the code', c.codeFeedback),
  ]
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
