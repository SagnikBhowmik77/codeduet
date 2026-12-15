'use client';

import { Briefcase, CalendarCheck, CalendarPlus, Clock, EyeOff, Globe, Languages, MessageSquareQuote, Pencil, Search, Star, Trophy, UserRound, Video, X } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, DURATIONS, platformApi, type Leader, type Me, type MentorCard, type MentorProfile } from '@/lib/api';
import { AiOrb } from './AiOrb';
import { FormError } from './AuthShell';
import { errorText, PageShell } from './Progress';
import { ReportBlock } from './Safety';
import { useT } from '@/lib/i18n';
import { Button, cn } from './ui/Button';
import { Avatar, Badge, Card, Skeleton } from './ui/Data';
import { Field, Input, Select, Textarea } from './ui/Field';
import { DayStrip, Panel, ProfileCover, WEEKDAY_NAMES } from './ui/Panel';
import { EmptyState, ErrorState, PageHeader, TabPanel, Tabs } from './ui/States';

// Step 9J part 1 (redesigned in phase 6): finding a mentor, their page (cover, reviews, hours,
// booking) and the leaderboard.

export const WEEKDAYS = WEEKDAY_NAMES;
export const clock = (minute: number) => `${String(Math.floor(minute / 60) % 24).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;

export function Stars({ value, count, size = 'sm' }: { value: number | null; count?: number; size?: 'sm' | 'md' }) {
  const tr = useT();
  if (value === null) return <span className="text-xs text-ink-500">{tr('No ratings yet')}</span>;
  const full = Math.round(value);
  const icon = size === 'md' ? 'size-4' : 'size-3.5';
  return (
    <span className="inline-flex items-center gap-1.5 text-xs" role="img" aria-label={count !== undefined ? tr('{0} out of 5 stars, {1} ratings', value, count) : tr('{0} out of 5 stars', value)}>
      <span aria-hidden="true" className="inline-flex gap-0.5">
        {[0, 1, 2, 3, 4].map((i) => (
          <Star key={i} className={cn(icon, i < full ? 'fill-amber-300 text-amber-300' : 'fill-ink-800 text-ink-700')} strokeWidth={1.5} />
        ))}
      </span>
      <span aria-hidden="true" className="tabular-nums text-ink-300">
        {value.toFixed(1)}
        {count !== undefined && <span className="text-ink-500"> ({count})</span>}
      </span>
    </span>
  );
}

function Chip({ children }: { children: React.ReactNode }) {
  return <li className="rounded-md border border-line bg-ink-800/50 px-2 py-0.5 text-xs text-ink-300">{children}</li>;
}

function Fact({ icon: Icon, children }: { icon: typeof Clock; children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <Icon className="size-3.5 text-ink-500" aria-hidden="true" />
      {children}
    </span>
  );
}

function useMe() {
  const [me, setMe] = useState<Me | null>(null);
  useEffect(() => {
    api<{ user: Me }>('/api/me').then((r) => setMe(r.user), () => {});
  }, []);
  return me;
}

// ── Find a mentor ──

export function MentorDiscovery() {
  const tr = useT();
  const me = useMe();
  const [q, setQ] = useState('');
  const [skill, setSkill] = useState('');
  const [language, setLanguage] = useState('');
  const [minRating, setMinRating] = useState('');
  const [day, setDay] = useState('');
  const [data, setData] = useState<{ mentors: MentorCard[]; facets: { skills: string[]; languages: string[] } } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    // A short pause so typing does not send a request per key.
    const t = setTimeout(() => {
      platformApi
        .discover({ q: q.trim(), skill, language, minRating: minRating ? Number(minRating) : undefined, day: day === '' ? undefined : Number(day) })
        .then((r) => {
          setData(r);
          setError(null);
        })
        .catch((e) => setError(errorText(e)));
    }, 250);
    return () => clearTimeout(t);
  }, [q, skill, language, minRating, day, attempt]);

  const filtered = Boolean(q || skill || language || minRating || day);
  const clear = () => {
    setQ('');
    setSkill('');
    setLanguage('');
    setMinRating('');
    setDay('');
  };
  const n = data?.mentors.length ?? 0;

  return (
    <PageShell>
      <PageHeader
        eyebrow={tr('People')}
        title={tr('Find a mentor')}
        description={tr('Mentors who chose to be listed, best rated first. Open one to see their hours and book.')}
        actions={
          <>
            <Button asChild variant="secondary">
              <Link href="/leaderboard">
                <Trophy aria-hidden="true" />
                {tr('Leaderboard')}
              </Link>
            </Button>
            <Button asChild variant="ghost">
              <Link href="/bookings">
                <CalendarCheck aria-hidden="true" />
                {tr('Your bookings')}
              </Link>
            </Button>
          </>
        }
      />
      <Card role="search" className="flex flex-col gap-3 p-4 sm:p-5">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-ink-500" aria-hidden="true" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr('Search names, headlines, skills')} aria-label={tr('Search mentors')} className="pl-10" />
        </div>
        <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
          <Select value={skill} onChange={(e) => setSkill(e.target.value)} aria-label={tr('Skill')}>
            <option value="">{tr('Any skill')}</option>
            {data?.facets.skills.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </Select>
          <Select value={language} onChange={(e) => setLanguage(e.target.value)} aria-label={tr('Spoken language')}>
            <option value="">{tr('Any language')}</option>
            {data?.facets.languages.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </Select>
          <Select value={minRating} onChange={(e) => setMinRating(e.target.value)} aria-label={tr('Minimum rating')}>
            <option value="">{tr('Any rating')}</option>
            <option value="4.5">{tr('4.5 ★ and up')}</option>
            <option value="4">{tr('4 ★ and up')}</option>
            <option value="3">{tr('3 ★ and up')}</option>
          </Select>
          <Select value={day} onChange={(e) => setDay(e.target.value)} aria-label={tr('Available on')}>
            <option value="">{tr('Any day')}</option>
            {WEEKDAYS.map((d, i) => (
              <option key={d} value={i}>
                {tr(d)}
              </option>
            ))}
          </Select>
        </div>
        {filtered && (
          <div className="flex items-center justify-between gap-3 text-[13px] text-ink-300">
            <span aria-live="polite">{data ? (n === 1 ? tr('1 mentor matches') : tr('{0} mentors match', n)) : ''}</span>
            <Button variant="ghost" size="sm" onClick={clear}>
              <X aria-hidden="true" />
              {tr('Clear filters')}
            </Button>
          </div>
        )}
      </Card>

      {error && !data && <ErrorState body={tr(error)} onRetry={() => setAttempt((a) => a + 1)} />}
      {error && data && <FormError message={tr(error)} />}
      {!data && !error && (
        <ul className="grid-fill gap-4 [--col:20rem]" aria-label={tr('Loading mentors…')}>
          {[0, 1, 2].map((i) => (
            <li key={i}>
              <Card className="flex flex-col gap-4 p-5">
                <div className="flex items-center gap-3">
                  <Skeleton className="size-12 rounded-full" />
                  <div className="flex flex-1 flex-col gap-2">
                    <Skeleton className="w-1/2" />
                    <Skeleton className="h-3 w-3/4" />
                  </div>
                </div>
                <Skeleton className="h-3" />
                <Skeleton className="h-3 w-2/3" />
              </Card>
            </li>
          ))}
        </ul>
      )}
      {data && n === 0 &&
        (filtered ? (
          <EmptyState
            kind="search"
            title={tr('No mentors match')}
            body={tr('Try fewer filters.')}
            action={
              <Button variant="secondary" onClick={clear}>
                {tr('Clear filters')}
              </Button>
            }
          />
        ) : (
          <EmptyState
            kind="people"
            title={tr('No mentors listed yet')}
            body={tr('Mentors appear here once they list themselves. Meanwhile, practise an interview with the AI.')}
            action={
              <Button asChild variant="secondary">
                <Link href="/practice">{tr('Practice interview')}</Link>
              </Button>
            }
          />
        ))}
      {data && n > 0 && (
        <ul className="grid-fill gap-4 [--col:20rem]">
          {data.mentors.map((m) => (
            <li key={m.id}>
              <MentorTile m={m} />
            </li>
          ))}
        </ul>
      )}
      {data && n > 0 && n <= 6 && (
        <EmptyState
          kind="people"
          title={tr('That is everyone for now')}
          body={tr('No time that suits you? Practise an interview with the AI while you wait.')}
          action={
            <Button asChild variant="secondary">
              <Link href="/practice">{tr('Practice interview')}</Link>
            </Button>
          }
        />
      )}
      {me?.role === 'mentor' && (
        <p className="text-[13px] text-ink-500">
          {tr('You are a mentor: you do not appear here unless you list yourself in')}{' '}
          <Link href="/mentor-profile" className="text-accent underline underline-offset-2">
            {tr('your mentor page')}
          </Link>
          .
        </p>
      )}
    </PageShell>
  );
}

// One mentor in the list. `preview` (the mentor page settings) shows it without the link.
export function MentorTile({ m, preview }: { m: MentorCard; preview?: boolean }) {
  const tr = useT();
  const extra = m.skills.length - 5;
  return (
    <Card interactive={!preview} spotlight className="relative flex h-full flex-col gap-4 p-5">
      <div className="flex items-start gap-3">
        <Avatar name={m.fullName} src={m.avatarUrl} size={48} role="mentor" />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <h2 className="truncate text-[15px] font-semibold tracking-heading text-ink-100">
            {/* The whole card is the link (the ::after covers it), so there is one tab stop per mentor. */}
            {preview ? (
              m.fullName
            ) : (
              <Link href={`/mentors/${m.id}`} className="rounded-sm outline-none after:absolute after:inset-0 after:rounded-[inherit] focus-visible:after:ring-2 focus-visible:after:ring-accent">
                {m.fullName}
              </Link>
            )}
          </h2>
          {m.headline && <p className="truncate text-[13px] text-ink-300">{m.headline}</p>}
          <Stars value={m.ratingAvg} count={m.ratingCount} />
        </div>
      </div>
      {m.bio && <p className="line-clamp-2 text-[13px] leading-relaxed text-ink-300">{m.bio}</p>}
      {m.skills.length > 0 && (
        <ul className="flex flex-wrap gap-1.5" aria-label={tr('Skills')}>
          {m.skills.slice(0, 5).map((s) => (
            <Chip key={s}>{s}</Chip>
          ))}
          {extra > 0 && <Chip>+{extra}</Chip>}
        </ul>
      )}
      <div className="mt-auto flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-t border-line pt-3 text-xs text-ink-300">
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <Fact icon={Video}>{m.sessions === 1 ? tr('1 session') : tr('{0} sessions', m.sessions)}</Fact>
          {m.yearsExperience !== null && <Fact icon={Briefcase}>{tr('{0} yrs', m.yearsExperience)}</Fact>}
          {m.spokenLanguages.length > 0 && <Fact icon={Languages}>{m.spokenLanguages.join(', ')}</Fact>}
        </span>
        <DayStrip days={m.availableDays} />
      </div>
    </Card>
  );
}

// ── A mentor's page: cover, about, reviews, and (for students) booking ──

export function MentorPage({ id }: { id: string }) {
  const tr = useT();
  const me = useMe();
  const [m, setM] = useState<MentorProfile | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    platformApi.mentor(id).then(setM, (e) => setError(errorText(e)));
  }, [id]);

  if (error || !m) {
    return (
      <PageShell back="/mentors" backLabel="All mentors">
        {error ? (
          <EmptyState
            kind="lost"
            title={tr(error)}
            body={tr('They may have stopped listing themselves.')}
            action={
              <Button asChild variant="secondary">
                <Link href="/mentors">{tr('All mentors')}</Link>
              </Button>
            }
          />
        ) : (
          <Card className="overflow-hidden p-0" aria-label={tr('Loading…')}>
            <Skeleton className="h-36 rounded-none" />
            <div className="flex flex-col gap-3 p-6">
              <Skeleton className="-mt-14 size-20 rounded-full" />
              <Skeleton className="h-6 w-56" />
              <Skeleton className="w-80 max-w-full" />
            </div>
          </Card>
        )}
      </PageShell>
    );
  }
  const mine = me?.id === m.id;
  return (
    <PageShell back="/mentors" backLabel="All mentors">
      <ProfileCover
        seed={m.id}
        name={m.fullName}
        src={m.avatarUrl}
        role="mentor"
        actions={
          mine ? (
            <Button asChild variant="secondary" size="sm">
              <Link href="/mentor-profile">
                <Pencil aria-hidden="true" />
                {tr('Edit your page')}
              </Link>
            </Button>
          ) : null
        }
      >
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <h1 className="text-2xl font-semibold tracking-display sm:text-3xl">{m.fullName}</h1>
          {!m.listed && (
            <Badge tone="warning" icon={EyeOff}>
              {tr('Not listed')}
            </Badge>
          )}
        </div>
        {m.headline && <p className="text-[15px] text-ink-300">{m.headline}</p>}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-[13px] text-ink-300">
          <Stars value={m.ratingAvg} count={m.ratingCount} size="md" />
          <Fact icon={Video}>{m.sessions === 1 ? tr('1 session held') : tr('{0} sessions held', m.sessions)}</Fact>
          {m.yearsExperience !== null && <Fact icon={Briefcase}>{tr('{0} years of experience', m.yearsExperience)}</Fact>}
          {m.spokenLanguages.length > 0 && <Fact icon={Languages}>{tr('Speaks {0}', m.spokenLanguages.join(', '))}</Fact>}
          <Fact icon={Globe}>{m.timezone}</Fact>
        </div>
        {m.skills.length > 0 && (
          <ul className="flex flex-wrap gap-1.5" aria-label={tr('Skills')}>
            {m.skills.map((s) => (
              <Chip key={s}>{s}</Chip>
            ))}
          </ul>
        )}
        {!m.listed && <p className="text-[13px] text-amber-300">{tr('This is your page. It is not listed, so only you can see it.')}</p>}
      </ProfileCover>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
        <div className="fill-col flex min-w-0 flex-col gap-6">
          {m.bio && (
            <Panel title={tr('About')} icon={UserRound}>
              <p className="whitespace-pre-wrap text-sm leading-relaxed text-ink-100">{m.bio}</p>
            </Panel>
          )}
          <Reviews m={m} />
        </div>
        <div className="flex min-w-0 flex-col gap-4 lg:sticky lg:top-20">
          {me?.role === 'student' ? <BookPanel mentor={m} /> : <Hours mentor={m} />}
          {me && !mine && (
            <div className="px-1">
              <ReportBlock userId={m.id} name={m.fullName} />
            </div>
          )}
        </div>
      </div>
    </PageShell>
  );
}

function Reviews({ m }: { m: MentorProfile }) {
  const tr = useT();
  return (
    <Panel title={tr('Reviews')} icon={MessageSquareQuote} aside={m.ratingCount > 0 ? <span className="text-xs tabular-nums text-ink-500">{m.ratingCount === 1 ? tr('1 rating') : tr('{0} ratings', m.ratingCount)}</span> : undefined}>
      {m.ratingAvg !== null && (
        <div className="flex items-center gap-4 rounded-xl border border-line bg-ink-800/40 px-4 py-3">
          <span className="text-4xl font-semibold tabular-nums tracking-display text-ink-100">{m.ratingAvg.toFixed(1)}</span>
          <span className="flex flex-col gap-1">
            <Stars value={m.ratingAvg} size="md" />
            <span className="text-xs text-ink-500">{tr('Average from students after their sessions')}</span>
          </span>
        </div>
      )}
      {m.reviews.length === 0 ? (
        <EmptyState kind="chat" className="border-0 bg-transparent" title={tr('No reviews yet.')} body={tr('Students can rate a session once it has ended. Their words show up here.')} />
      ) : (
        <ul className="flex flex-col">
          {m.reviews.map((r, i) => (
            <li key={i} className="flex gap-3 border-t border-line py-3 first:border-0 first:pt-0 last:pb-0">
              <Avatar name={r.by} size={32} role="student" />
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm font-medium text-ink-100">{r.by}</span>
                  <span className="text-xs text-ink-500">{new Date(r.at).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}</span>
                </div>
                <Stars value={r.stars} />
                {r.comment && <p className="text-sm leading-relaxed text-ink-100">{r.comment}</p>}
              </div>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function Hours({ mentor: m }: { mentor: MentorProfile }) {
  const tr = useT();
  const byDay = WEEKDAYS.map((d, i) => ({ d, windows: m.availability.filter((w) => w.weekday === i) })).filter((x) => x.windows.length > 0);
  return (
    <Panel title={tr('Weekly hours')} description={tr('In {0}', m.timezone)} icon={Clock}>
      {byDay.length === 0 ? (
        <p className="text-sm text-ink-500">{tr('No hours set.')}</p>
      ) : (
        <dl className="flex flex-col">
          {byDay.map(({ d, windows }) => (
            <div key={d} className="flex items-baseline justify-between gap-4 border-t border-line py-2 text-sm first:border-0 first:pt-0">
              <dt className="text-ink-300">{tr(d)}</dt>
              <dd className="text-right tabular-nums text-ink-100">{windows.map((w) => `${clock(w.startMinute)}–${w.endMinute === 1440 ? '24:00' : clock(w.endMinute)}`).join(', ')}</dd>
            </div>
          ))}
        </dl>
      )}
    </Panel>
  );
}

// Free start times in your own time zone, grouped by day, then a topic and a note.
function BookPanel({ mentor: m }: { mentor: MentorProfile }) {
  const tr = useT();
  const router = useRouter();
  const [duration, setDuration] = useState<number>(60);
  const [starts, setStarts] = useState<string[] | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [topic, setTopic] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    setStarts(null);
    setPicked(null);
    platformApi.slots(m.id, duration).then(
      (r) => setStarts(r.starts),
      (e) => setError(errorText(e)),
    );
  }, [m.id, duration]);
  useEffect(() => {
    load();
  }, [load]);

  const byDay = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const s of starts ?? []) {
      const key = new Date(s).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
      map.set(key, [...(map.get(key) ?? []), s]);
    }
    return [...map.entries()];
  }, [starts]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!picked || !topic.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await platformApi.book({ mentorId: m.id, startsAt: picked, durationMinutes: duration, topic: topic.trim(), note: note.trim() });
      router.push('/bookings?sent=1');
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
      load(); // the time may have just gone
    }
  }

  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return (
    <Panel
      title={tr('Book a session')}
      description={tr('Times are in your time zone ({0}). The mentor accepts or declines your request.', zone)}
      icon={CalendarPlus}
      className="border-accent/25"
    >
      <Field label={tr('Length')}>
        <Select value={duration} onChange={(e) => setDuration(Number(e.target.value))}>
          {DURATIONS.map((d) => (
            <option key={d} value={d}>
              {d} {tr('minutes')}
            </option>
          ))}
        </Select>
      </Field>
      {starts === null && !error && (
        <div className="flex flex-col gap-2" role="status" aria-label={tr('Finding free times…')}>
          <Skeleton className="h-3 w-24" />
          <div className="flex gap-1.5">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-9 w-16 rounded-lg" />
            ))}
          </div>
        </div>
      )}
      {starts?.length === 0 && (
        <div className="flex flex-col gap-3">
          <p className="text-sm text-ink-500">{tr('No free times in the next two weeks for this length.')}</p>
          {/* Phase 5: something to do now instead. */}
          <Link href="/practice" className="flex items-center gap-3 rounded-xl border border-accent/30 bg-accent/5 px-3.5 py-3 transition-colors duration-fast hover:border-accent/60">
            <AiOrb size={32} />
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium text-ink-100">{tr('No mentor free? Practice with AI')}</span>
              <span className="block text-xs text-ink-300">{tr('A mock interview with hints and a score, right now.')}</span>
            </span>
          </Link>
        </div>
      )}
      {byDay.length > 0 && (
        <div className="-mx-1 flex max-h-72 flex-col gap-3 overflow-auto px-1" role="group" aria-label={tr('Free start times')}>
          {byDay.map(([d, list]) => (
            <div key={d}>
              <p className="mb-1.5 text-xs font-medium text-ink-300">{d}</p>
              <div className="flex flex-wrap gap-1.5">
                {list.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setPicked(s)}
                    aria-pressed={picked === s}
                    className={cn(
                      'h-9 rounded-lg border px-3 text-[13px] tabular-nums transition-colors duration-fast',
                      picked === s ? 'border-accent bg-accent/15 font-medium text-accent' : 'border-line-strong text-ink-100 hover:border-ink-500/60 hover:bg-ink-800/60',
                    )}
                  >
                    {new Date(s).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
      {picked && (
        <form onSubmit={submit} className="flex flex-col gap-3 border-t border-line pt-4">
          <Field label={tr('Topic')}>
            <Input value={topic} onChange={(e) => setTopic(e.target.value)} maxLength={120} placeholder={tr('What do you want to work on?')} />
          </Field>
          <Field label={tr('Note')} optional>
            <Textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} rows={3} placeholder={tr('Anything the mentor should know (optional)')} />
          </Field>
          <Button type="submit" loading={busy} disabled={!topic.trim()} className="w-full">
            {busy ? tr('Sending…') : tr('Request {0}', new Date(picked).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' }))}
          </Button>
        </form>
      )}
      <FormError message={tr(error)} />
    </Panel>
  );
}

// ── Leaderboard: the top three on a podium, then the rest as rows ──

export function Leaderboard() {
  const tr = useT();
  const [by, setBy] = useState<'rating' | 'sessions'>('rating');
  const [rows, setRows] = useState<Leader[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setRows(null);
    platformApi.leaderboard(by).then(
      (r) => {
        setRows(r);
        setError(null);
      },
      (e) => setError(errorText(e)),
    );
  }, [by]);
  return (
    <PageShell back="/mentors" backLabel="All mentors">
      <PageHeader
        eyebrow={tr('People')}
        title={tr('Mentor leaderboard')}
        description={by === 'rating' ? tr('Best rated. A few ratings count less than many: each score starts as if it had three 4-star ratings.') : tr('Most sessions held in the last 30 days.')}
      />
      <Tabs
        label={tr('Rank by')}
        value={by}
        onValueChange={(v) => setBy(v as 'rating' | 'sessions')}
        tabs={[
          { id: 'rating', label: tr('Top rated') },
          { id: 'sessions', label: tr('Most active') },
        ]}
      >
        {(['rating', 'sessions'] as const).map((k) => (
          <TabPanel key={k} value={k} className="flex flex-col gap-6 outline-none">
            {error && <FormError message={tr(error)} />}
            {!rows && !error && (
              <div className="grid gap-4 sm:grid-cols-3" role="status" aria-label={tr('Loading…')}>
                {[0, 1, 2].map((i) => (
                  <Skeleton key={i} className="h-40 rounded-2xl" />
                ))}
              </div>
            )}
            {rows?.length === 0 && (
              <EmptyState
                kind="trophy"
                title={k === 'rating' ? tr('No ratings yet') : tr('No sessions in the last 30 days')}
                body={k === 'rating' ? tr('Mentors show up here once students rate their sessions.') : tr('Mentors show up here after they hold a session.')}
              />
            )}
            {rows && rows.length > 0 && <Podium rows={rows.slice(0, 3)} by={k} />}
            {rows && rows.length > 3 && <Rest rows={rows.slice(3)} />}
          </TabPanel>
        ))}
      </Tabs>
    </PageShell>
  );
}

const MEDAL = ['bg-amber-300 text-ink-950', 'bg-ink-300 text-ink-950', 'bg-[#C98A5B] text-ink-950'];

function Podium({ rows, by }: { rows: Leader[]; by: 'rating' | 'sessions' }) {
  const tr = useT();
  return (
    <ol className="grid-fill gap-4 [--col:16rem]">
      {rows.map((r) => (
        <li key={r.id}>
          <Card interactive spotlight className={cn('relative flex h-full flex-col items-center gap-3 p-5 text-center', r.rank === 1 && 'border-accent/30 shadow-glow-sm')}>
            <span className={cn('absolute left-4 top-4 grid size-7 place-items-center rounded-full text-xs font-bold tabular-nums', MEDAL[r.rank - 1])}>
              <span className="sr-only">{tr('Rank')} </span>
              {r.rank}
            </span>
            <Avatar name={r.fullName} src={r.avatarUrl} size={r.rank === 1 ? 64 : 56} role="mentor" />
            <div className="flex min-w-0 flex-col gap-0.5">
              <h2 className="truncate text-[15px] font-semibold text-ink-100">
                <Link href={`/mentors/${r.id}`} className="rounded-sm outline-none after:absolute after:inset-0 after:rounded-[inherit] focus-visible:after:ring-2 focus-visible:after:ring-accent">
                  {r.fullName}
                </Link>
              </h2>
              {r.headline && <p className="line-clamp-2 text-xs text-ink-300">{r.headline}</p>}
            </div>
            <div className="mt-auto flex flex-col items-center gap-1">
              {by === 'rating' ? <Stars value={r.ratingAvg} count={r.ratingCount} /> : <span className="text-2xl font-semibold tabular-nums">{r.sessions30}</span>}
              <span className="text-xs text-ink-500">{by === 'rating' ? tr('{0} sessions in 30 days', r.sessions30) : tr('sessions in 30 days')}</span>
            </div>
          </Card>
        </li>
      ))}
    </ol>
  );
}

function Rest({ rows }: { rows: Leader[] }) {
  const tr = useT();
  return (
    <Card className="overflow-x-auto p-0">
      <table className="w-full min-w-[520px] text-sm">
        <thead className="border-b border-line text-left text-xs text-ink-500">
          <tr>
            <th scope="col" className="w-12 px-4 py-2.5 font-medium">
              #
            </th>
            <th scope="col" className="px-2 py-2.5 font-medium">
              {tr('Mentor')}
            </th>
            <th scope="col" className="px-2 py-2.5 font-medium">
              {tr('Rating')}
            </th>
            <th scope="col" className="px-2 py-2.5 text-right font-medium">
              {tr('30 days')}
            </th>
            <th scope="col" className="px-4 py-2.5 text-right font-medium">
              {tr('All sessions')}
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className="border-t border-line first:border-0 hover:bg-ink-800/40">
              <td className="px-4 py-3 tabular-nums text-ink-300">{r.rank}</td>
              <td className="px-2 py-3">
                <span className="flex items-center gap-3">
                  <Avatar name={r.fullName} src={r.avatarUrl} size={32} role="mentor" />
                  <span className="min-w-0">
                    <Link href={`/mentors/${r.id}`} className="font-medium text-ink-100 hover:underline">
                      {r.fullName}
                    </Link>
                    {r.headline && <span className="block truncate text-xs text-ink-500">{r.headline}</span>}
                  </span>
                </span>
              </td>
              <td className="px-2 py-3">
                <Stars value={r.ratingAvg} count={r.ratingCount} />
              </td>
              <td className="px-2 py-3 text-right tabular-nums">{r.sessions30}</td>
              <td className="px-4 py-3 text-right tabular-nums">{r.sessions}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}
