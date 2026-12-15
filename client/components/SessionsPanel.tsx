'use client';

import { ArrowRight, CalendarDays, Link2, Plus } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { sessionsApi, type ApiError, type Language, type Me, type Session, type SessionTemplate, type TemplateId } from '@/lib/api';
import { toLocalInput } from '@/lib/format';
import { useSocketEvent } from '@/lib/socket';
import { useT } from '@/lib/i18n';
import { FormError } from './AuthShell';
import { SoonLanguages } from './SoonLanguages';
import { PastSessionRow, SessionCard } from './SessionCard';
import { Button, cn } from './ui/Button';
import { Card, Skeleton } from './ui/Data';
import { Checkbox, Field, Input, Select } from './ui/Field';
import { Modal, ModalContent } from './ui/Overlay';
import { EmptyState, ErrorState } from './ui/States';

// The dashboard's sessions card (redesign, phase 3): what is live, what is coming up as a timeline,
// and the last few finished sessions, each opening its replay and AI recap.

const PAST_SHOWN = 5;

export function SessionsPanel({ me, onLoaded }: { me: Me; onLoaded?: (sessions: Session[]) => void }) {
  const tr = useT();
  const [sessions, setSessions] = useState<Session[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const load = useCallback(() => {
    sessionsApi.list().then(
      (list) => {
        setSessions(list);
        setError(null);
      },
      (err: ApiError) => setError(err.message),
    );
  }, []);

  useEffect(load, [load]);
  useEffect(() => {
    if (sessions) onLoaded?.(sessions);
  }, [sessions, onLoaded]);
  // A student joined, a session started or ended somewhere else: refresh the list.
  useSocketEvent('session:changed', load);

  const upsert = (s: Session) => setSessions((list) => (list ? [s, ...list.filter((x) => x.id !== s.id)] : [s]));
  const mentor = me.role === 'mentor';
  const live = sessions?.filter((s) => s.status === 'live') ?? [];
  const upcoming = (sessions?.filter((s) => s.status === 'scheduled') ?? []).sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt));
  const past = (sessions?.filter((s) => s.status === 'ended' || s.status === 'cancelled') ?? []).sort((a, b) => (b.endedAt ?? b.scheduledAt).localeCompare(a.endedAt ?? a.scheduledAt));
  const current = [...live, ...upcoming];

  return (
    <Card className="flex flex-col gap-5 p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold tracking-heading">{tr('Your sessions')}</h2>
          <p className="mt-0.5 text-sm text-ink-300">{mentor ? tr('Create a session, then send the invite link to your student.') : tr('Got an invite link from your mentor? Open it, or paste it here.')}</p>
        </div>
        {mentor && (
          <Button type="button" onClick={() => setCreating(true)}>
            <Plus aria-hidden="true" />
            {tr('New session')}
          </Button>
        )}
      </div>
      {!mentor && <JoinByLink />}

      {error && <ErrorState title={tr('Could not load your sessions')} body={tr(error)} onRetry={load} />}
      {!sessions && !error && (
        <div className="flex flex-col gap-2" role="status" aria-label={tr('Loading sessions…')}>
          <Skeleton className="h-[88px] w-full" />
          <Skeleton className="h-[88px] w-full" />
        </div>
      )}

      {sessions && (
        <>
          <section aria-labelledby="upcoming-h" className="flex flex-col gap-3">
            <h3 id="upcoming-h" className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.12em] text-ink-500">
              {tr('Coming up')}
              {current.length > 0 && <span className="rounded-full bg-ink-800 px-1.5 py-px text-2xs text-ink-300">{current.length}</span>}
            </h3>
            {current.length ? (
              <ul className="flex flex-col gap-2">
                {current.map((s) => (
                  <SessionCard key={s.id} session={s} onChanged={upsert} />
                ))}
              </ul>
            ) : (
              <EmptyState
                kind="calendar"
                title={tr(mentor ? 'Nothing scheduled yet' : 'No sessions booked yet')}
                body={tr(mentor ? 'Start one now, or schedule it for later and share the link.' : 'Book a time with a mentor, or open the invite link your mentor sent you.')}
                action={
                  mentor ? (
                    <Button type="button" onClick={() => setCreating(true)}>
                      <Plus aria-hidden="true" />
                      {tr('New session')}
                    </Button>
                  ) : (
                    <Button asChild>
                      <Link href="/mentors">{tr('Find a mentor')}</Link>
                    </Button>
                  )
                }
                className="py-8"
              />
            )}
          </section>

          {past.length > 0 && (
            <section aria-labelledby="past-h" className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between">
                <h3 id="past-h" className="text-xs font-semibold uppercase tracking-[0.12em] text-ink-500">
                  {tr('Recent')}
                </h3>
                <Link href="/calendar" className="inline-flex items-center gap-1 text-xs text-ink-300 transition-colors duration-fast hover:text-ink-100">
                  <CalendarDays aria-hidden="true" className="size-3.5" />
                  {tr('All sessions ({0})', String(past.length))}
                </Link>
              </div>
              <ul className="-mx-2 flex flex-col">
                {past.slice(0, PAST_SHOWN).map((s) => (
                  <PastSessionRow key={s.id} session={s} />
                ))}
              </ul>
            </section>
          )}
        </>
      )}

      {mentor && (
        <Modal open={creating} onOpenChange={setCreating}>
          {creating && (
            <ModalContent title={tr('New session')} description={tr('Create a session, then send the invite link to your student.')} className="max-w-xl">
              <NewSessionForm
                onCreated={(s) => {
                  upsert(s);
                  setCreating(false);
                }}
                onCancel={() => setCreating(false)}
              />
            </ModalContent>
          )}
        </Modal>
      )}
    </Card>
  );
}

