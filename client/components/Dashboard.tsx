'use client';

import { Activity, ArrowRight, BookOpen, Bot, CalendarDays, Clock, Flame, Gavel, Library, Search, ShieldOff, Users, UserSearch } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api, ApiError, progressApi, trustApi, type Me, type Progress } from '@/lib/api';
import { useLang, useT } from '@/lib/i18n';
import { AppShell } from './AppShell';
import { GuestBanner } from './BeforeSession';
import { Heatmap, weeklyTotals } from './dashboard/Heatmap';
import { BookingsCard, HomeworkCard, PracticeCard, ProfileCard, SnippetsCard, StudentsCard, TopicsCard } from './dashboard/Rail';
import { SessionsPanel } from './SessionsPanel';
import { Button, cn } from './ui/Button';
import { Badge, Card, Skeleton, StatTile } from './ui/Data';
import { ErrorState } from './ui/States';

// The dashboard (redesign, phase 3): a greeting with your real name, four stat tiles with weekly
// sparklines, your sessions as a timeline, an activity heatmap, and a rail of small cards (homework,
// bookings, students, topics, snippets, your profile). Everything on it is your own data.

type State = { kind: 'loading' } | { kind: 'ready'; me: Me } | { kind: 'error'; message: string };

export function Dashboard() {
  const router = useRouter();
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let alive = true;
    api<{ user: Me }>('/api/me')
      .then(({ user }) => alive && setState({ kind: 'ready', me: user }))
      .catch((err: ApiError) => {
        if (!alive) return;
        if (err.status === 401) {
          router.replace('/login?next=/dashboard');
          return;
        }
        setState({ kind: 'error', message: err.message });
      });
    return () => {
      alive = false;
    };
  }, [router, attempt]);

  return (
    <AppShell>
      {state.kind === 'loading' && <DashboardSkeleton />}
      {state.kind === 'error' && (
        <ErrorState
          body={state.message}
          onRetry={() => {
            setState({ kind: 'loading' });
            setAttempt((n) => n + 1);
          }}
        />
      )}
      {state.kind === 'ready' && <Ready me={state.me} onSaved={(me) => setState({ kind: 'ready', me })} />}
    </AppShell>
  );
}

function DashboardSkeleton() {
  const t = useT();
  return (
    <div className="flex flex-col gap-8" role="status" aria-label={t('Loading your account…')}>
      <div className="flex flex-col gap-3">
        <Skeleton className="h-4 w-40" />
        <Skeleton className="h-9 w-72" />
      </div>
      <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-[150px] w-full rounded-2xl" />
        ))}
      </div>
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
        <Skeleton className="h-[360px] w-full rounded-2xl" />
        <Skeleton className="h-[360px] w-full rounded-2xl" />
      </div>
    </div>
  );
}

function greeting(hour: number) {
  return hour < 5 ? 'Working late' : hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
}

function Ready({ me, onSaved }: { me: Me; onSaved: (me: Me) => void }) {
  const t = useT();
  const lang = useLang();
  const mentor = me.role === 'mentor';
  const firstName = me.fullName.trim().split(/\s+/)[0] || me.fullName;
  const [progress, setProgress] = useState<Progress | null>(null);
  const [progressError, setProgressError] = useState(false);
  // Admins (step 9J) get a link to the admin panel; the API checks again on every call.
  const [admin, setAdmin] = useState(false);

  useEffect(() => {
    progressApi.me().then(setProgress, () => setProgressError(true));
    trustApi.adminStatus().then(setAdmin, () => {});
  }, []);

  const now = new Date();
  const today = now.toLocaleDateString(lang === 'hi' ? 'hi-IN' : undefined, { weekday: 'long', day: 'numeric', month: 'long' });

  return (
    <div className="flex flex-col gap-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-2">
          <p className="text-[13px] text-ink-500">{today}</p>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-3xl font-semibold tracking-display sm:text-[34px]">{t('{0}, {1}', t(greeting(now.getHours())), firstName)}</h1>
            <Badge tone={mentor ? 'accent' : 'student'}>{t(mentor ? 'Mentor' : 'Student')}</Badge>
          </div>
          <p className="max-w-xl text-[15px] leading-relaxed text-ink-300">{t(mentor ? 'Here is what is coming up with your students.' : 'Here is what is coming up, and how your practice is going.')}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {mentor ? (
            <Button asChild variant="secondary">
              <Link href="/mentor-profile">{t('Your mentor page')}</Link>
            </Button>
          ) : (
            <Button asChild variant="secondary">
              <Link href="/mentors">
                <UserSearch aria-hidden="true" />
                {t('Find a mentor')}
              </Link>
            </Button>
          )}
        </div>
      </header>

      {me.isGuest && <GuestBanner onSaved={() => onSaved({ ...me, isGuest: false })} />}

      <Stats progress={progress} error={progressError} mentor={mentor} />

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_340px] 2xl:grid-cols-[minmax(0,1fr)_400px]">
        <div className="fill-col flex min-w-0 flex-col gap-6">
          <SessionsPanel me={me} />
          <Card className="flex flex-col gap-4 p-5 sm:p-6">
            <div className="flex items-center justify-between gap-3">
              <h2 className="flex items-center gap-2 text-lg font-semibold tracking-heading">
                <Activity aria-hidden="true" className="size-4 text-ink-500" />
                {t('Activity')}
              </h2>
              <Link href="/progress" className="inline-flex items-center gap-1 text-xs text-ink-300 transition-colors duration-fast hover:text-ink-100">
                {t('Progress')}
                <ArrowRight aria-hidden="true" className="size-3" />
              </Link>
            </div>
            {progress ? <Heatmap data={progress.heatmap} /> : progressError ? <p className="text-sm text-ink-300">{t('Could not load this.')}</p> : <Skeleton className="h-[140px] w-full" />}
          </Card>
          <div className={cn('grid gap-6', mentor && 'md:grid-cols-2')}>
            {mentor && <TopicsCard progress={progressError ? { ...emptyProgress } : progress} />}
            <SnippetsCard />
          </div>
        </div>

        <aside aria-label={t('At a glance')} className="fill-col grid gap-6 md:grid-cols-2 xl:flex xl:flex-col">
          <PracticeCard mentor={mentor} />
          {mentor && <BookingsCard />}
          <HomeworkCard mentor={mentor} />
          {!mentor && <TopicsCard progress={progressError ? { ...emptyProgress } : progress} />}
          {mentor && <StudentsCard />}
          <ProfileCard me={me} onSaved={onSaved} />
          <MoreLinks mentor={mentor} admin={admin} />
        </aside>
      </div>
    </div>
  );
}

