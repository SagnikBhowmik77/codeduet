'use client';

import { ArrowDown, ArrowUp, BookOpen, Check, Code2, ExternalLink, FileText, GraduationCap, Link2, Pin, PlayCircle, Puzzle, Trash2, type LucideIcon } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { api, progressApi, RESOURCE_KINDS, resourcesApi, type ApiError, type Me, type Resource, type ResourceBoard, type ResourceKind, type StudentSummary } from '@/lib/api';
import { FormError } from './AuthShell';
import { errorText, PageShell } from './Progress';
import { useT } from '@/lib/i18n';
import { useAsk } from './ui/Ask';
import { Button, cn } from './ui/Button';
import { Avatar, Badge, Skeleton } from './ui/Data';
import { Input, Select } from './ui/Field';
import { Panel } from './ui/Panel';
import { EmptyState, PageHeader } from './ui/States';

// Resource boards (step 9H, redesigned in phase 6): links a mentor pins for one student (articles,
// videos, problems, docs), which the student ticks off as they finish them. Only those two see the board.

const kindLabel = (k: ResourceKind) => RESOURCE_KINDS.find((x) => x.id === k)?.label ?? 'Other';
const KIND_ICON: Record<ResourceKind, LucideIcon> = { article: FileText, video: PlayCircle, course: GraduationCap, problem: Puzzle, docs: Code2, other: Link2 };
const host = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
};
const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

