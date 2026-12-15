'use client';

import { Ban, Check, EyeOff, Flag, KeyRound, Search, ShieldCheck, UserX, type LucideIcon } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { HealthPanel } from './Health';
import { REPORT_REASONS, trustApi, type AdminReport, type AdminUser, type AuditEntry, type ReportReason } from '@/lib/api';
import { FormError } from './AuthShell';
import { errorText, PageShell } from './Progress';
import { useT } from '@/lib/i18n';
import { AdminTwoStepRequired } from './TwoStep';
import { useAsk } from './ui/Ask';
import { Button } from './ui/Button';
import { Avatar, Badge, Card, Skeleton, type Tone } from './ui/Data';
import { Checkbox, Field, Input, Select, Switch, Textarea } from './ui/Field';
import { Modal, ModalContent } from './ui/Overlay';
import { Panel } from './ui/Panel';
import { EmptyState, PageHeader, TabPanel, Tabs } from './ui/States';

// Step 9J part 3, redesigned in phase 6: report or block someone, your blocked list, and the admin panel.

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
const REASON = Object.fromEntries(REPORT_REASONS.map((r) => [r.id, r.label])) as Record<ReportReason, string>;

// A small "Report or block" control for someone's page or a shared session.
export function ReportBlock({ userId, name, sessionId }: { userId: string; name: string; sessionId?: string }) {
  const tr = useT();
  const { confirm, dialog } = useAsk();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<ReportReason>('harassment');
  const [details, setDetails] = useState('');
  const [alsoBlock, setAlsoBlock] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await trustApi.report({ reportedId: userId, sessionId: sessionId ?? null, reason, details: details.trim() });
      if (alsoBlock) await trustApi.block(userId);
      setDone(alsoBlock ? tr('Thanks. The CodeDuet team will look at it, and {0} is blocked.', name) : tr('Thanks. The CodeDuet team will look at it.'));
      setOpen(false);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }
  async function blockOnly() {
    setOpen(false);
    const yes = await confirm({
      title: tr('Block {0}?', name),
      description: tr('You will not see or book each other, and they cannot join your sessions. You can undo this under Safety.'),
      action: tr('Block'),
      danger: true,
    });
    if (!yes) return;
    setBusy(true);
    setError(null);
    try {
      await trustApi.block(userId);
      setDone(tr('{0} is blocked. Undo it any time under Safety.', name));
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <p role="status" className="flex items-start gap-2 text-xs text-ink-300">
        <Check className="mt-0.5 size-3.5 shrink-0 text-success" aria-hidden="true" />
        <span>
          {done}{' '}
          <Link href="/safety" className="text-accent underline-offset-4 hover:underline">
            {tr('Safety')}
          </Link>
        </span>
      </p>
    );
  }
  return (
    <div className="flex flex-col items-start gap-2">
      <button type="button" onClick={() => setOpen(true)} className="inline-flex items-center gap-1.5 self-start text-xs text-ink-500 underline-offset-4 transition-colors duration-fast hover:text-ink-100 hover:underline">
        <Flag className="size-3" aria-hidden="true" />
        {tr('Report or block {0}', name)}
      </button>
      {!open && <FormError message={tr(error)} />}
      {dialog}
      <Modal open={open} onOpenChange={setOpen}>
        <ModalContent title={tr('Report {0}', name)} description={tr('Only the CodeDuet team sees this. They are not told who sent it.')}>
          <form onSubmit={submit} className="flex flex-col gap-4">
            <Field label={tr('Reason')}>
              <Select value={reason} onChange={(e) => setReason(e.target.value as ReportReason)}>
                {REPORT_REASONS.map((r) => (
                  <option key={r.id} value={r.id}>
                    {tr(r.label)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={tr('What happened?')} optional>
              <Textarea value={details} onChange={(e) => setDetails(e.target.value)} maxLength={2000} rows={4} />
            </Field>
            <Checkbox checked={alsoBlock} onCheckedChange={(v) => setAlsoBlock(v === true)} label={tr('Also block {0}', name)} description={tr('You will not see or book each other.')} />
            <FormError message={tr(error)} />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Button type="button" variant="ghost" disabled={busy} onClick={() => void blockOnly()}>
                {tr('Block without reporting')}
              </Button>
              <Button type="submit" variant="danger" loading={busy}>
                {busy ? tr('Sending…') : tr('Send report')}
              </Button>
            </div>
          </form>
        </ModalContent>
      </Modal>
    </div>
  );
}

const PROMISES: { icon: LucideIcon; title: string; body: string }[] = [
  { icon: EyeOff, title: 'They cannot find you', body: 'You disappear from each other’s search and mentor pages, and neither can book the other.' },
  { icon: UserX, title: 'They cannot join you', body: 'A blocked person cannot enter your sessions, and you cannot enter theirs.' },
  { icon: ShieldCheck, title: 'They are not told', body: 'Blocking is silent, and you can undo it here any time.' },
];

export function SafetyPage() {
  const tr = useT();
  const [blocked, setBlocked] = useState<{ userId: string; fullName: string; createdAt: string }[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    trustApi.blocks().then(
      (r) => setBlocked(r.blocked),
      (e) => setError(errorText(e)),
    );
  }, []);
  return (
    <PageShell>
      <PageHeader eyebrow={tr('Account')} title={tr('Safety')} description={tr('To report or block someone, use “Report or block” on their mentor page or under a session you had together.')} />
      <FormError message={tr(error)} />
      <ul className="grid gap-4 md:grid-cols-3">
        {PROMISES.map(({ icon: Icon, title, body }) => (
          <li key={title}>
            <Card className="flex h-full flex-col gap-3 p-5">
              <span className="grid size-9 place-items-center rounded-xl border border-line bg-ink-800/60 text-accent" aria-hidden="true">
                <Icon className="size-4" />
              </span>
              <div>
                <h2 className="text-[15px] font-semibold tracking-heading text-ink-100">{tr(title)}</h2>
                <p className="mt-1 text-sm text-ink-300">{tr(body)}</p>
              </div>
            </Card>
          </li>
        ))}
      </ul>
      <Panel title={tr('Blocked people')} icon={Ban} aside={blocked?.length ? <Badge tone="neutral">{blocked.length}</Badge> : undefined}>
        {blocked === null && !error && <Skeleton className="h-14 rounded-xl" />}
        {blocked?.length === 0 && <EmptyState kind="shield" title={tr('You have not blocked anyone.')} body={tr('Anyone you block shows up here, so you can undo it.')} />}
        {blocked && blocked.length > 0 && (
          <ul className="flex flex-col gap-2">
            {blocked.map((b) => (
              <li key={b.userId} className="flex items-center gap-3 rounded-xl border border-line bg-ink-800/30 px-3.5 py-3">
                <Avatar name={b.fullName} size={36} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium text-ink-100">{b.fullName}</span>
                  <span className="block text-xs text-ink-500">{tr('Blocked {0}', when(b.createdAt))}</span>
                </span>
                <Button size="sm" variant="secondary" aria-label={tr('Unblock {0}', b.fullName)} onClick={() => trustApi.unblock(b.userId).then((r) => setBlocked(r.blocked), (e) => setError(errorText(e)))}>
                  {tr('Unblock')}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </PageShell>
  );
}

// ── Admin panel ──

type Tab = 'reports' | 'accounts' | 'audit' | 'health';

export function AdminPanel() {
  const tr = useT();
  const [admin, setAdmin] = useState<boolean | null>(null);
  const [twoStep, setTwoStep] = useState(false);
  const [tab, setTab] = useState<Tab>('reports');
  useEffect(() => {
    trustApi.adminState().then(
      (s) => {
        setAdmin(s.admin);
        setTwoStep(s.twoStep);
      },
      () => setAdmin(false),
    );
  }, []);
  return (
    <PageShell>
      <PageHeader eyebrow={tr('Account')} title={tr('Admin')} description={tr('Reports, account suspensions, the audit log and server health. Every action here is recorded.')} />
      {admin === null && <Skeleton className="h-64 rounded-2xl" />}
      {admin === false && <EmptyState kind="shield" title={tr('This page is for CodeDuet admins.')} />}
      {/* Phase 5: a friendly stop with the way through, not an error. */}
      {admin && !twoStep && <AdminTwoStepRequired />}
      {admin && twoStep && (
        <Tabs
          label={tr('Admin sections')}
          value={tab}
          onValueChange={(v) => setTab(v as Tab)}
          tabs={[
            { id: 'reports', label: tr('Reports') },
            { id: 'accounts', label: tr('Accounts') },
            { id: 'audit', label: tr('Audit log') },
            { id: 'health', label: tr('Health') },
          ]}
        >
          <TabPanel value="reports">
            <ReportsQueue />
          </TabPanel>
          <TabPanel value="accounts">
            <Accounts />
          </TabPanel>
          <TabPanel value="audit">
            <AuditLog />
          </TabPanel>
          <TabPanel value="health">
            <HealthPanel />
          </TabPanel>
        </Tabs>
      )}
    </PageShell>
  );
}

function ReportsQueue() {
  const tr = useT();
  const [status, setStatus] = useState<'open' | 'resolved' | 'dismissed' | 'all'>('open');
  const [list, setList] = useState<AdminReport[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setList(null);
    setError(null);
    trustApi.reports(status).then(setList, (e) => setError(errorText(e)));
  }, [status]);
  return (
    <section className="flex flex-col gap-4">
      <Select value={status} onChange={(e) => setStatus(e.target.value as typeof status)} aria-label={tr('Which reports')} className="w-full sm:w-56">
        <option value="open">{tr('Open (oldest first)')}</option>
        <option value="resolved">{tr('Resolved')}</option>
        <option value="dismissed">{tr('Dismissed')}</option>
        <option value="all">{tr('All')}</option>
      </Select>
      <FormError message={tr(error)} />
      {list === null && !error && <Skeleton className="h-40 rounded-2xl" />}
      {list?.length === 0 && <EmptyState kind="shield" title={tr('No reports here.')} body={status === 'open' ? tr('Nothing is waiting for an answer.') : undefined} />}
      {list?.map((r) => (
        <ReportCard key={r.id} r={r} onClosed={(x) => setList((l) => (status === 'open' ? (l ?? []).filter((y) => y.id !== x.id) : (l ?? []).map((y) => (y.id === x.id ? x : y))))} />
      ))}
    </section>
  );
}

const REPORT_TONE: Record<AdminReport['status'], Tone> = { open: 'warning', resolved: 'success', dismissed: 'neutral' };
const REPORT_LABEL: Record<AdminReport['status'], string> = { open: 'Waiting', resolved: 'Resolved', dismissed: 'Dismissed' };

function ReportCard({ r, onClosed }: { r: AdminReport; onClosed: (r: AdminReport) => void }) {
  const tr = useT();
  const { askReason, dialog } = useAsk();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [suspended, setSuspended] = useState(r.reported.suspended);
  async function close(status: 'resolved' | 'dismissed') {
    setBusy(true);
    setError(null);
    try {
      onClosed(await trustApi.closeReport(r.id, status, note.trim()));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  async function suspend() {
    const reason = await askReason({
      title: tr('Suspend {0}?', r.reported.fullName),
      description: tr('They will be signed out of the API and hidden.'),
      label: tr('Reason (kept in the audit log)'),
      initial: REASON[r.reason],
      action: tr('Suspend'),
      danger: true,
    });
    if (!reason) return;
    setBusy(true);
    setError(null);
    try {
      await trustApi.suspend(r.reported.id, reason);
      setSuspended(true);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card className="p-5">
      <article className="flex flex-col gap-4 text-sm">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <Avatar name={r.reported.fullName} size={40} role={r.reported.role ?? undefined} />
            <div className="min-w-0">
              <h2 className="truncate font-semibold text-ink-100">{r.reported.fullName}</h2>
              <p className="text-xs text-ink-500">
                {tr('Reported by {0}', r.reporter?.fullName ?? tr('a deleted account'))} · {when(r.createdAt)}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-1.5">
            <Badge tone="danger">{tr(REASON[r.reason])}</Badge>
            <Badge tone={REPORT_TONE[r.status]}>{tr(REPORT_LABEL[r.status])}</Badge>
            {suspended && <Badge tone="neutral">{tr('Suspended')}</Badge>}
          </div>
        </div>
        {r.details && <p className="whitespace-pre-wrap border-l-2 border-line-strong pl-3 text-ink-100">{r.details}</p>}
        {r.sessionId && <p className="text-xs text-ink-500">{tr('about a session they shared')}</p>}
        {r.status === 'open' ? (
          <div className="flex flex-wrap items-center gap-2 border-t border-line pt-4">
            <Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} placeholder={tr('Note for the log (optional)')} aria-label={tr('Note for the log (optional)')} className="min-w-0 flex-1 basis-60" />
            <Button disabled={busy} onClick={() => void close('resolved')}>
              {tr('Resolve')}
            </Button>
            <Button variant="secondary" disabled={busy} onClick={() => void close('dismissed')}>
              {tr('Dismiss')}
            </Button>
            {!suspended && (
              <Button variant="danger" disabled={busy} onClick={() => void suspend()}>
                {tr('Suspend {0}', r.reported.fullName.split(' ')[0])}
              </Button>
            )}
          </div>
        ) : (
          <p className="border-t border-line pt-3 text-xs text-ink-500">
            {tr('Closed by {0}', r.resolver?.fullName ?? tr('an admin'))}
            {r.resolvedAt && ` · ${when(r.resolvedAt)}`}
            {r.resolutionNote && ` · ${r.resolutionNote}`}
          </p>
        )}
        <FormError message={tr(error)} />
        {dialog}
      </article>
    </Card>
  );
}

function Accounts() {
  const tr = useT();
  const { confirm, askReason, dialog } = useAsk();
  const [q, setQ] = useState('');
  const [suspendedOnly, setSuspendedOnly] = useState(false);
  const [users, setUsers] = useState<AdminUser[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    trustApi.users(q.trim(), suspendedOnly).then(
      (u) => {
        setUsers(u);
        setError(null);
      },
      (e) => setError(errorText(e)),
    );
  }, [q, suspendedOnly]);
  useEffect(() => {
    const t = setTimeout(load, 250);
    return () => clearTimeout(t);
  }, [load]);

  async function resetTwoStep(u: AdminUser) {
    const reason = await askReason({
      title: tr('Turn off two-step sign-in for {0}?', u.fullName),
      description: tr('For example, after a lost phone. They are told.'),
      label: tr('Reason (kept in the audit log)'),
      action: tr('Turn off'),
      danger: true,
    });
    if (!reason) return;
    try {
      await trustApi.resetTwoStep(u.id, reason);
      setError(null);
      toast.success(tr('Two-step sign-in is off for {0}. They were told.', u.fullName));
    } catch (e) {
      setError(errorText(e));
    }
  }

  async function act(u: AdminUser) {
    try {
      if (u.suspendedAt) {
        if (!(await confirm({ title: tr('Lift the suspension on {0}?', u.fullName), action: tr('Lift suspension') }))) return;
        await trustApi.unsuspend(u.id);
      } else {
        const reason = await askReason({
          title: tr('Suspend {0}?', u.fullName),
          description: tr('They will be signed out of the API and hidden.'),
          label: tr('Reason (kept in the audit log)'),
          action: tr('Suspend'),
          danger: true,
        });
        if (!reason) return;
        await trustApi.suspend(u.id, reason);
      }
      load();
    } catch (e) {
      setError(errorText(e));
    }
  }
  return (
    <section className="flex flex-col gap-4">
      <Card className="flex flex-wrap items-center gap-x-5 gap-y-3 p-3">
        <div className="relative min-w-0 flex-1 basis-56">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-ink-500" aria-hidden="true" />
          <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr('Search by name')} aria-label={tr('Search accounts')} className="pl-10" />
        </div>
        <Switch checked={suspendedOnly} onCheckedChange={setSuspendedOnly} label={tr('Suspended only')} />
      </Card>
      {dialog}
      <FormError message={tr(error)} />
      {users === null && !error && <Skeleton className="h-64 rounded-2xl" />}
      {users?.length === 0 && <EmptyState kind="search" title={tr('No accounts match.')} />}
      {users && users.length > 0 && (
        <Card className="p-2">
          <ul className="flex flex-col divide-y divide-line">
            {users.map((u) => (
              <li key={u.id} className="flex flex-wrap items-center gap-3 px-3 py-3 text-sm">
                <Avatar name={u.fullName || '?'} src={u.avatarUrl} size={36} role={u.role} />
                <div className="min-w-0 flex-1 basis-44">
                  <p className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-ink-100">{u.fullName || tr('No name')}</span>
                    <Badge tone={u.isGuest ? 'neutral' : u.role === 'mentor' ? 'accent' : 'student'}>{u.isGuest ? tr('Guest') : u.role === 'mentor' ? tr('Mentor') : tr('Student')}</Badge>
                  </p>
                  {u.suspendedAt && (
                    <p className="mt-0.5 text-xs text-red-300">
                      {tr('Suspended {0}', when(u.suspendedAt))}
                      {u.suspendedReason && ` · ${u.suspendedReason}`}
                    </p>
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  {!u.isGuest && (
                    <Button size="sm" variant="ghost" aria-label={tr('Reset two-step for {0}', u.fullName)} onClick={() => void resetTwoStep(u)}>
                      <KeyRound aria-hidden="true" />
                      {tr('Reset two-step')}
                    </Button>
                  )}
                  <Button size="sm" variant={u.suspendedAt ? 'secondary' : 'danger'} aria-label={u.suspendedAt ? tr('Lift suspension on {0}', u.fullName) : tr('Suspend {0}', u.fullName)} onClick={() => void act(u)}>
                    {u.suspendedAt ? tr('Lift suspension') : tr('Suspend')}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </section>
  );
}

function AuditLog() {
  const tr = useT();
  const [entries, setEntries] = useState<AuditEntry[] | null>(null);
  const [more, setMore] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    trustApi.audit().then(
      (e) => {
        setEntries(e);
        setMore(e.length === 100);
      },
      (e) => setError(errorText(e)),
    );
  }, []);
  async function older() {
    const last = entries?.at(-1);
    if (!last) return;
    setBusy(true);
    try {
      const next = await trustApi.audit(last.id);
      setEntries((x) => [...(x ?? []), ...next]);
      setMore(next.length === 100);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="flex flex-col gap-4">
      <FormError message={tr(error)} />
      {entries === null && !error && <Skeleton className="h-64 rounded-2xl" />}
      {entries?.length === 0 && <EmptyState kind="search" title={tr('Nothing recorded yet.')} />}
      {entries && entries.length > 0 && (
        <Card className="overflow-hidden p-0">
          <div className="overflow-x-auto" tabIndex={0} role="region" aria-label={tr('Audit log')}>
            <table className="w-full min-w-[640px] text-xs">
              <thead className="border-b border-line bg-ink-800/40 text-left text-ink-300">
                <tr>
                  {['When', 'Who', 'Action', 'Target', 'Details'].map((h) => (
                    <th key={h} scope="col" className="px-4 py-3 font-medium">
                      {tr(h)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {entries.map((e) => (
                  <tr key={e.id} className="border-t border-line align-top transition-colors duration-fast first:border-0 hover:bg-ink-800/30">
                    <td className="whitespace-nowrap px-4 py-2.5 tabular-nums text-ink-300">{when(e.createdAt)}</td>
                    <td className="px-4 py-2.5 text-ink-100">{e.actor}</td>
                    <td className="px-4 py-2.5">
                      <code className="rounded-md border border-line bg-ink-800/50 px-1.5 py-0.5 font-mono text-[11px] text-ink-100">{e.action}</code>
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5 font-mono text-ink-300">{e.targetType ? `${e.targetType} ${e.targetId?.slice(0, 8) ?? ''}` : ''}</td>
                    <td className="max-w-xs break-words px-4 py-2.5 font-mono text-ink-500">{Object.keys(e.details).length ? JSON.stringify(e.details) : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
      {more && entries && entries.length > 0 && (
        <Button variant="secondary" size="sm" className="self-start" loading={busy} onClick={() => void older()}>
          {tr('Older entries')}
        </Button>
      )}
    </section>
  );
}
