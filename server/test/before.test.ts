import { test, after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as Y from 'yjs';
import type { Socket } from 'socket.io-client';
import { fakeWorld, json, profile, startServer } from './helpers.ts';
import { checkPassword, hashPassword, PASSWORD_TRIES } from '../src/sessionService.ts';

// Step 9B: templates, goals, the waiting room, session passwords and guests.

describe('session passwords', () => {
  test('are stored as a salted scrypt hash and checked in constant time', async () => {
    const stored = await hashPassword('open sesame');
    assert.match(stored, /^scrypt:[\w-]+:[\w-]+$/);
    assert.ok(!stored.includes('open sesame'));
    assert.notEqual(stored, await hashPassword('open sesame'), 'a fresh salt each time');
    assert.equal(await checkPassword('open sesame', stored), true);
    assert.equal(await checkPassword('open sesam', stored), false);
    assert.equal(await checkPassword('open sesame', 'plain:text'), false);
  });
});

describe('before the session', () => {
  let world: Awaited<ReturnType<typeof fakeWorld>>;
  let api: Awaited<ReturnType<typeof startServer>>;
  const tokens: Record<string, string> = {};
  const people = ['mentor-1', 'student-1', 'student-2', 'student-3', 'guest-1', 'guest-2'];

  before(async () => {
    world = await fakeWorld([
      profile('mentor-1', 'mentor', 'Meera Mentor'),
      profile('student-1', 'student', 'Sam Student'),
      profile('student-2', 'student', 'Someone Else'),
      profile('student-3', 'student', 'Third Person'),
      profile('guest-1', 'student', 'Gita Guest', true),
      profile('guest-2', 'student', 'Gopal Guest', true),
    ]);
    api = await startServer(world.deps, world);
    for (const id of people) tokens[id] = await world.sign({ sub: id });
  });
  after(() => api.close());

  const call = (who: string, method: string, path: string, body?: unknown, base = '/api/sessions') =>
    fetch(`${api.base}${base}${path}`, {
      method,
      headers: { authorization: `Bearer ${tokens[who]}`, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    }).then(async (res) => ({ status: res.status, body: res.status === 204 ? null : await res.json() }));
  const create = async (extra: Record<string, unknown> = {}) => {
    const r = await call('mentor-1', 'POST', '/', { title: 'Practice', ...extra });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    return r.body.session as { id: string; joinCode: string; durationMinutes: number; template: string | null; waitingRoom: boolean; hasPassword: boolean };
  };
  const connected = async (who: string) => {
    const s = api.socket(tokens[who]);
    await new Promise<void>((resolve, reject) => {
      s.once('connect', () => resolve());
      s.once('connect_error', reject);
    });
    return s;
  };
  const next = <T>(s: Socket, event: string) =>
    new Promise<T>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error(`no ${event}`)), 2000);
      s.once(event, (p: T) => {
        clearTimeout(t);
        resolve(p);
      });
    });

  test('templates fill in the length and seed the agenda, goals and starter code', async () => {
    const list = await call('mentor-1', 'GET', '/templates');
    assert.deepEqual(
      list.body.templates.map((t: { id: string }) => t.id),
      ['dsa', 'code_review', 'mock_interview', 'debugging'],
    );
    const s = await create({ template: 'code_review', language: 'python' });
    assert.equal(s.template, 'code_review');
    assert.equal(s.durationMinutes, 45, 'the template length when none is given');
    const agenda = await call('mentor-1', 'GET', `/${s.id}/agenda`);
    assert.equal(agenda.body.items[0].text, 'What the code should do');
    assert.equal(agenda.body.items.length, 5);
    const goals = await call('mentor-1', 'GET', `/${s.id}/goals`);
    assert.deepEqual(
      goals.body.items.map((g: { text: string; kind: string }) => [g.kind, g.text]),
      [
        ['goal', 'Find and fix at least one real bug'],
        ['goal', 'Leave with a list of improvements'],
      ],
    );
    const saved = await world.editorStore.loadDoc(s.id);
    assert.ok(saved, 'the starter code is saved before anyone opens the room');
    const doc = new Y.Doc();
    Y.applyUpdate(doc, saved!);
    assert.match(doc.getText('code').toString(), /^# Paste the code to review below\./);
    assert.equal(doc.getMap('meta').get('language'), 'python');

    const plain = await create();
    assert.equal(plain.template, null);
    assert.deepEqual((await call('mentor-1', 'GET', `/${plain.id}/goals`)).body.items, []);
    assert.equal((await call('mentor-1', 'POST', '/', { title: 'x', template: 'karaoke' })).status, 400);
  });

  test('a session password is asked for, checked, and wrong guesses are limited', async () => {
    const s = await create({ password: 'open sesame' });
    assert.equal(s.hasPassword, true);
    assert.equal((await call('student-1', 'GET', `/invite/${s.joinCode}`)).body.invite.needsPassword, true);
    assert.equal((await call('student-1', 'POST', `/invite/${s.joinCode}/join`)).body.error.code, 'password_required');
    for (let i = 0; i < PASSWORD_TRIES; i += 1) {
      assert.equal((await call('student-1', 'POST', `/invite/${s.joinCode}/join`, { password: `guess ${i}` })).body.error.code, 'wrong_password');
    }
    const locked = await call('student-1', 'POST', `/invite/${s.joinCode}/join`, { password: 'open sesame' });
    assert.equal(locked.status, 429, 'even the right password waits after too many wrong ones');
    const ok = await call('student-2', 'POST', `/invite/${s.joinCode}/join`, { password: 'open sesame' });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.session.student.id, 'student-2');
    // The mentor can remove the password; the hash never leaves the server.
    const open = await call('mentor-1', 'PATCH', `/${s.id}/access`, { password: null });
    assert.equal(open.body.session.hasPassword, false);
    assert.ok(!JSON.stringify(open.body).includes('scrypt'));
    assert.equal((await call('student-2', 'PATCH', `/${s.id}/access`, { waitingRoom: true })).status, 403);
    assert.equal((await call('student-3', 'PATCH', `/${s.id}/access`, { waitingRoom: true })).status, 404);
  });

  test('waiting room: students knock, the mentor sees them live and lets one in', async () => {
    const s = await create({ waitingRoom: true });
    const mentorSocket = await connected('mentor-1');
    const studentSocket = await connected('student-1');

    const heard = next<{ sessionId: string; waiting: { userId: string; fullName: string }[] }>(mentorSocket, 'waiting:changed');
    const knock = await call('student-1', 'POST', `/invite/${s.joinCode}/join`);
    assert.equal(knock.status, 202);
    assert.deepEqual(knock.body, { waiting: 'pending' });
    const first = await heard;
    assert.equal(first.sessionId, s.id);
    assert.deepEqual(first.waiting.map((w) => w.fullName), ['Sam Student']);
    assert.equal((await call('student-1', 'GET', `/invite/${s.joinCode}`)).body.invite.request, 'pending');
    // Knocking twice is one request.
    assert.equal((await call('student-1', 'POST', `/invite/${s.joinCode}/join`)).status, 202);
    await call('student-2', 'POST', `/invite/${s.joinCode}/join`);
    const waiting = await call('mentor-1', 'GET', `/${s.id}/waiting`);
    assert.deepEqual(waiting.body.waiting.map((w: { userId: string }) => w.userId), ['student-1', 'student-2']);
    // Only the mentor sees the list; a stranger gets the same 404 as a missing session.
    assert.equal((await call('student-1', 'GET', `/${s.id}/waiting`)).status, 404);

    const decided = next<{ sessionId: string; status: string }>(studentSocket, 'waiting:decided');
    const admit = await call('mentor-1', 'POST', `/${s.id}/waiting/student-1`, { decision: 'admit' });
    assert.equal(admit.status, 200);
    assert.equal(admit.body.session.student.id, 'student-1');
    assert.deepEqual(await decided, { sessionId: s.id, status: 'admitted' });
    assert.equal(world.events.at(-1)?.reason, 'joined');
    // The seat is taken: nobody else is shown as waiting, and the second knock cannot get in.
    assert.deepEqual((await call('mentor-1', 'GET', `/${s.id}/waiting`)).body.waiting, []);
    assert.equal((await call('mentor-1', 'POST', `/${s.id}/waiting/student-2`, { decision: 'admit' })).body.error.code, 'session_full');
    assert.equal((await call('student-2', 'POST', `/invite/${s.joinCode}/join`)).body.error.code, 'session_full');
    assert.equal((await call('student-1', 'GET', `/invite/${s.joinCode}`)).body.invite.sessionId, s.id);
    assert.equal((await call('mentor-1', 'POST', `/${s.id}/waiting/nobody`, { decision: 'admit' })).status, 404);
  });

  test('waiting room: turned away stays out; leaving lets you knock again', async () => {
    const s = await create({ waitingRoom: true });
    await call('student-1', 'POST', `/invite/${s.joinCode}/join`);
    const deny = await call('mentor-1', 'POST', `/${s.id}/waiting/student-1`, { decision: 'deny' });
    assert.equal(deny.status, 200);
    assert.deepEqual(world.decisions.at(-1), { userId: 'student-1', sessionId: s.id, status: 'denied' });
    assert.equal((await call('student-1', 'POST', `/invite/${s.joinCode}/join`)).body.error.code, 'join_denied');
    assert.equal((await call('student-1', 'GET', `/invite/${s.joinCode}`)).body.invite.request, 'denied');

    await call('student-2', 'POST', `/invite/${s.joinCode}/join`);
    assert.equal((await call('student-2', 'DELETE', `/invite/${s.joinCode}/join`)).status, 204);
    assert.deepEqual((await call('mentor-1', 'GET', `/${s.id}/waiting`)).body.waiting, []);
    assert.equal((await call('student-2', 'GET', `/invite/${s.joinCode}`)).body.invite.request, null);
    assert.equal((await call('student-2', 'POST', `/invite/${s.joinCode}/join`)).status, 202);

    // Turning the waiting room off: the next student joins straight away.
    await call('mentor-1', 'PATCH', `/${s.id}/access`, { waitingRoom: false });
    const direct = await call('student-3', 'POST', `/invite/${s.joinCode}/join`);
    assert.equal(direct.status, 200);
    assert.equal(direct.body.session.student.id, 'student-3');
  });

  test('a password is checked before knocking', async () => {
    const s = await create({ waitingRoom: true, password: 'letmein' });
    assert.equal((await call('student-1', 'POST', `/invite/${s.joinCode}/join`, { password: 'nope' })).body.error.code, 'wrong_password');
    assert.deepEqual((await call('mentor-1', 'GET', `/${s.id}/waiting`)).body.waiting, []);
    assert.equal((await call('student-1', 'POST', `/invite/${s.joinCode}/join`, { password: 'letmein' })).status, 202);
  });

  test('goals are set before, ticked at the end, and frozen otherwise', async () => {
    const s = await create();
    await call('student-1', 'POST', `/invite/${s.joinCode}/join`);
    const added = await call('student-1', 'POST', `/${s.id}/goals`, { text: 'Explain memoization' });
    assert.equal(added.status, 201);
    const goal = added.body.items[0];
    assert.equal(goal.kind, 'goal');
    assert.deepEqual((await call('mentor-1', 'GET', `/${s.id}/agenda`)).body.items, [], 'goals are not agenda items');
    // An agenda item id is not a goal id.
    const agenda = await call('mentor-1', 'POST', `/${s.id}/agenda`, { text: 'Warm-up' });
    assert.equal((await call('mentor-1', 'PATCH', `/${s.id}/goals/${agenda.body.items[0].id}`, { done: true })).status, 404);

    await call('mentor-1', 'POST', `/${s.id}/start`);
    await call('mentor-1', 'POST', `/${s.id}/end`);
    const ticked = await call('student-1', 'PATCH', `/${s.id}/goals/${goal.id}`, { done: true });
    assert.equal(ticked.status, 200);
    assert.equal(ticked.body.items[0].done, true);
    assert.equal((await call('student-1', 'PATCH', `/${s.id}/goals/${goal.id}`, { text: 'Changed' })).status, 409);
    assert.equal((await call('student-1', 'POST', `/${s.id}/goals`, { text: 'Late goal' })).status, 409);
    assert.equal((await call('student-1', 'DELETE', `/${s.id}/goals/${goal.id}`)).status, 409);
    assert.equal((await call('mentor-1', 'PATCH', `/${s.id}/agenda/${agenda.body.items[0].id}`, { done: true })).status, 409, 'the agenda stays read-only');
  });

  test('guests show as guests and can save their account', async () => {
    const s = await create();
    await call('guest-1', 'POST', `/invite/${s.joinCode}/join`);
    const view = await call('mentor-1', 'GET', `/${s.id}`);
    assert.deepEqual(view.body.session.student, { id: 'guest-1', fullName: 'Gita Guest', isGuest: true });

    const me = '/api/me';
    assert.equal((await call('guest-1', 'POST', '/save-account', { email: 'not-an-email', password: 'long enough' }, me)).status, 400);
    assert.equal((await call('guest-1', 'POST', '/save-account', { email: 'gita@example.com', password: 'short' }, me)).status, 400);
    const saved = await call('guest-1', 'POST', '/save-account', { email: 'Gita@Example.com', password: 'a good password' }, me);
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.equal(saved.body.user.isGuest, false);
    assert.equal(saved.body.user.email, 'gita@example.com');
    assert.equal(world.accounts.saved.get('guest-1'), 'gita@example.com');
    assert.equal((await call('mentor-1', 'GET', `/${s.id}`)).body.session.student.isGuest, false, 'same account, same session');
    assert.equal((await call('guest-1', 'POST', '/save-account', { email: 'x@example.com', password: 'a good password' }, me)).body.error.code, 'not_a_guest');
    assert.equal((await call('student-1', 'POST', '/save-account', { email: 'y@example.com', password: 'a good password' }, me)).body.error.code, 'not_a_guest');
    assert.equal((await call('guest-2', 'POST', '/save-account', { email: 'gita@example.com', password: 'a good password' }, me)).body.error.code, 'email_taken');
  });
});