const emptyProgress = { topics: [] } as unknown as Progress;

function Stats({ progress, error, mentor }: { progress: Progress | null; error: boolean; mentor: boolean }) {
  const t = useT();
  const lang = useLang();
  if (error) return <p className="rounded-xl border border-line bg-ink-900/60 px-4 py-3 text-sm text-ink-300">{t('Your numbers could not load. The rest of the page still works.')}</p>;
  if (!progress)
    return (
      <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4" role="status" aria-label={t('Loading…')}>
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-[150px] w-full rounded-2xl" />
        ))}
      </div>
    );
  const weeks = weeklyTotals(progress.heatmap, 8);
  const hours = progress.totals.minutes / 60;
  const short = progress.totals.minutes < 60;
  return (
    <section aria-label={t('Your numbers')} className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
      <StatTile label={t('Sessions')} value={progress.totals.sessions} icon={CalendarDays} trend={weeks.map((w) => w.sessions)} trendLabel={t('Sessions per week, last 8 weeks')} hint={t('All time')} />
      <StatTile label={t('Time coding together')} value={short ? progress.totals.minutes : hours} decimals={short || hours >= 10 ? 0 : 1} suffix={t(short ? 'min' : 'h')} icon={Clock} trend={weeks.map((w) => w.minutes)} trendLabel={t('Minutes per week, last 8 weeks')} hint={t('All time')} />
      <StatTile label={t('Week streak')} value={progress.streak.current} suffix={t(progress.streak.current === 1 ? 'week' : 'weeks')} icon={Flame} hint={t('Longest: {0}', String(progress.streak.longest))} />
      <StatTile label={t(mentor ? 'Students mentored' : 'Mentors met')} value={progress.totals.people} icon={Users} hint={progress.totals.firstAt ? t('Since {0}', new Date(progress.totals.firstAt).toLocaleDateString(lang === 'hi' ? 'hi-IN' : undefined, { month: 'short', year: 'numeric' })) : t('No sessions yet')} />
    </section>
  );
}

// Everything else, for quick reach (Security lives on the profile card).
function MoreLinks({ mentor, admin }: { mentor: boolean; admin: boolean }) {
  const t = useT();
  const links = [
    { href: '/practice', label: 'Practice interview', icon: Bot },
    { href: '/search', label: 'Search sessions', icon: Search },
    { href: '/resources', label: 'Resources', icon: Library },
    { href: '/homework', label: 'Homework', icon: BookOpen },
    mentor ? { href: '/mentors', label: 'Mentor directory', icon: UserSearch } : { href: '/bookings', label: 'Bookings', icon: CalendarDays },
    { href: '/safety', label: 'Safety', icon: ShieldOff },
    ...(admin ? [{ href: '/admin', label: 'Admin', icon: Gavel }] : []),
  ];
  return (
    <nav aria-label={t('More')} className="flex flex-col gap-1 rounded-2xl border border-line p-3">
      <h2 className="px-2 pb-1 pt-1 text-xs font-semibold uppercase tracking-[0.12em] text-ink-500">{t('More')}</h2>
      <ul className="grid flex-1 auto-rows-fr grid-cols-2 gap-2">
        {links.map((l) => (
          <li key={l.href}>
            <Link href={l.href} className="flex h-full items-center gap-2 rounded-lg border border-line px-2.5 py-2 text-[13px] text-ink-300 transition-colors duration-fast hover:bg-ink-800/50 hover:text-ink-100">
              <l.icon aria-hidden="true" className="size-3.5 shrink-0" />
              <span className="truncate">{t(l.label)}</span>
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
