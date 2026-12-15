import type { SupabaseClient } from '@supabase/supabase-js';
import webpush from 'web-push';
import { z } from 'zod';
import { HttpError } from './errors.ts';
import type { CurrentUser } from './middleware.ts';
import type { NewNotification, PushPayload, Pusher } from './notifications.ts';
import type { SessionStore } from './sessions.ts';

// Step 9P: Web Push. A browser that allows notifications hands us a subscription: an https
// endpoint at its own push service (Google, Mozilla, Apple, Microsoft) and two keys. We encrypt
// each message for that browser and sign the request with our VAPID keys (made locally with
// web-push, free; no paid service). The service worker (client/public/sw.js) shows it.
// Every notification is also pushed (unless push is off or the kind is muted); a few moments are
// push only: "your mentor let you in", and the reminder before a session starts.

// Only real push services: the server sends to this URL, so it must not be any address.
export const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /(^|\.)push\.services\.mozilla\.com$/, /\.notify\.windows\.com$/, /(^|\.)push\.apple\.com$/];
export const MAX_DEVICES = 10; // per person: the newest are kept
export const REMIND_BEFORE_MS = 10 * 60_000;
export const REMIND_IF_BOOKED_BEFORE_MS = 15 * 60_000; // a session made 5 minutes ahead needs no reminder

export const subscribeSchema = z.object({
  endpoint: z.string().url().max(1000),
  keys: z.object({ p256dh: z.string().min(20).max(200), auth: z.string().min(8).max(100) }),
});
export const unsubscribeSchema = z.object({ endpoint: z.string().max(1000) });
export type Subscription = { id: string; userId: string; endpoint: string; p256dh: string; auth: string };

export interface PushStore {
  // Saves (or moves to this person) the browser's subscription; keeps the newest MAX_DEVICES.
  save(userId: string, sub: z.infer<typeof subscribeSchema>, userAgent: string | null): Promise<void>;
  list(userId: string): Promise<Subscription[]>;
  remove(endpoint: string, userId?: string): Promise<void>;
  touch(ids: string[], at: string): Promise<void>;
}
export interface PushSender {
  // 'gone': the browser dropped the subscription (404/410), so we forget it.
  send(sub: Subscription, payload: string): Promise<'sent' | 'gone'>;
}

export function pushHostAllowed(endpoint: string) {
  try {
    const u = new URL(endpoint);
    return u.protocol === 'https:' && !u.port && PUSH_HOSTS.some((re) => re.test(u.hostname));
  } catch {
    return false;
  }
}

