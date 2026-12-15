'use client';

import { CalendarClock, Clock, Code2, DoorOpen, Lock, Mail } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { api, sessionsApi, type ApiError, type InvitePreview, type Me } from '@/lib/api';
import { formatDuration, formatWhen, languageLabel } from '@/lib/format';
import { useSocketEvent } from '@/lib/socket';
import { AuthShell, FormError, SubmitButton } from './AuthShell';
import { StatusBadge } from './SessionCard';
import { Button } from './ui/Button';
import { Avatar, Skeleton } from './ui/Data';
import { Field, PasswordInput } from './ui/Field';
import { useT } from '@/lib/i18n';

// The invite page /s/<code> (redesign, phase 4): who invited you, to what, when; then one clear
// action: join, ask to join (waiting room), or wait to be let in.

type State = { kind: 'loading' } | { kind: 'ready'; invite: InvitePreview; me: Me } | { kind: 'error'; message: string };

// How often a waiting student re-checks, in case the "let in" event was missed.
const WAIT_POLL_MS = 4000;

export function Invite({ code }: { code: string }) {
  const tr = useT();
  const router = useRouter();
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [joining, setJoining] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);

  // Loads the invite; anyone already part of the session (its mentor, the student who joined, or a
  // waiting student who was just let in) goes straight in.
  const load = useCallback(async () => {
    const [invite, { user }] = await Promise.all([sessionsApi.preview(code), api<{ user: Me }>('/api/me')]);
    if (invite.sessionId) router.replace(`/session/${invite.sessionId}`);
    else setState({ kind: 'ready', invite, me: user });
  }, [code, router]);

  useEffect(() => {
    load().catch((err: ApiError) => setState({ kind: 'error', message: err.message }));
  }, [load]);

  const waiting = state.kind === 'ready' && state.invite.request === 'pending' && !state.invite.seatTaken;

  // While waiting: the mentor's answer arrives as "waiting:decided"; polling covers a missed event.
  useSocketEvent('waiting:decided', () => {
    if (waiting) void load().catch(() => {});
  });
  useEffect(() => {
    if (!waiting) return;
    const t = setInterval(() => void load().catch(() => {}), WAIT_POLL_MS);
    return () => clearInterval(t);
  }, [waiting, load]);

  async function join(password: string) {
    setJoining(true);
    setJoinError(null);
    try {
      const r = await sessionsApi.join(code, password || undefined);
      if ('session' in r) {
        router.replace(`/session/${r.session.id}`);
        return;
      }
      await load();
    } catch (err) {
      setJoinError((err as ApiError).message);
    }
    setJoining(false);
  }

  async function stopWaiting() {
    await sessionsApi.leaveWaiting(code).catch(() => {});
    await load().catch(() => {});
  }

  if (state.kind === 'loading')
    return (
      <AuthShell title={tr('Opening invite…')} subtitle={tr('One moment.')} icon={<Mail />}>
        <div className="flex flex-col gap-3" role="status" aria-label={tr('Opening invite…')}>
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-11 w-full" />
        </div>
      </AuthShell>
    );
  if (state.kind === 'error')
    return (
      <AuthShell title={tr('This invite can’t be opened')} subtitle={tr('The link may be mistyped, or the session was removed.')} icon={<Mail />}>
        <div className="flex flex-col gap-4">
          <FormError message={state.message} />
          <Button asChild variant="secondary" size="lg" className="w-full">
            <Link href="/dashboard">{tr('Go to your dashboard')}</Link>
          </Button>
        </div>
      </AuthShell>
    );
  return <InviteCard invite={state.invite} me={state.me} joining={joining} joinError={joinError} onJoin={join} onStopWaiting={stopWaiting} />;
}

