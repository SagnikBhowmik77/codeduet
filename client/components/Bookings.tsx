'use client';

import { Ban, CalendarCheck, CalendarClock, CheckCircle2, Clock, Hourglass, Inbox, Send, Star, Users, XCircle, type LucideIcon } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { api, platformApi, type Booking, type Language, type Me, type SessionRating } from '@/lib/api';
import { FormError } from './AuthShell';
import { SoonLanguages } from './SoonLanguages';
import { errorText, PageShell } from './Progress';
import { useT } from '@/lib/i18n';
import { PushPrePrompt } from './Pwa';
import { useAsk } from './ui/Ask';
import { Button, cn } from './ui/Button';
import { Avatar, Badge, Skeleton, type Tone } from './ui/Data';
import { Input, Select } from './ui/Field';
import { DateBlock, Panel } from './ui/Panel';
import { EmptyState, PageHeader } from './ui/States';

// Step 9J (redesigned in phase 6): requests and bookings (both sides), and the student's rating of
// an ended session.

const STATUS: Record<string, { label: string; tone: Tone; icon: LucideIcon }> = {
  pending: { label: 'Waiting for the mentor', tone: 'warning', icon: Hourglass },
  expired: { label: 'Expired, not answered', tone: 'neutral', icon: Clock },
  accepted: { label: 'Booked', tone: 'success', icon: CalendarCheck },
  declined: { label: 'Declined', tone: 'danger', icon: XCircle },
  cancelled: { label: 'Cancelled', tone: 'neutral', icon: Ban },
};

// Things that need doing first: open requests, then upcoming sessions (soonest first), then the past.
const rank = (b: Booking) => {
  const future = Date.parse(b.startsAt) > Date.now();
  if (b.status === 'pending' && !b.expired) return 0;
  if (b.status === 'accepted' && future) return 1;
  return 2;
};
const order = (list: Booking[]) =>
  [...list].sort((a, b) => rank(a) - rank(b) || (rank(a) < 2 ? a.startsAt.localeCompare(b.startsAt) : b.startsAt.localeCompare(a.startsAt)));