const durations = [30, 45, 60, 90, 120];

function NewSessionForm({ onCreated, onCancel }: { onCreated: (s: Session) => void; onCancel: () => void }) {
  const tr = useT();
  const [title, setTitle] = useState('');
  const [language, setLanguage] = useState<Language>('javascript');
  const [when, setWhen] = useState<'now' | 'later'>('now');
  const [at, setAt] = useState(() => {
    // Default "later" time: the next quarter hour, at least 15 minutes from now.
    const d = new Date(Date.now() + 15 * 60_000);
    d.setMinutes(Math.ceil(d.getMinutes() / 15) * 15, 0, 0);
    return toLocalInput(d);
  });
  const [minutes, setMinutes] = useState(60);
  const [templates, setTemplates] = useState<SessionTemplate[]>([]);
  const [template, setTemplate] = useState<TemplateId | null>(null);
  const [waitingRoom, setWaitingRoom] = useState(false);
  const [password, setPassword] = useState('');
  const [titleTouched, setTitleTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    sessionsApi.templates().then(setTemplates, () => {});
  }, []);

  // Picking a template fills in the title and length (both can still be changed).
  function pick(t: SessionTemplate | null) {
    setTemplate(t?.id ?? null);
    if (!t) return;
    if (!title.trim() || templates.some((x) => x.title === title)) setTitle(t.title);
    setMinutes(t.minutes);
  }

  const titleError = titleTouched && !title.trim() ? tr('Give the session a title.') : null;
  const passwordError = password && password.length < 4 ? tr('A session password needs at least 4 characters.') : null;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setTitleTouched(true);
    setError(null);
    if (!title.trim() || passwordError) return;
    if (when === 'later' && !at) return setError('Pick a date and time.');
    setBusy(true);
    try {
      const s = await sessionsApi.create({
        title: title.trim(),
        language,
        durationMinutes: minutes,
        ...(when === 'later' ? { scheduledAt: new Date(at).toISOString() } : {}),
        ...(template ? { template } : {}),
        ...(waitingRoom ? { waitingRoom } : {}),
        ...(password ? { password } : {}),
      });
      onCreated(s);
    } catch (err) {
      setError((err as ApiError).message);
      setBusy(false);
    }
  }

  const choice = (on: boolean) => cn('h-9 rounded-xl border px-3.5 text-sm transition-colors duration-fast', on ? 'border-accent/70 bg-accent/10 text-ink-100' : 'border-line-strong text-ink-300 hover:border-ink-500/60 hover:text-ink-100');
  return (
    <form onSubmit={submit} className="flex flex-col gap-5" noValidate>
      {templates.length > 0 && (
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 text-[13px] font-medium text-ink-100">
            {tr('Start from a template')} <span className="font-normal text-ink-500">{tr('(optional)')}</span>
          </legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {templates.map((t) => {
              const on = template === t.id;
              return (
                <button type="button" key={t.id} aria-pressed={on} onClick={() => pick(on ? null : t)} className={cn('rounded-xl border p-3 text-left transition-colors duration-fast', on ? 'border-accent/70 bg-accent/10' : 'border-line-strong hover:border-ink-500/60')}>
                  <span className="block text-sm font-medium text-ink-100">{t.name}</span>
                  <span className="mt-0.5 block text-xs leading-relaxed text-ink-300">{t.blurb}</span>
                  <span className="mt-1.5 block text-2xs text-ink-500">{tr('{0} agenda items · {1} goals · starter code', String(t.agenda.length), String(t.goals.length))}</span>
                </button>
              );
            })}
          </div>
        </fieldset>
      )}
      <Field label={tr('Title')} error={titleError}>
        <Input value={title} onChange={(e) => setTitle(e.target.value)} onBlur={() => setTitleTouched(true)} maxLength={120} placeholder={tr('e.g. Two pointers practice')} autoFocus />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={tr('Language')}>
          <Select value={language} onChange={(e) => setLanguage(e.target.value as Language)}>
            <option value="javascript">{tr('JavaScript')}</option>
            <option value="python">{tr('Python')}</option>
            <SoonLanguages />
          </Select>
        </Field>
        <Field label={tr('Length')}>
          <Select value={minutes} onChange={(e) => setMinutes(Number(e.target.value))}>
            {[...new Set([...durations, minutes])]
              .sort((a, b) => a - b)
              .map((m) => (
                <option key={m} value={m}>
                  {m < 60 ? tr('{0} minutes', m) : m === 60 ? tr('1 hour') : tr('{0} hours', m / 60)}
                </option>
              ))}
          </Select>
        </Field>
      </div>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-[13px] font-medium text-ink-100">{tr('When')}</legend>
        <div className="flex flex-wrap gap-2">
          <button type="button" aria-pressed={when === 'now'} onClick={() => setWhen('now')} className={choice(when === 'now')}>
            {tr('Now')}
          </button>
          <button type="button" aria-pressed={when === 'later'} onClick={() => setWhen('later')} className={choice(when === 'later')}>
            {tr('Schedule for later')}
          </button>
        </div>
        {when === 'later' && <Input type="datetime-local" aria-label={tr('Date and time')} value={at} onChange={(e) => setAt(e.target.value)} className="sm:w-64" />}
      </fieldset>
      <fieldset className="flex flex-col gap-4">
        <legend className="mb-2 text-[13px] font-medium text-ink-100">{tr('Who gets in')}</legend>
        <Checkbox checked={waitingRoom} onCheckedChange={(v) => setWaitingRoom(v === true)} label={tr('Waiting room')} description={tr('The student knocks and you let them in.')} />
        <Field label={tr('Password')} hint={tr('Share it with the student separately from the link.')} error={passwordError} optional>
          <Input type="text" value={password} onChange={(e) => setPassword(e.target.value)} maxLength={64} autoComplete="off" placeholder={tr('Leave empty for none')} className="sm:w-64" />
        </Field>
      </fieldset>
      <FormError message={error} />
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button type="button" variant="ghost" onClick={onCancel}>
          {tr('Cancel')}
        </Button>
        <Button type="submit" loading={busy}>
          {tr('Create session')}
        </Button>
      </div>
    </form>
  );
}

// Students can paste a full invite link or just its code.
function JoinByLink() {
  const tr = useT();
  const router = useRouter();
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);

  function go(e: React.FormEvent) {
    e.preventDefault();
    const match = /(?:\/s\/)?([A-Za-z0-9_-]{6,32})\/?$/.exec(value.trim());
    if (!match) return setError(tr('Paste the invite link your mentor sent you.'));
    router.push(`/s/${match[1]}`);
  }

  return (
    <form onSubmit={go} className="flex flex-col gap-2">
      <div className="flex gap-2">
        <div className="relative min-w-0 flex-1">
          <Link2 aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-500" />
          <Input
            value={value}
            onChange={(e) => {
              setValue(e.target.value);
              setError(null);
            }}
            aria-label={tr('Invite link or code')}
            aria-invalid={error ? true : undefined}
            placeholder="https://…/s/AbC123xyz"
            className="pl-9"
          />
        </div>
        <Button type="submit" variant="secondary">
          {tr('Open')}
          <ArrowRight aria-hidden="true" />
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-xs text-red-300">
          {error}
        </p>
      )}
    </form>
  );
}
