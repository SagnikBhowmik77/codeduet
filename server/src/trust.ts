import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { HttpError } from './errors.ts';
import type { CurrentUser } from './middleware.ts';
import type { Notifications } from './notifications.ts';
import type { PlatformEvent } from './platform.ts';
import { PROFILE_COLUMNS, profileFromRow, type Profile, type ProfileRow, type ProfileStore } from './profiles.ts';
import type { SessionService } from './sessionService.ts';

// Step 9J part 3: trust and safety.
//   • anyone can report someone (optionally about a session they shared) and block them;
//   • admins (rows in the admins table, added by hand) work a queue of reports, suspend and
//     unsuspend accounts, and read the audit log;
//   • the audit log records reports, blocks, admin actions, bookings and ratings. Rows are only added.

export const REPORT_REASONS = ['harassment', 'spam', 'inappropriate', 'no_show', 'cheating', 'other'] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];
export type ReportStatus = 'open' | 'resolved' | 'dismissed';
export type Report = {
  id: string;
  reporterId: string | null;
  reportedId: string;
  sessionId: string | null;
  reason: ReportReason;
  details: string;
  status: ReportStatus;
  resolvedBy: string | null;
  resolvedAt: string | null;
  resolutionNote: string | null;
  createdAt: string;
};
export type NewReport = Pick<Report, 'reporterId' | 'reportedId' | 'sessionId' | 'reason' | 'details'>;
export type AuditEntry = { id: number; actorId: string | null; action: string; targetType: string | null; targetId: string | null; details: Record<string, unknown>; createdAt: string };
export type NewAudit = Omit<AuditEntry, 'id' | 'createdAt'>;
export type AdminUser = Profile & { suspendedReason: string | null };

export interface TrustStore {
  addReport(r: NewReport): Promise<Report>;
  openReportsBy(reporterId: string): Promise<number>;
  reports(status: ReportStatus | 'all', limit: number): Promise<Report[]>;
  report(id: string): Promise<Report | null>;
  // Only while open; null if it was already closed.
  closeReport(id: string, status: 'resolved' | 'dismissed', adminId: string, note: string | null, at: string): Promise<Report | null>;
  block(blockerId: string, blockedId: string): Promise<void>;
  unblock(blockerId: string, blockedId: string): Promise<boolean>;
  blockedBy(userId: string): Promise<{ userId: string; createdAt: string }[]>;
  isBlocked(a: string, b: string): Promise<boolean>; // either way round
  isAdmin(userId: string): Promise<boolean>;
  setSuspended(userId: string, at: string | null, reason: string | null): Promise<void>;
  users(q: string, suspendedOnly: boolean, limit: number): Promise<AdminUser[]>;
  audit(e: NewAudit): Promise<void>;
  auditLog(limit: number, beforeId?: number): Promise<AuditEntry[]>;
}

export const MAX_OPEN_REPORTS = 10; // open reports one person may have at once
export const reportSchema = z
  .object({
    reportedId: z.string().min(1).max(64),
    sessionId: z.string().min(1).max(64).nullish(),
    reason: z.enum(REPORT_REASONS),
    details: z.string().trim().max(2000).default(''),
  })
  .strict();
export const closeSchema = z.object({ status: z.enum(['resolved', 'dismissed']), note: z.string().trim().max(1000).default('') }).strict();
export const suspendSchema = z.object({ reason: z.string().trim().min(1).max(500) }).strict();

const REASON_LABEL: Record<ReportReason, string> = {
  harassment: 'Harassment',
  spam: 'Spam',
  inappropriate: 'Inappropriate content',
  no_show: 'Did not show up',
  cheating: 'Cheating',
  other: 'Other',
};

export type TrustDeps = {
  store: TrustStore;
  profiles: ProfileStore;
  sessions: SessionService;
  notifications?: Notifications | null;
  // Step 9Q: turning off someone's two-step sign-in.
  mfa?: { reset(userId: string): Promise<number> } | null;
  now?: () => Date;
  log?: (message: string) => void;
};

