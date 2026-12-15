'use client';

import { CalendarClock, CalendarDays, ChevronLeft, ChevronRight, Copy, Check, Download, Rss } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { calendarApi, downloadText, sessionsApi, type ApiError, type Session } from '@/lib/api';
import { FormError } from './AuthShell';
import { errorText, PageShell } from './Progress';
import { useT } from '@/lib/i18n';
import { useAsk } from './ui/Ask';
import { Button, cn } from './ui/Button';
import { Avatar, Badge, Card, Skeleton, type Tone } from './ui/Data';
import { Input } from './ui/Field';
import { DateBlock, Panel } from './ui/Panel';
import { EmptyState, PageHeader } from './ui/States';

// The session calendar (step 9H, redesigned in phase 6): a month of your sessions (chips on wide
// screens, dots on phones), the chosen day's sessions beside it, what is coming up with a .ics file
// for each, and a private address calendar apps can subscribe to.

const pad = (n: number) => String(n).padStart(2, '0');
const dayKey = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const time = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
const when = (s: Session) => s.startedAt ?? s.scheduledAt;
const STATUS_DOT: Record<Session['status'], string> = { scheduled: 'bg-mentor', live: 'bg-student', ended: 'bg-ink-500', cancelled: 'bg-red-400' };
const STATUS_TEXT: Record<Session['status'], string> = { scheduled: 'Scheduled', live: 'Live now', ended: 'Ended', cancelled: 'Cancelled' };
const STATUS_TONE: Record<Session['status'], Tone> = { scheduled: 'accent', live: 'student', ended: 'neutral', cancelled: 'danger' };
const WEEK = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const withWhom = (s: Session, none: string) => (s.myRole === 'mentor' ? (s.student?.fullName ?? none) : s.mentor.fullName);

async function downloadIcs(s: Session, setError: (e: string | null) => void) {
  try {
    const { ics, filename } = await calendarApi.session(s.id);
    downloadText(filename, ics, 'text/calendar;charset=utf-8');
  } catch (e) {
    setError(errorText(e));
  }
}