export function BookingsPage() {
  const tr = useT();
  const [me, setMe] = useState<Me | null>(null);
  const [data, setData] = useState<{ incoming: Booking[]; outgoing: Booking[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const load = useCallback(() => {
    platformApi.bookings().then(setData, (e) => setError(errorText(e)));
  }, []);
  useEffect(() => {
    load();
    api<{ user: Me }>('/api/me').then((r) => setMe(r.user), () => {});
    const t = setTimeout(() => setSent(new URLSearchParams(window.location.search).has('sent')), 0);
    return () => clearTimeout(t);
  }, [load]);

  const replace = (b: Booking) => setData((d) => (d ? { incoming: d.incoming.map((x) => (x.id === b.id ? b : x)), outgoing: d.outgoing.map((x) => (x.id === b.id ? b : x)) } : d));
  const mentor = me?.role === 'mentor';
  const waiting = data?.incoming.filter((b) => b.status === 'pending' && !b.expired).length ?? 0;

  return (
    <PageShell>
      <PageHeader
        eyebrow={tr('Home')}
        title={tr('Bookings')}
        description={tr('Requests you sent or received. A booked session shows up in your sessions with both of you already in it.')}
        actions={
          !mentor ? (
            <Button asChild variant="secondary">
              <Link href="/mentors">
                <Users aria-hidden="true" />
                {tr('Find a mentor')}
              </Link>
            </Button>
          ) : null
        }
      />
      {sent && (
        <p role="status" className="flex items-center gap-2.5 rounded-xl border border-success/30 bg-success/10 px-4 py-3 text-sm text-success">
          <CheckCircle2 className="size-4 shrink-0" aria-hidden="true" />
          {tr('Request sent. You will see here when the mentor answers.')}
        </p>
      )}
      {/* Phase 5: push is asked for here, where a reminder obviously helps. */}
      {(sent || data?.outgoing.some((b) => b.status === 'accepted' && !b.expired) || data?.incoming.some((b) => b.status === 'accepted' && !b.expired)) && (
        <PushPrePrompt title="Get a reminder before your session?" body="We can nudge this device 10 minutes before it starts, and when your mentor answers. You can turn it off any time in Notifications." />
      )}
      <FormError message={tr(error)} />
      {!data && !error && (
        <div className="flex flex-col gap-3" role="status" aria-label={tr('Loading…')}>
          {[0, 1].map((i) => (
            <div key={i} className="card flex gap-4 p-5">
              <Skeleton className="h-16 w-14 rounded-xl" />
              <div className="flex flex-1 flex-col gap-2">
                <Skeleton className="w-1/3" />
                <Skeleton className="h-3 w-1/2" />
              </div>
            </div>
          ))}
        </div>
      )}
      {data && (mentor || data.incoming.length > 0) && (
        <List
          title={tr('Requests to you')}
          icon={Inbox}
          aside={waiting > 0 ? <Badge tone="warning">{waiting === 1 ? tr('1 to answer') : tr('{0} to answer', waiting)}</Badge> : undefined}
          items={data.incoming}
          side="mentor"
          onChange={replace}
        />
      )}
      {data && (!mentor || data.outgoing.length > 0) && <List title={tr('Your requests')} icon={Send} items={data.outgoing} side="student" onChange={replace} />}
      {data && data.incoming.length + data.outgoing.length > 0 && data.incoming.length + data.outgoing.length <= 4 && (
        <EmptyState
          kind="calendar"
          title={mentor ? tr('Want more requests?') : tr('Ready for the next one?')}
          body={mentor ? tr('Students can ask for any time inside your weekly hours. Open more of your week and you are easier to book.') : tr('Pick a mentor and a free time, and send your next request.')}
          action={
            <Button asChild variant="secondary">
              <Link href={mentor ? '/mentor-profile' : '/mentors'}>{mentor ? tr('Change your weekly hours') : tr('Browse mentors')}</Link>
            </Button>
          }
        />
      )}
    </PageShell>
  );
}

function List({ title, icon, aside, items, side, onChange }: { title: string; icon: LucideIcon; aside?: React.ReactNode; items: Booking[]; side: 'mentor' | 'student'; onChange: (b: Booking) => void }) {
  const tr = useT();
  return (
    <Panel title={title} icon={icon} aside={aside}>
      {items.length === 0 ? (
        side === 'student' ? (
          <EmptyState
            kind="calendar"
            className="border-0 bg-transparent py-6"
            title={tr('No requests yet')}
            body={tr('Pick a mentor and a free time. Your request waits here until they answer.')}
            action={
              <Button asChild variant="secondary">
                <Link href="/mentors">{tr('Find a mentor to book')}</Link>
              </Button>
            }
          />
        ) : (
          <EmptyState
            kind="calendar"
            className="border-0 bg-transparent py-6"
            title={tr('No requests yet')}
            body={tr('Students ask for times from your mentor page. List yourself and add weekly hours so they can.')}
            action={
              <Button asChild variant="secondary">
                <Link href="/mentor-profile">{tr('Your mentor page')}</Link>
              </Button>
            }
          />
        )
      ) : (
        <ul className="flex flex-col">
          {order(items).map((b) => (
            <Row key={b.id} b={b} side={side} onChange={onChange} />
          ))}
        </ul>
      )}
    </Panel>
  );
}

function Row({ b, side, onChange }: { b: Booking; side: 'mentor' | 'student'; onChange: (b: Booking) => void }) {
  const tr = useT();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [declining, setDeclining] = useState(false);
  const [reason, setReason] = useState('');
  const [language, setLanguage] = useState<Language>('javascript');
  const { confirm, dialog } = useAsk();
  const status = side === 'mentor' && b.status === 'pending' && !b.expired ? { ...STATUS.pending, label: 'Needs your answer' } : STATUS[b.expired ? 'expired' : b.status];
  const other = side === 'mentor' ? b.student : b.mentor;
  const future = Date.parse(b.startsAt) > Date.now();
  const done = rank(b) === 2;

  async function act(fn: () => Promise<Booking>) {
    setBusy(true);
    setError(null);
    try {
      onChange(await fn());
      setDeclining(false);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  const time = new Date(b.startsAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  return (
    <li className="flex gap-4 border-t border-line py-4 first:border-0 first:pt-0 last:pb-0">
      <DateBlock iso={b.startsAt} muted={done} />
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <p className={cn('min-w-0 font-medium', done ? 'text-ink-300' : 'text-ink-100')}>{b.topic}</p>
          <Badge tone={status.tone} icon={status.icon}>
            {tr(status.label)}
          </Badge>
        </div>
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-ink-300">
          <span className="inline-flex items-center gap-1.5">
            <Avatar name={other.fullName} size={20} role={side === 'mentor' ? 'student' : 'mentor'} />
            {tr('with')} {other.fullName}
          </span>
          <span aria-hidden="true">·</span>
          <span className="tabular-nums">
            {new Date(b.startsAt).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })}, {time}
          </span>
          <span aria-hidden="true">·</span>
          <span>
            {b.durationMinutes} {tr('min')}
          </span>
          {side === 'mentor' && b.status === 'cancelled' && b.cancelledBy === b.studentId && <span>{tr(' · cancelled by the student')}</span>}
          {side === 'student' && b.status === 'cancelled' && b.cancelledBy === b.mentorId && <span>{tr(' · cancelled by the mentor')}</span>}
        </p>
        {b.note && <p className="whitespace-pre-wrap border-l-2 border-line-strong pl-3 text-[13px] italic text-ink-300">{b.note}</p>}
        {b.status === 'declined' && b.declineReason && (
          <p className="text-[13px] text-ink-300">
            {tr('Reason:')} {b.declineReason}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2">
          {b.status === 'accepted' && b.sessionId && (
            <Button asChild size="sm" variant={future ? 'primary' : 'secondary'}>
              <Link href={`/session/${b.sessionId}`}>
                <CalendarClock aria-hidden="true" />
                {tr('Open the session')}
              </Link>
            </Button>
          )}
          {side === 'mentor' && b.status === 'pending' && !b.expired && !declining && (
            <>
              <Select value={language} onChange={(e) => setLanguage(e.target.value as Language)} aria-label={tr('Session language')} className="w-36 [&_select]:h-8 [&_select]:text-[13px]">
                <option value="javascript">{tr('JavaScript')}</option>
                <option value="python">{tr('Python')}</option>
                <SoonLanguages />
              </Select>
              <Button size="sm" loading={busy} onClick={() => void act(() => platformApi.accept(b.id, language))}>
                {tr('Accept')}
              </Button>
              <Button size="sm" variant="secondary" disabled={busy} onClick={() => setDeclining(true)}>
                {tr('Decline')}
              </Button>
            </>
          )}
          {declining && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void act(() => platformApi.decline(b.id, reason));
              }}
              className="flex w-full flex-wrap items-center gap-2"
            >
              <Input autoFocus value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} placeholder={tr('Reason (optional, the student sees it)')} aria-label={tr('Reason')} className="h-8 min-w-0 flex-1 basis-56 text-[13px]" />
              <Button size="sm" variant="danger" loading={busy}>
                {tr('Decline request')}
              </Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => setDeclining(false)}>
                {tr('Back')}
              </Button>
            </form>
          )}
          {(b.status === 'pending' || b.status === 'accepted') && !b.expired && future && !declining && (
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={async () => {
                const booked = b.status === 'accepted';
                const title = booked ? tr('Cancel this booked session for both of you?') : side === 'student' ? tr('Withdraw this request?') : tr('Cancel this request?');
                if (await confirm({ title, description: b.topic || undefined, action: booked ? tr('Cancel session') : side === 'student' ? tr('Withdraw') : tr('Cancel request'), danger: true })) void act(() => platformApi.cancel(b.id));
              }}
            >
              {b.status === 'accepted' ? tr('Cancel session') : side === 'student' ? tr('Withdraw') : tr('Cancel')}
            </Button>
          )}
        </div>
        {error && (
          <p role="alert" className="text-xs text-red-300">
            {tr(error)}
          </p>
        )}
        {dialog}
      </div>
    </li>
  );
}