function PinForm({ studentId, onAdded }: { studentId: string; onAdded: (r: Resource) => void }) {
  const tr = useT();
  const [title, setTitle] = useState('');
  const [url, setUrl] = useState('');
  const [kind, setKind] = useState<ResourceKind>('article');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function add(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onAdded(await resourcesApi.add({ studentId, title: title.trim(), url: url.trim(), kind, note: note.trim() }));
      setTitle('');
      setUrl('');
      setNote('');
    } catch (err) {
      setError((err as ApiError).status === 400 ? 'Check the link: it needs to start with http:// or https://.' : errorText(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={add} className="flex flex-col gap-3 rounded-xl border border-line bg-ink-800/30 p-4">
      <p className="flex items-center gap-2 text-sm font-medium text-ink-100">
        <Pin className="size-4 text-accent" aria-hidden="true" />
        {tr('Pin a resource')}
      </p>
      <div className="flex flex-wrap gap-2">
        <Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={160} placeholder={tr('Title')} aria-label={tr('Title')} className="min-w-0 flex-1 basis-56" required />
        <Select value={kind} onChange={(e) => setKind(e.target.value as ResourceKind)} aria-label={tr('Kind')} className="w-full sm:w-36">
          {RESOURCE_KINDS.map((k) => (
            <option key={k.id} value={k.id}>
              {tr(k.label)}
            </option>
          ))}
        </Select>
      </div>
      <Input value={url} onChange={(e) => setUrl(e.target.value)} type="url" maxLength={2000} placeholder={tr('https://…')} aria-label={tr('Link')} required />
      <Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} placeholder={tr('Why it helps, or what to focus on (optional)')} aria-label={tr('Note')} />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <FormError message={tr(error)} />
        <Button type="submit" className="ml-auto" loading={busy} disabled={!title.trim() || !url.trim()}>
          {busy ? tr('Pinning…') : tr('Pin it')}
        </Button>
      </div>
    </form>
  );
}

function Item({ r, canEdit, canTick, onChange, onRemove, onMove, first, last }: { r: Resource; canEdit: boolean; canTick: boolean; onChange: (r: Resource) => void; onRemove: () => void; onMove: (dir: -1 | 1) => void; first: boolean; last: boolean }) {
  const tr = useT();
  const [busy, setBusy] = useState(false);
  async function tick() {
    setBusy(true);
    try {
      onChange(await resourcesApi.update(r.id, { done: !r.done }));
    } finally {
      setBusy(false);
    }
  }
  const Icon = KIND_ICON[r.kind] ?? Link2;
  return (
    <li className={cn('flex flex-wrap items-start gap-3 rounded-xl border border-line p-3.5 sm:flex-nowrap transition-colors duration-fast', r.done ? 'bg-transparent' : 'bg-ink-800/30 hover:border-line-strong')}>
      {canTick ? (
        <button
          type="button"
          role="checkbox"
          aria-checked={r.done}
          disabled={busy}
          onClick={tick}
          aria-label={r.done ? tr('Mark “{0}” as not done', r.title) : tr('Mark “{0}” as done', r.title)}
          className={cn(
            'mt-0.5 grid size-6 shrink-0 place-items-center rounded-full border transition-colors duration-fast disabled:opacity-50',
            r.done ? 'border-success bg-success text-ink-950' : 'border-line-strong hover:border-success',
          )}
        >
          {r.done && <Check className="size-3.5" strokeWidth={3} aria-hidden="true" />}
        </button>
      ) : (
        <span className={cn('grid size-9 shrink-0 place-items-center rounded-lg border border-line bg-ink-800/60', r.done ? 'text-success' : 'text-ink-300')} aria-hidden="true">
          {r.done ? <Check className="size-4" /> : <Icon className="size-4" />}
        </span>
      )}
      <div className="min-w-0 flex-1 basis-0">
        <a
          href={r.url}
          target="_blank"
          rel="noopener noreferrer nofollow"
          className={cn('inline-flex max-w-full items-center gap-1.5 font-medium underline-offset-4 hover:underline', r.done ? 'text-ink-300 line-through' : 'text-ink-100')}
        >
          <span className="min-w-0 break-words">{r.title}</span>
          <ExternalLink className="size-3.5 shrink-0 text-ink-500" aria-hidden="true" />
          <span className="sr-only">{tr('(opens in a new tab)')}</span>
        </a>
        <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-500">
          <Badge tone="neutral" className="h-5 px-1.5 text-[11px]">
            <Icon className="size-3" aria-hidden="true" />
            {tr(kindLabel(r.kind))}
          </Badge>
          <span>{host(r.url)}</span>
          {r.done && r.doneAt && <span className="text-success">{tr('Done {0}', day(r.doneAt))}</span>}
        </p>
        {r.note && <p className="mt-2 border-l-2 border-line-strong pl-3 text-sm text-ink-300">{r.note}</p>}
      </div>
      {canEdit && (
        <div className="flex w-full shrink-0 justify-end gap-0.5 sm:w-auto">
          <Button variant="ghost" size="icon-sm" onClick={() => onMove(-1)} disabled={first} aria-label={tr('Move “{0}” up', r.title)}>
            <ArrowUp aria-hidden="true" />
          </Button>
          <Button variant="ghost" size="icon-sm" onClick={() => onMove(1)} disabled={last} aria-label={tr('Move “{0}” down', r.title)}>
            <ArrowDown aria-hidden="true" />
          </Button>
          <Button variant="ghost" size="icon-sm" onClick={onRemove} aria-label={tr('Remove “{0}”', r.title)} className="hover:text-red-300">
            <Trash2 aria-hidden="true" />
          </Button>
        </div>
      )}
    </li>
  );
}

// One student's board. editable: the mentor's view (pin, reorder, remove); otherwise the student
// sees every board pinned for them and ticks items off.
export function ResourceBoardView({ studentId, editable = false }: { studentId?: string; editable?: boolean }) {
  const tr = useT();
  const { confirm, dialog } = useAsk();
  const [board, setBoard] = useState<ResourceBoard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    resourcesApi
      .list(editable ? studentId : undefined)
      .then(setBoard)
      .catch((e) => setError(errorText(e)));
  }, [studentId, editable]);
  useEffect(load, [load]);

  const replace = (r: Resource) => setBoard((b) => (b ? { ...b, items: b.items.map((x) => (x.id === r.id ? r : x)) } : b));
  async function remove(r: Resource) {
    if (!(await confirm({ title: tr('Remove “{0}” from the board?', r.title), action: tr('Remove'), danger: true }))) return;
    try {
      await resourcesApi.remove(r.id);
      setBoard((b) => (b ? { ...b, items: b.items.filter((x) => x.id !== r.id) } : b));
    } catch (e) {
      setError(errorText(e));
    }
  }
  // Swaps the positions of two neighbours.
  async function move(list: Resource[], i: number, dir: -1 | 1) {
    const a = list[i];
    const b = list[i + dir];
    if (!a || !b) return;
    try {
      const [na, nb] = await Promise.all([resourcesApi.update(a.id, { position: b.position === a.position ? a.position + dir : b.position }), resourcesApi.update(b.id, { position: a.position })]);
      setBoard((x) => (x ? { ...x, items: x.items.map((r) => (r.id === na.id ? na : r.id === nb.id ? nb : r)).sort((p, q) => p.position - q.position || p.createdAt.localeCompare(q.createdAt)) } : x));
    } catch (e) {
      setError(errorText(e));
    }
  }

  const groups = board ? board.mentors.map((m) => ({ mentor: m, items: board.items.filter((r) => r.mentorId === m.id) })).filter((g) => editable || g.items.length) : [];
  const total = board?.items.length ?? 0;
  const done = board?.items.filter((r) => r.done).length ?? 0;
  return (
    <Panel
      title={tr('Resource board')}
      description={editable ? tr('Only you and this student see it. They tick items off as they finish them.') : undefined}
      icon={BookOpen}
      aside={
        total > 0 ? (
          <span className="flex items-center gap-2 text-xs tabular-nums text-ink-300">
            {tr('{0} of {1} done', done, total)}
            <span className="hidden h-1.5 w-20 rounded-full bg-ink-800 sm:block" aria-hidden="true">
              <span className="block h-1.5 rounded-full bg-success" style={{ width: `${(done / total) * 100}%` }} />
            </span>
          </span>
        ) : undefined
      }
    >
      {dialog}
      <FormError message={tr(error)} />
      {!board && !error && (
        <div className="flex flex-col gap-2" role="status" aria-label={tr('Loading…')}>
          <Skeleton className="h-16 rounded-xl" />
          <Skeleton className="h-16 rounded-xl" />
        </div>
      )}
      {board && !total && !editable && <EmptyState kind="book" title={tr('Nothing pinned yet')} body={tr('Your mentors can pin articles, videos and problems for you here.')} />}
      {groups.map((g) => (
        <div key={g.mentor.id} className="flex flex-col gap-2">
          {!editable && (
            <p className="flex items-center gap-2 text-sm font-medium text-ink-100">
              <Avatar name={g.mentor.fullName} size={22} role="mentor" />
              {tr('From')} {g.mentor.fullName}
            </p>
          )}
          {g.items.length > 0 ? (
            <ul className="flex flex-col gap-2">
              {g.items.map((r, i) => (
                <Item key={r.id} r={r} canEdit={editable} canTick={!editable} onChange={replace} onRemove={() => remove(r)} onMove={(dir) => move(g.items, i, dir)} first={i === 0} last={i === g.items.length - 1} />
              ))}
            </ul>
          ) : (
            <p className="text-sm text-ink-500">{tr('Nothing pinned yet.')}</p>
          )}
        </div>
      ))}
      {editable && studentId && board && <PinForm studentId={studentId} onAdded={(r) => setBoard((b) => (b ? { ...b, items: [...b.items, r] } : b))} />}
    </Panel>
  );
}

