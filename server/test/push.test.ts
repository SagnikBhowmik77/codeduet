import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createNotifications, memoryNotificationStore } from '../src/notifications.ts';
import { createPush, createReminders, memoryPushStore, pushHostAllowed, MAX_DEVICES, type PushSender, type Subscription } from '../src/push.ts';
import type { Session } from '../src/sessions.ts';

const NOW = new Date('2026-12-11T10:00:00Z');
const user = (id: string) => ({ id, email: '', profile: { id, role: 'student', fullName: id, isGuest: false } }) as never;
const sub = (n: number, host = 'fcm.googleapis.com') => ({ endpoint: `https://${host}/fcm/send/device-${n}`, keys: { p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) } });
const tick = () => new Promise((r) => setTimeout(r, 10));

function fakeSender(gone: string[] = []) {
  const sent: { endpoint: string; payload: Record<string, unknown> }[] = [];
  const sender: PushSender & { sent: typeof sent } = {
    sent,
    async send(s: Subscription, payload: string) {
      if (gone.includes(s.endpoint)) return 'gone';
      sent.push({ endpoint: s.endpoint, payload: JSON.parse(payload) });
      return 'sent';
    },
  };
  return sender;
}

function world(gone: string[] = []) {
  const store = memoryPushStore();
  const sender = fakeSender(gone);
  const push = createPush({ store, sender, publicKey: 'PUBLIC', now: () => NOW, log: () => {} });
  const notes = memoryNotificationStore(() => NOW);
  const notifications = createNotifications({ store: notes, profiles: { get: async () => null } as never, email: null, push, appUrl: 'http://app', log: () => {} });
  return { store, sender, push, notes, notifications };
}

describe('push subscriptions', () => {
  test('only real push services are accepted', () => {
    assert.ok(pushHostAllowed('https://fcm.googleapis.com/fcm/send/x'));
    assert.ok(pushHostAllowed('https://updates.push.services.mozilla.com/wpush/v2/x'));
    assert.ok(pushHostAllowed('https://web.push.apple.com/x'));
    assert.ok(pushHostAllowed('https://wns2-par02p.notify.windows.com/w/?token=x'));
    for (const bad of ['http://fcm.googleapis.com/x', 'https://evil.example/x', 'https://fcm.googleapis.com.evil.example/x', 'https://localhost/x', 'https://fcm.googleapis.com:8443/x', 'not a url'])
      assert.equal(pushHostAllowed(bad), false, bad);
  });

  test('subscribe, list, the newest few devices kept, unsubscribe only your own', async () => {
    const { push, store } = world();
    await assert.rejects(push.subscribe(user('u1'), sub(0, '127.0.0.1'), null), { code: 'invalid' });
    for (let i = 0; i < MAX_DEVICES + 2; i += 1) await push.subscribe(user('u1'), sub(i), 'Firefox');
    assert.equal((await store.list('u1')).length, MAX_DEVICES);
    assert.ok(!(await store.list('u1')).some((s) => s.endpoint.endsWith('device-0')));
    await push.unsubscribe(user('u2'), sub(5).endpoint); // not theirs
    assert.equal((await store.list('u1')).length, MAX_DEVICES);
    await push.unsubscribe(user('u1'), sub(5).endpoint);
    assert.equal((await store.list('u1')).length, MAX_DEVICES - 1);
  });

  test('a browser that signs in as someone else moves its subscription', async () => {
    const { push, store } = world();
    await push.subscribe(user('u1'), sub(1), null);
    await push.subscribe(user('u2'), sub(1), null);
    assert.equal((await store.list('u1')).length, 0);
    assert.equal((await store.list('u2')).length, 1);
  });

  test('a gone subscription is forgotten; the test push needs a device', async () => {
    const { push, store, sender } = world([sub(2).endpoint]);
    await assert.rejects(push.test(user('u1')), { code: 'no_devices' });
    await push.subscribe(user('u1'), sub(1), null);
    await push.subscribe(user('u1'), sub(2), null);
    assert.deepEqual(await push.test(user('u1')), { sent: 1 });
    assert.equal(sender.sent[0].payload.title, 'Test notification');
    assert.deepEqual((await store.list('u1')).map((s) => s.endpoint), [sub(1).endpoint]);
    assert.equal(store.subs[0].lastUsedAt, NOW.toISOString());
  });

  test('without VAPID keys push is off', async () => {
    const push = createPush({ store: memoryPushStore(), sender: null, publicKey: 'PUBLIC' });
    assert.equal(push.configured(), false);
    assert.deepEqual(push.key(), { publicKey: null });
    await assert.rejects(push.subscribe(user('u1'), sub(1), null), { code: 'push_not_configured' });
  });
});

