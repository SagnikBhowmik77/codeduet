'use client';

import { ArrowRight, FileText, MessageSquare, Mic, Search, type LucideIcon } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { progressApi, searchApi, type ApiError, type Progress, type SearchResult } from '@/lib/api';
import { formatClock, formatWhen } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { markTerms, searchTerms, SEARCH_EXAMPLES, useRotatingExample } from '@/lib/search';
import { errorText, PageShell } from './Progress';
import { Button, cn } from './ui/Button';
import { Avatar, Card, Skeleton } from './ui/Data';
import { EmptyState, ErrorState, PageHeader } from './ui/States';

// Search past sessions by meaning (step 9O; redesigned in phase 5): "when did we cover two pointers?"
// over the recaps, live captions and chat of the finished sessions you were in. Results are grouped by
// session, best first; each moment has a "Jump to" button that opens the replay there (a recap opens
// the recap). How well a moment matches shows as a small meter. The search always returns the nearest
// moments, so when even the best is far off (unrelated questions score about 0.5, real matches 0.7 and
// up), the page says so instead of presenting them as answers.

const CLOSE = 0.75;
const GOOD = 0.65;
const WEAK = 0.62;

const KIND: Record<SearchResult['kind'], { label: string; icon: LucideIcon }> = {
  recap: { label: 'Recap', icon: FileText },
  transcript: { label: 'Said aloud', icon: Mic },
  chat: { label: 'Chat', icon: MessageSquare },
};

const linkFor = (r: SearchResult) => (r.kind === 'recap' ? `/session/${r.sessionId}?view=recap` : `/session/${r.sessionId}?view=replay&t=${r.atMs}`);

type Group = { sessionId: string; title: string; endedAt: string | null; withName: string; best: number; hits: SearchResult[] };
function groupBySession(results: SearchResult[]): Group[] {
  const map = new Map<string, Group>();
  for (const r of results) {
    const g = map.get(r.sessionId) ?? { sessionId: r.sessionId, title: r.title, endedAt: r.endedAt, withName: r.withName, best: -Infinity, hits: [] };
    g.hits.push(r);
    g.best = Math.max(g.best, r.score);
    map.set(r.sessionId, g);
  }
  return [...map.values()].sort((a, b) => b.best - a.best);
}

// Three small bars: how close a moment is to the question (cosine similarity of the two meanings).
function Relevance({ score }: { score: number }) {
  const tr = useT();
  const level = score >= CLOSE ? 3 : score >= GOOD ? 2 : 1;
  const label = level === 3 ? tr('Close match') : level === 2 ? tr('Good match') : tr('Loose match');
  return (
    <span className="flex items-end gap-0.5" title={label} aria-label={label} role="img">
      {[1, 2, 3].map((n) => (
        <span key={n} className={cn('w-1 rounded-sm', n <= level ? 'bg-accent' : 'bg-ink-700')} style={{ height: 4 + n * 3 }} />
      ))}
    </span>
  );
}

function Snippet({ text, terms }: { text: string; terms: string[] }) {
  return (
    <span className="block whitespace-pre-line text-sm leading-relaxed text-ink-100">
      {markTerms(text, terms).map((p, i) =>
        p.mark ? (
          <mark key={i} className="rounded bg-accent/20 px-0.5 text-ink-100">
            {p.text}
          </mark>
        ) : (
          <span key={i}>{p.text}</span>
        ),
      )}
    </span>
  );
}

function TopicChips({ topics, onPick, label }: { topics: string[]; onPick: (t: string) => void; label: string }) {
  if (!topics.length) return null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-xs font-medium text-ink-500">{label}</span>
      {topics.map((x) => (
        <button key={x} type="button" onClick={() => onPick(x)} className="rounded-full border border-line bg-ink-900 px-3 py-1 text-xs text-ink-100 transition-colors duration-fast hover:border-accent/60 hover:text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
          {x}
        </button>
      ))}
    </div>
  );
}