export function webPushSender(o: { publicKey: string; privateKey: string; subject: string }): PushSender {
  const vapidDetails = { subject: o.subject, publicKey: o.publicKey, privateKey: o.privateKey };
  return {
    async send(sub, payload) {
      try {
        await webpush.sendNotification({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, payload, { vapidDetails, TTL: 60 * 60, urgency: 'high', timeout: 10_000 });
        return 'sent';
      } catch (err) {
        const status = (err as { statusCode?: number }).statusCode;
        if (status === 404 || status === 410) return 'gone';
        throw new Error(`the push service answered ${status ?? 'nothing'}`);
      }
    },
  };
}

export type PushDeps = { store: PushStore; sender: PushSender | null; publicKey: string; now?: () => Date; log?: (m: string) => void };

export function createPush(deps: PushDeps) {
  const log = deps.log ?? ((m: string) => console.warn(m));
  const iso = () => (deps.now ? deps.now() : new Date()).toISOString();
  const ready = () => {
    if (!deps.sender) throw new HttpError(503, 'push_not_configured', 'Push notifications are not set up on this server yet');
    return deps.sender;
  };

  const pusher: Pusher & { configured: () => boolean } = {
    configured: () => Boolean(deps.sender),
    async deliver(userId: string, payload: PushPayload) {
      if (!deps.sender) return 0;
      const subs = await deps.store.list(userId);
      const body = JSON.stringify(payload);
      const sent: string[] = [];
      await Promise.all(
        subs.map(async (s) => {
          try {
            if ((await deps.sender!.send(s, body)) === 'gone') await deps.store.remove(s.endpoint);
            else sent.push(s.id);
          } catch (err) {
            log(`Push to one device failed: ${(err as Error).message}`);
          }
        }),
      );
      if (sent.length) await deps.store.touch(sent, iso()).catch(() => {});
      return sent.length;
    },
  };

  return {
    ...pusher,
    key: () => ({ publicKey: deps.sender ? deps.publicKey : null }),
    async subscribe(user: CurrentUser, sub: z.infer<typeof subscribeSchema>, userAgent: string | null) {
      ready();
      if (!pushHostAllowed(sub.endpoint)) throw new HttpError(400, 'invalid', 'That is not a push service this server sends to');
      await deps.store.save(user.id, sub, userAgent ? userAgent.slice(0, 300) : null);
      return { ok: true };
    },
    async unsubscribe(user: CurrentUser, endpoint: string) {
      await deps.store.remove(endpoint, user.id);
      return { ok: true };
    },
    // "Send me a test": the first thing to try on a new phone.
    async test(user: CurrentUser) {
      ready();
      const sent = await pusher.deliver(user.id, { title: 'Test notification', body: 'Push notifications work on this device.', link: '/notifications', tag: 'test', kind: 'account' });
      if (!sent) throw new HttpError(409, 'no_devices', 'No device of yours has push turned on');
      return { sent };
    },
  };
}
export type Push = ReturnType<typeof createPush>;

// ── "Your session starts in 10 minutes" ──

export interface ReminderStore {
  // True the first time for this session and person (whichever server gets there first).
  claim(sessionId: string, userId: string): Promise<boolean>;
}

export function createReminders(deps: { sessions: Pick<SessionStore, 'listByStatus'>; store: ReminderStore; notify: (userId: string, n: NewNotification) => Promise<unknown>; now?: () => Date }) {
  const now = () => (deps.now ? deps.now() : new Date()).getTime();
  return {
    async tick() {
      const t = now();
      let sent = 0;
      for (const s of await deps.sessions.listByStatus(['scheduled'])) {
        const start = Date.parse(s.scheduledAt);
        if (!(start > t && start - t <= REMIND_BEFORE_MS)) continue;
        if (Date.parse(s.createdAt) > start - REMIND_IF_BOOKED_BEFORE_MS) continue;
        const minutes = Math.max(1, Math.round((start - t) / 60_000));
        for (const userId of [s.mentorId, s.studentId]) {
          if (!userId || !(await deps.store.claim(s.id, userId))) continue;
          await deps.notify(userId, { kind: 'session_soon', title: 'Session starts soon', body: `“${s.title}” starts in ${minutes} minute${minutes === 1 ? '' : 's'}.`, link: `/session/${s.id}` });
          sent += 1;
        }
      }
      return sent;
    },
  };
}

// ── Stores ──

type SubRow = { id: string; user_id: string; endpoint: string; p256dh: string; auth: string };
const fromRow = (r: SubRow): Subscription => ({ id: r.id, userId: r.user_id, endpoint: r.endpoint, p256dh: r.p256dh, auth: r.auth });
const fail = (what: string) => new HttpError(500, 'db_error', `Could not ${what}`);

export function supabasePushStore(db: SupabaseClient): PushStore & ReminderStore {
  return {
    async save(userId, sub, userAgent) {
      const { error } = await db
        .from('push_subscriptions')
        .upsert({ user_id: userId, endpoint: sub.endpoint, p256dh: sub.keys.p256dh, auth: sub.keys.auth, user_agent: userAgent, created_at: new Date().toISOString() }, { onConflict: 'endpoint' });
      if (error) throw fail('save the push subscription');
      const { data } = await db.from('push_subscriptions').select('id').eq('user_id', userId).order('created_at', { ascending: false }).range(MAX_DEVICES, MAX_DEVICES + 50);
      const old = (data ?? []).map((r) => r.id as string);
      if (old.length) await db.from('push_subscriptions').delete().in('id', old);
    },
    async list(userId) {
      const { data, error } = await db.from('push_subscriptions').select('id, user_id, endpoint, p256dh, auth').eq('user_id', userId);
      if (error) throw fail('load push subscriptions');
      return (data as SubRow[]).map(fromRow);
    },
    async remove(endpoint, userId) {
      let q = db.from('push_subscriptions').delete().eq('endpoint', endpoint);
      if (userId) q = q.eq('user_id', userId);
      const { error } = await q;
      if (error) throw fail('remove the push subscription');
    },
    async touch(ids, at) {
      await db.from('push_subscriptions').update({ last_used_at: at }).in('id', ids);
    },
    async claim(sessionId, userId) {
      const { error } = await db.from('session_reminders').insert({ session_id: sessionId, user_id: userId });
      if (!error) return true;
      if (error.code === '23505') return false;
      throw fail('record the reminder');
    },
  };
}

export function memoryPushStore() {
  const subs: (Subscription & { createdAt: number; lastUsedAt: string | null; userAgent: string | null })[] = [];
  const claimed = new Set<string>();
  let n = 0;
  const store: PushStore & ReminderStore & { subs: typeof subs } = {
    subs,
    async save(userId, sub, userAgent) {
      const i = subs.findIndex((s) => s.endpoint === sub.endpoint);
      if (i >= 0) subs.splice(i, 1);
      subs.push({ id: `sub-${++n}`, userId, endpoint: sub.endpoint, p256dh: sub.keys.p256dh, auth: sub.keys.auth, createdAt: n, lastUsedAt: null, userAgent });
      const mine = subs.filter((s) => s.userId === userId).sort((a, b) => b.createdAt - a.createdAt);
      for (const old of mine.slice(MAX_DEVICES)) subs.splice(subs.indexOf(old), 1);
    },
    async list(userId) {
      return subs.filter((s) => s.userId === userId).map(({ id, userId: u, endpoint, p256dh, auth }) => ({ id, userId: u, endpoint, p256dh, auth }));
    },
    async remove(endpoint, userId) {
      const i = subs.findIndex((s) => s.endpoint === endpoint && (!userId || s.userId === userId));
      if (i >= 0) subs.splice(i, 1);
    },
    async touch(ids, at) {
      for (const s of subs) if (ids.includes(s.id)) s.lastUsedAt = at;
    },
    async claim(sessionId, userId) {
      const k = `${sessionId}:${userId}`;
      if (claimed.has(k)) return false;
      claimed.add(k);
      return true;
    },
  };
  return store;
}