export function createTrust(deps: TrustDeps) {
  const iso = () => (deps.now ? deps.now() : new Date()).toISOString();
  const log = deps.log ?? ((m: string) => console.warn(m));
  // The audit log must not break the action it records.
  const audit = (e: NewAudit) => deps.store.audit(e).catch((err: unknown) => log(`Audit write failed: ${err instanceof Error ? err.message : 'unknown error'}`));
  const nameOf = async (id: string | null) => (id ? (await deps.profiles.get(id))?.fullName || 'Someone' : 'A deleted account');

  async function requireAdmin(user: CurrentUser) {
    if (!(await deps.store.isAdmin(user.id))) throw new HttpError(403, 'not_admin', 'Only CodeDuet admins can do this');
    // Step 9Q: admins must use two-step sign-in.
    if (user.aal !== 'aal2') throw new HttpError(403, 'mfa_setup_required', 'Admins must use two-step sign-in. Turn it on under Security, then sign in again with the code.');
  }

  async function person(id: string) {
    const p = await deps.profiles.get(id);
    if (!p) throw new HttpError(404, 'user_not_found', 'That person was not found');
    return p;
  }

  async function reportViews(list: Report[]) {
    const ids = [...new Set(list.flatMap((r) => [r.reporterId, r.reportedId, r.resolvedBy]).filter((x): x is string => Boolean(x)))];
    const profiles = new Map<string, Profile | null>();
    await Promise.all(ids.map(async (id) => profiles.set(id, await deps.profiles.get(id))));
    const who = (id: string | null) => {
      const p = id ? profiles.get(id) : null;
      return id ? { id, fullName: p?.fullName || 'Deleted account', role: p?.role ?? null, suspended: Boolean(p?.suspendedAt) } : null;
    };
    return list.map((r) => ({ ...r, reporter: who(r.reporterId), reported: who(r.reportedId)!, resolver: who(r.resolvedBy) }));
  }

  return {
    // ── Everyone ──
    async isAdmin(user: CurrentUser) {
      return { admin: await deps.store.isAdmin(user.id), twoStep: user.aal === 'aal2' };
    },

    async report(user: CurrentUser, input: z.infer<typeof reportSchema>) {
      if (input.reportedId === user.id) throw new HttpError(400, 'invalid', 'You cannot report yourself');
      await person(input.reportedId);
      let sessionId: string | null = null;
      if (input.sessionId) {
        // Only a session both of you were in.
        const s = await deps.sessions.membership(user.id, input.sessionId);
        if (!s || (s.mentorId !== input.reportedId && s.studentId !== input.reportedId)) throw new HttpError(404, 'session_not_found', 'Session not found');
        sessionId = s.id;
      }
      if ((await deps.store.openReportsBy(user.id)) >= MAX_OPEN_REPORTS) {
        throw new HttpError(429, 'too_many_reports', 'You have many open reports already. The team will get to them.');
      }
      const r = await deps.store.addReport({ reporterId: user.id, reportedId: input.reportedId, sessionId, reason: input.reason, details: input.details });
      await audit({ actorId: user.id, action: 'report.created', targetType: 'user', targetId: input.reportedId, details: { reportId: r.id, reason: r.reason, sessionId } });
      return { id: r.id, status: r.status };
    },

    async blocks(user: CurrentUser) {
      const list = await deps.store.blockedBy(user.id);
      return { blocked: await Promise.all(list.map(async (b) => ({ ...b, fullName: await nameOf(b.userId) }))) };
    },
    async block(user: CurrentUser, otherId: string) {
      if (otherId === user.id) throw new HttpError(400, 'invalid', 'You cannot block yourself');
      await person(otherId);
      await deps.store.block(user.id, otherId);
      await audit({ actorId: user.id, action: 'block.added', targetType: 'user', targetId: otherId, details: {} });
      return this.blocks(user);
    },
    async unblock(user: CurrentUser, otherId: string) {
      if (await deps.store.unblock(user.id, otherId)) await audit({ actorId: user.id, action: 'block.removed', targetType: 'user', targetId: otherId, details: {} });
      return this.blocks(user);
    },
    isBlocked: (a: string, b: string) => deps.store.isBlocked(a, b),

    // ── Admins ──
    async reports(user: CurrentUser, status: ReportStatus | 'all') {
      await requireAdmin(user);
      return { reports: await reportViews(await deps.store.reports(status, 100)) };
    },
    async closeReport(user: CurrentUser, id: string, input: z.infer<typeof closeSchema>) {
      await requireAdmin(user);
      const r = await deps.store.closeReport(id, input.status, user.id, input.note || null, iso());
      if (!r) {
        if (!(await deps.store.report(id))) throw new HttpError(404, 'report_not_found', 'Report not found');
        throw new HttpError(409, 'report_closed', 'This report was already closed');
      }
      await audit({ actorId: user.id, action: `report.${input.status}`, targetType: 'report', targetId: r.id, details: { reportedId: r.reportedId, note: r.resolutionNote } });
      if (r.reporterId) {
        await deps.notifications
          ?.notify(r.reporterId, {
            kind: 'report_update',
            title: input.status === 'resolved' ? 'Your report was acted on' : 'Your report was reviewed',
            body:
              input.status === 'resolved'
                ? `Thanks for your report (${REASON_LABEL[r.reason].toLowerCase()}). The CodeDuet team took action.`
                : `Thanks for your report (${REASON_LABEL[r.reason].toLowerCase()}). The team reviewed it and took no action this time.`,
            link: null,
          })
          .catch(() => {});
      }
      return (await reportViews([r]))[0];
    },
    async users(user: CurrentUser, q: string, suspendedOnly: boolean) {
      await requireAdmin(user);
      return { users: await deps.store.users(q.trim(), suspendedOnly, 50) };
    },
    async suspend(user: CurrentUser, id: string, reason: string) {
      await requireAdmin(user);
      if (id === user.id) throw new HttpError(400, 'invalid', 'You cannot suspend yourself');
      const p = await person(id);
      if (await deps.store.isAdmin(id)) throw new HttpError(403, 'is_admin', 'Admins cannot be suspended here. Remove them from the admins table first.');
      if (p.suspendedAt) throw new HttpError(409, 'already_suspended', 'This account is already suspended');
      await deps.store.setSuspended(id, iso(), reason);
      await audit({ actorId: user.id, action: 'user.suspended', targetType: 'user', targetId: id, details: { reason } });
      return { ok: true };
    },
    async unsuspend(user: CurrentUser, id: string) {
      await requireAdmin(user);
      const p = await person(id);
      if (!p.suspendedAt) throw new HttpError(409, 'not_suspended', 'This account is not suspended');
      await deps.store.setSuspended(id, null, null);
      await audit({ actorId: user.id, action: 'user.unsuspended', targetType: 'user', targetId: id, details: {} });
      await deps.notifications?.notify(id, { kind: 'account', title: 'Your account is active again', body: 'The CodeDuet team lifted the suspension on your account.', link: '/dashboard' }).catch(() => {});
      return { ok: true };
    },
    // Step 9Q: someone lost the phone with their authenticator app.
    async resetTwoStep(user: CurrentUser, id: string, reason: string) {
      await requireAdmin(user);
      if (!deps.mfa) throw new HttpError(503, 'two_step_not_configured', 'Two-step sign-in is not set up on this server yet');
      if (id === user.id) throw new HttpError(400, 'invalid', 'Turn off your own two-step sign-in under Security');
      await person(id);
      const removed = await deps.mfa.reset(id);
      if (!removed) throw new HttpError(409, 'no_two_step', 'This account does not use two-step sign-in');
      await audit({ actorId: user.id, action: 'user.two_step_reset', targetType: 'user', targetId: id, details: { reason } });
      await deps.notifications?.notify(id, { kind: 'account', title: 'Two-step sign-in was turned off', body: 'A CodeDuet admin turned off two-step sign-in on your account. Set it up again under Security.', link: '/security' }).catch(() => {});
      return { ok: true };
    },
    async auditLog(user: CurrentUser, beforeId?: number) {
      await requireAdmin(user);
      const entries = await deps.store.auditLog(100, beforeId);
      const names = new Map<string, string>();
      await Promise.all([...new Set(entries.map((e) => e.actorId).filter((x): x is string => Boolean(x)))].map(async (id) => names.set(id, await nameOf(id))));
      return { entries: entries.map((e) => ({ ...e, actor: e.actorId ? names.get(e.actorId) ?? 'Someone' : 'System' })) };
    },

    // Bookings and ratings go in the audit log too (wired to PlatformDeps.onEvent).
    onPlatformEvent(e: PlatformEvent) {
      if (e.type === 'rating_saved') {
        void audit({ actorId: e.actorId, action: e.first ? 'rating.created' : 'rating.updated', targetType: 'session', targetId: e.rating.sessionId, details: { stars: e.rating.stars } });
        return;
      }
      const b = e.booking;
      void audit({ actorId: e.actorId, action: e.type.replace('booking_', 'booking.'), targetType: 'booking', targetId: b.id, details: { mentorId: b.mentorId, studentId: b.studentId, startsAt: b.startsAt, sessionId: b.sessionId } });
    },
  };
}
export type Trust = ReturnType<typeof createTrust>;