// Under an ended session: the student rates the mentor (and may change it); the mentor sees it.
export function RateSession({ sessionId }: { sessionId: string }) {
  const tr = useT();
  const [state, setState] = useState<{ canRate: boolean; rating: SessionRating | null } | null>(null);
  const [stars, setStars] = useState(0);
  const [hover, setHover] = useState(0);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  useEffect(() => {
    platformApi.rating(sessionId).then(
      (r) => {
        setState(r);
        if (r.rating) {
          setStars(r.rating.stars);
          setComment(r.rating.comment);
        }
      },
      () => setState(null),
    );
  }, [sessionId]);

  if (!state) return null;
  if (!state.canRate) {
    if (!state.rating) return null;
    const given = state.rating.stars;
    return (
      <p className="flex flex-wrap items-center gap-2 text-[13px] text-ink-300">
        {tr('The student rated this session')}
        <span className="inline-flex gap-0.5" role="img" aria-label={tr('{0} out of 5 stars', given)}>
          {[1, 2, 3, 4, 5].map((n) => (
            <Star key={n} aria-hidden="true" className={cn('size-3.5', n <= given ? 'fill-amber-300 text-amber-300' : 'fill-ink-800 text-ink-700')} strokeWidth={1.5} />
          ))}
        </span>
        {state.rating.comment && <span className="italic">“{state.rating.comment}”</span>}
      </p>
    );
  }
  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!stars) return;
    setBusy(true);
    try {
      const r = await platformApi.rate(sessionId, stars, comment.trim());
      setState({ canRate: true, rating: r });
      setNote({ kind: 'ok', text: 'Thanks, your rating is saved.' });
    } catch (err) {
      setNote({ kind: 'error', text: errorText(err) });
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={save} className="card flex flex-wrap items-center gap-3 px-4 py-3 text-sm">
      <span className="font-medium text-ink-100">{state.rating ? tr('Your rating') : tr('How was this session?')}</span>
      <span role="radiogroup" aria-label={tr('Stars')} className="flex" onMouseLeave={() => setHover(0)}>
        {[1, 2, 3, 4, 5].map((n) => (
          <button
            key={n}
            type="button"
            role="radio"
            aria-checked={stars === n}
            aria-label={tr('{0} star{1}', n, n === 1 ? '' : 's')}
            onMouseEnter={() => setHover(n)}
            onClick={() => setStars(n)}
            className="grid size-8 place-items-center rounded-lg transition-transform duration-fast hover:scale-110"
          >
            <Star aria-hidden="true" className={cn('size-5', (hover || stars) >= n ? 'fill-amber-300 text-amber-300' : 'fill-transparent text-ink-500')} strokeWidth={1.5} />
          </button>
        ))}
      </span>
      <Input value={comment} onChange={(e) => setComment(e.target.value)} maxLength={1000} placeholder={tr('A few words for other students (optional)')} aria-label={tr('Comment')} className="h-9 min-w-0 flex-1 basis-48 text-[13px]" />
      <Button size="sm" loading={busy} disabled={!stars}>
        {busy ? tr('Saving…') : state.rating ? tr('Update') : tr('Rate')}
      </Button>
      {note && (
        <span role="status" className={cn('text-xs', note.kind === 'error' ? 'text-red-300' : 'text-success')}>
          {tr(note.text)}
        </span>
      )}
    </form>
  );
}
