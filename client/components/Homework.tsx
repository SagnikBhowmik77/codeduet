'use client';

import {
  AlertTriangle,
  CheckCircle2,
  Circle,
  ClipboardCheck,
  Code2,
  GitCompare,
  Hourglass,
  Loader2,
  Lock,
  MessageSquare,
  Play,
  Plus,
  Send,
  Trash2,
  X,
  XCircle,
  type LucideIcon,
} from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  api,
  homeworkApi,
  progressApi,
  type ApiError,
  type AppNotification,
  type Homework,
  type HomeworkStatus,
  type HomeworkSubmission,
  type HomeworkSummary,
  type HomeworkTestDraft,
  type Language,
  type Me,
  type RunOutput,
  type StudentSummary,
} from '@/lib/api';
import { normalizeOutput } from '@/lib/codeTools';
import { formatWhen, languageLabel } from '@/lib/format';
import { Markdown } from '@/lib/markdown';
import { runQuietly, warmUpPython } from '@/lib/run';
import { useSocketEvent } from '@/lib/socket';
import { useT } from '@/lib/i18n';
import { FormError } from './AuthShell';
import { SoonLanguages } from './SoonLanguages';
import { TestIO } from './TestIO';
import { errorText, PageShell } from './Progress';
import { useAsk } from './ui/Ask';
import { Button, cn } from './ui/Button';
import { Avatar, Badge, Card, DueBadge, ProgressRing, Skeleton, StatTile, type Tone } from './ui/Data';
import { Field, Input, Select, Switch, Textarea } from './ui/Field';
import { EmptyState, ErrorState, PageHeader, TabPanel, Tabs } from './ui/States';

// Homework (step 9M; redesign phase 5). /homework: the student's cards, or the mentor's review queue,
// class overview and every problem they set. /homework/<id>: the student solves (problem on the left,
// editor and tests on the right) and hands in; the mentor reviews a version with line comments.
// Grading: this browser runs the code on every test's input and sends what it printed; the server
// compares with the expected outputs, which the student's browser never gets for hidden tests.

function EditorLoading() {
  const tr = useT();
  return (
    <div className="flex flex-col gap-2 p-4" role="status" aria-label={tr('Loading the editor…')}>
      <Skeleton className="h-4 w-1/3" />
      <Skeleton className="h-4 w-2/3" />
      <Skeleton className="h-4 w-1/2" />
    </div>
  );
}
const HomeworkEditor = dynamic(() => import('./HomeworkEditor'), { ssr: false, loading: () => <EditorLoading /> });
const HomeworkDiff = dynamic(() => import('./HomeworkEditor').then((m) => m.HomeworkDiff), { ssr: false, loading: () => <EditorLoading /> });

// ── Status ──

// What the pill says. "Not started" and "In progress" split "To do" by whether the student saved a
// draft, which only the student can know (drafts are private).
type Pill = 'not_started' | 'in_progress' | HomeworkStatus;
const PILL: Record<Pill, { label: string; tone: Tone; icon: LucideIcon }> = {
  not_started: { label: 'Not started', tone: 'neutral', icon: Circle },
  in_progress: { label: 'In progress', tone: 'accent', icon: Hourglass },
  assigned: { label: 'To do', tone: 'neutral', icon: Circle },
  submitted: { label: 'Handed in', tone: 'accent', icon: Send },
  changes_requested: { label: 'Changes asked', tone: 'warning', icon: MessageSquare },
  done: { label: 'Done', tone: 'success', icon: CheckCircle2 },
};
function pillOf(status: HomeworkStatus, started: boolean | null): Pill {
  if (status !== 'assigned' || started === null) return status;
  return started ? 'in_progress' : 'not_started';
}
function StatusPill({ pill }: { pill: Pill }) {
  const tr = useT();
  return (
    <Badge tone={PILL[pill].tone} icon={PILL[pill].icon} className="shrink-0">
      {tr(PILL[pill].label)}
    </Badge>
  );
}

const GRADE: Record<string, { label: string; cls: string; icon: LucideIcon }> = {
  pass: { label: 'Passed', cls: 'text-success', icon: CheckCircle2 },
  fail: { label: 'Wrong output', cls: 'text-red-300', icon: XCircle },
  error: { label: 'Error', cls: 'text-red-300', icon: XCircle },
  timeout: { label: 'Too slow', cls: 'text-amber-300', icon: AlertTriangle },
};

// "3 h", "2 d": how long something took, roughly.
function useSpan() {
  const tr = useT();
  return (ms: number) => {
    const m = Math.max(1, Math.round(ms / 60_000));
    if (m < 60) return tr('{0} min', m);
    const h = Math.round(m / 60);
    if (h < 48) return tr('{0} h', h);
    return tr('{0} d', Math.round(h / 24));
  };
}

const pct = (passed: number, total: number) => (total ? Math.round((passed / total) * 100) : 0);

// Runs the code once per input in this browser. null: stopped.
async function runEach(language: Language, code: string, inputs: { id: string; input: string }[], onStep: (done: number) => void, stopRef: React.RefObject<(() => void) | null>) {
  const outputs: RunOutput[] = [];
  for (const t of inputs) {
    const h = runQuietly(language, code, t.input);
    stopRef.current = h.stop;
    const r = await h.done;
    if (r.status === 'stopped') return null;
    const printed = r.status === 'ok' ? r.out : [r.out, r.err].filter(Boolean).join('\n');
    outputs.push({ testId: t.id, status: r.status === 'timeout' ? 'timeout' : r.status === 'ok' ? 'ok' : 'error', output: printed.slice(0, 20_000) });
    onStep(outputs.length);
  }
  stopRef.current = null;
  return outputs;
}

// A full score earns a short burst of confetti (not with reduced motion).
async function celebrate() {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const confetti = (await import('canvas-confetti')).default;
  confetti({ particleCount: 110, spread: 75, startVelocity: 38, origin: { y: 0.65 }, colors: ['#8b5cf6', '#a78bfa', '#34d399', '#e9e7f5'], disableForReducedMotion: true });
}

// ── Setting homework (mentor): the form on the left, what the student will see on the right ──

