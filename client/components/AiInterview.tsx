'use client';

import { ArrowRight, Bot, CheckCircle2, ChevronRight, Clock, FlaskConical, Lightbulb, Play, RotateCcw, Square } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { aiInterviewApi, type AiInterview, type AiInterviewLanguage, type AiInterviewList, type Difficulty, type LibraryProblem } from '@/lib/api';
import { normalizeOutput } from '@/lib/codeTools';
import { formatClock, formatWhen } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { Markdown } from '@/lib/markdown';
import { runQuietly, warmUpPython } from '@/lib/run';
import { AiOrb } from './AiOrb';
import { FormError } from './AuthShell';
import { DifficultyTag, InterviewClock, ScoreSummary } from './Interview';
import { errorText, PageShell } from './Progress';
import { TestIO } from './TestIO';
import { Button, cn } from './ui/Button';
import { Badge, Card, Skeleton } from './ui/Data';
import { Field, Select, Textarea } from './ui/Field';
import { Modal, ModalClose, ModalContent } from './ui/Overlay';
import { EmptyState, ErrorState, PageHeader } from './ui/States';

// Step 9R, redesigned in phase 5: practice interviews with an AI interviewer, for when no mentor
// is free.
//   /practice           start one (language, topic, difficulty), today's limit, your attempts
//   /practice/<id>      the interview (question, hints, code, run, explain, hand in), then the
//                       report on the same rubric, radar and clock as a mentor's mock interview
//   /practice/library   when the AI is not available: problems from your sessions and a built-in
//                       set, each with tests that run in this browser (no AI score)

const HomeworkEditor = dynamic(() => import('./HomeworkEditor'), { ssr: false, loading: () => <Skeleton className="h-full w-full rounded-none" /> });

const LANGUAGES: { id: AiInterviewLanguage; label: string }[] = [
  { id: 'python', label: 'Python' },
  { id: 'javascript', label: 'JavaScript' },
];
const DIFFICULTIES: { id: Difficulty; label: string; minutes: number }[] = [
  { id: 'easy', label: 'Easy', minutes: 20 },
  { id: 'medium', label: 'Medium', minutes: 30 },
  { id: 'hard', label: 'Hard', minutes: 45 },
];
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const langName = (l: AiInterviewLanguage) => (l === 'python' ? 'Python' : 'JavaScript');

// The AI cannot answer (no key, the free quota, Gemini down): offer the problems with tests.
const AI_DOWN = new Set(['ai_not_configured', 'ai_unavailable', 'ai_rate_limited', 'ai_timeout', 'ai_model_unavailable', 'ai_key_invalid', 'ai_failed', 'ai_blocked', 'ai_bad_answer', 'practice_not_configured']);
const isAiDown = (e: unknown) => AI_DOWN.has((e as { code?: string })?.code ?? '');