// ── Supabase ────────────────────────────────────────────────────────────────

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fail = (what: string) => new HttpError(500, 'db_error', `Could not ${what}`);
type ReportRow = {
  id: string;
  reporter_id: string | null;
  reported_id: string;
  session_id: string | null;
  reason: ReportReason;
  details: string;
  status: ReportStatus;
  resolved_by: string | null;
  resolved_at: string | null;
  resolution_note: string | null;
  created_at: string;
};
const reportFrom = (r: ReportRow): Report => ({
  id: r.id,
  reporterId: r.reporter_id,
  reportedId: r.reported_id,
  sessionId: r.session_id,
  reason: r.reason,
  details: r.details,
  status: r.status,
  resolvedBy: r.resolved_by,
  resolvedAt: r.resolved_at,
  resolutionNote: r.resolution_note,
  createdAt: r.created_at,
});
type AuditRow = { id: number; actor_id: string | null; action: string; target_type: string | null; target_id: string | null; details: Record<string, unknown>; created_at: string };

export function supabaseTrustStore(db: SupabaseClient): TrustStore {
  return {
    async addReport(r) {
      const { data, error } = await db
        .from('reports')
        .insert({ reporter_id: r.reporterId, reported_id: r.reportedId, session_id: r.sessionId, reason: r.reason, details: r.details })
        .select('*')
        .single();
      if (error) throw fail('save the report');
      return reportFrom(data as ReportRow);
    },
    async openReportsBy(reporterId) {
      const { count, error } = await db.from('reports').select('id', { count: 'exact', head: true }).eq('reporter_id', reporterId).eq('status', 'open');
      if (error) throw fail('count reports');
      return count ?? 0;
    },
    async reports(status, limit) {
      let q = db.from('reports').select('*').order('created_at', { ascending: status === 'open' }).limit(limit);
      if (status !== 'all') q = q.eq('status', status);
      const { data, error } = await q;
      if (error) throw fail('load reports');
      return (data as ReportRow[]).map(reportFrom);
    },
    async report(id) {
      if (!UUID.test(id)) return null;
      const { data, error } = await db.from('reports').select('*').eq('id', id).maybeSingle();
      if (error) throw fail('load the report');
      return data ? reportFrom(data as ReportRow) : null;
    },
    async closeReport(id, status, adminId, note, at) {
      if (!UUID.test(id)) return null;
      const { data, error } = await db
        .from('reports')
        .update({ status, resolved_by: adminId, resolved_at: at, resolution_note: note })
        .eq('id', id)
        .eq('status', 'open')
        .select('*')
        .maybeSingle();
      if (error) throw fail('close the report');
      return data ? reportFrom(data as ReportRow) : null;
    },
    async block(blockerId, blockedId) {
      const { error } = await db.from('blocks').upsert({ blocker_id: blockerId, blocked_id: blockedId }, { onConflict: 'blocker_id,blocked_id', ignoreDuplicates: true });
      if (error) throw fail('block');
    },
    async unblock(blockerId, blockedId) {
      if (!UUID.test(blockedId)) return false;
      const { data, error } = await db.from('blocks').delete().eq('blocker_id', blockerId).eq('blocked_id', blockedId).select('blocker_id');
      if (error) throw fail('unblock');
      return (data ?? []).length > 0;
    },
    async blockedBy(userId) {
      const { data, error } = await db.from('blocks').select('blocked_id, created_at').eq('blocker_id', userId).order('created_at', { ascending: false });
      if (error) throw fail('load blocks');
      return (data as { blocked_id: string; created_at: string }[]).map((r) => ({ userId: r.blocked_id, createdAt: r.created_at }));
    },
    async isBlocked(a, b) {
      if (!UUID.test(a) || !UUID.test(b)) return false;
      const { count, error } = await db
        .from('blocks')
        .select('blocker_id', { count: 'exact', head: true })
        .or(`and(blocker_id.eq.${a},blocked_id.eq.${b}),and(blocker_id.eq.${b},blocked_id.eq.${a})`);
      if (error) throw fail('check blocks');
      return (count ?? 0) > 0;
    },
    async isAdmin(userId) {
      if (!UUID.test(userId)) return false;
      const { count, error } = await db.from('admins').select('user_id', { count: 'exact', head: true }).eq('user_id', userId);
      if (error) throw fail('check admin');
      return (count ?? 0) > 0;
    },
    async setSuspended(userId, at, reason) {
      const { error } = await db.from('profiles').update({ suspended_at: at, suspended_reason: reason }).eq('id', userId);
      if (error) throw fail('update the account');
    },
    async users(q, suspendedOnly, limit) {
      let query = db.from('profiles').select(`${PROFILE_COLUMNS}, suspended_reason`).order('full_name').limit(limit);
      // Letters, digits, spaces and a few name characters only: the text goes into an ilike pattern.
      const clean = q.replace(/[^\p{L}\p{N} .'-]/gu, '').slice(0, 60);
      if (clean) query = query.ilike('full_name', `%${clean}%`);
      if (suspendedOnly) query = query.not('suspended_at', 'is', null);
      const { data, error } = await query;
      if (error) throw fail('load accounts');
      return (data as unknown as (ProfileRow & { suspended_reason: string | null })[]).map((r) => ({ ...profileFromRow(r), suspendedReason: r.suspended_reason }));
    },
    async audit(e) {
      const { error } = await db.from('audit_log').insert({ actor_id: e.actorId, action: e.action, target_type: e.targetType, target_id: e.targetId, details: e.details });
      if (error) throw fail('write the audit log');
    },
    async auditLog(limit, beforeId) {
      let q = db.from('audit_log').select('*').order('id', { ascending: false }).limit(limit);
      if (beforeId) q = q.lt('id', beforeId);
      const { data, error } = await q;
      if (error) throw fail('load the audit log');
      return (data as AuditRow[]).map((r) => ({ id: r.id, actorId: r.actor_id, action: r.action, targetType: r.target_type, targetId: r.target_id, details: r.details ?? {}, createdAt: r.created_at }));
    },
  };
}

// ── In memory (tests) ───────────────────────────────────────────────────────
// Shares its blocks list with the platform store, the way both read one table in Supabase.

export function memoryTrustStore(src: { profiles: Map<string, Profile>; blocks: { blockerId: string; blockedId: string }[]; clock: () => Date; admins?: string[] }) {
  const reports = new Map<string, Report>();
  const log: AuditEntry[] = [];
  const admins = new Set(src.admins ?? []);
  const blockedAt = new Map<string, string>();
  const reasons = new Map<string, string | null>();
  let n = 0;
  const iso = () => src.clock().toISOString();
  const store: TrustStore & { admins: Set<string>; log: AuditEntry[] } = {
    admins,
    log,
    async addReport(r) {
      n += 1;
      const row: Report = { ...r, id: `report-${n}`, status: 'open', resolvedBy: null, resolvedAt: null, resolutionNote: null, createdAt: iso() };
      reports.set(row.id, row);
      return { ...row };
    },
    async openReportsBy(reporterId) {
      return [...reports.values()].filter((r) => r.reporterId === reporterId && r.status === 'open').length;
    },
    async reports(status, limit) {
      return [...reports.values()].filter((r) => status === 'all' || r.status === status).slice(0, limit).map((r) => ({ ...r }));
    },
    async report(id) {
      const r = reports.get(id);
      return r ? { ...r } : null;
    },
    async closeReport(id, status, adminId, note, at) {
      const r = reports.get(id);
      if (!r || r.status !== 'open') return null;
      Object.assign(r, { status, resolvedBy: adminId, resolvedAt: at, resolutionNote: note });
      return { ...r };
    },
    async block(blockerId, blockedId) {
      if (!src.blocks.some((b) => b.blockerId === blockerId && b.blockedId === blockedId)) {
        src.blocks.push({ blockerId, blockedId });
        blockedAt.set(`${blockerId}>${blockedId}`, iso());
      }
    },
    async unblock(blockerId, blockedId) {
      const i = src.blocks.findIndex((b) => b.blockerId === blockerId && b.blockedId === blockedId);
      if (i < 0) return false;
      src.blocks.splice(i, 1);
      return true;
    },
    async blockedBy(userId) {
      return src.blocks.filter((b) => b.blockerId === userId).map((b) => ({ userId: b.blockedId, createdAt: blockedAt.get(`${userId}>${b.blockedId}`) ?? iso() }));
    },
    async isBlocked(a, b) {
      return src.blocks.some((x) => (x.blockerId === a && x.blockedId === b) || (x.blockerId === b && x.blockedId === a));
    },
    async isAdmin(userId) {
      return admins.has(userId);
    },
    async setSuspended(userId, at, reason) {
      const p = src.profiles.get(userId);
      if (p) p.suspendedAt = at;
      reasons.set(userId, reason);
    },
    async users(q, suspendedOnly, limit) {
      return [...src.profiles.values()]
        .filter((p) => (!q || p.fullName.toLowerCase().includes(q.toLowerCase())) && (!suspendedOnly || p.suspendedAt))
        .slice(0, limit)
        .map((p) => ({ ...p, suspendedReason: reasons.get(p.id) ?? null }));
    },
    async audit(e) {
      log.push({ ...e, id: log.length + 1, createdAt: iso() });
    },
    async auditLog(limit, beforeId) {
      return [...log].reverse().filter((e) => !beforeId || e.id < beforeId).slice(0, limit);
    },
  };
  return store;
}
