import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { HttpError } from './errors.ts';
import type { CurrentUser } from './middleware.ts';
import type { PlatformEvent } from './platform.ts';
import type { HomeworkEvent } from './homework.ts';
import type { ProfileStore } from './profiles.ts';

// Step 9J part 2: notifications. Each one is saved (the bell lists them), pushed live to the
// person's open tabs, and emailed through Brevo when they allow email and have an address.
// People can turn email off, and mute kinds they do not want at all.

export const NOTIFICATION_KINDS = ['booking_requested', 'booking_answered', 'booking_cancelled', 'rating_received', 'report_update', 'account', 'homework', 'session_soon', 'admitted'] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];
export type Notification = {
  id: string;
  userId: string;
  kind: NotificationKind;
  title: string;
  body: string;
  link: string | null; // a path in the web app, like /bookings
  readAt: string | null;
  emailedAt: string | null;
  createdAt: string;
};
export type NewNotification = { kind: NotificationKind; title: string; body: string; link?: string | null };
export type Prefs = { email: boolean; push: boolean; mutedKinds: NotificationKind[] };
const DEFAULT_PREFS: Prefs = { email: true, push: true, mutedKinds: [] };
// Step 9P: what a Web Push carries (the service worker shows it).
export type PushPayload = { title: string; body: string; link: string | null; tag: string; kind: NotificationKind };
export interface Pusher {
  deliver(userId: string, payload: PushPayload): Promise<number>;
}

export interface NotificationStore {
  add(userId: string, n: NewNotification): Promise<Notification>;
  list(userId: string, limit: number): Promise<Notification[]>;
  unread(userId: string): Promise<number>;
  markRead(userId: string, ids: string[] | null, at: string): Promise<void>;
  markEmailed(id: string, at: string): Promise<void>;
  prefs(userId: string): Promise<Prefs>;
  setPrefs(userId: string, p: Prefs): Promise<void>;
  emailOf(userId: string): Promise<string | null>; // null for guests
}

export interface EmailSender {
  send(to: string, subject: string, text: string, html: string): Promise<void>;
}

export const prefsSchema = z.object({ email: z.boolean(), push: z.boolean().optional(), mutedKinds: z.array(z.enum(NOTIFICATION_KINDS)).max(NOTIFICATION_KINDS.length) }).strict();
export const readSchema = z.object({ ids: z.array(z.string().min(1).max(64)).max(200).optional() }).strict();

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

// Brevo's transactional email API (free plan). The key only goes in this request's header.
export function brevoSender(o: { apiKey: string; from: string; fromName: string; fetch?: typeof fetch }): EmailSender {
  const doFetch = o.fetch ?? fetch;
  return {
    async send(to, subject, text, html) {
      const r = await doFetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: { 'api-key': o.apiKey, 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ sender: { email: o.from, name: o.fromName }, to: [{ email: to }], subject, textContent: text, htmlContent: html }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!r.ok) throw new Error(`Brevo answered ${r.status}`);
    },
  };
}

export type NotificationDeps = {
  store: NotificationStore;
  profiles: ProfileStore;
  email: EmailSender | null;
  push?: Pusher | null;
  appUrl: string;
  publish?: (userId: string, n: Notification, unread: number) => void;
  log?: (message: string) => void;
  now?: () => Date;
};

