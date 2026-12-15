'use client';

import { ArrowRight, Bot, ClipboardCheck, Code2, Inbox, LibraryBig, Pencil, Settings, ShieldCheck, Tag, Users } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { homeworkApi, platformApi, progressApi, snippetsApi, type ApiError, type Booking, type HomeworkSummary, type Me, type Progress, type Snippet, type StudentSummary } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { setMe } from '../AppShell';
import { ProfileForm } from '../ProfileForm';
import { useWhen } from '../SessionCard';
import { Button, cn } from '../ui/Button';
import { Avatar, Badge, Card, DueBadge, Skeleton } from '../ui/Data';
import { Modal, ModalContent } from '../ui/Overlay';

// The dashboard's right rail (redesign, phase 3): small cards that each answer one question, with a
// link to the full page. Every card loads on its own, so one slow call never blanks the others.

export function useLoad<T>(load: () => Promise<T>) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(() => {
    load().then(
      (d) => {
        setData(d);
        setError(null);
      },
      (e: ApiError) => setError(e?.message ?? 'Something went wrong'),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(run, [run]);
  return { data, error, reload: run };
}

function RailCard({ title, icon: Icon, href, more, children, className }: { title: string; icon: React.ComponentType<{ className?: string }>; href?: string; more?: string; children: React.ReactNode; className?: string }) {
  const t = useT();
  return (
    <Card className={cn('flex flex-col gap-3 p-5', className)}>
      <div className="flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-ink-100">
          <Icon aria-hidden="true" className="size-4 text-ink-500" />
          {title}
        </h2>
        {href && (
          <Link href={href} className="inline-flex items-center gap-1 text-xs text-ink-300 transition-colors duration-fast hover:text-ink-100">
            {more ?? t('See all')}
            <ArrowRight aria-hidden="true" className="size-3" />
          </Link>
        )}
      </div>
      {children}
    </Card>
  );
}

function Loading() {
  const t = useT();
  return (
    <div className="flex flex-col gap-2" role="status" aria-label={t('Loading…')}>
      <Skeleton className="h-9 w-full" />
      <Skeleton className="h-9 w-4/5" />
    </div>
  );
}

function Quiet({ children }: { children: React.ReactNode }) {
  return <p className="rounded-xl border border-dashed border-line-strong px-3 py-4 text-center text-[13px] leading-relaxed text-ink-500">{children}</p>;
}

function Failed({ onRetry }: { onRetry: () => void }) {
  const t = useT();
  return (
    <p className="text-[13px] text-ink-300">
      {t('Could not load this.')}{' '}
      <button type="button" onClick={onRetry} className="text-accent underline underline-offset-2">
        {t('Try again')}
      </button>
    </p>
  );
}

// ── Practice with AI (students) / Question bank (mentors) ──

export function PracticeCard({ mentor }: { mentor: boolean }) {
  const t = useT();
  return (
    <div data-tour={mentor ? undefined : 'practice'} className="relative overflow-hidden rounded-2xl border border-accent/30 bg-[linear-gradient(135deg,rgb(var(--mentor)/0.22),rgb(var(--mentor)/0.05)_55%,transparent)] p-5">
      <div aria-hidden="true" className="absolute -right-8 -top-8 size-32 rounded-full bg-accent/20 blur-2xl" />
      <div className="relative flex flex-col gap-3">
        <span aria-hidden="true" className="grid size-10 place-items-center rounded-xl border border-accent/30 bg-accent/15 text-accent">
          {mentor ? <LibraryBig className="size-5" /> : <Bot className="size-5" />}
        </span>
        <div>
          {!mentor && <p className="text-xs font-medium text-accent">{t('No mentor free?')}</p>}
          <h2 className="text-base font-semibold tracking-heading text-ink-100">{t(mentor ? 'Your question bank' : 'Practice with AI')}</h2>
          <p className="mt-1 text-[13px] leading-relaxed text-ink-300">{t(mentor ? 'Keep interview problems by topic and difficulty, ready for your next mock interview.' : 'A mock interview with an AI interviewer whenever no mentor is free. It gives hints and scores you.')}</p>
        </div>
        <Button asChild size="sm" className="self-start">
          <Link href={mentor ? '/questions' : '/practice'}>
            {t(mentor ? 'Open the question bank' : 'Start a practice interview')}
            <ArrowRight aria-hidden="true" />
          </Link>
        </Button>
      </div>
    </div>
  );
}

// ── Homework: what is due (students) or waiting for review (mentors) ──

export function HomeworkCard({ mentor }: { mentor: boolean }) {
  const t = useT();
  const { data, error, reload } = useLoad(() => homeworkApi.list());
  const open = (data ?? [])
    .filter((h) => (mentor ? h.status === 'submitted' : h.status === 'assigned' || h.status === 'changes_requested'))
    .sort((a, b) => (a.dueAt ?? '9').localeCompare(b.dueAt ?? '9'));
  return (
    <RailCard title={t(mentor ? 'Homework to review' : 'Homework due')} icon={ClipboardCheck} href="/homework">
      {error ? (
        <Failed onRetry={reload} />
      ) : !data ? (
        <Loading />
      ) : open.length ? (
        <ul className="-mx-2 flex flex-col">
          {open.slice(0, 3).map((h) => (
            <HomeworkRow key={h.id} h={h} mentor={mentor} />
          ))}
        </ul>
      ) : (
        <Quiet>{t(mentor ? 'Nothing to review. Submitted homework shows up here.' : 'You are all caught up. New homework from your mentor shows up here.')}</Quiet>
      )}
    </RailCard>
  );
}

function HomeworkRow({ h, mentor }: { h: HomeworkSummary; mentor: boolean }) {
  const t = useT();
  return (
    <li>
      <Link href={`/homework/${h.id}`} className="flex flex-col gap-1.5 rounded-lg px-2 py-2 transition-colors duration-fast hover:bg-ink-800/50">
        <span className="truncate text-sm text-ink-100">{h.title}</span>
        <span className="flex flex-wrap items-center gap-2 text-xs text-ink-500">
          {mentor ? t('From {0}', h.studentName) : t('From {0}', h.mentorName)}
          {h.status === 'changes_requested' && <Badge tone="warning">{t('Changes asked')}</Badge>}
          {h.latest && mentor && <Badge tone={h.latest.passed === h.latest.total ? 'success' : 'neutral'}>{t('{0}/{1} tests', String(h.latest.passed), String(h.latest.total))}</Badge>}
          {!mentor && h.dueAt && <DueBadge due={h.dueAt} />}
        </span>
      </Link>
    </li>
  );
}

// ── Booking requests (mentors) ──

export function BookingsCard() {
  const t = useT();
  const when = useWhen();
  const { data, error, reload } = useLoad(() => platformApi.bookings());
  const pending: Booking[] = (data?.incoming ?? []).filter((b) => b.status === 'pending' && !b.expired).sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  return (
    <RailCard title={t('Booking requests')} icon={Inbox} href="/bookings">
      {error ? (
        <Failed onRetry={reload} />
      ) : !data ? (
        <Loading />
      ) : pending.length ? (
        <ul className="-mx-2 flex flex-col">
          {pending.slice(0, 3).map((b) => {
            const w = when(b.startsAt);
            return (
              <li key={b.id}>
                <Link href="/bookings" className="flex items-center gap-3 rounded-lg px-2 py-2 transition-colors duration-fast hover:bg-ink-800/50">
                  <Avatar name={b.student.fullName} size={30} role="student" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm text-ink-100">{b.student.fullName}</span>
                    <span className="block truncate text-xs text-ink-500">
                      {w.day}, {w.time} · {b.topic || t('No topic given')}
                    </span>
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      ) : (
        <Quiet>{t('No requests waiting. Students book you from your mentor page.')}</Quiet>
      )}
    </RailCard>
  );
}

// ── Your students (mentors) ──

export function StudentsCard() {
  const t = useT();
  const { data, error, reload } = useLoad(() => progressApi.students());
  const list: StudentSummary[] = [...(data ?? [])].sort((a, b) => (b.lastAt ?? '').localeCompare(a.lastAt ?? ''));
  return (
    <RailCard title={t('Your students')} icon={Users} href="/progress">
      {error ? (
        <Failed onRetry={reload} />
      ) : !data ? (
        <Loading />
      ) : list.length ? (
        <ul className="-mx-2 flex flex-col">
          {list.slice(0, 4).map((s) => (
            <li key={s.id}>
              <Link href={`/progress/${s.id}`} className="flex items-center gap-3 rounded-lg px-2 py-2 transition-colors duration-fast hover:bg-ink-800/50">
                <Avatar name={s.fullName} size={30} role="student" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm text-ink-100">{s.fullName}</span>
                  <span className="block truncate text-xs text-ink-500">
                    {t('{0} sessions', String(s.sessions))}
                    {s.upcoming > 0 && ` · ${t('{0} coming up', String(s.upcoming))}`}
                  </span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <Quiet>{t('Students you meet show up here, with their progress.')}</Quiet>
      )}
    </RailCard>
  );
}

// ── Topics covered in sessions ──

export function TopicsCard({ progress }: { progress: Progress | null }) {
  const t = useT();
  const topics = progress?.topics.slice().sort((a, b) => b.sessions - a.sessions) ?? null;
  return (
    <RailCard title={t('Topics you covered')} icon={Tag} href="/progress" more={t('Progress')}>
      {!topics ? (
        <Loading />
      ) : topics.length ? (
        <ul className="flex flex-wrap gap-1.5">
          {topics.slice(0, 12).map((x) => (
            <li key={x.topic}>
              <Link
                href={`/search?q=${encodeURIComponent(x.topic)}`}
                className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-line-strong bg-ink-800/50 px-2.5 text-xs text-ink-100 transition-colors duration-fast hover:border-accent/60"
                aria-label={t('{0}, {1} sessions: search your sessions', x.topic, String(x.sessions))}
              >
                {x.topic}
                <span className="text-ink-500">{x.sessions}</span>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <Quiet>{t('Topics appear after your first session, from its agenda, problems and AI recap.')}</Quiet>
      )}
    </RailCard>
  );
}

// ── Recent snippets ──

export function SnippetsCard() {
  const t = useT();
  const { data, error, reload } = useLoad(() => snippetsApi.list());
  const list: Snippet[] = [...(data ?? [])].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return (
    <RailCard title={t('Recent snippets')} icon={Code2} href="/snippets">
      {error ? (
        <Failed onRetry={reload} />
      ) : !data ? (
        <Loading />
      ) : list.length ? (
        <ul className="-mx-2 flex flex-col">
          {list.slice(0, 3).map((s) => (
            <li key={s.id}>
              <Link href="/snippets" className="flex flex-col gap-1 rounded-lg px-2 py-2 transition-colors duration-fast hover:bg-ink-800/50">
                <span className="flex items-center justify-between gap-2">
                  <span className="truncate text-sm text-ink-100">{s.title}</span>
                  <span className="shrink-0 font-mono text-2xs uppercase text-ink-500">{s.language}</span>
                </span>
                <code className="block truncate rounded-md bg-ink-950/70 px-2 py-1 font-mono text-xs text-ink-300">{s.code.split('\n').find((l) => l.trim()) ?? ''}</code>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <Quiet>{t('Save code from a session with “Save snippet” and it lands here.')}</Quiet>
      )}
    </RailCard>
  );
}

// ── You: profile summary, edit, and account links ──

export function ProfileCard({ me, onSaved }: { me: Me; onSaved: (me: Me) => void }) {
  const t = useT();
  const [editing, setEditing] = useState(false);
  return (
    <Card className="flex flex-col gap-4 p-5">
      <div className="flex items-center gap-3">
        <Avatar name={me.fullName} src={me.avatarUrl} size={44} role={me.role} />
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-sm font-semibold text-ink-100">{me.fullName}</h2>
          <p className="truncate text-xs text-ink-500">{me.email}</p>
        </div>
        <Button type="button" size="icon-sm" variant="ghost" aria-label={t('Edit profile')} onClick={() => setEditing(true)}>
          <Pencil aria-hidden="true" />
        </Button>
      </div>
      {me.bio ? <p className="line-clamp-3 text-[13px] leading-relaxed text-ink-300">{me.bio}</p> : null}
      {me.skills.length > 0 && (
        <ul className="flex flex-wrap gap-1.5" aria-label={t('Skills')}>
          {me.skills.map((s) => (
            <li key={s} className="rounded-md border border-line bg-ink-800/50 px-2 py-0.5 text-xs text-ink-300">
              {s}
            </li>
          ))}
        </ul>
      )}
      {!me.bio && !me.skills.length && (
        <button type="button" onClick={() => setEditing(true)} className="rounded-xl border border-dashed border-line-strong px-3 py-3 text-left text-[13px] text-ink-300 transition-colors duration-fast hover:border-accent/60 hover:text-ink-100">
          {t(me.role === 'mentor' ? 'Add a short bio and your skills so students know what you teach.' : 'Add a short bio and the skills you are working on, for your mentor.')}
        </button>
      )}
      <div className="flex flex-wrap gap-x-4 gap-y-1 border-t border-line pt-3 text-[13px]">
        <Link href="/security" className="inline-flex items-center gap-1.5 text-ink-300 transition-colors duration-fast hover:text-ink-100">
          <ShieldCheck aria-hidden="true" className="size-3.5" />
          {t('Security')}
        </Link>
        <Link href="/settings" className="inline-flex items-center gap-1.5 text-ink-300 transition-colors duration-fast hover:text-ink-100">
          <Settings aria-hidden="true" className="size-3.5" />
          {t('Settings')}
        </Link>
      </div>
      <Modal open={editing} onOpenChange={setEditing}>
        {editing && (
          <ModalContent title={t('Edit profile')} description={t(me.role === 'mentor' ? 'Students see this on your card.' : 'Your mentor sees this.')}>
            <ProfileForm
              me={me}
              onSaved={(u) => {
                setMe(u);
                onSaved(u);
                setEditing(false);
              }}
              onCancel={() => setEditing(false)}
            />
          </ModalContent>
        )}
      </Modal>
    </Card>
  );
}