function SetHomeworkForm({ students, studentId: initial, onCreated, onCancel }: { students: StudentSummary[]; studentId: string; onCreated: (id: string) => void; onCancel: () => void }) {
  const tr = useT();
  const [studentId, setStudentId] = useState(initial || students[0]?.id || '');
  const [title, setTitle] = useState('');
  const [language, setLanguage] = useState<Language>('python');
  const [due, setDue] = useState('');
  const [problem, setProblem] = useState('');
  const [starter, setStarter] = useState('');
  const [tests, setTests] = useState<HomeworkTestDraft[]>([
    { name: 'Example', input: '', expected: '', hidden: false },
    { name: '', input: '', expected: '', hidden: true },
  ]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (i: number, patch: Partial<HomeworkTestDraft>) => setTests((all) => all.map((t, n) => (n === i ? { ...t, ...patch } : t)));
  const hiddenCount = tests.filter((t) => t.hidden).length;
  const student = students.find((s) => s.id === studentId);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!hiddenCount) return setError('Add at least one hidden test.');
    setBusy(true);
    setError(null);
    try {
      const h = await homeworkApi.add({ studentId, title: title.trim(), problem: problem.trim(), language, starterCode: starter, dueAt: due ? new Date(due).toISOString() : null, tests: tests.map((t) => ({ ...t, name: t.name.trim() })) });
      onCreated(h.id);
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  }

  return (
    <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,0.8fr)]">
      <Card className="p-5 sm:p-6">
        <form onSubmit={save} className="flex flex-col gap-5" aria-labelledby="set-homework">
          <div className="flex items-center justify-between gap-3">
            <h2 id="set-homework" className="text-lg font-semibold tracking-heading">
              {tr('Set homework')}
            </h2>
            <Button type="button" variant="ghost" size="sm" onClick={onCancel} aria-label={tr('Close the form')}>
              <X aria-hidden="true" />
            </Button>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={tr('Student')}>
              <Select value={studentId} onChange={(e) => setStudentId(e.target.value)} required>
                {students.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.fullName}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={tr('Language')}>
              <Select value={language} onChange={(e) => setLanguage(e.target.value as Language)}>
                <option value="python">Python</option>
                <option value="javascript">JavaScript</option>
                <SoonLanguages />
              </Select>
            </Field>
            <Field label={tr('Title')}>
              <Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={160} placeholder={tr('e.g. Sum two numbers')} required />
            </Field>
            <Field label={tr('Due date')} optional>
              <Input type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} />
            </Field>
          </div>
          <Field label={tr('The problem, as the student will see it')} hint={tr('Markdown works: **bold**, `code`, lists and code blocks. Add examples and constraints here.')}>
            <Textarea value={problem} onChange={(e) => setProblem(e.target.value)} maxLength={20000} rows={6} required />
          </Field>
          <Field label={tr('Starter code')} optional>
            <Textarea value={starter} onChange={(e) => setStarter(e.target.value)} maxLength={50000} rows={4} spellCheck={false} className="font-mono text-[13px]" />
          </Field>

          <fieldset className="flex flex-col gap-3">
            <legend className="mb-1 flex w-full flex-col gap-1">
              <span className="text-[13px] font-medium text-ink-100">{tr('Tests')}</span>
              <span className="text-xs leading-relaxed text-ink-500">{tr('The input the program reads, and exactly what it should print. Hidden tests grade the work; the student sees only the examples.')}</span>
            </legend>
            {tests.map((t, i) => (
              <div key={i} className="flex flex-col gap-3 rounded-xl border border-line bg-ink-950/50 p-3">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="grid size-6 shrink-0 place-items-center rounded-md bg-ink-800 text-xs font-semibold tabular-nums text-ink-300" aria-hidden="true">
                    {i + 1}
                  </span>
                  <Input value={t.name} onChange={(e) => set(i, { name: e.target.value })} maxLength={80} placeholder={tr('Name (optional)')} aria-label={tr('Test {0} name', i + 1)} className="h-9 min-w-0 flex-1" />
                  <Switch
                    label={
                      <span className="inline-flex items-center gap-1.5 text-xs text-ink-300">
                        {t.hidden && <Lock aria-hidden="true" className="size-3.5" />}
                        {tr('Hidden')}
                      </span>
                    }
                    checked={t.hidden}
                    onCheckedChange={(v) => set(i, { hidden: v })}
                  />
                  <Button type="button" variant="ghost" size="sm" onClick={() => setTests((all) => all.filter((_, n) => n !== i))} disabled={tests.length === 1} aria-label={tr('Remove test {0}', i + 1)}>
                    <X aria-hidden="true" />
                  </Button>
                </div>
                <div className="grid gap-2 sm:grid-cols-2">
                  <Textarea value={t.input} onChange={(e) => set(i, { input: e.target.value })} rows={2} spellCheck={false} placeholder={tr('Input')} aria-label={tr('Test {0} input', i + 1)} className="min-h-16 font-mono text-[13px]" />
                  <Textarea value={t.expected} onChange={(e) => set(i, { expected: e.target.value })} rows={2} spellCheck={false} placeholder={tr('Expected output')} aria-label={tr('Test {0} expected output', i + 1)} className="min-h-16 font-mono text-[13px]" />
                </div>
              </div>
            ))}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Button type="button" variant="secondary" size="sm" onClick={() => setTests((all) => [...all, { name: '', input: '', expected: '', hidden: true }])} disabled={tests.length >= 30}>
                <Plus aria-hidden="true" />
                {tr('Add a test')}
              </Button>
              <span className="text-xs text-ink-500">{tr('{0} visible, {1} hidden', tests.length - hiddenCount, hiddenCount)}</span>
            </div>
          </fieldset>
          <FormError message={tr(error)} />
          <div className="flex justify-end gap-2 border-t border-line pt-4">
            <Button type="button" variant="ghost" onClick={onCancel}>
              {tr('Cancel')}
            </Button>
            <Button type="submit" loading={busy} disabled={!studentId || !title.trim() || !problem.trim()}>
              {tr('Set homework')}
            </Button>
          </div>
        </form>
      </Card>

      <section aria-label={tr('Preview')} className="flex flex-col gap-2 xl:sticky xl:top-20">
        <p className="text-xs font-medium uppercase tracking-[0.12em] text-ink-500">{student ? tr('What {0} will see', student.fullName) : tr('Preview')}</p>
        <Card className="flex flex-col gap-4 p-5">
          <div className="flex flex-col gap-1.5">
            <h3 className={cn('text-lg font-semibold tracking-heading', !title.trim() && 'text-ink-500')}>{title.trim() || tr('Untitled problem')}</h3>
            <div className="flex flex-wrap items-center gap-2 text-xs text-ink-300">
              <span className="inline-flex items-center gap-1.5">
                <Code2 aria-hidden="true" className="size-3.5" />
                {languageLabel[language]}
              </span>
              {due && <DueBadge due={new Date(due).toISOString()} />}
            </div>
          </div>
          <div className="text-sm leading-relaxed text-ink-100">{problem.trim() ? <Markdown text={problem} /> : <p className="text-ink-500">{tr('The problem text appears here as you write it.')}</p>}</div>
          {tests.some((t) => !t.hidden) && (
            <div className="flex flex-col gap-2">
              {tests
                .filter((t) => !t.hidden)
                .map((t, i) => (
                  <TestIO key={i} name={t.name || tr('Example {0}', i + 1)} input={t.input} expected={t.expected} />
                ))}
            </div>
          )}
          {hiddenCount > 0 && (
            <p className="flex items-center gap-1.5 text-xs text-ink-500">
              <Lock aria-hidden="true" className="size-3.5" />
              {tr('Plus {0} hidden tests that grade the hand-in.', hiddenCount)}
            </p>
          )}
        </Card>
      </section>
    </div>
  );
}

// ── /homework ──

