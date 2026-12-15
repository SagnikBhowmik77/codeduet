'use client';

import {
  Activity,
  Award,
  BookOpen,
  BookmarkCheck,
  CalendarDays,
  ClipboardList,
  Clock,
  Code2,
  Compass,
  Flame,
  GraduationCap,
  Library,
  Lock,
  Mic,
  Repeat,
  Sparkles,
  Star,
  Tags,
  TrendingUp,
  Trophy,
  Users,
  type LucideIcon,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { api, progressApi, type ApiError, type BadgeDef, type Me, type Progress, type StudentSummary } from '@/lib/api';
import { formatDuration, formatWhen } from '@/lib/format';
import { AppShell } from './AppShell';
import { FormError } from './AuthShell';
import { ResourceBoardView } from './Resources';
import { Heatmap } from './dashboard/Heatmap';
import { useT } from '@/lib/i18n';
import { Button, cn } from './ui/Button';
import { Avatar, Badge, Card, Skeleton } from './ui/Data';
import { Input, Select } from './ui/Field';
import { Panel, ProfileCover } from './ui/Panel';
import { EmptyState, PageHeader } from './ui/States';

// Progress (step 9H, redesigned in phase 6): sessions over the year, the weekly streak, the topics
// covered, skill ratings over time and badges. Students see their own; mentors see their own and, per
// student, what happened between the two of them (and rate skills there).

// One date style across the page: 11 Dec 2026.
const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

export const errorText = (e: unknown) => {
  const err = e as ApiError;
  if (err?.status === 503) return 'This part of CodeDuet is not set up on the server yet.';
  return err?.message || 'Something went wrong. Please try again.';
};

// Every signed-in page sits in the app shell (sidebar, top bar, ⌘K); the breadcrumb shows the way back.
export function PageShell({ children, back = '/dashboard', backLabel = 'Dashboard' }: { children: React.ReactNode; back?: string; backLabel?: string }) {
  const crumbs = back === '/dashboard' ? undefined : [{ href: back, label: backLabel }];
  return <AppShell crumbs={crumbs}>{children}</AppShell>;
}

function Tile({ label, value, sub, icon: Icon }: { label: string; value: string; sub?: string; icon: LucideIcon }) {
  return (
    <Card spotlight className="flex flex-col gap-3 p-5">
      <div className="flex items-center justify-between text-[13px] text-ink-300">
        <span>{label}</span>
        <span className="grid size-8 place-items-center rounded-lg border border-line bg-ink-800/60 text-ink-300" aria-hidden="true">
          <Icon className="size-4" />
        </span>
      </div>
      <p className="text-[28px] font-semibold leading-none tabular-nums tracking-display text-ink-100">{value}</p>
      {sub && <p className="text-xs text-ink-500">{sub}</p>}
    </Card>
  );
}

function Topics({ topics }: { topics: Progress['topics'] }) {
  const tr = useT();
  if (!topics.length) return <EmptyState kind="book" className="border-0 bg-transparent" title={tr('No topics yet')} body={tr('Topics show up here from session recaps, revealed interview problems and practice problems.')} />;
  const max = Math.max(...topics.map((t) => t.sessions));
  return (
    <ul className="flex flex-col gap-2.5">
      {topics.slice(0, 12).map((t) => (
        <li key={t.topic} className="grid grid-cols-[minmax(0,9rem)_minmax(0,1fr)_2rem] items-center gap-3 text-sm" title={tr('Last on {0} · from {1}', formatWhen(t.lastAt), t.sources.join(', '))}>
          <span className="truncate text-ink-100">{t.topic}</span>
          <span className="h-2 rounded-full bg-ink-800">
            <span className="block h-2 rounded-full bg-gradient-to-r from-accent/60 to-accent" style={{ width: `${Math.max(6, (t.sessions / max) * 100)}%` }} />
          </span>
          <span className="text-right text-xs tabular-nums text-ink-300">{t.sessions}</span>
        </li>
      ))}
    </ul>
  );
}

function Dots({ level: n }: { level: number }) {
  const tr = useT();
  return (
    <span className="inline-flex gap-1" role="img" aria-label={tr('{0} out of 5', n)}>
      {[1, 2, 3, 4, 5].map((i) => (
        <span key={i} aria-hidden="true" className={cn('h-2 w-5 rounded-full', i <= n ? 'bg-student' : 'bg-ink-700')} />
      ))}
    </span>
  );
}

function Skills({ p }: { p: Progress }) {
  const tr = useT();
  if (!p.skills.length) {
    return (
      <p className="text-sm text-ink-500">
        {p.canRate ? tr('No ratings yet. Rate a skill below after a session.') : tr('Your mentor’s skill ratings will show up here, with how they change over time.')}
        {p.selfSkills.length > 0 && (
          <>
            {' '}
            {tr('Listed on the profile:')} {p.selfSkills.join(', ')}.
          </>
        )}
      </p>
    );
  }
  return (
    <ul className="flex flex-col">
      {p.skills.map((s) => {
        const change = s.level - s.firstLevel;
        return (
          <li key={s.skill} className="border-t border-line py-2.5 first:border-0 first:pt-0">
            <details className="group">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-3 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-accent">
                <span className="font-medium capitalize text-ink-100">{s.skill}</span>
                <span className="flex items-center gap-3 text-sm">
                  {change !== 0 && (
                    <Badge tone={change > 0 ? 'success' : 'warning'} className="h-5 px-2 text-[11px]">
                      {change > 0 ? `▲ ${change}` : `▼ ${-change}`}
                    </Badge>
                  )}
                  <Dots level={s.level} />
                </span>
              </summary>
              <ol className="ml-1 mt-3 flex flex-col gap-2 border-l border-line-strong pl-4 text-sm">
                {s.history.map((h) => (
                  <li key={h.id} className="relative">
                    <span aria-hidden="true" className="absolute -left-[21px] top-1.5 size-2 rounded-full bg-student" />
                    <span className="font-medium tabular-nums text-ink-100">{h.level}/5</span>
                    <span className="text-ink-500">
                      {' '}
                      · {formatWhen(h.at)} · {h.mentorName}
                    </span>
                    {h.note && <p className="text-ink-300">{h.note}</p>}
                  </li>
                ))}
              </ol>
            </details>
          </li>
        );
      })}
    </ul>
  );
}

const BADGE_ICON: Record<string, LucideIcon> = {
  first_session: Sparkles,
  five_sessions: Repeat,
  ten_sessions: Trophy,
  streak_3: Flame,
  streak_8: Flame,
  first_interview: Mic,
  strong_interview: Star,
  topics_10: Compass,
  skill_up: TrendingUp,
  resources_5: BookOpen,
  mentor_first: GraduationCap,
  mentor_ten: Award,
  mentor_three_students: Users,
  interviewer: Mic,
  snippets_10: Code2,
};

function Badges({ p, catalog }: { p: Progress; catalog: BadgeDef[] }) {
  const tr = useT();
  const earned = new Map(p.badges.map((b) => [b.id, b]));
  const mine = catalog.filter((b) => b.role === 'any' || b.role === p.person.role);
  // Earned first, in the order they were won; then the ones still to get.
  const sorted = [...mine].sort((a, b) => Number(earned.has(b.id)) - Number(earned.has(a.id)) || (earned.get(a.id)?.earnedAt ?? '').localeCompare(earned.get(b.id)?.earnedAt ?? ''));
  return (
    <ul className="row-fill gap-3 [--col:12rem]">
      {sorted.map((b) => {
        const e = earned.get(b.id);
        const Icon = BADGE_ICON[b.id] ?? Award;
        return (
          <li key={b.id} className={cn('flex items-start gap-3 rounded-xl border p-3', e ? 'border-accent/30 bg-accent/[0.07]' : 'border-dashed border-line-strong')}>
            <span
              aria-hidden="true"
              className={cn('grid size-9 shrink-0 place-items-center rounded-full', e ? 'bg-gradient-to-br from-accent to-student text-ink-950 shadow-glow-sm' : 'bg-ink-800 text-ink-500')}
            >
              {e ? <Icon className="size-4" /> : <Lock className="size-3.5" />}
            </span>
            <span className="min-w-0">
              <span className={cn('block text-sm font-medium', e ? 'text-ink-100' : 'text-ink-300')}>
                {tr(b.name)}
                <span className="sr-only">{e ? `, ${tr('earned')}` : `, ${tr('not earned yet')}`}</span>
              </span>
              <span className="block text-xs text-ink-500">{e ? tr('Earned {0}', day(e.earnedAt)) : tr(b.description)}</span>
            </span>
          </li>
        );
      })}
    </ul>
  );
}

function ProgressBody({ p, catalog, onRated }: { p: Progress; catalog: BadgeDef[]; onRated?: () => void }) {
  const tr = useT();
  const mentorSelf = p.person.role === 'mentor';
  const days = p.heatmap.length;
  return (
    <>
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Tile icon={CalendarDays} label={tr('Sessions')} value={String(p.totals.sessions)} sub={p.totals.firstAt ? tr('since {0}', day(p.totals.firstAt)) : tr('none finished yet')} />
        <Tile icon={Clock} label={tr('Time together')} value={formatDuration(p.totals.minutes)} />
        <Tile icon={Flame} label={tr('Weekly streak')} value={p.streak.current === 1 ? tr('1 week') : tr('{0} weeks', p.streak.current)} sub={tr('longest {0} wk', p.streak.longest)} />
        <Tile icon={mentorSelf ? Users : Tags} label={mentorSelf ? tr('Students') : tr('Topics')} value={String(mentorSelf ? p.totals.people : p.topics.length)} />
      </div>
      <Panel title={tr('Sessions in the last year')} description={days === 1 ? tr('1 day with a session') : tr('{0} days with a session', days)} icon={Activity}>
        <Heatmap data={p.heatmap} />
      </Panel>
      <div className="grid gap-6 lg:grid-cols-2">
        <Panel title={mentorSelf ? tr('Topics taught') : tr('Topics covered')} icon={Tags}>
          <Topics topics={p.topics} />
        </Panel>
        {!mentorSelf && (
          <Panel title={tr('Skills')} description={tr('Rated by your mentor, 1 to 5. Open one to see how it changed.')} icon={TrendingUp}>
            <Skills p={p} />
            {p.canRate && <RateSkill p={p} onSaved={onRated} />}
          </Panel>
        )}
        {mentorSelf && <Recent p={p} />}
      </div>
      <Panel title={tr('Badges')} icon={Award} aside={<Badge tone={p.badges.length ? 'accent' : 'neutral'}>{tr('{0} earned', p.badges.length)}</Badge>}>
        <Badges p={p} catalog={catalog} />
      </Panel>
      {!mentorSelf && <Recent p={p} />}
    </>
  );
}

function Recent({ p }: { p: Progress }) {
  const tr = useT();
  return (
    <Panel title={tr('Recent sessions')} icon={ClipboardList}>
      {p.recent.length ? (
        <ul className={cn('-mx-2 grid gap-x-6', p.person.role === 'student' && '2xl:grid-cols-2')}>
          {p.recent.map((r) => (
            <li key={r.id}>
              <Link href={`/session/${r.id}`} className="flex items-center gap-3 rounded-lg px-2 py-2 text-sm transition-colors duration-fast hover:bg-ink-800/60">
                {r.otherName ? <Avatar name={r.otherName} size={28} role={p.person.role === 'mentor' ? 'student' : 'mentor'} /> : <span className="size-7" />}
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium text-ink-100">{r.title}</span>
                  {r.otherName && <span className="block truncate text-xs text-ink-500">{r.otherName}</span>}
                </span>
                <span className="shrink-0 text-right text-xs tabular-nums text-ink-300">
                  {new Date(r.at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}
                  <span className="block text-ink-500">{formatDuration(r.minutes)}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-ink-500">{tr('Finished sessions show up here.')}</p>
      )}
    </Panel>
  );
}

function RateSkill({ p, onSaved }: { p: Progress; onSaved?: () => void }) {
  const tr = useT();
  const [skill, setSkill] = useState('');
  const [lvl, setLvl] = useState(3);
  const [note, setNote] = useState('');
  const [sessionId, setSessionId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!skill.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await progressApi.rate(p.person.id, { skill: skill.trim(), level: lvl, note: note.trim(), sessionId: sessionId || null });
      setSkill('');
      setNote('');
      onSaved?.();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={save} className="flex flex-col gap-3 rounded-xl border border-line bg-ink-800/30 p-4">
      <p className="text-sm font-medium text-ink-100">{tr('Rate a skill')}</p>
      <div className="flex flex-wrap gap-2">
        <Input value={skill} onChange={(e) => setSkill(e.target.value)} maxLength={40} placeholder={tr('Skill, e.g. recursion')} aria-label={tr('Skill')} list="known-skills" className="min-w-0 flex-1 basis-40" required />
        <datalist id="known-skills">
          {[...new Set([...p.skills.map((s) => s.skill), ...p.selfSkills.map((s) => s.toLowerCase())])].map((s) => (
            <option key={s} value={s} />
          ))}
        </datalist>
        <div role="radiogroup" aria-label={tr('Level')} className="flex h-10 items-center rounded-xl border border-line-strong bg-ink-950/60 p-1">
          {[1, 2, 3, 4, 5].map((n) => (
            <button
              key={n}
              type="button"
              role="radio"
              aria-checked={lvl === n}
              onClick={() => setLvl(n)}
              className={cn('h-8 w-8 rounded-lg text-sm tabular-nums transition-colors duration-fast', lvl === n ? 'bg-student font-semibold text-ink-950' : 'text-ink-300 hover:text-ink-100')}
            >
              {n}
            </button>
          ))}
        </div>
      </div>
      <Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} placeholder={tr('Note (optional): what you saw')} aria-label={tr('Note')} />
      <div className="flex flex-wrap items-center gap-2">
        <Select value={sessionId} onChange={(e) => setSessionId(e.target.value)} aria-label={tr('From session')} className="min-w-0 flex-1 basis-48">
          <option value="">{tr('Not tied to a session')}</option>
          {p.recent.map((r) => (
            <option key={r.id} value={r.id}>
              {r.title} · {day(r.at)}
            </option>
          ))}
        </Select>
        <Button type="submit" loading={busy} disabled={!skill.trim()}>
          {busy ? tr('Saving…') : tr('Save rating')}
        </Button>
      </div>
      <FormError message={tr(error)} />
    </form>
  );
}

function NewBadges({ p }: { p: Progress }) {
  const tr = useT();
  if (!p.newBadges.length) return null;
  const names = p.badges.filter((b) => p.newBadges.includes(b.id)).map((b) => tr(b.name));
  return (
    <p role="status" className="flex items-center gap-3 rounded-xl border border-accent/30 bg-accent/10 px-4 py-3 text-sm text-ink-100">
      <span className="grid size-8 shrink-0 place-items-center rounded-full bg-gradient-to-br from-accent to-student text-ink-950" aria-hidden="true">
        <Award className="size-4" />
      </span>
      <span>
        {names.length > 1 ? tr('New badges:') : tr('New badge:')} <strong>{names.join(', ')}</strong>
      </span>
    </p>
  );
}

function useCatalog() {
  const [catalog, setCatalog] = useState<BadgeDef[]>([]);
  useEffect(() => {
    progressApi.badges().then(setCatalog).catch(() => {});
  }, []);
  return catalog;
}

function LoadingBody() {
  const tr = useT();
  return (
    <div className="flex flex-col gap-6" role="status" aria-label={tr('Loading your progress…')}>
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-28 rounded-2xl" />
        ))}
      </div>
      <Skeleton className="h-52 rounded-2xl" />
    </div>
  );
}

// /progress: your own, and (for a mentor) your students.
export function MyProgress() {
  const tr = useT();
  const router = useRouter();
  const [p, setP] = useState<Progress | null>(null);
  const [students, setStudents] = useState<StudentSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const catalog = useCatalog();
  useEffect(() => {
    api<{ user: Me }>('/api/me')
      .then(async ({ user }) => {
        const [mine, list] = await Promise.all([progressApi.me(), user.role === 'mentor' ? progressApi.students() : Promise.resolve(null)]);
        setP(mine);
        setStudents(list);
      })
      .catch((e: ApiError) => {
        if (e.status === 401) router.replace('/login?next=/progress');
        else setError(errorText(e));
      });
  }, [router]);
  return (
    <PageShell>
      <PageHeader
        eyebrow={tr('Learn')}
        title={tr('Progress')}
        description={p?.person.role === 'mentor' ? tr('Your mentoring so far, and each student’s progress.') : tr('What you have covered, how your skills are growing, and your badges.')}
        actions={
          <>
            <Button asChild variant="secondary" size="sm">
              <Link href="/snippets">
                <Code2 aria-hidden="true" />
                {tr('Snippets')}
              </Link>
            </Button>
            <Button asChild variant="secondary" size="sm">
              <Link href="/resources">
                <BookmarkCheck aria-hidden="true" />
                {tr('Resources')}
              </Link>
            </Button>
            <Button asChild variant="secondary" size="sm">
              <Link href="/calendar">
                <CalendarDays aria-hidden="true" />
                {tr('Calendar')}
              </Link>
            </Button>
          </>
        }
      />
      <FormError message={tr(error)} />
      {!p && !error && <LoadingBody />}
      {p && <NewBadges p={p} />}
      {students && (
        <Panel title={tr('Your students')} icon={Users} aside={students.length ? <span className="text-xs tabular-nums text-ink-500">{students.length}</span> : undefined}>
          {students.length ? (
            <ul className="grid-fill gap-3 [--col:18rem]">
              {students.map((s) => (
                <li key={s.id}>
                  <Link href={`/progress/${s.id}`} className="flex items-center gap-3 rounded-xl border border-line bg-ink-800/30 px-3.5 py-3 transition-[border-color,background-color] duration-fast hover:border-line-strong hover:bg-ink-800/60">
                    <Avatar name={s.fullName} size={36} role="student" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium text-ink-100">{s.fullName}</span>
                      <span className="block text-xs text-ink-300">
                        {tr('{0} finished', s.sessions)}
                        {s.upcoming ? tr(' · {0} coming up', s.upcoming) : ''}
                        {s.lastAt ? tr(' · last {0}', day(s.lastAt)) : ''}
                      </span>
                    </span>
                    {s.upcoming > 0 && <span className="size-2 shrink-0 rounded-full bg-accent" aria-hidden="true" />}
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-ink-500">{tr('Students show up here once they have joined one of your sessions.')}</p>
          )}
        </Panel>
      )}
      {p && <ProgressBody p={p} catalog={catalog} />}
    </PageShell>
  );
}

// /progress/<student>: a mentor's view of one student, with skill ratings and the resource board.
export function StudentProgress({ studentId }: { studentId: string }) {
  const tr = useT();
  const router = useRouter();
  const [p, setP] = useState<Progress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const catalog = useCatalog();
  const load = useCallback(() => {
    progressApi
      .student(studentId)
      .then(setP)
      .catch((e: ApiError) => {
        if (e.status === 401) router.replace(`/login?next=/progress/${studentId}`);
        else setError(e.status === 404 ? 'You have not had a session with this student.' : errorText(e));
      });
  }, [studentId, router]);
  useEffect(load, [load]);
  return (
    <PageShell back="/progress" backLabel="Progress">
      <FormError message={tr(error)} />
      {!p && !error && <Skeleton className="h-64 rounded-2xl" />}
      {p && (
        <ProfileCover
          seed={p.person.id}
          name={p.person.fullName}
          role="student"
          actions={
            <Button asChild variant="secondary" size="sm">
              <Link href={`/homework?studentId=${encodeURIComponent(studentId)}&new=1`}>
                <Library aria-hidden="true" />
                {tr('Set homework for this student')}
              </Link>
            </Button>
          }
        >
          <h1 className="text-2xl font-semibold tracking-display sm:text-3xl">{p.person.fullName}</h1>
          <p className="text-[15px] text-ink-300">{tr('Your sessions together, the skills you rate, and the resources you pin for them.')}</p>
          {p.selfSkills.length > 0 && (
            <ul className="flex flex-wrap gap-1.5" aria-label={tr('Skills')}>
              {p.selfSkills.map((s) => (
                <li key={s} className="rounded-md border border-line bg-ink-800/50 px-2 py-0.5 text-xs text-ink-300">
                  {s}
                </li>
              ))}
            </ul>
          )}
        </ProfileCover>
      )}
      {p && <ProgressBody p={p} catalog={catalog} onRated={load} />}
      {p && <ResourceBoardView studentId={studentId} editable />}
    </PageShell>
  );
}
