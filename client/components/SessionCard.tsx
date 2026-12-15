'use client';

import { ArrowRight, Check, Copy, History, Radio } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { inviteUrl, sessionsApi, type ApiError, type Session } from '@/lib/api';
import { formatDuration, languageLabel } from '@/lib/format';
import { useLang, useT } from '@/lib/i18n';
import { useAsk } from './ui/Ask';
import { Button, cn } from './ui/Button';

export function StatusBadge({ status }: { status: Session['status'] }) {
  const tr = useT();
  const styles: Record<Session['status'], string> = {
    live: 'border-student/30 bg-student/10 text-student',
    scheduled: 'border-accent/30 bg-accent/10 text-accent',
    ended: 'border-line-strong bg-ink-800/70 text-ink-300',
    cancelled: 'border-line-strong bg-ink-800/70 text-ink-500',
  };
  const words: Record<Session['status'], string> = { live: 'Live', scheduled: 'Scheduled', ended: 'Ended', cancelled: 'Cancelled' };
  return (
    <span className={`inline-flex h-6 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 text-xs font-medium ${styles[status]}`}>
      {status === 'live' && <span className="size-1.5 animate-pulse rounded-full bg-student motion-reduce:animate-none" aria-hidden />}
      {tr(words[status])}
    </span>
  );
}

// Dates in the reader's language and time zone (only rendered after data loads, so no SSR mismatch).
export function useWhen() {
  const t = useT();
  const lang = useLang();
  const locale = lang === 'hi' ? 'hi-IN' : undefined;
  return (iso: string) => {
    const d = new Date(iso);
    const today = new Date();
    const tomorrow = new Date(today);
    tomorrow.setDate(today.getDate() + 1);
    const yesterday = new Date(today);
    yesterday.setDate(today.getDate() - 1);
    const time = d.toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' });
    const day =
      d.toDateString() === today.toDateString()
        ? t('Today')
        : d.toDateString() === tomorrow.toDateString()
          ? t('Tomorrow')
          : d.toDateString() === yesterday.toDateString()
            ? t('Yesterday')
            : d.toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'short' });
    return { day, time, weekday: d.toLocaleDateString(locale, { weekday: 'short' }), date: d.getDate(), month: d.toLocaleDateString(locale, { month: 'short' }) };
  };
}

// One live or upcoming session on the dashboard timeline: when, what, with whom, and the actions.
export function SessionCard({ session: s, onChanged }: { session: Session; onChanged: (s: Session) => void }) {
  const tr = useT();
  const when = useWhen();
  const { confirm, dialog } = useAsk();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const isMentor = s.myRole === 'mentor';
  const live = s.status === 'live';
  const partner = isMentor ? (s.student?.fullName ?? null) : s.mentor.fullName;
  const w = when(s.startedAt ?? s.scheduledAt);

  async function cancel() {
    if (!(await confirm({ title: tr('Cancel “{0}”?', s.title), action: tr('Cancel session'), danger: true }))) return;
    setBusy(true);
    setError(null);
    try {
      onChanged(await sessionsApi.cancel(s.id));
    } catch (err) {
      setError((err as ApiError).message);
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    if (!s.joinCode) return;
    await navigator.clipboard.writeText(inviteUrl(s.joinCode));
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <li className={cn('group relative flex flex-col gap-3 rounded-xl border p-4 transition-colors duration-fast sm:flex-row sm:items-center', live ? 'border-student/40 bg-student/[0.06]' : 'border-line bg-ink-950/40 hover:border-line-strong')}>
      <div aria-hidden="true" className={cn('hidden w-14 shrink-0 flex-col items-center rounded-lg border py-1.5 sm:flex', live ? 'border-student/40 text-student' : 'border-line-strong text-ink-300')}>
        <span className="text-2xs font-medium uppercase tracking-wider">{w.weekday}</span>
        <span className="text-lg font-semibold leading-tight text-ink-100">{w.date}</span>
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="truncate text-[15px] font-medium text-ink-100">{s.title}</h3>
          {live && (
            <span className="inline-flex h-6 items-center gap-1.5 rounded-full border border-student/30 bg-student/10 px-2.5 text-xs font-medium text-student">
              <Radio aria-hidden="true" className="size-3.5" />
              {tr('Live now')}
            </span>
          )}
        </div>
        <p className="mt-1 text-[13px] text-ink-300">
          {w.day}, {w.time} · {formatDuration(s.durationMinutes)} · {languageLabel[s.language]}
        </p>
        <p className="mt-0.5 text-[13px] text-ink-500">{isMentor ? (partner ? tr('Student: {0}', partner) : tr('Waiting for a student to join')) : tr('Mentor: {0}', partner)}</p>
        {error && (
          <p role="alert" className="mt-2 text-xs text-red-300">
            {tr(error)}
          </p>
        )}
        {dialog}
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        {isMentor && s.joinCode && (
          <Button type="button" size="sm" variant="secondary" onClick={() => void copy()}>
            {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
            {copied ? tr('Link copied') : tr('Copy invite link')}
          </Button>
        )}
        {isMentor && s.status === 'scheduled' && (
          <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => void cancel()}>
            {tr('Cancel')}
          </Button>
        )}
        <Button asChild size="sm" variant={live ? 'primary' : 'secondary'}>
          <Link href={`/session/${s.id}`}>
            {live ? tr('Join room') : tr('Open room')}
            <ArrowRight aria-hidden="true" />
          </Link>
        </Button>
      </div>
    </li>
  );
}

// A finished session: one line that opens its replay and AI recap.
export function PastSessionRow({ session: s }: { session: Session }) {
  const tr = useT();
  const when = useWhen();
  const w = when(s.endedAt ?? s.startedAt ?? s.scheduledAt);
  const cancelled = s.status === 'cancelled';
  const partner = s.myRole === 'mentor' ? s.student?.fullName : s.mentor.fullName;
  const body = (
    <>
      <span aria-hidden="true" className="grid size-8 shrink-0 place-items-center rounded-lg border border-line bg-ink-900 text-ink-500">
        <History className="size-4" />
      </span>
      <span className="min-w-0 flex-1">
        <span className={cn('block truncate text-sm', cancelled ? 'text-ink-500 line-through' : 'text-ink-100')}>{s.title}</span>
        <span className="block truncate text-xs text-ink-500">
          {w.day} · {cancelled ? tr('Cancelled') : partner ? tr('with {0}', partner) : tr('No one joined')}
        </span>
      </span>
      {!cancelled && <span className="text-xs text-ink-500 transition-colors duration-fast group-hover:text-accent">{tr('Recap')}</span>}
    </>
  );
  return (
    <li>
      {cancelled ? (
        <div className="flex items-center gap-3 rounded-lg px-2 py-2">{body}</div>
      ) : (
        <Link href={`/session/${s.id}?view=recap`} className="group flex items-center gap-3 rounded-lg px-2 py-2 transition-colors duration-fast hover:bg-ink-800/50">
          {body}
        </Link>
      )}
    </li>
  );
}