export function HomeworkListPage() {
  const tr = useT();
  const router = useRouter();
  const [me, setMe] = useState<Me | null>(null);
  const [students, setStudents] = useState<StudentSummary[] | null>(null);
  const [studentId, setStudentId] = useState('');
  const [items, setItems] = useState<HomeworkSummary[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    api<{ user: Me }>('/api/me')
      .then(async ({ user }) => {
        setMe(user);
        if (user.role !== 'mentor') return;
        setStudents(await progressApi.students());
        const s = q.get('studentId');
        if (s) setStudentId(s);
        if (q.get('new')) setAdding(true);
      })
      .catch((e: ApiError) => {
        if (e.status === 401) router.replace('/login?next=/homework');
        else setError(errorText(e));
      });
  }, [router]);

  const load = useCallback(() => {
    if (!me) return;
    setItems(null);
    setError(null);
    homeworkApi
      .list(me.role === 'mentor' && studentId ? studentId : undefined)
      .then(setItems)
      .catch((e) => setError(errorText(e)));
  }, [me, studentId]);
  useEffect(load, [load]);

  // Keep the list current without a refresh: a homework notification (a hand-in, new homework,
  // changes asked, done) or coming back to the window loads it again, quietly.
  const quietLoad = useCallback(() => {
    if (!me) return;
    homeworkApi
      .list(me.role === 'mentor' && studentId ? studentId : undefined)
      .then(setItems)
      .catch(() => {});
  }, [me, studentId]);
  useSocketEvent<{ notification: AppNotification }>('notification', (m) => {
    if (m.notification.kind === 'homework') quietLoad();
  });
  useEffect(() => {
    window.addEventListener('focus', quietLoad);
    return () => window.removeEventListener('focus', quietLoad);
  }, [quietLoad]);

  const mentor = me?.role === 'mentor';
  const canSet = Boolean(mentor && students && students.length > 0);
  return (
    <PageShell>
      <div className="flex flex-col gap-6">
        <PageHeader
          eyebrow={tr('Learn')}
          title={tr('Homework')}
          description={me ? (mentor ? tr('Set problems between sessions; hidden tests grade them, and you review the code.') : tr('Problems your mentors set. Write the code here and hand it in; hidden tests grade it.')) : undefined}
          actions={
            canSet ? (
              <>
                <Select value={studentId} onChange={(e) => setStudentId(e.target.value)} aria-label={tr('Student')} className="w-48">
                  <option value="">{tr('All students')}</option>
                  {students!.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.fullName}
                    </option>
                  ))}
                </Select>
                {!adding && (
                  <Button onClick={() => setAdding(true)}>
                    <Plus aria-hidden="true" />
                    {tr('Set homework')}
                  </Button>
                )}
              </>
            ) : undefined
          }
        />
        {adding && canSet && <SetHomeworkForm students={students!} studentId={studentId} onCreated={(id) => router.push(`/homework/${id}`)} onCancel={() => setAdding(false)} />}
        {error ? (
          <ErrorState title={tr('Homework didn’t load')} body={tr(error)} onRetry={load} />
        ) : !items || !me ? (
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3" role="status" aria-label={tr('Loading homework…')}>
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-40 rounded-2xl" />
            ))}
          </div>
        ) : mentor ? (
          <MentorHomework items={items} hasStudents={Boolean(students?.length)} onSet={() => setAdding(true)} adding={adding} />
        ) : (
          <StudentHomework items={items} />
        )}
      </div>
    </PageShell>
  );
}

function HomeworkCard({ h, mentorView }: { h: HomeworkSummary; mentorView?: boolean }) {
  const tr = useT();
  const pill = pillOf(h.status, h.started);
  return (
    <li>
      <Link href={`/homework/${h.id}`} className="card group flex h-full flex-col gap-4 p-4 transition-[transform,border-color,box-shadow] duration-base ease-out hover:-translate-y-0.5 hover:border-line-strong hover:shadow-float">
        <div className="flex items-start justify-between gap-3">
          <span className="line-clamp-2 font-medium leading-snug text-ink-100">{h.title}</span>
          <StatusPill pill={pill} />
        </div>
        <div className="flex items-center gap-2 text-xs text-ink-300">
          <Avatar name={mentorView ? h.studentName : h.mentorName} size={22} role={mentorView ? 'student' : 'mentor'} />
          <span className="truncate">{mentorView ? h.studentName : tr('From {0}', h.mentorName)}</span>
          <span aria-hidden="true" className="text-ink-700">
            ·
          </span>
          <span className="shrink-0">{languageLabel[h.language]}</span>
        </div>
        <div className="mt-auto flex flex-wrap items-center justify-between gap-2">
          {h.dueAt ? <DueBadge due={h.dueAt} done={h.status === 'done' || h.status === 'submitted'} /> : <span className="text-xs text-ink-500">{tr('No due date')}</span>}
          {h.latest ? (
            <span className="flex items-center gap-2 text-xs text-ink-300">
              <span aria-hidden="true" className="h-1.5 w-14 overflow-hidden rounded-full bg-ink-800">
                <span className={cn('block h-full rounded-full', h.latest.passed === h.latest.total ? 'bg-success' : 'bg-accent')} style={{ width: `${pct(h.latest.passed, h.latest.total)}%` }} />
              </span>
              {tr('{0} of {1} tests passed', h.latest.passed, h.latest.total)}
            </span>
          ) : (
            <span className="text-xs text-ink-500">{tr('Not handed in yet')}</span>
          )}
        </div>
      </Link>
    </li>
  );
}

function CardGrid({ title, items, mentorView }: { title?: string; items: HomeworkSummary[]; mentorView?: boolean }) {
  const tr = useT();
  if (!items.length) return null;
  return (
    <section className="flex flex-col gap-3" aria-label={title ? tr(title) : undefined}>
      {title && (
        <h2 className="flex items-center gap-2 text-sm font-semibold text-ink-100">
          {tr(title)}
          <span className="rounded-full bg-ink-800 px-1.5 text-2xs tabular-nums text-ink-300">{items.length}</span>
        </h2>
      )}
      <ul className="grid-fill gap-4 [--col:20rem]">
        {items.map((h) => (
          <HomeworkCard key={h.id} h={h} mentorView={mentorView} />
        ))}
      </ul>
    </section>
  );
}

const byDue = (a: HomeworkSummary, b: HomeworkSummary) => (a.dueAt ? Date.parse(a.dueAt) : Infinity) - (b.dueAt ? Date.parse(b.dueAt) : Infinity);

function StudentHomework({ items }: { items: HomeworkSummary[] }) {
  const tr = useT();
  if (!items.length) return <EmptyState kind="homework" title={tr('No homework yet — enjoy the free time')} body={tr('When a mentor sets a problem, it shows up here with its due date.')} />;
  const todo = items.filter((h) => h.status === 'assigned' || h.status === 'changes_requested').sort(byDue);
  return (
    <div className="flex flex-col gap-8">
      <CardGrid title="To do" items={todo} />
      <CardGrid title="Handed in" items={items.filter((h) => h.status === 'submitted')} />
      <CardGrid title="Done" items={items.filter((h) => h.status === 'done')} />
      {items.length <= 6 && (
        <EmptyState
          kind="code"
          title={tr('Want to practise more?')}
          body={tr('Pick a classic problem and check your answer against its tests, right in the browser.')}
          action={
            <Button asChild variant="secondary">
              <Link href="/practice/library">{tr('Practise with tests')}</Link>
            </Button>
          }
        />
      )}
    </div>
  );
}