function Feed() {
  const tr = useT();
  const { confirm, dialog } = useAsk();
  const [token, setToken] = useState<string | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    calendarApi.feed().then(setToken).catch((e) => setError(errorText(e)));
  }, []);
  async function run(fn: () => Promise<string | null>) {
    setBusy(true);
    setError(null);
    try {
      setToken(await fn());
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  const url = token ? calendarApi.feedUrl(token) : '';
  const local = /\/\/(localhost|127\.0\.0\.1)[:/]/.test(url);
  return (
    <Panel
      title={tr('Subscribe in your calendar app')}
      description={tr('A private address for Google Calendar (Other calendars → From URL), Outlook or Apple Calendar. New and changed sessions show up there by themselves. Anyone with the address can see your session times, so keep it to yourself.')}
      icon={Rss}
    >
      <FormError message={tr(error)} />
      {token === undefined && !error && <Skeleton className="h-10 rounded-xl" />}
      {token === null && (
        <Button loading={busy} onClick={() => run(calendarApi.newFeed)} className="self-start">
          {busy ? tr('Making it…') : tr('Make my calendar address')}
        </Button>
      )}
      {token && (
        <div className="flex flex-col gap-3">
          <div className="flex gap-2">
            <Input readOnly value={url} onFocus={(e) => e.target.select()} aria-label={tr('Your calendar address')} className="min-w-0 flex-1 font-mono text-xs" />
            <Button
              variant="secondary"
              onClick={() =>
                navigator.clipboard.writeText(url).then(() => {
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1200);
                })
              }
            >
              {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
              {copied ? tr('Copied') : tr('Copy')}
            </Button>
          </div>
          {local && <p className="text-xs text-amber-300">{tr('This address points at this computer, so only a calendar app here can read it. Online calendars can subscribe once CodeDuet’s server is on the internet.')}</p>}
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="secondary" disabled={busy} onClick={async () => (await confirm({ title: tr('Make a new address?'), description: tr('The old one stops working, so calendars using it stop updating.'), action: tr('Make a new address') })) && run(calendarApi.newFeed)}>
              {tr('Make a new address')}
            </Button>
            <Button size="sm" variant="danger" disabled={busy} onClick={async () => (await confirm({ title: tr('Turn the address off?'), description: tr('Calendars using it stop updating.'), action: tr('Turn off'), danger: true })) && run(async () => (await calendarApi.removeFeed()).token)}>
              {tr('Turn off')}
            </Button>
          </div>
        </div>
      )}
      {dialog}
    </Panel>
  );
}

export function CalendarPage() {
  const tr = useT();
  const router = useRouter();
  const [sessions, setSessions] = useState<Session[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [month, setMonth] = useState(() => {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), 1);
  });
  const [picked, setPicked] = useState(() => dayKey(new Date()));
  useEffect(() => {
    sessionsApi
      .list()
      .then(setSessions)
      .catch((e: ApiError) => {
        if (e.status === 401) router.replace('/login?next=/calendar');
        else setError(errorText(e));
      });
  }, [router]);

  const byDay = useMemo(() => {
    const m = new Map<string, Session[]>();
    for (const s of sessions ?? []) {
      const k = dayKey(new Date(when(s)));
      m.set(k, [...(m.get(k) ?? []), s]);
    }
    for (const list of m.values()) list.sort((a, b) => when(a).localeCompare(when(b)));
    return m;
  }, [sessions]);

  // Six weeks from the Monday on or before the 1st.
  const days = useMemo(() => {
    const first = new Date(month);
    first.setDate(1 - ((first.getDay() + 6) % 7));
    return Array.from({ length: 42 }, (_, i) => new Date(first.getFullYear(), first.getMonth(), first.getDate() + i));
  }, [month]);
  const today = dayKey(new Date());
  const upcoming = (sessions ?? []).filter((s) => s.status === 'scheduled' || s.status === 'live').sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt));
  const shift = (n: number) => setMonth((m) => new Date(m.getFullYear(), m.getMonth() + n, 1));
  const pickedList = byDay.get(picked) ?? [];
  const pickedDate = new Date(`${picked}T12:00:00`);
  const monthCount = days.filter((d) => d.getMonth() === month.getMonth()).reduce((n, d) => n + (byDay.get(dayKey(d))?.length ?? 0), 0);

  return (
    <PageShell>
      <PageHeader eyebrow={tr('Home')} title={tr('Calendar')} description={tr('Your sessions by day. Add one to your own calendar, or subscribe to all of them.')} />
      <FormError message={tr(error)} />
      {/* Dates are drawn in the visitor's own locale and time zone, which the server does not know:
          the month appears once the sessions have loaded in the browser, so both renders agree. */}
      {!sessions && !error ? (
        <div className="grid gap-6 2xl:grid-cols-[minmax(0,1fr)_380px]" role="status" aria-label={tr('Loading…')}>
          <Skeleton className="h-[560px] rounded-2xl" />
          <Skeleton className="h-64 rounded-2xl" />
        </div>
      ) : (
      <div className="grid gap-6 2xl:grid-cols-[minmax(0,1fr)_380px]">
        <Card className="flex min-w-0 flex-col gap-4 p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold tracking-heading" aria-live="polite">
                {month.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}
              </h2>
              <p className="text-xs text-ink-500">{sessions ? (monthCount === 1 ? tr('1 session this month') : tr('{0} sessions this month', monthCount)) : ' '}</p>
            </div>
            <div className="flex items-center gap-1">
              <Button size="icon-sm" variant="ghost" onClick={() => shift(-1)} aria-label={tr('Previous month')}>
                <ChevronLeft aria-hidden="true" />
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  setMonth(new Date(new Date().getFullYear(), new Date().getMonth(), 1));
                  setPicked(today);
                }}
              >
                {tr('Today')}
              </Button>
              <Button size="icon-sm" variant="ghost" onClick={() => shift(1)} aria-label={tr('Next month')}>
                <ChevronRight aria-hidden="true" />
              </Button>
            </div>
          </div>
          <div className="grid grid-cols-7 gap-1 text-sm">
            {WEEK.map((d) => (
              <div key={d} className="px-1.5 pb-1 text-[11px] font-medium uppercase tracking-wider text-ink-500">
                {tr(d)}
              </div>
            ))}
            {days.map((d) => {
              const k = dayKey(d);
              const list = byDay.get(k) ?? [];
              const other = d.getMonth() !== month.getMonth();
              const isToday = k === today;
              const isPicked = k === picked;
              const label = `${d.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}${list.length ? `, ${list.length === 1 ? tr('1 session') : tr('{0} sessions', list.length)}` : ''}`;
              return (
                <div
                  key={k}
                  className={cn(
                    'relative flex min-h-14 flex-col gap-1 rounded-lg border p-1 transition-colors duration-fast sm:min-h-24 sm:p-1.5',
                    other ? 'border-transparent bg-transparent' : 'border-line bg-ink-950/40',
                    isPicked && 'border-accent/60 bg-accent/[0.06]',
                  )}
                >
                  {/* The day number picks the day (one tab stop per day); session chips below open the session. */}
                  <button
                    type="button"
                    onClick={() => setPicked(k)}
                    aria-pressed={isPicked}
                    aria-label={label}
                    className={cn(
                      'grid size-6 place-items-center rounded-full text-xs tabular-nums outline-none after:absolute after:inset-0 after:rounded-lg focus-visible:after:ring-2 focus-visible:after:ring-accent sm:after:hidden',
                      isToday ? 'bg-accent font-semibold text-ink-950' : other ? 'text-ink-500' : 'text-ink-300 hover:bg-ink-800',
                    )}
                  >
                    {d.getDate()}
                  </button>
                  {/* Phones: a dot per session (up to three). */}
                  {list.length > 0 && (
                    <span className="flex gap-0.5 px-0.5 sm:hidden" aria-hidden="true">
                      {list.slice(0, 3).map((s) => (
                        <span key={s.id} className={cn('size-1.5 rounded-full', STATUS_DOT[s.status])} />
                      ))}
                    </span>
                  )}
                  <ul className="hidden flex-col gap-0.5 sm:flex">
                    {list.slice(0, 2).map((s) => (
                      <li key={s.id}>
                        <Link
                          href={`/session/${s.id}`}
                          title={`${s.title} · ${tr(STATUS_TEXT[s.status])}`}
                          className={cn('relative z-[1] flex items-center gap-1 truncate rounded-md bg-ink-800/70 px-1.5 py-0.5 text-[11px] hover:bg-ink-700', s.status === 'cancelled' && 'text-ink-500 line-through')}
                        >
                          <span aria-hidden="true" className={cn('size-1.5 shrink-0 rounded-full', STATUS_DOT[s.status])} />
                          <span className="tabular-nums text-ink-300">{time(when(s))}</span>
                          <span className="truncate text-ink-100">{s.title}</span>
                        </Link>
                      </li>
                    ))}
                    {list.length > 2 && (
                      <li>
                        <button type="button" onClick={() => setPicked(k)} className="relative z-[1] px-1.5 text-[11px] text-ink-300 hover:text-accent">
                          +{list.length - 2} {tr('more')}
                        </button>
                      </li>
                    )}
                  </ul>
                </div>
              );
            })}
          </div>
          <p className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-300">
            {(Object.keys(STATUS_TEXT) as Session['status'][]).map((st) => (
              <span key={st} className="flex items-center gap-1.5">
                <span aria-hidden="true" className={cn('size-2 rounded-full', STATUS_DOT[st])} />
                {tr(STATUS_TEXT[st])}
              </span>
            ))}
          </p>
        </Card>

        <div className="fill-col grid min-w-0 gap-6 md:grid-cols-2 2xl:flex 2xl:flex-col">
          <Panel
            title={pickedDate.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}
            description={picked === today ? tr('Today') : undefined}
            icon={CalendarDays}
            aside={pickedList.length > 0 ? <span className="text-xs tabular-nums text-ink-500">{pickedList.length}</span> : undefined}
          >
            {!sessions && !error && <Skeleton className="h-12 rounded-xl" />}
            {sessions && pickedList.length === 0 && <p className="text-sm text-ink-500">{tr('Nothing on this day.')}</p>}
            {pickedList.length > 0 && (
              <ul className="-mx-2 flex max-h-80 flex-col overflow-auto">
                {pickedList.map((s) => (
                  <li key={s.id}>
                    <Link href={`/session/${s.id}`} className="flex items-center gap-3 rounded-lg px-2 py-2 transition-colors duration-fast hover:bg-ink-800/60">
                      <span className="w-12 shrink-0 text-xs tabular-nums text-ink-300">{time(when(s))}</span>
                      <span className="min-w-0 flex-1">
                        <span className={cn('block truncate text-sm font-medium', s.status === 'cancelled' ? 'text-ink-500 line-through' : 'text-ink-100')}>{s.title}</span>
                        <span className="block truncate text-xs text-ink-500">{withWhom(s, tr('no student yet'))}</span>
                      </span>
                      <Badge tone={STATUS_TONE[s.status]} className="h-5 px-2 text-[11px]">
                        {tr(STATUS_TEXT[s.status])}
                      </Badge>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Panel>

          <Panel title={tr('Coming up')} icon={CalendarClock}>
            {!sessions && !error && <Skeleton className="h-16 rounded-xl" />}
            {sessions && !upcoming.length && <EmptyState kind="calendar" className="border-0 bg-transparent" title={tr('No sessions coming up.')} body={tr('Booked and scheduled sessions line up here, soonest first.')} />}
            {upcoming.length > 0 && (
              <ul className="flex flex-col">
                {upcoming.slice(0, 6).map((s) => (
                  <li key={s.id} className="flex items-center gap-3 border-t border-line py-3 first:border-0 first:pt-0 last:pb-0">
                    <DateBlock iso={s.scheduledAt} />
                    <Link href={`/session/${s.id}`} className="min-w-0 flex-1 hover:text-accent">
                      <span className="block truncate text-sm font-medium">{s.title}</span>
                      <span className="flex items-center gap-1.5 text-xs text-ink-300">
                        <Avatar name={withWhom(s, '?')} size={16} role={s.myRole === 'mentor' ? 'student' : 'mentor'} />
                        <span className="truncate">
                          {time(s.scheduledAt)} · {withWhom(s, tr('no student yet'))}
                        </span>
                      </span>
                    </Link>
                    <Button size="icon-sm" variant="ghost" onClick={() => downloadIcs(s, setError)} aria-label={tr('Add “{0}” to your calendar', s.title)}>
                      <Download aria-hidden="true" />
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>
      </div>
      )}
      <Feed />
    </PageShell>
  );
}