function InviteCard({
  invite,
  me,
  joining,
  joinError,
  onJoin,
  onStopWaiting,
}: {
  invite: InvitePreview;
  me: Me;
  joining: boolean;
  joinError: string | null;
  onJoin: (password: string) => void;
  onStopWaiting: () => void;
}) {
  const tr = useT();
  const [password, setPassword] = useState('');
  const [touched, setTouched] = useState(false);
  const over = invite.status === 'ended' || invite.status === 'cancelled';
  let blocker: string | null = null;
  if (over) blocker = invite.status === 'ended' ? 'This session has already ended.' : 'This session was cancelled by the mentor.';
  else if (me.role !== 'student') blocker = 'This invite is for a student. You are signed in as a mentor.';
  else if (invite.seatTaken) blocker = 'Another student has already joined this 1-on-1 session.';
  else if (invite.request === 'denied') blocker = '{0} did not let you in to this session.';
  const name = me.fullName || tr('student');
  const passwordError = touched && invite.needsPassword && !password ? tr('Enter the session password your mentor gave you.') : null;

  const facts = [
    { icon: CalendarClock, label: 'When', value: formatWhen(invite.scheduledAt) },
    { icon: Clock, label: 'Length', value: formatDuration(invite.durationMinutes) },
    { icon: Code2, label: 'Language', value: languageLabel[invite.language] },
  ];

  return (
    <AuthShell
      title={invite.title}
      subtitle={tr('{0} invited you to a 1-on-1 session.', invite.mentorName)}
      footer={
        <Link href="/dashboard" className="text-ink-300 underline-offset-4 hover:text-ink-100 hover:underline">
          {tr('Go to your dashboard')}
        </Link>
      }
    >
      <div className="flex flex-col gap-6">
        <div className="flex items-center gap-3 rounded-xl border border-line bg-ink-950/50 p-3">
          <Avatar name={invite.mentorName} size={40} role="mentor" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium text-ink-100">{invite.mentorName}</p>
            <p className="text-xs text-ink-500">{tr('Mentor')}</p>
          </div>
          <StatusBadge status={invite.status} />
        </div>

        <dl className="grid grid-cols-3 gap-2">
          {facts.map((f) => (
            <div key={f.label} className="rounded-xl border border-line bg-ink-950/50 p-3">
              <dt className="flex items-center gap-1.5 text-xs text-ink-500">
                <f.icon aria-hidden="true" className="size-3.5" />
                {tr(f.label)}
              </dt>
              <dd className="mt-1 text-sm text-ink-100">{f.value}</dd>
            </div>
          ))}
        </dl>

        {blocker ? (
          <FormError message={tr(blocker, invite.mentorName)} />
        ) : invite.request === 'pending' ? (
          <div className="flex flex-col gap-3 rounded-xl border border-student/30 bg-student/10 p-4" role="status">
            <p className="flex items-center gap-2 text-sm font-medium text-student">
              <span className="size-2 animate-pulse rounded-full bg-student motion-reduce:animate-none" aria-hidden />
              {tr('Waiting for {0} to let you in…', invite.mentorName)}
            </p>
            <p className="text-xs leading-relaxed text-ink-300">{tr('Keep this page open. You will go into the room as soon as you are admitted.')}</p>
            <Button type="button" variant="ghost" size="sm" className="self-start" onClick={onStopWaiting}>
              {tr('Stop waiting')}
            </Button>
          </div>
        ) : (
          <form
            className="flex flex-col gap-4"
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              setTouched(true);
              if (invite.needsPassword && !password) return;
              onJoin(password);
            }}
          >
            {invite.needsPassword && (
              <Field label={tr('Session password')} error={passwordError} hint={tr('Your mentor shares it separately from the link.')}>
                <PasswordInput value={password} onChange={(e) => setPassword(e.target.value)} onBlur={() => setTouched(true)} maxLength={64} autoComplete="off" />
              </Field>
            )}
            {invite.waitingRoom && (
              <p className="flex items-start gap-2 text-xs leading-relaxed text-ink-300">
                <DoorOpen aria-hidden="true" className="mt-px size-4 shrink-0 text-ink-500" />
                {tr('This session has a waiting room: {0} lets you in.', invite.mentorName)}
              </p>
            )}
            {invite.needsPassword && !invite.waitingRoom && (
              <p className="flex items-start gap-2 text-xs leading-relaxed text-ink-300">
                <Lock aria-hidden="true" className="mt-px size-4 shrink-0 text-ink-500" />
                {tr('This session is protected with a password.')}
              </p>
            )}
            <FormError message={joinError} />
            <SubmitButton busy={joining}>{invite.waitingRoom ? tr('Ask to join as {0}', name) : tr('Join as {0}', name)}</SubmitButton>
            {me.isGuest && <p className="text-center text-xs text-ink-500">{tr('You are joining as a guest. You can save your account with an email afterwards.')}</p>}
          </form>
        )}
      </div>
    </AuthShell>
  );
}