function MentorHomework({ items, hasStudents, onSet, adding }: { items: HomeworkSummary[]; hasStudents: boolean; onSet: () => void; adding: boolean }) {
  const tr = useT();
  const waiting = items.filter((h) => h.status === 'submitted');
  const [tab, setTab] = useState(waiting.length ? 'queue' : 'all');
  if (!hasStudents) return <EmptyState kind="homework" title={tr('No students yet')} body={tr('You can set homework for a student once they have joined one of your sessions.')} />;
  if (!items.length)
    return adding ? null : (
      <EmptyState
        kind="homework"
        title={tr('Assign your first problem')}
        body={tr('Write a problem, add tests, and every hand-in is graded for you.')}
        action={
          <Button onClick={onSet}>
            <Plus aria-hidden="true" />
            {tr('Set homework')}
          </Button>
        }
      />
    );
  return (
    <Tabs
      label={tr('Homework views')}
      value={tab}
      onValueChange={setTab}
      tabs={[
        { id: 'queue', label: tr('Review queue'), count: waiting.length },
        { id: 'class', label: tr('Class overview') },
        { id: 'all', label: tr('All homework'), count: items.length },
      ]}
    >
      <TabPanel value="queue" className="outline-none">
        <ReviewQueue items={items} />
      </TabPanel>
      <TabPanel value="class" className="outline-none">
        <ClassOverview items={items} />
      </TabPanel>
      <TabPanel value="all" className="outline-none">
        <CardGrid items={[...items].sort(byDue)} mentorView />
      </TabPanel>
    </Tabs>
  );
}