describe('notifications are pushed', () => {
  test('every notification goes to every device, unless push is off or the kind is muted', async () => {
    const { push, sender, notifications } = world();
    await push.subscribe(user('u1'), sub(1), null);
    await push.subscribe(user('u1'), sub(2), null);
    await notifications.notify('u1', { kind: 'homework', title: 'New homework', body: 'Asha set “Arrays”.', link: '/homework/h1' });
    await tick();
    assert.equal(sender.sent.length, 2);
    assert.deepEqual(sender.sent[0].payload, { title: 'New homework', body: 'Asha set “Arrays”.', link: '/homework/h1', tag: 'note-1', kind: 'homework' });

    await notifications.setPrefs(user('u1'), { email: true, push: false, mutedKinds: [] });
    await notifications.notify('u1', { kind: 'homework', title: 'Again', body: 'x' });
    await notifications.setPrefs(user('u1'), { email: true, push: true, mutedKinds: ['homework'] });
    await notifications.notify('u1', { kind: 'homework', title: 'Muted', body: 'x' });
    await tick();
    assert.equal(sender.sent.length, 2);
  });

  test('saving prefs without push keeps it; prefs say whether push is available', async () => {
    const { notifications } = world();
    await notifications.setPrefs(user('u1'), { email: false, push: false, mutedKinds: [] });
    const p = await notifications.setPrefs(user('u1'), { email: true, mutedKinds: [] });
    assert.equal(p.push, false);
    assert.equal(p.pushAvailable, true);
  });

  test('"let in" is push only: nothing in the bell', async () => {
    const { push, sender, notes, notifications } = world();
    await push.subscribe(user('s1'), sub(1), null);
    assert.equal(await notifications.pushOnly('s1', 'admitted', 'You are in', 'Asha let you into “Graphs”.', '/session/x'), true);
    await tick();
    assert.equal(sender.sent[0].payload.kind, 'admitted');
    assert.equal(notes.rows.length, 0);
    await notifications.setPrefs(user('s1'), { email: true, push: true, mutedKinds: ['admitted'] });
    assert.equal(await notifications.pushOnly('s1', 'admitted', 'You are in', 'x', null), false);
  });
});

describe('reminders before a session', () => {
  const at = (min: number) => new Date(NOW.getTime() + min * 60_000).toISOString();
  const session = (id: string, startsIn: number, over: Partial<Session> = {}): Session =>
    ({ id, mentorId: 'm1', studentId: 's1', title: `Session ${id}`, status: 'scheduled', scheduledAt: at(startsIn), createdAt: at(-60 * 24), ...over }) as Session;

  test('both people, once, only inside the last 10 minutes, not for one booked just now', async () => {
    const sessions = [session('a', 8), session('b', 25), session('c', -2), session('d', 9, { studentId: null }), session('e', 5, { createdAt: at(-3) })];
    const store = memoryPushStore();
    const told: { userId: string; title: string; body: string; link?: string | null }[] = [];
    let clock = NOW;
    const r = createReminders({ sessions: { listByStatus: async () => sessions }, store, notify: async (userId, n) => void told.push({ userId, ...n }), now: () => clock });
    assert.equal(await r.tick(), 3);
    assert.deepEqual(told.map((t) => `${t.userId}:${t.link}`).sort(), ['m1:/session/a', 'm1:/session/d', 's1:/session/a']);
    assert.equal(told.find((t) => t.link === '/session/a')?.body, '“Session a” starts in 8 minutes.');
    assert.equal(await r.tick(), 0); // already sent
    clock = new Date(NOW.getTime() + 16 * 60_000); // b is now 9 minutes away
    assert.equal(await r.tick(), 2);
  });
});