export function createNotifications(deps: NotificationDeps) {
  const iso = () => (deps.now ? deps.now() : new Date()).toISOString();
  const log = deps.log ?? ((m: string) => console.warn(m));

  async function sendEmail(userId: string, n: Notification) {
    if (!deps.email) return;
    const to = await deps.store.emailOf(userId);
    if (!to) return;
    const url = n.link ? `${deps.appUrl}${n.link}` : deps.appUrl;
    const text = `${n.body}\n\nOpen CodeDuet: ${url}\n\nYou get this because email notifications are on. Turn them off in CodeDuet under Notifications.`;
    const html = `<div style="font-family:system-ui,sans-serif;max-width:520px;color:#111">
<h2 style="font-size:18px;margin:0 0 8px">${escapeHtml(n.title)}</h2>
<p style="white-space:pre-wrap;margin:0 0 16px">${escapeHtml(n.body)}</p>
<p><a href="${escapeHtml(url)}" style="background:#7c9cff;color:#0b0d12;padding:8px 14px;border-radius:8px;text-decoration:none">Open CodeDuet</a></p>
<p style="font-size:12px;color:#666;margin-top:24px">You get this because email notifications are on. Turn them off in CodeDuet under Notifications.</p></div>`;
    await deps.email.send(to, `${n.title} · CodeDuet`, text, html);
    await deps.store.markEmailed(n.id, iso());
  }

  function sendPush(userId: string, payload: PushPayload) {
    // Like email, a push never holds up the request that caused it.
    deps.push?.deliver(userId, payload).catch((err: unknown) => log(`Push failed: ${err instanceof Error ? err.message : 'unknown error'}`));
  }

  // Step 9P: a push with nothing saved in the bell, for moments that only matter right now
  // ("your mentor let you in" while the tab is in the background).
  async function pushOnly(userId: string, kind: NotificationKind, title: string, body: string, link: string | null) {
    if (!deps.push) return false;
    const prefs = await deps.store.prefs(userId);
    if (!prefs.push || prefs.mutedKinds.includes(kind)) return false;
    sendPush(userId, { title, body, link, tag: `${kind}:${link ?? ''}`, kind });
    return true;
  }

  async function notify(userId: string, input: NewNotification) {
    const prefs = await deps.store.prefs(userId);
    if (prefs.mutedKinds.includes(input.kind)) return null;
    const n = await deps.store.add(userId, { ...input, title: input.title.slice(0, 120), body: input.body.slice(0, 1000) });
    try {
      deps.publish?.(userId, n, await deps.store.unread(userId));
    } catch {
      // a closed socket is not the caller's problem
    }
    if (prefs.push) sendPush(userId, { title: n.title, body: n.body, link: n.link, tag: n.id, kind: n.kind });
    if (prefs.email) {
      // Email never holds up the request that caused it.
      sendEmail(userId, n).catch((err: unknown) => log(`Notification email failed: ${err instanceof Error ? err.message : 'unknown error'}`));
    }
    return n;
  }

  const name = async (id: string) => (await deps.profiles.get(id))?.fullName || 'Someone';
  // A time as the person reading it would say it: their profile's time zone.
  const when = async (userId: string, isoTime: string) => {
    const tz = (await deps.profiles.get(userId))?.timezone || 'UTC';
    try {
      return new Intl.DateTimeFormat('en-GB', { timeZone: tz, weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZoneName: 'short' }).format(new Date(isoTime));
    } catch {
      return new Date(isoTime).toUTCString();
    }
  };

  // What each booking or rating event tells whom.
  async function fromPlatform(e: PlatformEvent) {
    if (e.type === 'rating_saved') {
      if (!e.first) return;
      const r = e.rating;
      await notify(r.mentorId, {
        kind: 'rating_received',
        title: `New ${r.stars}-star rating`,
        body: `${(await name(r.studentId)).split(' ')[0]} rated a session ${r.stars} out of 5${r.comment ? `: “${r.comment}”` : '.'}`,
        link: `/session/${r.sessionId}`,
      });
      return;
    }
    const b = e.booking;
    const at = async (userId: string) => `${await when(userId, b.startsAt)}, ${b.durationMinutes} min`;
    if (e.type === 'booking_requested') {
      await notify(b.mentorId, { kind: 'booking_requested', title: 'New booking request', body: `${await name(b.studentId)} asked for “${b.topic}” on ${await at(b.mentorId)}.`, link: '/bookings' });
    } else if (e.type === 'booking_accepted') {
      await notify(b.studentId, { kind: 'booking_answered', title: 'Booking accepted', body: `${await name(b.mentorId)} accepted “${b.topic}” on ${await at(b.studentId)}. You are already in the session.`, link: b.sessionId ? `/session/${b.sessionId}` : '/bookings' });
    } else if (e.type === 'booking_declined') {
      await notify(b.studentId, { kind: 'booking_answered', title: 'Booking declined', body: `${await name(b.mentorId)} declined “${b.topic}” on ${await at(b.studentId)}.${b.declineReason ? ` Reason: ${b.declineReason}` : ''}`, link: '/mentors' });
    } else if (e.type === 'booking_cancelled') {
      const other = e.actorId === b.mentorId ? b.studentId : b.mentorId;
      await notify(other, { kind: 'booking_cancelled', title: 'Booking cancelled', body: `${await name(e.actorId)} cancelled “${b.topic}” on ${await at(other)}.`, link: '/bookings' });
    }
  }

  // Step 9M: homework set, handed in and answered.
  async function fromHomework(e: HomeworkEvent) {
    const h = e.homework;
    const link = `/homework/${h.id}`;
    if (e.type === 'assigned') {
      const due = h.dueAt ? ` Due ${await when(h.studentId, h.dueAt)}.` : '';
      await notify(h.studentId, { kind: 'homework', title: 'New homework', body: `${await name(h.mentorId)} set “${h.title}”.${due}`, link });
    } else if (e.type === 'submitted') {
      await notify(h.mentorId, { kind: 'homework', title: 'Homework handed in', body: `${await name(h.studentId)} handed in “${h.title}”: ${e.submission.passed} of ${e.submission.total} tests passed.`, link });
    } else {
      const done = h.status === 'done';
      await notify(h.studentId, { kind: 'homework', title: done ? 'Homework done' : 'Homework: changes asked', body: `${await name(h.mentorId)} ${done ? 'marked' : 'asked for changes to'} “${h.title}”${done ? ' as done' : ''}.`, link });
    }
  }

  return {
    notify,
    pushOnly,
    onHomeworkEvent(e: HomeworkEvent) {
      fromHomework(e).catch((err: unknown) => log(`Notification failed: ${err instanceof Error ? err.message : 'unknown error'}`));
    },
    fromHomework,
    // For PlatformDeps.onEvent: runs in the background, logs what fails.
    onPlatformEvent(e: PlatformEvent) {
      fromPlatform(e).catch((err: unknown) => log(`Notification failed: ${err instanceof Error ? err.message : 'unknown error'}`));
    },
    fromPlatform,
    async list(user: CurrentUser) {
      const [notifications, unread] = await Promise.all([deps.store.list(user.id, 50), deps.store.unread(user.id)]);
      return { notifications, unread };
    },
    async read(user: CurrentUser, ids?: string[]) {
      await deps.store.markRead(user.id, ids ?? null, iso());
      return { unread: await deps.store.unread(user.id) };
    },
    async prefs(user: CurrentUser) {
      return { ...(await deps.store.prefs(user.id)), emailAvailable: Boolean(deps.email) && !user.profile.isGuest, pushAvailable: Boolean(deps.push) };
    },
    async setPrefs(user: CurrentUser, p: Omit<Prefs, 'push'> & { push?: boolean }) {
      const push = p.push ?? (await deps.store.prefs(user.id)).push;
      await deps.store.setPrefs(user.id, { email: p.email, push, mutedKinds: [...new Set(p.mutedKinds)] });
      return this.prefs(user);
    },
  };
}
export type Notifications = ReturnType<typeof createNotifications>;