// Every homework that was handed in at least once, waiting-for-review first (oldest hand-in on top).
function ReviewQueue({ items }: { items: HomeworkSummary[] }) {
  const tr = useT();
  const span = useSpan();
  const order: Record<HomeworkStatus, number> = { submitted: 0, changes_requested: 1, done: 2, assigned: 3 };
  const rows = items.filter((h) => h.latest).sort((a, b) => order[a.status] - order[b.status] || Date.parse(a.latest!.submittedAt) - Date.parse(b.latest!.submittedAt));
  if (!rows.length) return <EmptyState kind="homework" title={tr('Nothing to review yet')} body={tr('Hand-ins show up here as soon as a student sends one.')} />;
  return (
    <>
      {/* Phones: one card per row, so the score and status are not scrolled out of sight. */}
      <ul className="flex flex-col gap-3 sm:hidden" aria-label={tr('Review queue')}>
        {rows.map((h) => (
          <li key={h.id}>
            <Link href={`/homework/${h.id}`} className="card flex flex-col gap-3 p-4">
              <span className="flex items-start justify-between gap-3">
                <span className="font-medium leading-snug text-ink-100">{h.title}</span>
                <StatusPill pill={h.status} />
              </span>
              <span className="flex items-center gap-2 text-xs text-ink-300">
                <Avatar name={h.studentName} size={22} role="student" />
                <span className="truncate">{h.studentName}</span>
              </span>
              <span className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs tabular-nums text-ink-300">
                <span>
                  {tr('Score')}: {h.latest!.passed}/{h.latest!.total}
                </span>
                <span>
                  {tr('Time taken')}: {span(Date.parse(h.latest!.submittedAt) - Date.parse(h.createdAt))}
                </span>
                <span>
                  {tr('Attempts')}: {h.attempts}
                </span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    <Card className="hidden overflow-x-auto p-0 sm:block">
      <table className="w-full min-w-[640px] text-left text-sm">
        <caption className="sr-only">{tr('Review queue')}</caption>
        <thead>
          <tr className="border-b border-line text-xs text-ink-500">
            <th scope="col" className="px-4 py-3 font-medium">
              {tr('Student')}
            </th>
            <th scope="col" className="px-4 py-3 font-medium">
              {tr('Homework')}
            </th>
            <th scope="col" className="px-4 py-3 font-medium">
              {tr('Score')}
            </th>
            <th scope="col" className="px-4 py-3 font-medium">
              {tr('Time taken')}
            </th>
            <th scope="col" className="px-4 py-3 text-right font-medium">
              {tr('Attempts')}
            </th>
            <th scope="col" className="px-4 py-3 font-medium">
              {tr('Status')}
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((h) => (
            <tr key={h.id} className="border-b border-line/60 transition-colors duration-fast last:border-0 hover:bg-ink-800/40">
              <td className="px-4 py-3">
                <span className="flex items-center gap-2">
                  <Avatar name={h.studentName} size={24} role="student" />
                  <span className="truncate">{h.studentName}</span>
                </span>
              </td>
              <td className="max-w-[16rem] px-4 py-3">
                <Link href={`/homework/${h.id}`} className="block truncate font-medium text-ink-100 underline-offset-4 hover:text-accent hover:underline">
                  {h.title}
                </Link>
              </td>
              <td className="px-4 py-3">
                <span className="flex items-center gap-2 tabular-nums">
                  <span aria-hidden="true" className="h-1.5 w-12 overflow-hidden rounded-full bg-ink-800">
                    <span className={cn('block h-full rounded-full', h.latest!.passed === h.latest!.total ? 'bg-success' : 'bg-accent')} style={{ width: `${pct(h.latest!.passed, h.latest!.total)}%` }} />
                  </span>
                  {h.latest!.passed}/{h.latest!.total}
                </span>
              </td>
              <td className="px-4 py-3 tabular-nums text-ink-300" title={tr('From when it was set to the latest hand-in')}>
                {span(Date.parse(h.latest!.submittedAt) - Date.parse(h.createdAt))}
              </td>
              <td className="px-4 py-3 text-right tabular-nums text-ink-300">{h.attempts}</td>
              <td className="px-4 py-3">
                <StatusPill pill={h.status} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
      {rows.length <= 6 && <EmptyState className="mt-4" kind="homework" title={tr('That is the whole queue')} body={tr('Hand-ins show up here as soon as a student sends one.')} />}
    </>
  );
}

// Per student: what was set, handed in, overdue, and the average score of their latest hand-ins.
function ClassOverview({ items }: { items: HomeworkSummary[] }) {
  const tr = useT();
  const people = useMemo(() => {
    const now = Date.now();
    const map = new Map<string, { name: string; set: number; handed: number; late: number; scores: number[] }>();
    for (const h of items) {
      const p = map.get(h.studentId) ?? { name: h.studentName, set: 0, handed: 0, late: 0, scores: [] };
      p.set += 1;
      if (h.latest) {
        p.handed += 1;
        p.scores.push(pct(h.latest.passed, h.latest.total));
      }
      if (isOverdue(h, now)) p.late += 1;
      map.set(h.studentId, p);
    }
    return [...map.entries()].map(([id, p]) => ({ id, ...p, avg: p.scores.length ? Math.round(p.scores.reduce((a, b) => a + b, 0) / p.scores.length) : null })).sort((a, b) => a.name.localeCompare(b.name));
  }, [items]);
  const now = Date.now();
  const scored = items.filter((h) => h.latest);
  const average = scored.length ? Math.round(scored.reduce((a, h) => a + pct(h.latest!.passed, h.latest!.total), 0) / scored.length) : 0;
  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        <StatTile label={tr('Set')} value={items.length} icon={ClipboardCheck} />
        <StatTile label={tr('Waiting for review')} value={items.filter((h) => h.status === 'submitted').length} icon={Send} />
        <StatTile label={tr('Overdue')} value={items.filter((h) => isOverdue(h, now)).length} icon={AlertTriangle} />
        <StatTile label={tr('Average score')} value={average} suffix="%" icon={CheckCircle2} hint={scored.length ? tr('Latest hand-in of each homework') : tr('Nothing handed in yet')} />
      </div>
      <Card className="overflow-x-auto p-0 outline-none focus-visible:ring-2 focus-visible:ring-accent" tabIndex={0} role="region" aria-label={tr('Students')}>
        <table className="w-full min-w-[560px] text-left text-sm">
          <caption className="px-4 pt-4 text-left text-sm font-semibold text-ink-100">{tr('Students')}</caption>
          <thead>
            <tr className="border-b border-line text-xs text-ink-500">
              <th scope="col" className="px-4 py-3 font-medium">
                {tr('Student')}
              </th>
              <th scope="col" className="px-4 py-3 text-right font-medium">
                {tr('Set')}
              </th>
              <th scope="col" className="px-4 py-3 text-right font-medium">
                {tr('Handed in')}
              </th>
              <th scope="col" className="px-4 py-3 text-right font-medium">
                {tr('Overdue')}
              </th>
              <th scope="col" className="w-[40%] px-4 py-3 font-medium">
                {tr('Average score')}
              </th>
            </tr>
          </thead>
          <tbody>
            {people.map((p) => (
              <tr key={p.id} className="border-b border-line/60 last:border-0">
                <td className="px-4 py-3">
                  <span className="flex items-center gap-2">
                    <Avatar name={p.name} size={24} role="student" />
                    <span className="truncate">{p.name}</span>
                  </span>
                </td>
                <td className="px-4 py-3 text-right tabular-nums text-ink-300">{p.set}</td>
                <td className="px-4 py-3 text-right tabular-nums text-ink-300">{p.handed}</td>
                <td className={cn('px-4 py-3 text-right tabular-nums', p.late ? 'text-red-300' : 'text-ink-300')}>{p.late}</td>
                <td className="px-4 py-3">
                  {p.avg === null ? (
                    <span className="text-xs text-ink-500">{tr('Nothing handed in yet')}</span>
                  ) : (
                    <span className="flex items-center gap-3">
                      <span aria-hidden="true" className="h-2 flex-1 overflow-hidden rounded-full bg-ink-800">
                        <span className="block h-full rounded-full bg-accent" style={{ width: `${Math.max(2, p.avg)}%` }} />
                      </span>
                      <span className="w-10 text-right tabular-nums text-ink-100">{p.avg}%</span>
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </div>
  );
}

// Past its due date and still waiting on the student.
const isOverdue = (h: HomeworkSummary, now: number) => Boolean(h.dueAt && Date.parse(h.dueAt) < now && (h.status === 'assigned' || h.status === 'changes_requested'));

// ── /homework/<id> ──

function Results({ h, s }: { h: Homework; s: HomeworkSubmission }) {
  const tr = useT();
  const byId = new Map(h.tests.map((t) => [t.id, t]));
  let hiddenN = 0;
  return (
    <ul className="flex flex-col gap-1.5 text-sm">
      {s.results.map((r) => {
        const t = byId.get(r.testId);
        const hidden = !t || t.hidden;
        const name = t ? t.name || (t.hidden ? tr('Hidden test') : tr('Example')) : tr('Hidden test {0}', ++hiddenN);
        const g = GRADE[r.status];
        return (
          <li key={r.testId} className="rounded-lg border border-line bg-ink-950/50 px-3 py-2">
            <div className="flex items-center justify-between gap-2">
              <span className="flex min-w-0 items-center gap-1.5 truncate">
                {hidden && <Lock aria-hidden="true" className="size-3.5 shrink-0 text-ink-500" />}
                {name}
                {t?.hidden && h.role === 'mentor' && <span className="text-xs text-ink-500">({tr('hidden')})</span>}
              </span>
              <span className={cn('flex shrink-0 items-center gap-1 text-xs font-medium', g.cls)}>
                <g.icon aria-hidden="true" className="size-3.5" />
                {tr(g.label)}
              </span>
            </div>
            {r.output && r.status !== 'pass' && (
              <pre className="mt-1.5 max-h-32 overflow-auto whitespace-pre-wrap rounded-md bg-ink-900 px-2 py-1.5 font-mono text-xs text-ink-300">
                {tr('Printed:')} {r.output}
                {t && `\n${tr('Expected:')} ${t.expected}`}
              </pre>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function Threads({ h, s, onChange, picked, onPick }: { h: Homework; s: HomeworkSubmission; onChange: (h: Homework) => void; picked: number | null; onPick: (line: number | null) => void }) {
  const tr = useT();
  const [body, setBody] = useState('');
  const [replies, setReplies] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mentor = h.role === 'mentor';
  const threads = s.comments.filter((c) => !c.parentId).sort((a, b) => (a.line ?? 0) - (b.line ?? 0));
  const lines = s.code.split('\n').length;

  async function run(fn: () => Promise<Homework>, after?: () => void) {
    setBusy(true);
    setError(null);
    try {
      onChange(await fn());
      after?.();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="flex flex-col gap-3" aria-labelledby="review-heading">
      <h3 id="review-heading" className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.12em] text-ink-500">
        <MessageSquare aria-hidden="true" className="size-3.5" />
        {tr('Review')}
      </h3>
      {mentor && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (picked) void run(() => homeworkApi.comment(h.id, s.id, { line: picked, body: body.trim() }), () => setBody(''));
          }}
          className="flex flex-col gap-3 rounded-xl border border-line bg-ink-950/50 p-3"
        >
          <Field label={tr('Comment on line')} hint={tr('or click a line number in the code')}>
            <Input type="number" min={1} max={lines} value={picked ?? ''} onChange={(e) => onPick(e.target.value ? Math.min(lines, Math.max(1, Number(e.target.value))) : null)} className="h-9 w-24" />
          </Field>
          <Textarea value={body} onChange={(e) => setBody(e.target.value)} maxLength={2000} rows={2} placeholder={tr('What to look at, and why')} aria-label={tr('Comment')} className="min-h-16" />
          <Button type="submit" size="sm" className="self-end" disabled={busy || !picked || !body.trim()}>
            {tr('Add comment')}
          </Button>
        </form>
      )}
      <FormError message={tr(error)} />
      {!threads.length && <p className="text-sm text-ink-500">{mentor ? tr('No comments on this version yet.') : tr('No comments from your mentor on this version yet.')}</p>}
      <ul className="flex flex-col gap-2">
        {threads.map((t) => (
          <li key={t.id} className={cn('rounded-xl border px-3 py-2.5 text-sm', t.resolved ? 'border-line bg-ink-950/50' : 'border-accent/30 bg-accent/5')}>
            <div className="flex items-center justify-between gap-2">
              <button type="button" onClick={() => onPick(t.line)} className="rounded-md bg-ink-800 px-1.5 py-0.5 font-mono text-xs text-accent hover:bg-ink-700">
                {tr('Line {0}', t.line)}
              </button>
              {mentor ? (
                <button type="button" disabled={busy} onClick={() => void run(() => homeworkApi.resolve(h.id, t.id, !t.resolved))} className="text-xs text-ink-300 underline underline-offset-2 hover:text-ink-100">
                  {t.resolved ? tr('Reopen') : tr('Resolve')}
                </button>
              ) : (
                t.resolved && (
                  <span className="flex items-center gap-1 text-xs text-ink-500">
                    <CheckCircle2 aria-hidden="true" className="size-3.5" />
                    {tr('Resolved')}
                  </span>
                )
              )}
            </div>
            {[t, ...s.comments.filter((c) => c.parentId === t.id)].map((c) => (
              <div key={c.id} className="mt-2 flex gap-2">
                <Avatar name={c.authorName} size={22} role={c.authorId === h.mentorId ? 'mentor' : 'student'} />
                <p className="min-w-0 whitespace-pre-wrap leading-relaxed">
                  <span className="font-medium">{c.authorName}</span> <span className="text-ink-300">{c.body}</span>
                </p>
              </div>
            ))}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void run(() => homeworkApi.comment(h.id, s.id, { parentId: t.id, body: (replies[t.id] ?? '').trim() }), () => setReplies((r) => ({ ...r, [t.id]: '' })));
              }}
              className="mt-2.5 flex gap-2"
            >
              <Input value={replies[t.id] ?? ''} onChange={(e) => setReplies((r) => ({ ...r, [t.id]: e.target.value }))} maxLength={2000} placeholder={tr('Reply')} aria-label={tr('Reply to the comment on line {0}', t.line)} className="h-9 min-w-0 flex-1" />
              <Button type="submit" size="sm" variant="secondary" disabled={busy || !(replies[t.id] ?? '').trim()}>
                {tr('Send')}
              </Button>
            </form>
          </li>
        ))}
      </ul>
    </section>
  );
}

// While tests run: one box per test, ticked in turn as each finishes.
function RunProgress({ done, total, onStop }: { done: number; total: number; onStop: () => void }) {
  const tr = useT();
  const reduce = useReducedMotion();
  return (
    <div className="flex flex-col gap-3 rounded-xl border border-accent/30 bg-accent/5 p-3">
      <p role="status" className="flex items-center justify-between gap-2 text-sm text-ink-100">
        <span className="flex items-center gap-2">
          <Loader2 aria-hidden="true" className="size-4 animate-spin text-accent motion-reduce:animate-none" />
          {tr('Running test {0} of {1}…', Math.min(done + 1, total), total)}
        </span>
        <button type="button" onClick={onStop} className="text-xs text-ink-300 underline underline-offset-2 hover:text-ink-100">
          {tr('Stop')}
        </button>
      </p>
      <ol className="flex flex-wrap gap-1.5" aria-hidden="true">
        {Array.from({ length: total }, (_, i) => (
          <li key={i} className={cn('grid size-6 place-items-center rounded-md border text-2xs tabular-nums', i < done ? 'border-success/40 bg-success/10 text-success' : i === done ? 'border-accent/50 text-accent' : 'border-line text-ink-500')}>
            {i < done ? (
              <motion.span initial={reduce ? false : { scale: 0.4, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ type: 'spring', stiffness: 500, damping: 26 }}>
                <CheckCircle2 className="size-3.5" />
              </motion.span>
            ) : (
              i + 1
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}

export function HomeworkPage({ id }: { id: string }) {
  const tr = useT();
  const { confirm, dialog } = useAsk();
  const router = useRouter();
  const [h, setH] = useState<Homework | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [saved, setSaved] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [subId, setSubId] = useState<string | null>(null); // the hand-in on show; null = the draft (student)
  const [diff, setDiff] = useState(false);
  const [picked, setPicked] = useState<number | null>(null);
  const [running, setRunning] = useState<{ what: string; done: number; total: number } | null>(null);
  const [examples, setExamples] = useState<{ ok: boolean; output: string }[] | null>(null);
  const [result, setResult] = useState<{ passed: number; total: number; ms: number } | null>(null);
  const stopRef = useRef<(() => void) | null>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const load = useCallback(() => {
    setError(null);
    homeworkApi
      .get(id)
      .then((x) => {
        setH(x);
        setCode(x.draftCode ?? x.starterCode);
        if (x.role === 'mentor') setSubId(x.submissions[0]?.id ?? null);
        if (x.language === 'python') warmUpPython();
      })
      .catch((e: ApiError) => {
        if (e.status === 401) router.replace(`/login?next=/homework/${id}`);
        else setError(errorText(e));
      });
  }, [id, router]);

  useEffect(() => {
    load();
    return () => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
      stopRef.current?.();
    };
  }, [load]);

  // A hand-in, changes asked or done for this homework: load it again without a refresh. The
  // student's code in the editor is left alone; the mentor moves to a new hand-in when one arrives.
  const hRef = useRef<Homework | null>(null);
  hRef.current = h;
  const refresh = useCallback(() => {
    homeworkApi
      .get(id)
      .then((x) => {
        const before = hRef.current?.submissions.length ?? 0;
        setH(x);
        if (x.role === 'mentor' && x.submissions.length > before) setSubId(x.submissions[0]?.id ?? null);
      })
      .catch(() => {});
  }, [id]);
  useSocketEvent<{ notification: AppNotification }>('notification', (m) => {
    if (m.notification.kind === 'homework' && m.notification.link?.includes(id)) refresh();
  });
  useEffect(() => {
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [refresh]);

  const shown = useMemo(() => h?.submissions.find((s) => s.id === subId) ?? null, [h, subId]);
  if (error && !h)
    return (
      <PageShell back="/homework" backLabel="Homework">
        <ErrorState title={tr('This homework didn’t load')} body={tr(error)} onRetry={load} />
      </PageShell>
    );
  if (!h)
    return (
      <PageShell back="/homework" backLabel="Homework">
        <div className="flex flex-col gap-4" role="status" aria-label={tr('Loading homework…')}>
          <Skeleton className="h-9 w-72" />
          <div className="grid gap-4 xl:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
            <Skeleton className="h-80 rounded-2xl" />
            <Skeleton className="h-[60vh] rounded-2xl" />
          </div>
        </div>
      </PageShell>
    );

  const mentor = h.role === 'mentor';
  const open = h.status !== 'done';
  const editing = !mentor && !shown && open;
  const shownIndex = shown ? h.submissions.findIndex((s) => s.id === shown.id) : -1;
  const previous = shownIndex >= 0 ? (h.submissions[shownIndex + 1] ?? null) : null;
  const latest = h.submissions[0] ?? null;

  function edit(v: string) {
    setCode(v);
    if (!h || !editing) return;
    setSaved('saving');
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      homeworkApi
        .saveDraft(h.id, v)
        .then(() => setSaved('saved'))
        .catch((e) => {
          setSaved('idle');
          setError(errorText(e));
        });
    }, 1200);
  }

  async function tryExamples() {
    if (!h) return;
    setNotice(null);
    setError(null);
    setRunning({ what: 'examples', done: 0, total: h.tests.length });
    const outs = await runEach(h.language, code, h.tests.map((t) => ({ id: t.id, input: t.input })), (done) => setRunning({ what: 'examples', done, total: h.tests.length }), stopRef);
    setRunning(null);
    if (!outs) return;
    setExamples(h.tests.map((t, i) => ({ ok: outs[i].status === 'ok' && normalizeOutput(outs[i].output) === normalizeOutput(t.expected), output: outs[i].output })));
  }

  async function handIn() {
    if (!h) return;
    setNotice(null);
    setError(null);
    setResult(null);
    try {
      const inputs = await homeworkApi.inputs(h.id);
      setRunning({ what: 'hand-in', done: 0, total: inputs.length });
      const t0 = performance.now();
      const outs = await runEach(h.language, code, inputs, (done) => setRunning({ what: 'hand-in', done, total: inputs.length }), stopRef);
      const ms = performance.now() - t0;
      setRunning(null);
      if (!outs) return;
      const next = await homeworkApi.submit(h.id, code, outs);
      setH(next);
      const s = next.submissions[0];
      setNotice(tr('Handed in: {0} of {1} tests passed. Your mentor has been told.', s.passed, s.total));
      setResult({ passed: s.passed, total: s.total, ms });
      setSaved('idle');
      if (s.total && s.passed === s.total) void celebrate();
    } catch (err) {
      setRunning(null);
      setError(errorText(err));
    }
  }

  async function verify(s: HomeworkSubmission) {
    if (!h) return;
    setNotice(null);
    setError(null);
    try {
      const inputs = await homeworkApi.inputs(h.id);
      setRunning({ what: 'verify', done: 0, total: inputs.length });
      const outs = await runEach(h.language, s.code, inputs, (done) => setRunning({ what: 'verify', done, total: inputs.length }), stopRef);
      setRunning(null);
      if (!outs) return;
      const r = await homeworkApi.verify(h.id, s.id, outs);
      setH(r.homework);
      setNotice(r.verified.passed === s.passed ? tr('Your run agrees: {0} of {1} passed.', r.verified.passed, r.verified.total) : tr('Your run differs: {0} of {1} passed here, {2} on the student’s side.', r.verified.passed, r.verified.total, s.passed));
    } catch (err) {
      setRunning(null);
      setError(errorText(err));
    }
  }

  async function answer(status: 'changes_requested' | 'done') {
    if (!h) return;
    setError(null);
    try {
      setH(await homeworkApi.update(h.id, { status }));
      setNotice(status === 'done' ? tr('Marked as done. The student has been told.') : tr('Changes asked. The student has been told.'));
    } catch (err) {
      setError(errorText(err));
    }
  }

  async function remove() {
    if (!h || !(await confirm({ title: tr('Delete “{0}”, with every hand-in and comment?', h.title), action: tr('Delete'), danger: true }))) return;
    try {
      await homeworkApi.remove(h.id);
      router.push('/homework');
    } catch (err) {
      setError(errorText(err));
    }
  }

  function pick(sid: string | null) {
    setSubId(sid);
    setPicked(null);
    setDiff(false);
  }

  const editorValue = shown ? shown.code : mentor ? h.starterCode : code;
  const pill = pillOf(h.status, mentor ? null : Boolean(h.draftAt));
  // The hidden tests' results from the latest hand-in, for the student's test panel.
  const hiddenResults = latest ? latest.results.filter((r) => !h.tests.some((t) => t.id === r.testId)) : [];

  return (
    <PageShell back="/homework" backLabel="Homework">
      {dialog}
      <div className="flex flex-col gap-5">
        <header className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex min-w-0 flex-col gap-2">
            <h1 className="text-2xl font-semibold tracking-heading sm:text-3xl">{h.title}</h1>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-ink-300">
              <span className="flex items-center gap-2">
                <Avatar name={mentor ? h.studentName : h.mentorName} size={24} role={mentor ? 'student' : 'mentor'} />
                {mentor ? tr('For {0}', h.studentName) : tr('From {0}', h.mentorName)}
              </span>
              <span className="flex items-center gap-1.5">
                <Code2 aria-hidden="true" className="size-4 text-ink-500" />
                {languageLabel[h.language]}
              </span>
              {h.dueAt && <DueBadge due={h.dueAt} done={!open || h.status === 'submitted'} />}
            </div>
          </div>
          <StatusPill pill={pill} />
        </header>
        <div role="status" aria-live="polite">
          {notice && (
            <p className="flex items-center gap-2 rounded-xl border border-success/30 bg-success/10 px-4 py-2.5 text-sm text-ink-100">
              <CheckCircle2 aria-hidden="true" className="size-4 shrink-0 text-success" />
              {notice}
            </p>
          )}
        </div>
        <FormError message={tr(error)} />

        <div className="grid gap-4 xl:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
          {/* Left: the problem, then the versions handed in. */}
          <div className="flex min-w-0 flex-col gap-4">
            <Card className="flex flex-col gap-4 p-5">
              <h2 className="text-xs font-semibold uppercase tracking-[0.12em] text-ink-500">{tr('The problem')}</h2>
              <div className="text-sm leading-relaxed text-ink-100">
                <Markdown text={h.problem} />
              </div>
              {h.tests.length > 0 && (
                <div className="flex flex-col gap-2">
                  {h.tests.map((t, i) => (
                    <TestIO key={t.id} name={(t.name || (t.hidden ? tr('Hidden test') : tr('Example {0}', i + 1))) + (t.hidden ? ` (${tr('hidden from the student')})` : '')} input={t.input} expected={t.expected} />
                  ))}
                </div>
              )}
              {!mentor && h.hiddenCount > 0 && (
                <p className="flex items-center gap-1.5 text-xs text-ink-500">
                  <Lock aria-hidden="true" className="size-3.5" />
                  {tr('Plus {0} hidden tests that grade the hand-in.', h.hiddenCount)}
                </p>
              )}
            </Card>

            <Card className="flex flex-col gap-2 p-5 xl:flex-1" aria-labelledby="handins">
              <h2 id="handins" className="text-xs font-semibold uppercase tracking-[0.12em] text-ink-500">
                {tr('Hand-ins')}
              </h2>
              {!h.submissions.length && <p className="text-sm text-ink-500">{tr('Nothing handed in yet.')}</p>}
              <ul className="flex flex-col gap-1">
                {h.submissions.map((s, i) => (
                  <li key={s.id}>
                    <button
                      onClick={() => pick(s.id)}
                      aria-current={s.id === subId ? 'true' : undefined}
                      className={cn('flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-sm transition-colors duration-fast', s.id === subId ? 'bg-ink-800 text-ink-100' : 'text-ink-300 hover:bg-ink-800/50 hover:text-ink-100')}
                    >
                      <span>
                        {tr('Version {0}', h.submissions.length - i)} · {formatWhen(s.submittedAt)}
                      </span>
                      <span className="flex items-center gap-2 tabular-nums">
                        {s.comments.length > 0 && (
                          <span className="flex items-center gap-1 text-xs text-ink-500">
                            <MessageSquare aria-hidden="true" className="size-3.5" />
                            {s.comments.length}
                          </span>
                        )}
                        <span className={s.passed === s.total ? 'text-success' : 'text-ink-300'}>
                          {s.passed}/{s.total}
                        </span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </Card>

            {mentor && (
              <Button variant="ghost" size="sm" className="self-start text-red-300 hover:text-red-200" onClick={() => void remove()}>
                <Trash2 aria-hidden="true" />
                {tr('Delete this homework')}
              </Button>
            )}
          </div>

          {/* Right: the code (the draft, or the version on show), its tests and results, and the review. */}
          <div className="flex min-w-0 flex-col gap-4">
            <Card className="flex flex-col gap-3 p-3 sm:p-4">
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span className="flex items-center gap-2 text-ink-300">
                  {shown ? tr('Handed in {0}', formatWhen(shown.submittedAt)) : mentor ? tr('Nothing handed in yet. This is the starter code.') : open ? tr('Your code') : tr('This homework is done.')}
                  {editing && saved !== 'idle' && (
                    <span className="flex items-center gap-1 text-xs text-ink-500">
                      {saved === 'saving' ? <Loader2 aria-hidden="true" className="size-3.5 animate-spin motion-reduce:animate-none" /> : <CheckCircle2 aria-hidden="true" className="size-3.5 text-success" />}
                      <span>{saved === 'saving' ? tr('Saving…') : tr('Saved')}</span>
                    </span>
                  )}
                </span>
                <span className="flex flex-wrap gap-2">
                  {shown && previous && (
                    <Button variant="secondary" size="sm" onClick={() => setDiff((v) => !v)} aria-pressed={diff}>
                      <GitCompare aria-hidden="true" />
                      {diff ? tr('Show the code') : tr('Compare with version {0}', h.submissions.length - shownIndex - 1)}
                    </Button>
                  )}
                  {!mentor && shown && (
                    <Button variant="secondary" size="sm" onClick={() => pick(null)}>
                      {tr('Back to my code')}
                    </Button>
                  )}
                </span>
              </div>
              <div className="h-[56vh] min-h-72 overflow-hidden rounded-xl border border-line bg-ink-950">
                {diff && shown && previous ? (
                  <HomeworkDiff before={previous.code} after={shown.code} language={h.language} />
                ) : (
                  <HomeworkEditor
                    path={`homework-${h.id}-${shown?.id ?? 'draft'}`}
                    value={editorValue}
                    language={h.language}
                    readOnly={!editing}
                    onChange={editing ? edit : undefined}
                    marked={shown ? shown.comments.filter((c) => !c.parentId).map((c) => c.line!) : []}
                    picked={shown ? picked : null}
                    onPickLine={mentor && shown ? setPicked : undefined}
                  />
                )}
              </div>
              {editing && (
                <div className="flex flex-wrap items-center gap-2">
                  <Button variant="secondary" onClick={() => void tryExamples()} disabled={Boolean(running) || !code.trim()}>
                    <Play aria-hidden="true" />
                    {tr('Try the examples')}
                  </Button>
                  <Button onClick={() => void handIn()} disabled={Boolean(running) || !code.trim()}>
                    <Send aria-hidden="true" />
                    {tr('Hand in')}
                  </Button>
                  <span className="text-xs text-ink-500">{tr('Handing in runs every test, {0} hidden, in this browser.', h.hiddenCount)}</span>
                </div>
              )}
              {running && <RunProgress done={running.done} total={running.total} onStop={() => stopRef.current?.()} />}
            </Card>

            {/* The student's result card, right after a hand-in. */}
            {!mentor && result && !shown && (
              <Card className="flex flex-wrap items-center gap-5 p-5">
                <ProgressRing value={result.passed} max={result.total} size={84} label={tr('{0} of {1} tests passed', result.passed, result.total)}>
                  <span className="text-lg font-semibold tabular-nums">
                    {result.passed}/{result.total}
                  </span>
                </ProgressRing>
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <p className="text-base font-semibold tracking-heading">{result.passed === result.total ? tr('Every test passed') : tr('Some tests failed')}</p>
                  <p className="text-sm text-ink-300">{tr('Ran in {0} s in this browser.', (result.ms / 1000).toFixed(1))}</p>
                  {result.passed < result.total && <p className="text-xs text-ink-500">{tr('Fix the code and hand it in again; your mentor sees every version.')}</p>}
                </div>
              </Card>
            )}

            {/* The student's tests, while writing: examples with what the code printed, then the hidden ones. */}
            {editing && (
              <Card className="flex flex-col gap-3 p-5">
                <h2 className="text-xs font-semibold uppercase tracking-[0.12em] text-ink-500">{tr('Tests')}</h2>
                <ul className="flex flex-col gap-2" aria-label={tr('Example results')}>
                  {h.tests.map((t, i) => {
                    const ran = examples?.[i];
                    return (
                      <li key={t.id}>
                        <TestIO name={t.name || tr('Example {0}', i + 1)} input={t.input} expected={t.expected} actual={ran?.output} state={ran ? (ran.ok ? 'pass' : 'fail') : undefined} />
                      </li>
                    );
                  })}
                </ul>
                {h.hiddenCount > 0 && (
                  <ul className="flex flex-col gap-1.5" aria-label={tr('Hidden tests')}>
                    {Array.from({ length: h.hiddenCount }, (_, i) => {
                      const r = hiddenResults[i];
                      return (
                        <li key={i} className="flex items-center justify-between gap-2 rounded-lg border border-line bg-ink-950/50 px-3 py-2 text-sm">
                          <span className="flex items-center gap-1.5 text-ink-300">
                            <Lock aria-hidden="true" className="size-3.5 text-ink-500" />
                            {tr('Hidden test {0}', i + 1)}
                          </span>
                          {r ? (
                            <span className={cn('flex items-center gap-1 text-xs font-medium', r.status === 'pass' ? 'text-success' : 'text-red-300')}>
                              {r.status === 'pass' ? <CheckCircle2 aria-hidden="true" className="size-3.5" /> : <XCircle aria-hidden="true" className="size-3.5" />}
                              {r.status === 'pass' ? tr('passed') : tr('failed')}
                            </span>
                          ) : (
                            <span className="text-xs text-ink-500">{tr('Runs when you hand in')}</span>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </Card>
            )}

            {shown && (
              <Card className="flex flex-col gap-4 p-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <ProgressRing value={shown.passed} max={shown.total} size={52} stroke={5} label={tr('Score: {0}%', pct(shown.passed, shown.total))}>
                      <span className="text-xs font-semibold tabular-nums">{pct(shown.passed, shown.total)}%</span>
                    </ProgressRing>
                    <div>
                      <h2 className="text-base font-semibold tracking-heading">{tr('{0} of {1} tests passed', shown.passed, shown.total)}</h2>
                      {shown.verifiedAt && <p className="text-xs text-ink-300">{tr('Checked by the mentor: {0} of {1}', shown.verifiedPassed, shown.total)}</p>}
                    </div>
                  </div>
                  {mentor && (
                    <div className="flex flex-wrap gap-2">
                      <Button variant="secondary" size="sm" onClick={() => void verify(shown)} disabled={Boolean(running)} title={tr('Run this version on every test in your own browser')}>
                        <Play aria-hidden="true" />
                        {tr('Run it myself')}
                      </Button>
                      {h.status === 'submitted' && shown.id === latest?.id && (
                        <>
                          <Button variant="secondary" size="sm" onClick={() => void answer('changes_requested')}>
                            {tr('Ask for changes')}
                          </Button>
                          <Button size="sm" onClick={() => void answer('done')}>
                            <CheckCircle2 aria-hidden="true" />
                            {tr('Mark as done')}
                          </Button>
                        </>
                      )}
                    </div>
                  )}
                </div>
                <Results h={h} s={shown} />
                <div className="border-t border-line pt-4">
                  <Threads h={h} s={shown} onChange={setH} picked={picked} onPick={setPicked} />
                </div>
              </Card>
            )}
            {mentor && !shown && <EmptyState kind="homework" title={tr('Nothing handed in yet')} body={tr('When {0} hands in a version, its results and the code show up here for review.', h.studentName)} />}
          </div>
        </div>
      </div>
    </PageShell>
  );
}