// /resources: a student's boards, or a mentor's boards per student.
export function ResourcesPage() {
  const tr = useT();
  const router = useRouter();
  const [me, setMe] = useState<Me | null>(null);
  const [students, setStudents] = useState<StudentSummary[] | null>(null);
  const [studentId, setStudentId] = useState('');
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<{ user: Me }>('/api/me')
      .then(async ({ user }) => {
        setMe(user);
        if (user.role !== 'mentor') return;
        const list = await progressApi.students();
        setStudents(list);
        if (list[0]) setStudentId(list[0].id);
      })
      .catch((e: ApiError) => {
        if (e.status === 401) router.replace('/login?next=/resources');
        else setError(errorText(e));
      });
  }, [router]);
  return (
    <PageShell>
      <PageHeader
        eyebrow={tr('Learn')}
        title={tr('Resources')}
        description={me?.role === 'mentor' ? tr('Pin reading, videos and problems for each student.') : tr('What your mentors want you to read, watch and try. Tick things off as you go.')}
        actions={
          students && students.length > 0 ? (
            <Select value={studentId} onChange={(e) => setStudentId(e.target.value)} aria-label={tr('Student')} className="w-56">
              {students.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.fullName}
                </option>
              ))}
            </Select>
          ) : undefined
        }
      />
      <FormError message={tr(error)} />
      {!me && !error && <Skeleton className="h-48 rounded-2xl" />}
      {me?.role === 'student' && <ResourceBoardView />}
      {me?.role === 'mentor' && students && !students.length && <EmptyState kind="book" title={tr('No students yet')} body={tr('A board opens for each student once they have joined one of your sessions.')} />}
      {me?.role === 'mentor' && studentId && <ResourceBoardView key={studentId} studentId={studentId} editable />}
      {(me?.role === 'student' || (me?.role === 'mentor' && studentId)) && (
        <EmptyState
          kind="code"
          title={tr('Turn reading into practice')}
          body={me.role === 'mentor' ? tr('Set a problem on the same topic, with hidden tests that grade it for you.') : tr('Pick a classic problem and check your answer against its tests, right in the browser.')}
          action={
            <Button asChild variant="secondary">
              <Link href={me.role === 'mentor' ? '/homework' : '/practice/library'}>{me.role === 'mentor' ? tr('Go to homework') : tr('Practise with tests')}</Link>
            </Button>
          }
        />
      )}
    </PageShell>
  );
}