export function SearchSessionsPage() {
  const tr = useT();
  const router = useRouter();
  const [q, setQ] = useState('');
  const [asked, setAsked] = useState<string | null>(null);
  const [results, setResults] = useState<SearchResult[] | null>(null);
  const [pending, setPending] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  const example = useRotatingExample(!q);

  // Your topics, recent sessions and how many sessions there are to search, from your progress.
  useEffect(() => {
    progressApi.me().then(setProgress, () => setProgress(null));
  }, []);

  // ?q= opens with a search, so a result list can be linked to.
  useEffect(() => {
    const first = new URLSearchParams(window.location.search).get('q');
    if (first) {
      setQ(first);
      void run(first);
    }
    // Only on the first render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function run(question: string) {
    const text = question.trim();
    if (text.length < 2) return;
    setBusy(true);
    setError(null);
    try {
      const r = await searchApi.query(text);
      setResults(r.results);
      setPending(r.pending);
      setAsked(text);
      window.history.replaceState(null, '', `/search?q=${encodeURIComponent(text)}`);
    } catch (e) {
      const err = e as ApiError;
      if (err.status === 401) router.replace('/login?next=/search');
      else if (err.code === 'search_not_configured') setError('Search is not set up on this server yet.');
      else setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }
  const ask = (x: string) => {
    setQ(x);
    void run(x);
  };

  const groups = useMemo(() => (results ? groupBySession(results) : []), [results]);
  const best = results?.length ? Math.max(...results.map((r) => r.score)) : 0;
  const terms = useMemo(() => (asked ? searchTerms(asked) : []), [asked]);
  const topics = progress ? progress.topics.slice().sort((a, b) => b.sessions - a.sessions).slice(0, 8).map((x) => x.topic) : [];
  const sessions = progress?.totals.sessions ?? null;
  const otherRole = progress?.person.role === 'mentor' ? 'student' : 'mentor';

  return (
    <PageShell>
      <div className="flex flex-col gap-6">
        <PageHeader eyebrow={tr('Learn')} title={tr('Search sessions')} description={tr('Ask in your own words. It looks through the recaps, what was said aloud (live captions) and the chat of your finished sessions.')} />
        <Card className="flex flex-col gap-4 p-4 sm:p-5">
          <form
            role="search"
            onSubmit={(e) => {
              e.preventDefault();
              void run(q);
            }}
            className="flex flex-col gap-2 sm:flex-row"
          >
            <label htmlFor="search-q" className="sr-only">
              {tr('Search your sessions')}
            </label>
            <span className="relative min-w-0 flex-1">
              <Search aria-hidden="true" className="pointer-events-none absolute left-3.5 top-1/2 size-[18px] -translate-y-1/2 text-ink-500" />
              <input
                id="search-q"
                type="search"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                maxLength={300}
                placeholder={`${tr('Ask about your sessions…')} ${tr('e.g. {0}', tr(example))}`}
                className="h-12 w-full rounded-xl border border-line bg-ink-950 pl-11 pr-3 text-[15px] text-ink-100 shadow-highlight outline-none transition-colors duration-fast placeholder:text-ink-500 hover:border-line-strong focus:border-accent focus:ring-2 focus:ring-accent/30"
              />
            </span>
            <Button type="submit" size="lg" className="h-12" disabled={busy || q.trim().length < 2} loading={busy}>
              {busy ? tr('Searching…') : tr('Search')}
            </Button>
          </form>
          {topics.length > 0 ? (
            <TopicChips topics={topics} onPick={ask} label={tr('Your topics:')} />
          ) : (
            <TopicChips topics={SEARCH_EXAMPLES.slice(0, 3).map((x) => tr(x))} onPick={ask} label={tr('Try:')} />
          )}
        </Card>

        <div role="status" aria-live="polite" className="text-sm text-ink-300">
          {busy && (sessions ? tr('Searching {0} sessions…', sessions) : tr('Searching your sessions…'))}
          {!busy && results && asked && tr('{0} results for “{1}”', results.length, asked)}
        </div>
        {!busy && pending > 0 && <p className="rounded-xl border border-line bg-ink-900 px-4 py-2.5 text-sm text-ink-300">{tr('{0} older sessions are still being added. Search again in a moment to include them.', pending)}</p>}

        {error ? (
          <ErrorState title={tr('Search didn’t work')} body={tr(error)} onRetry={asked || q.trim().length > 1 ? () => void run(asked ?? q) : undefined} />
        ) : busy ? (
          <ol className="flex flex-col gap-4" aria-hidden="true">
            {[0, 1, 2].map((i) => (
              <li key={i} className="card flex flex-col gap-3 p-5">
                <Skeleton className="h-5 w-1/3" />
                <Skeleton className="h-4 w-1/4" />
                <Skeleton className="h-14 w-full rounded-xl" />
              </li>
            ))}
          </ol>
        ) : results && results.length === 0 ? (
          <div className="flex flex-col gap-6">
            <EmptyState kind="search" title={tr('Nothing matched')} body={tr('Only finished sessions you were in are searched. Try other words, or one of your topics.')} />
            {topics.length > 0 && <TopicChips topics={topics} onPick={ask} label={tr('Your topics:')} />}
            {progress && progress.recent.length > 0 && (
              <section aria-labelledby="recent-sessions" className="flex flex-col gap-2">
                <h2 id="recent-sessions" className="text-xs font-semibold uppercase tracking-[0.12em] text-ink-500">
                  {tr('Recent sessions')}
                </h2>
                <ul className="grid gap-2 sm:grid-cols-2">
                  {progress.recent.slice(0, 4).map((s) => (
                    <li key={s.id}>
                      <Link href={`/session/${s.id}?view=replay`} className="card flex items-center justify-between gap-3 px-4 py-3 text-sm transition-colors duration-fast hover:border-line-strong">
                        <span className="min-w-0">
                          <span className="block truncate font-medium text-ink-100">{s.title}</span>
                          <span className="text-xs text-ink-500">
                            {formatWhen(s.at)}
                            {s.otherName && ` · ${tr('with {0}', s.otherName)}`}
                          </span>
                        </span>
                        <ArrowRight aria-hidden="true" className="size-4 shrink-0 text-ink-500" />
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>
        ) : results ? (
          <div className="flex flex-col gap-4">
          {best < WEAK && (
            <div className="flex flex-col gap-3 rounded-xl border border-amber-300/30 bg-amber-300/5 px-4 py-3">
              <p className="text-sm text-ink-100">{tr('Nothing matched closely. These are the nearest moments; try other words, or one of your topics.')}</p>
              {topics.length > 0 && <TopicChips topics={topics} onPick={ask} label={tr('Your topics:')} />}
            </div>
          )}
          <ol className="flex flex-col gap-4">
            {groups.map((g) => (
              <li key={g.sessionId} className="card flex flex-col gap-3 p-4 sm:p-5">
                <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                  <h2 className="text-base font-semibold tracking-heading text-ink-100">{g.title}</h2>
                  <span className="flex items-center gap-2 text-xs text-ink-300">
                    <Avatar name={g.withName} size={22} role={otherRole} />
                    <span>{tr('with {0}', g.withName)}</span>
                    {g.endedAt && (
                      <>
                        <span aria-hidden="true" className="text-ink-700">
                          ·
                        </span>
                        <span>{formatWhen(g.endedAt)}</span>
                      </>
                    )}
                  </span>
                </div>
                <ol className="flex flex-col gap-2">
                  {g.hits.map((r, i) => {
                    const K = KIND[r.kind];
                    return (
                      <li key={`${r.kind}-${r.atMs}-${i}`} className="flex flex-col gap-2 rounded-xl border border-line bg-ink-950/50 p-3 sm:flex-row sm:items-start sm:gap-4">
                        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                          <span className="flex items-center gap-2 text-xs text-ink-300">
                            <K.icon aria-hidden="true" className="size-3.5 text-accent" />
                            <span className="font-medium">{tr(K.label)}</span>
                            {r.kind !== 'recap' && <span className="tabular-nums text-ink-500">{tr('at {0}', formatClock(r.atMs))}</span>}
                            <Relevance score={r.score} />
                          </span>
                          <Snippet text={r.snippet} terms={terms} />
                        </div>
                        <Button asChild variant="secondary" size="sm" className="shrink-0 self-start">
                          <Link href={linkFor(r)}>
                            {r.kind === 'recap' ? tr('Open the recap') : tr('Jump to {0}', formatClock(r.atMs))}
                            <ArrowRight aria-hidden="true" />
                          </Link>
                        </Button>
                      </li>
                    );
                  })}
                </ol>
              </li>
            ))}
          </ol>
          </div>
        ) : (
          <EmptyState kind="search" title={tr('Ask about anything you covered')} body={tr('Recaps, what was said aloud and the chat of every finished session are searched by meaning, so your own words work.')} />
        )}
      </div>
    </PageShell>
  );
}