// ── Supabase ────────────────────────────────────────────────────────────────

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fail = (what: string) => new HttpError(500, 'db_error', `Could not ${what}`);
type Row = { id: string; user_id: string; kind: NotificationKind; title: string; body: string; link: string | null; read_at: string | null; emailed_at: string | null; created_at: string };
const fromRow = (r: Row): Notification => ({ id: r.id, userId: r.user_id, kind: r.kind, title: r.title, body: r.body, link: r.link, readAt: r.read_at, emailedAt: r.emailed_at, createdAt: r.created_at });

export function supabaseNotificationStore(db: SupabaseClient): NotificationStore {
  return {
    async add(userId, n) {
      const { data, error } = await db.from('notifications').insert({ user_id: userId, kind: n.kind, title: n.title, body: n.body, link: n.link ?? null }).select('*').single();
      if (error) throw fail('save the notification');
      return fromRow(data as Row);
    },
    async list(userId, limit) {
      const { data, error } = await db.from('notifications').select('*').eq('user_id', userId).order('created_at', { ascending: false }).limit(limit);
      if (error) throw fail('load notifications');
      return (data as Row[]).map(fromRow);
    },
    async unread(userId) {
      const { count, error } = await db.from('notifications').select('id', { count: 'exact', head: true }).eq('user_id', userId).is('read_at', null);
      if (error) throw fail('count notifications');
      return count ?? 0;
    },
    async markRead(userId, ids, at) {
      let q = db.from('notifications').update({ read_at: at }).eq('user_id', userId).is('read_at', null);
      if (ids) {
        const valid = ids.filter((id) => UUID.test(id));
        if (!valid.length) return;
        q = q.in('id', valid);
      }
      const { error } = await q;
      if (error) throw fail('mark notifications read');
    },
    async markEmailed(id, at) {
      const { error } = await db.from('notifications').update({ emailed_at: at }).eq('id', id);
      if (error) throw fail('mark the notification emailed');
    },
    async prefs(userId) {
      const { data, error } = await db.from('notification_prefs').select('email, push, muted_kinds').eq('user_id', userId).maybeSingle();
      if (error) throw fail('load notification settings');
      return data ? { email: data.email as boolean, push: data.push !== false, mutedKinds: (data.muted_kinds as NotificationKind[]) ?? [] } : { ...DEFAULT_PREFS };
    },
    async setPrefs(userId, p) {
      const { error } = await db.from('notification_prefs').upsert({ user_id: userId, email: p.email, push: p.push, muted_kinds: p.mutedKinds });
      if (error) throw fail('save notification settings');
    },
    async emailOf(userId) {
      if (!UUID.test(userId)) return null;
      const { data, error } = await db.auth.admin.getUserById(userId);
      if (error || !data.user) return null;
      return data.user.email || null;
    },
  };
}