// A segmented choice: real radio buttons, drawn as pills.
function Segmented<T extends string>({ legend, name, value, options, onChange }: { legend: string; name: string; value: T; options: { id: T; label: React.ReactNode }[]; onChange: (v: T) => void }) {
  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend className="mb-1.5 text-[13px] font-medium text-ink-100">{legend}</legend>
      <div className="flex flex-wrap gap-2">
        {options.map((o) => (
          <label
            key={o.id}
            className={cn(
              'flex min-h-10 cursor-pointer items-center gap-1.5 rounded-xl border px-3.5 text-sm transition-colors duration-fast has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent',
              value === o.id ? 'border-accent bg-accent/10 text-ink-100' : 'border-line-strong text-ink-300 hover:border-ink-500 hover:text-ink-100',
            )}
          >
            <input type="radio" name={name} value={o.id} checked={value === o.id} onChange={() => onChange(o.id)} className="sr-only" />
            {o.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

// "Resets today at 5:30 am" / "Resets tomorrow at 5:30 am", in the person's own time.
function useResetText() {
  const tr = useT();
  return (iso: string) => {
    const d = new Date(iso);
    const time = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
    return d.toDateString() === new Date().toDateString() ? tr('Resets today at {0}', time) : tr('Resets tomorrow at {0}', time);
  };
}

// While the AI writes: the orb breathes and the words say what is going on.
function Thinking({ title, body, className }: { title: string; body: string; className?: string }) {
  return (
    <Card className={cn('flex flex-col items-center gap-4 px-6 py-12 text-center', className)}>
      <AiOrb thinking size={88} />
      <div role="status" className="flex max-w-sm flex-col gap-1">
        <p className="text-lg font-semibold tracking-heading text-ink-100">{title}</p>
        <p className="text-sm text-ink-300">{body}</p>
      </div>
    </Card>
  );
}

// ── /practice: start one, today's limit, your attempts ──

export function AiInterviewListPage() {
  const tr = useT();
  const router = useRouter();
  const resetText = useResetText();
  const [data, setData] = useState<AiInterviewList | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [language, setLanguage] = useState<AiInterviewLanguage>('python');
  const [difficulty, setDifficulty] = useState<Difficulty>('easy');
  const [topic, setTopic] = useState('any');
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<{ text: string; aiDown: boolean } | null>(null);

  const load = useCallback(() => {
    setLoadError(null);
    aiInterviewApi.list().then(setData, (e) => setLoadError(errorText(e)));
  }, []);
  useEffect(load, [load]);

  async function start(e: React.FormEvent) {
    e.preventDefault();
    setStarting(true);
    setError(null);
    try {
      const p = await aiInterviewApi.start({ language, difficulty, topic });
      router.push(`/practice/${p.id}`);
    } catch (err) {
      setError({ text: errorText(err), aiDown: isAiDown(err) });
      setStarting(false);
      load();
    }
  }

  const used = data ? data.perDay - data.left : 0;
  return (
    <PageShell>
      <PageHeader eyebrow={tr('AI interview')} title={tr('Practice interview')} description={tr('No mentor free? The AI interviewer writes a fresh question, gives hints when you ask, and scores your answer on the same rubric mentors use.')} />

      {loadError ? (
        <ErrorState title={tr('Practice interviews did not load.')} body={tr(loadError)} onRetry={load} />
      ) : (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          {starting ? (
            <Thinking title={tr('Writing your question…')} body={tr('The AI interviewer is choosing a {0} problem. This takes up to half a minute.', tr(DIFFICULTIES.find((d) => d.id === difficulty)!.label).toLowerCase())} />
          ) : data && !data.aiReady ? (
            <AiUnavailable />
          ) : (
            <Card className="flex flex-col gap-5 p-5 sm:p-6" aria-labelledby="start-h">
              <div className="flex items-center gap-4">
                <AiOrb size={52} />
                <div>
                  <h2 id="start-h" className="text-lg font-semibold tracking-heading text-ink-100">
                    {tr('Start a practice interview')}
                  </h2>
                  <p className="text-sm text-ink-300">{tr('Pick a language, a topic and how hard. The clock starts when the question appears.')}</p>
                </div>
              </div>
              <form onSubmit={start} className="flex flex-col gap-5">
                <div className="grid gap-5 sm:grid-cols-2">
                  <Segmented legend={tr('Language')} name="language" value={language} onChange={setLanguage} options={LANGUAGES.map((l) => ({ id: l.id, label: l.label }))} />
                  <Field label={tr('Topic')}>
                    <Select value={topic} onChange={(e) => setTopic(e.target.value)} disabled={!data}>
                      <option value="any">{tr('Surprise me')}</option>
                      {(data?.topics ?? []).map((t) => (
                        <option key={t} value={t}>
                          {tr(cap(t))}
                        </option>
                      ))}
                    </Select>
                  </Field>
                </div>
                <fieldset>
                  <legend className="mb-1.5 text-[13px] font-medium text-ink-100">{tr('Difficulty')}</legend>
                  <div className="grid grid-cols-3 gap-2">
                    {DIFFICULTIES.map((d) => (
                      <label
                        key={d.id}
                        className={cn(
                          'flex cursor-pointer flex-col gap-0.5 rounded-xl border px-3 py-2.5 transition-colors duration-fast has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent',
                          difficulty === d.id ? 'border-accent bg-accent/10' : 'border-line-strong hover:border-ink-500',
                        )}
                      >
                        <input type="radio" name="difficulty" value={d.id} checked={difficulty === d.id} onChange={() => setDifficulty(d.id)} className="sr-only" />
                        <span className="text-sm font-medium text-ink-100">{tr(d.label)}</span>
                        <span className="flex items-center gap-1 text-xs text-ink-500">
                          <Clock aria-hidden="true" className="size-3" />
                          {tr('{0} min', d.minutes)}
                        </span>
                      </label>
                    ))}
                  </div>
                </fieldset>
                {error && (
                  <div className="flex flex-col gap-2">
                    <FormError message={tr(error.text)} />
                    {error.aiDown && (
                      <Button asChild variant="secondary" size="sm" className="self-start">
                        <Link href="/practice/library">
                          <FlaskConical aria-hidden="true" />
                          {tr('Practise with tests instead')}
                        </Link>
                      </Button>
                    )}
                  </div>
                )}
                <div className="flex flex-wrap items-center gap-3">
                  <Button type="submit" size="lg" disabled={!data || data.left === 0}>
                    {tr('Start the interview')}
                    <ArrowRight aria-hidden="true" />
                  </Button>
                  {data?.left === 0 && <span className="text-sm text-ink-300">{tr('None left today. {0}.', resetText(data.resetsAt))}</span>}
                </div>
                <p className="text-xs text-ink-500">{tr('The question, your code and your explanation are sent to Google Gemini (free tier), which may use them to improve its products.')}</p>
              </form>
            </Card>
          )}

          <div className="fill-col flex flex-col gap-4">
            {/* Today's limit, told plainly. */}
            <Card className="flex flex-col gap-3 p-5" aria-labelledby="limit-h">
              <h2 id="limit-h" className="text-xs font-medium uppercase tracking-[0.12em] text-ink-500">
                {tr('Today')}
              </h2>
              {data ? (
                <>
                  <p className="text-sm text-ink-100">
                    <span className="text-2xl font-semibold tabular-nums">{data.left}</span> {tr('of {0} practice interviews left today', data.perDay)}
                  </p>
                  <div aria-hidden="true" className="flex gap-1">
                    {Array.from({ length: data.perDay }, (_, i) => (
                      <span key={i} className={cn('h-1.5 flex-1 rounded-full', i < used ? 'bg-ink-700' : 'bg-accent')} />
                    ))}
                  </div>
                  <p className="text-xs text-ink-500">{resetText(data.resetsAt)}. {tr('The AI runs on a free daily quota, so each person gets a few a day.')}</p>
                </>
              ) : (
                <div className="flex flex-col gap-2" aria-hidden="true">
                  <Skeleton className="h-7 w-40" />
                  <Skeleton className="h-1.5 w-full" />
                </div>
              )}
            </Card>
            <Card interactive className="p-0">
              <Link href="/practice/library" className="flex h-full items-center gap-3 rounded-2xl p-5">
                <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-xl border border-line bg-ink-900 text-ink-300">
                  <FlaskConical className="size-5" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium text-ink-100">{tr('Practise with tests')}</span>
                  <span className="block text-xs text-ink-500">{tr('No AI needed: problems from your sessions and a few classics, checked by tests in your browser.')}</span>
                </span>
                <ChevronRight aria-hidden="true" className="size-4 text-ink-500" />
              </Link>
            </Card>
          </div>
        </div>
      )}

      {!loadError && <PastInterviews data={data} />}
    </PageShell>
  );
}

function AiUnavailable() {
  const tr = useT();
  return (
    <Card className="flex flex-col items-start gap-4 p-6">
      <AiOrb size={52} className="opacity-60 grayscale" />
      <div>
        <h2 className="text-lg font-semibold tracking-heading text-ink-100">{tr('The AI interviewer is not available right now')}</h2>
        <p className="mt-1 text-sm text-ink-300">{tr('You can still practise: pick a problem from your sessions or a classic one, and check your answer against its tests.')}</p>
      </div>
      <Button asChild>
        <Link href="/practice/library">
          <FlaskConical aria-hidden="true" />
          {tr('Practise with tests')}
        </Link>
      </Button>
    </Card>
  );
}

function PastInterviews({ data }: { data: AiInterviewList | null }) {
  const tr = useT();
  return (
    <section aria-labelledby="past-h" className="flex flex-col gap-3">
      <h2 id="past-h" className="text-lg font-semibold tracking-heading text-ink-100">
        {tr('Your practice interviews')}
      </h2>
      {!data ? (
        <Card className="flex flex-col gap-3 p-4" aria-hidden="true">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-12 w-full" />
          ))}
        </Card>
      ) : data.practices.length === 0 ? (
        <EmptyState kind="code" title={tr('No practice interviews yet')} body={tr('Your attempts and their scores show up here.')} />
      ) : (
        <Card className="flex-1 p-1.5">
          <ul className="flex flex-col">
            {data.practices.map((p) => (
              <li key={p.id}>
                <Link href={`/practice/${p.id}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl px-3.5 py-3 transition-colors duration-fast hover:bg-ink-800/60">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium text-ink-100">{p.title}</span>
                    <span className="block text-xs text-ink-500">
                      {tr(cap(p.topic))} · {langName(p.language)} · {formatWhen(p.createdAt)}
                    </span>
                  </span>
                  <DifficultyTag difficulty={p.difficulty} />
                  {p.submittedAt ? (
                    <Badge tone="accent">{p.average !== null ? tr('{0} / 5', p.average.toFixed(1)) : tr('Scored')}</Badge>
                  ) : (
                    <Badge tone="warning">{tr('Not handed in')}</Badge>
                  )}
                  <ChevronRight aria-hidden="true" className="size-4 text-ink-500" />
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </section>
  );
}

// ── /practice/<id>: the interview, then the report ──

export function AiInterviewPage({ id }: { id: string }) {
  const tr = useT();
  const [p, setP] = useState<AiInterview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    setError(null);
    aiInterviewApi.get(id).then(setP, (e) => setError(errorText(e)));
  }, [id]);
  useEffect(load, [load]);
  return (
    <PageShell back="/practice" backLabel="Practice interviews">
      {!p && error && <ErrorState title={tr('This practice interview did not load.')} body={tr(error)} onRetry={load} />}
      {!p && !error && (
        <div className="flex flex-col gap-4" role="status" aria-label={tr('Loading…')}>
          <Skeleton className="h-8 w-2/3" />
          <div className="grid gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
            <Skeleton className="h-72 w-full" />
            <Skeleton className="h-72 w-full" />
          </div>
        </div>
      )}
      {p && (p.submittedAt ? <Report p={p} /> : <Work p={p} onScored={setP} />)}
    </PageShell>
  );
}

function Header({ p, right }: { p: AiInterview; right?: React.ReactNode }) {
  const tr = useT();
  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="flex min-w-0 flex-col gap-2">
        <Badge tone="accent" icon={Bot} className="self-start">
          {tr('AI interview')}
        </Badge>
        <h1 className="text-2xl font-semibold tracking-heading text-ink-100 sm:text-3xl">{p.title}</h1>
        <div className="flex flex-wrap items-center gap-2 text-xs text-ink-300">
          <DifficultyTag difficulty={p.difficulty} />
          <span>
            {tr(cap(p.topic))} · {langName(p.language)} · {tr('{0} min', p.minutes)}
          </span>
        </div>
      </div>
      {right}
    </div>
  );
}

function hintsLeftText(tr: ReturnType<typeof useT>, n: number) {
  return n === 0 ? tr('No hints left') : n === 1 ? tr('1 hint left') : tr('{0} hints left', n);
}

function Work({ p: first, onScored }: { p: AiInterview; onScored: (p: AiInterview) => void }) {
  const tr = useT();
  const reduce = useReducedMotion();
  const [p, setP] = useState(first);
  const [code, setCode] = useState(first.code);
  const [explanation, setExplanation] = useState(first.explanation);
  const [output, setOutput] = useState<string | null>(first.runOutput || null);
  const [running, setRunning] = useState(false);
  const [busy, setBusy] = useState<'hint' | 'submit' | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const [error, setError] = useState<{ text: string; aiDown: boolean } | null>(null);
  const stopRun = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (p.language === 'python') warmUpPython();
  }, [p.language]);

  // The draft is saved a moment after you stop typing.
  useEffect(() => {
    if (code === first.code && explanation === first.explanation) return;
    const t = setTimeout(() => {
      aiInterviewApi.saveDraft(p.id, { code, explanation }).then(
        () => setSaved('Saved'),
        () => setSaved('Not saved: check the connection'),
      );
    }, 1500);
    return () => clearTimeout(t);
  }, [code, explanation, p.id, first.code, first.explanation]);

  async function run() {
    setRunning(true);
    setOutput(null);
    const h = runQuietly(p.language, code, '');
    stopRun.current = h.stop;
    const r = await h.done;
    stopRun.current = null;
    setRunning(false);
    const text = [r.out, r.err].filter(Boolean).join('\n') || tr('(nothing printed)');
    setOutput(r.status === 'timeout' ? `${text}\n${tr('Stopped: it ran too long.')}` : text);
  }

  async function hint() {
    setBusy('hint');
    setError(null);
    try {
      setP(await aiInterviewApi.hint(p.id));
    } catch (e) {
      setError({ text: errorText(e), aiDown: isAiDown(e) });
    } finally {
      setBusy(null);
    }
  }

  async function submit() {
    setConfirm(false);
    setBusy('submit');
    setError(null);
    try {
      onScored(await aiInterviewApi.submit(p.id, { code, explanation, runOutput: (output ?? '').slice(0, 4000) }));
    } catch (e) {
      setError({ text: errorText(e), aiDown: isAiDown(e) });
      setBusy(null);
    }
  }

  const left = 3 - p.hintsUsed;
  return (
    <div className="flex flex-col gap-5">
      <Header p={p} right={<InterviewClock start={p.createdAt} minutes={p.minutes} />} />

      <div className="grid gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <div className="flex flex-col gap-4 xl:sticky xl:top-20">
          {/* The question. */}
          <Card className="p-5" aria-labelledby="q-h">
            <h2 id="q-h" className="mb-2 text-xs font-medium uppercase tracking-[0.12em] text-ink-500">
              {tr('The question')}
            </h2>
            <div className="text-sm leading-relaxed text-ink-100">
              <Markdown text={p.prompt} />
            </div>
          </Card>

          {/* Hints, one at a time; each costs a little. */}
          <Card className="flex flex-col gap-3 p-5" aria-labelledby="hints-h">
            <div className="flex items-center gap-3">
              <AiOrb size={36} thinking={busy === 'hint'} />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 id="hints-h" className="text-base font-semibold text-ink-100">
                    {tr('Hints')}
                  </h2>
                  <Badge tone={left === 0 ? 'neutral' : 'accent'}>{hintsLeftText(tr, left)}</Badge>
                </div>
                <p className="text-xs text-ink-500">{tr('Each hint lowers your problem-solving score a little.')}</p>
              </div>
            </div>
            {p.hints.length > 0 && (
              <ol className="flex flex-col gap-2">
                <AnimatePresence initial={false}>
                  {p.hints.map((h, i) => (
                    <motion.li key={i} initial={reduce ? false : { opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25 }} className="flex gap-2.5 rounded-xl border border-line bg-ink-950/40 px-3 py-2.5 text-sm text-ink-100">
                      <span aria-hidden="true" className="grid size-5 shrink-0 place-items-center rounded-full border border-accent/40 text-[11px] font-semibold text-accent">
                        {i + 1}
                      </span>
                      <span className="min-w-0">{h}</span>
                    </motion.li>
                  ))}
                </AnimatePresence>
              </ol>
            )}
            {busy === 'hint' && (
              <p role="status" className="text-xs text-ink-300">
                {tr('The AI interviewer is writing a hint…')}
              </p>
            )}
            {left > 0 && (
              <Button variant="secondary" size="sm" className="self-start" loading={busy === 'hint'} disabled={busy !== null} onClick={() => void hint()}>
                <Lightbulb aria-hidden="true" />
                {p.hintsUsed === 0 ? tr('Show a hint') : tr('Show the next hint')}
              </Button>
            )}
          </Card>
        </div>

        <div className="flex flex-col gap-4">
          {/* The code. */}
          <Card className="overflow-hidden p-0" aria-labelledby="code-h">
            <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2.5">
              <h2 id="code-h" className="text-sm font-medium text-ink-100">
                {tr('Your code')}
              </h2>
              <span className="text-xs text-ink-500">{langName(p.language)}</span>
              <span role="status" className="ml-auto text-xs text-ink-500">
                {saved && tr(saved)}
              </span>
              {running ? (
                <Button variant="secondary" size="sm" onClick={() => stopRun.current?.()}>
                  <Square aria-hidden="true" />
                  {tr('Stop')}
                </Button>
              ) : (
                <Button variant="secondary" size="sm" onClick={() => void run()}>
                  <Play aria-hidden="true" />
                  {tr('Run')}
                </Button>
              )}
            </div>
            <div className="h-[380px]">
              <HomeworkEditor path={`practice-${p.id}`} value={code} language={p.language} readOnly={false} onChange={setCode} />
            </div>
            {(output !== null || running) && (
              <pre tabIndex={0} aria-label={tr('Output')} className="max-h-48 overflow-auto border-t border-line bg-ink-950 p-3 font-mono text-xs text-ink-100">
                {running ? tr('Running…') : output}
              </pre>
            )}
          </Card>

          <Card className="flex flex-col gap-4 p-5">
            <Field label={tr('Explain your approach')} hint={tr('As you would say it aloud: the idea, why it works, its time and space.')}>
              <Textarea value={explanation} onChange={(e) => setExplanation(e.target.value)} maxLength={4000} rows={5} />
            </Field>
            {error && (
              <div className="flex flex-col gap-2">
                <FormError message={tr(error.text)} />
                {error.aiDown && <p className="text-xs text-ink-300">{tr('The question and your work are saved. Try again in a minute, or keep working until the AI is back.')}</p>}
              </div>
            )}
            <div className="flex flex-wrap items-center gap-3">
              <Modal open={confirm} onOpenChange={setConfirm}>
                <Button size="lg" disabled={busy !== null || !code.trim()} onClick={() => setConfirm(true)}>
                  <CheckCircle2 aria-hidden="true" />
                  {tr('Hand in for scoring')}
                </Button>
                <ModalContent title={tr('Hand it in for scoring?')} description={tr('You cannot change it afterwards. The AI interviewer scores your code, its output and your explanation.')}>
                  <div className="flex flex-wrap justify-end gap-2">
                    <ModalClose asChild>
                      <Button variant="ghost">{tr('Keep working')}</Button>
                    </ModalClose>
                    <Button onClick={() => void submit()}>{tr('Hand it in')}</Button>
                  </div>
                </ModalContent>
              </Modal>
              <span className="text-xs text-ink-500">{tr('Scored on problem solving, communication, code quality and edge cases.')}</span>
            </div>
          </Card>
        </div>
      </div>

      {/* Scoring: the orb over the page, the work kept underneath in case it fails. */}
      {busy === 'submit' && (
        <div className="fixed inset-0 z-overlay grid place-items-center bg-ink-950/70 p-4 backdrop-blur-sm">
          <Thinking className="w-full max-w-md" title={tr('The AI interviewer is scoring it…')} body={tr('It reads your code, what it printed and your explanation. This takes up to half a minute.')} />
        </div>
      )}
    </div>
  );
}

function Report({ p }: { p: AiInterview }) {
  const tr = useT();
  const took = p.submittedAt ? formatClock(Date.parse(p.submittedAt) - Date.parse(p.createdAt)) : '';
  return (
    <div className="flex flex-col gap-5">
      <Header p={p} right={<InterviewClock start={p.createdAt} minutes={p.minutes} end={p.submittedAt} />} />
      <p className="text-sm text-ink-300">{tr('Took {0} of {1}', took, formatClock(p.minutes * 60_000))} · {p.hintsUsed === 0 ? tr('no hints') : p.hintsUsed === 1 ? tr('1 hint used') : tr('{0} hints used', p.hintsUsed)}</p>

      <Card className="flex flex-col gap-4 p-5 sm:p-6" aria-labelledby="report-h">
        <h2 id="report-h" className="text-lg font-semibold tracking-heading text-ink-100">
          {tr('Your report')}
        </h2>
        <ScoreSummary scores={p.scores ?? {}} recommendation={p.recommendation} feedback={p.feedback} />
        <p className="text-xs text-ink-500">{tr('Scored by the AI interviewer (Google Gemini), on the rubric mentors use. AI can get things wrong; a mentor’s mock interview is the real test.')}</p>
      </Card>

      {p.notes && (
        <Card className="p-5" aria-labelledby="notes-h">
          <h2 id="notes-h" className="mb-2 text-xs font-medium uppercase tracking-[0.12em] text-ink-500">
            {tr('What a strong answer looks like')}
          </h2>
          <div className="text-sm leading-relaxed text-ink-100">
            <Markdown text={p.notes} />
          </div>
        </Card>
      )}

      <details className="group rounded-2xl border border-line bg-ink-900/40 p-5 text-sm">
        <summary className="cursor-pointer font-medium text-ink-100">{tr('The question, your code and your explanation')}</summary>
        <div className="mt-3 flex flex-col gap-3">
          <Markdown text={p.prompt} />
          <pre className="max-h-96 overflow-auto rounded-xl border border-line bg-ink-950 p-3 font-mono text-xs text-ink-100">{p.code}</pre>
          {p.explanation && <p className="whitespace-pre-wrap text-ink-300">{p.explanation}</p>}
          {p.hints.length > 0 && (
            <ol className="list-decimal pl-5 text-ink-300">
              {p.hints.map((h, i) => (
                <li key={i}>{h}</li>
              ))}
            </ol>
          )}
        </div>
      </details>

      <div className="flex flex-wrap gap-2">
        <Button asChild>
          <Link href="/practice">
            <RotateCcw aria-hidden="true" />
            {tr('Practise again')}
          </Link>
        </Button>
        <Button asChild variant="secondary">
          <Link href="/practice/library">
            <FlaskConical aria-hidden="true" />
            {tr('Practise with tests')}
          </Link>
        </Button>
      </div>
    </div>
  );
}

// ── /practice/library: problems with tests, no AI ──

const STARTER: Record<AiInterviewLanguage, string> = {
  python: '# Each input() reads the next line of the input.\nfirst = input()\n\n# print(...) your answer\n',
  javascript: '// Each readline() reads the next line of the input.\nconst first = readline();\n\n// console.log(...) your answer\n',
};
type TestState = { state: 'pass' | 'fail'; actual: string }[];
const draftKey = (id: string, l: AiInterviewLanguage) => `cd_practice_${l}_${id}`;

export function PracticeLibraryPage() {
  const tr = useT();
  const [problems, setProblems] = useState<LibraryProblem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pick, setPick] = useState<string | null>(null);
  const solverRef = useRef<HTMLDivElement>(null);

  const load = useCallback(() => {
    setError(null);
    aiInterviewApi.library().then(
      (r) => {
        setProblems(r.problems);
        setPick((cur) => cur ?? r.problems[0]?.id ?? null);
      },
      (e) => setError(errorText(e)),
    );
  }, []);
  useEffect(load, [load]);

  function choose(id: string) {
    setPick(id);
    // On phones the problem opens below the list: bring it into view.
    if (window.matchMedia('(max-width: 1023px)').matches) {
      requestAnimationFrame(() => {
        solverRef.current?.scrollIntoView({ block: 'start' });
      });
    }
  }

  const mine = problems?.filter((p) => p.from) ?? [];
  const classics = problems?.filter((p) => !p.from) ?? [];
  const current = problems?.find((p) => p.id === pick) ?? null;
  return (
    <PageShell back="/practice" backLabel="Practice interviews">
      <PageHeader eyebrow={tr('Practice')} title={tr('Practise with tests')} description={tr('No AI needed. Problems from your sessions and a set of classics, each with tests that run in your browser. Your answer is kept on this device.')} />
      {error ? (
        <ErrorState title={tr('The problems did not load.')} body={tr(error)} onRetry={load} />
      ) : !problems ? (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]" role="status" aria-label={tr('Loading…')}>
          <Skeleton className="h-96 w-full" />
          <Skeleton className="h-96 w-full" />
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
          <nav aria-label={tr('Problems')} className="fill-col flex flex-col gap-4">
            {[
              { title: tr('From your sessions'), list: mine, empty: tr('Problems written after your sessions show up here.') },
              { title: tr('Classic problems'), list: classics, empty: '' },
            ].map((g) => (
              <Card key={g.title} className="p-1.5">
                <h2 className="px-3 pb-1 pt-2 text-xs font-medium uppercase tracking-[0.12em] text-ink-500">{g.title}</h2>
                {g.list.length === 0 ? (
                  <p className="px-3 pb-3 text-xs text-ink-500">{g.empty}</p>
                ) : (
                  <ul>
                    {g.list.map((p) => (
                      <li key={p.id}>
                        <button
                          type="button"
                          onClick={() => choose(p.id)}
                          aria-current={p.id === pick ? 'true' : undefined}
                          className={cn('flex w-full items-center gap-2 rounded-xl px-3 py-2.5 text-left transition-colors duration-fast', p.id === pick ? 'bg-accent/10' : 'hover:bg-ink-800/60')}
                        >
                          <span className="min-w-0 flex-1">
                            <span className={cn('block truncate text-sm', p.id === pick ? 'font-medium text-ink-100' : 'text-ink-100')}>{p.title}</span>
                            <span className="block truncate text-xs text-ink-500">{p.from ? p.from.sessionTitle : tr(cap(p.topic))}</span>
                          </span>
                          <DifficultyTag difficulty={p.difficulty} />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
            ))}
          </nav>
          <div ref={solverRef} className="scroll-mt-20">
            {current ? <Solver key={current.id} problem={current} /> : <EmptyState kind="code" title={tr('Pick a problem')} body={tr('Choose one from the list to start.')} />}
          </div>
        </div>
      )}
    </PageShell>
  );
}

function Solver({ problem: x }: { problem: LibraryProblem }) {
  const tr = useT();
  const [language, setLanguage] = useState<AiInterviewLanguage>('python');
  const [code, setCode] = useState<string | null>(null);
  const [results, setResults] = useState<TestState | null>(null);
  const [running, setRunning] = useState<{ done: number } | null>(null);
  const stopRef = useRef<(() => void) | null>(null);
  const stopped = useRef(false);

  // Your answer for this problem and language, kept on this device.
  useEffect(() => {
    setCode(localStorage.getItem(draftKey(x.id, language)) ?? STARTER[language]);
    setResults(null);
    if (language === 'python') warmUpPython();
  }, [x.id, language]);
  useEffect(() => {
    if (code === null) return;
    const t = setTimeout(() => {
      try {
        if (code === STARTER[language]) localStorage.removeItem(draftKey(x.id, language));
        else localStorage.setItem(draftKey(x.id, language), code);
      } catch {
        // Storage full or blocked: the answer stays in the editor.
      }
    }, 600);
    return () => clearTimeout(t);
  }, [code, x.id, language]);

  async function runTests() {
    if (code === null) return;
    stopped.current = false;
    setResults(null);
    setRunning({ done: 0 });
    const out: TestState = [];
    for (const t of x.examples) {
      const h = runQuietly(language, code, t.input);
      stopRef.current = () => {
        stopped.current = true;
        h.stop();
      };
      const r = await h.done;
      if (stopped.current) break;
      const printed = r.status === 'ok' ? r.out : [r.out, r.err, r.status === 'timeout' ? tr('Stopped: it ran too long.') : ''].filter(Boolean).join('\n');
      out.push({ state: r.status === 'ok' && normalizeOutput(r.out) === normalizeOutput(t.output) ? 'pass' : 'fail', actual: printed });
      setRunning({ done: out.length });
    }
    stopRef.current = null;
    setRunning(null);
    if (!stopped.current) setResults(out);
  }

  const passed = results?.filter((r) => r.state === 'pass').length ?? 0;
  return (
    <div className="flex flex-col gap-4">
      <Card className="flex flex-col gap-3 p-5" aria-labelledby="lib-h">
        <div className="flex flex-col gap-1.5">
          <h2 id="lib-h" className="text-xl font-semibold tracking-heading text-ink-100">
            {x.title}
          </h2>
          <div className="flex flex-wrap items-center gap-2 text-xs text-ink-300">
            <DifficultyTag difficulty={x.difficulty} />
            {x.topic && <span>{tr(cap(x.topic))}</span>}
            {x.from && (
              <Link href={`/session/${x.from.sessionId}`} className="text-accent underline-offset-4 hover:underline">
                {tr('From “{0}”', x.from.sessionTitle)}
              </Link>
            )}
          </div>
        </div>
        <p className="whitespace-pre-wrap text-sm leading-relaxed text-ink-100">{x.statement}</p>
        {x.hint && (
          <details className="text-sm">
            <summary className="cursor-pointer text-ink-300 hover:text-ink-100">{tr('Hint')}</summary>
            <p className="mt-1.5 text-ink-300">{x.hint}</p>
          </details>
        )}
      </Card>

      <Card className="overflow-hidden p-0" aria-labelledby="lib-code-h">
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2.5">
          <h3 id="lib-code-h" className="text-sm font-medium text-ink-100">
            {tr('Your code')}
          </h3>
          <div role="radiogroup" aria-label={tr('Language')} className="flex gap-1">
            {LANGUAGES.map((l) => (
              <button
                key={l.id}
                type="button"
                role="radio"
                aria-checked={language === l.id}
                onClick={() => setLanguage(l.id)}
                className={cn('min-h-8 rounded-lg px-2.5 text-xs transition-colors duration-fast', language === l.id ? 'bg-accent/15 font-medium text-ink-100' : 'text-ink-300 hover:text-ink-100')}
              >
                {l.label}
              </button>
            ))}
          </div>
          <span className="ml-auto" />
          {running ? (
            <Button variant="secondary" size="sm" onClick={() => stopRef.current?.()}>
              <Square aria-hidden="true" />
              {tr('Stop')}
            </Button>
          ) : (
            <Button size="sm" onClick={() => void runTests()} disabled={code === null}>
              <Play aria-hidden="true" />
              {tr('Run the tests')}
            </Button>
          )}
        </div>
        <div className="h-[340px]">{code !== null && <HomeworkEditor path={`library-${x.id}-${language}`} value={code} language={language} readOnly={false} onChange={setCode} />}</div>
      </Card>

      <section aria-labelledby="lib-tests-h" className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h3 id="lib-tests-h" className="text-sm font-medium text-ink-100">
            {tr('Tests')}
          </h3>
          <p role="status" className="text-sm">
            {running ? (
              <span className="text-ink-300">{tr('Running test {0} of {1}…', Math.min(running.done + 1, x.examples.length), x.examples.length)}</span>
            ) : results ? (
              <span className={passed === x.examples.length ? 'text-success' : 'text-ink-300'}>{passed === x.examples.length ? tr('All {0} tests pass.', x.examples.length) : tr('{0} of {1} tests pass.', passed, x.examples.length)}</span>
            ) : null}
          </p>
        </div>
        {x.examples.map((t, i) => (
          <TestIO key={i} name={tr('Test {0}', i + 1)} input={t.input} expected={t.output} actual={results?.[i]?.actual} state={results?.[i]?.state} />
        ))}
      </section>
    </div>
  );
}