// ── In memory (tests) ───────────────────────────────────────────────────────

export function memoryNotificationStore(clock: () => Date, emails: Record<string, string> = {}) {
  const rows: Notification[] = [];
  const prefs = new Map<string, Prefs>();
  let n = 0;
  const store: NotificationStore & { rows: Notification[]; emails: Record<string, string> } = {
    rows,
    emails,
    async add(userId, x) {
      n += 1;
      const row: Notification = { id: `note-${n}`, userId, kind: x.kind, title: x.title, body: x.body, link: x.link ?? null, readAt: null, emailedAt: null, createdAt: new Date(clock().getTime() + n).toISOString() };
      rows.push(row);
      return { ...row };
    },
    async list(userId, limit) {
      return rows.filter((r) => r.userId === userId).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, limit).map((r) => ({ ...r }));
    },
    async unread(userId) {
      return rows.filter((r) => r.userId === userId && !r.readAt).length;
    },
    async markRead(userId, ids, at) {
      for (const r of rows) if (r.userId === userId && !r.readAt && (!ids || ids.includes(r.id))) r.readAt = at;
    },
    async markEmailed(id, at) {
      const r = rows.find((x) => x.id === id);
      if (r) r.emailedAt = at;
    },
    async prefs(userId) {
      return { ...(prefs.get(userId) ?? DEFAULT_PREFS) };
    },
    async setPrefs(userId, p) {
      prefs.set(userId, { ...p });
    },
    async emailOf(userId) {
      return emails[userId] ?? null;
    },
  };
  return store;
}
