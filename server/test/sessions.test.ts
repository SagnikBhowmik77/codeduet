import { test, after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { fakeWorld, json, profile, startServer } from './helpers.ts';

let world: Awaited<ReturnType<typeof fakeWorld>>;
let api: Awaited<ReturnType<typeof startServer>>;
const tokens: Record<string, string> = {};

before(async () => {
  world = await fakeWorld([
    profile('mentor-1', 'mentor', 'Asha Mentor'),
    profile('mentor-2', 'mentor', 'Other Mentor'),
    profile('student-1', 'student', 'Ravi Student'),
    profile('student-2', 'student', 'Second Student'),
  ]);
  api = await startServer(world.deps, world);
  for (const id of ['mentor-1', 'mentor-2', 'student-1', 'student-2']) tokens[id] = await world.sign({ sub: id });
});
after(() => api.close());

function call(who: string, method: string, path: string, body?: unknown) {
  return fetch(`${api.base}/api/sessions${path}`, {
    method,
    headers: { authorization: `Bearer ${tokens[who]}`, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  }).then(json);
}

const iso = (minutesFromNow: number) => new Date(world.clock.now.getTime() + minutesFromNow * 60_000).toISOString();

async function newSession(body: Record<string, unknown> = {}, who = 'mentor-1') {
  const r = await call(who, 'POST', '', { title: 'Arrays and hashing', language: 'javascript', durationMinutes: 30, ...body });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.session;
}

describe('creating sessions', () => {
  test('a student cannot create one', async () => {
    const r = await call('student-1', 'POST', '', { title: 'x' });
    assert.equal(r.status, 403);
    assert.equal(r.body.error.code, 'wrong_role');
  });

  test('a mentor creates one: scheduled, with an invite code and end time', async () => {
    const s = await newSession({ scheduledAt: iso(60) });
    assert.equal(s.status, 'scheduled');
    assert.match(s.joinCode, /^[A-Za-z0-9_-]{12}$/);
    assert.equal(s.myRole, 'mentor');
    assert.equal(s.mentor.fullName, 'Asha Mentor');
    assert.equal(s.student, null);
    assert.equal(new Date(s.endsAt).getTime() - new Date(s.scheduledAt).getTime(), 30 * 60_000);
  });

  test('no start time means now; default length applies', async () => {
    const r = await call('mentor-1', 'POST', '', { title: 'Quick help' });
    assert.equal(r.status, 201);
    assert.equal(r.body.session.scheduledAt, world.clock.now.toISOString());
    assert.equal(r.body.session.durationMinutes, 60);
    assert.equal(r.body.session.language, 'javascript');
  });

  test('invalid input is refused', async () => {
    const cases: [Record<string, unknown>, string][] = [
      [{ title: '' }, 'invalid'],
      [{ title: 'x', durationMinutes: 3 }, 'invalid'],
      [{ title: 'x', durationMinutes: 500 }, 'invalid'],
      [{ title: 'x', language: 'rust' }, 'invalid'],
      [{ title: 'x', scheduledAt: 'tomorrow' }, 'invalid'],
      [{ title: 'x', scheduledAt: iso(-60) }, 'in_the_past'],
      [{ title: 'x', scheduledAt: iso(60 * 24 * 100) }, 'too_far'],
      [{ title: 'x', role: 'admin' }, 'invalid'],
    ];
    for (const [body, code] of cases) {
      const r = await call('mentor-1', 'POST', '', body);
      assert.equal(r.status, 400, JSON.stringify(body));
      assert.equal(r.body.error.code, code, JSON.stringify(body));
    }
  });
});

describe('who can see what', () => {
  test('each mentor lists only their own sessions', async () => {
    const mine = await newSession({ title: 'Mine' });
    const theirs = await newSession({ title: 'Theirs' }, 'mentor-2');
    const list1 = (await call('mentor-1', 'GET', '')).body.sessions.map((s: { id: string }) => s.id);
    const list2 = (await call('mentor-2', 'GET', '')).body.sessions.map((s: { id: string }) => s.id);
    assert.ok(list1.includes(mine.id) && !list1.includes(theirs.id));
    assert.ok(list2.includes(theirs.id) && !list2.includes(mine.id));
  });

  test('a stranger gets 404, not 403 (no hint that it exists)', async () => {
    const s = await newSession();
    for (const who of ['mentor-2', 'student-1']) {
      const r = await call(who, 'GET', `/${s.id}`);
      assert.equal(r.status, 404);
      assert.equal(r.body.error.code, 'session_not_found');
    }
    assert.equal((await call('mentor-1', 'GET', '/not-a-uuid')).status, 404);
  });

  test('sessions need sign-in', async () => {
    const r = await fetch(`${api.base}/api/sessions`).then(json);
    assert.equal(r.status, 401);
  });
});

describe('invite links and joining', () => {
  test('anyone signed in can preview; bad codes are 404', async () => {
    const s = await newSession({ title: 'Graphs' });
    const r = await call('student-2', 'GET', `/invite/${s.joinCode}`);
    assert.equal(r.status, 200);
    assert.deepEqual(
      { title: r.body.invite.title, mentorName: r.body.invite.mentorName, seatTaken: r.body.invite.seatTaken, sessionId: r.body.invite.sessionId },
      { title: 'Graphs', mentorName: 'Asha Mentor', seatTaken: false, sessionId: undefined },
    );
    assert.equal((await call('student-2', 'GET', '/invite/nope!')).status, 404);
    assert.equal((await call('student-2', 'GET', '/invite/AAAAAAAAAAAA')).status, 404);
  });

  test('the first student takes the seat; a second gets 409; joining twice is fine', async () => {
    const s = await newSession();
    world.events.length = 0;
    const first = await call('student-1', 'POST', `/invite/${s.joinCode}/join`);
    assert.equal(first.status, 200);
    assert.equal(first.body.session.student.fullName, 'Ravi Student');
    assert.equal(first.body.session.myRole, 'student');
    assert.equal(first.body.session.joinCode, undefined, 'students never see the invite code');
    assert.equal(world.events.length, 1);

    const again = await call('student-1', 'POST', `/invite/${s.joinCode}/join`);
    assert.equal(again.status, 200);

    const second = await call('student-2', 'POST', `/invite/${s.joinCode}/join`);
    assert.equal(second.status, 409);
    assert.equal(second.body.error.code, 'session_full');
    assert.equal((await call('student-2', 'GET', `/invite/${s.joinCode}`)).body.invite.seatTaken, true);

    // The student now sees it in their list and can open it.
    const list = (await call('student-1', 'GET', '')).body.sessions.map((x: { id: string }) => x.id);
    assert.ok(list.includes(s.id));
    assert.equal((await call('student-1', 'GET', `/${s.id}`)).status, 200);
  });

  test('two students joining at the same moment: exactly one wins', async () => {
    const s = await newSession();
    const results = await Promise.all([
      call('student-1', 'POST', `/invite/${s.joinCode}/join`),
      call('student-2', 'POST', `/invite/${s.joinCode}/join`),
    ]);
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  });

  test('a mentor cannot take a student seat; the owner opening their own link is fine', async () => {
    const s = await newSession();
    assert.equal((await call('mentor-2', 'POST', `/invite/${s.joinCode}/join`)).body.error.code, 'wrong_role');
    const own = await call('mentor-1', 'POST', `/invite/${s.joinCode}/join`);
    assert.equal(own.status, 200);
    assert.equal(own.body.session.myRole, 'mentor');
    assert.equal((await call('mentor-1', 'GET', `/invite/${s.joinCode}`)).body.invite.sessionId, s.id);
  });
});

describe('start, end and cancel', () => {
  test('only the session mentor can start it; then it is live', async () => {
    const s = await newSession();
    await call('student-1', 'POST', `/invite/${s.joinCode}/join`);
    assert.equal((await call('student-1', 'POST', `/${s.id}/start`)).body.error.code, 'not_your_session');
    assert.equal((await call('mentor-2', 'POST', `/${s.id}/start`)).status, 404);
    const r = await call('mentor-1', 'POST', `/${s.id}/start`);
    assert.equal(r.status, 200);
    assert.equal(r.body.session.status, 'live');
    assert.equal(r.body.session.startedAt, world.clock.now.toISOString());
    assert.equal((await call('mentor-1', 'POST', `/${s.id}/start`)).status, 200, 'starting twice is harmless');
  });

  test('a session booked days ahead cannot be started yet', async () => {
    const s = await newSession({ scheduledAt: iso(60 * 48) });
    const r = await call('mentor-1', 'POST', `/${s.id}/start`);
    assert.equal(r.status, 409);
    assert.equal(r.body.error.code, 'too_early');
  });

  test('a student can still join a live session; the time limit counts from the start', async () => {
    const s = await newSession({ scheduledAt: iso(30) });
    const live = (await call('mentor-1', 'POST', `/${s.id}/start`)).body.session;
    assert.equal(new Date(live.endsAt).getTime() - new Date(live.startedAt).getTime(), 30 * 60_000);
    assert.equal((await call('student-1', 'POST', `/invite/${s.joinCode}/join`)).status, 200);
  });

  test('cancel works only before the start; ending works only while live', async () => {
    const a = await newSession();
    assert.equal((await call('mentor-1', 'POST', `/${a.id}/end`)).body.error.code, 'not_live');
    assert.equal((await call('mentor-1', 'POST', `/${a.id}/cancel`)).body.session.status, 'cancelled');
    assert.equal((await call('student-1', 'POST', `/invite/${a.joinCode}/join`)).status, 410);

    const b = await newSession();
    await call('mentor-1', 'POST', `/${b.id}/start`);
    assert.equal((await call('mentor-1', 'POST', `/${b.id}/cancel`)).body.error.code, 'not_cancellable');
    world.events.length = 0;
    const ended = await call('mentor-1', 'POST', `/${b.id}/end`);
    assert.equal(ended.body.session.status, 'ended');
    assert.equal(ended.body.session.endedAt, world.clock.now.toISOString());
    assert.deepEqual(world.events.map((e) => e.type), ['ended']);
    assert.equal((await call('mentor-1', 'POST', `/${b.id}/end`)).status, 200, 'ending twice is harmless');
    const late = await call('student-1', 'POST', `/invite/${b.joinCode}/join`);
    assert.equal(late.status, 410);
    assert.equal(late.body.error.code, 'session_over');
  });
});

describe('time limit', () => {
  test('a live session ends by itself when its time is up', async () => {
    const s = await newSession({ durationMinutes: 30 });
    const live = (await call('mentor-1', 'POST', `/${s.id}/start`)).body.session;
    world.advance(29);
    assert.equal((await call('mentor-1', 'GET', `/${s.id}`)).body.session.status, 'live');
    world.events.length = 0;
    world.advance(2);
    const r = await call('mentor-1', 'GET', `/${s.id}`);
    assert.equal(r.body.session.status, 'ended');
    assert.equal(r.body.session.endedAt, live.endsAt, 'ended exactly at its limit, not when someone looked');
    assert.deepEqual(world.events.map((e) => e.type), ['ended']);
  });

  test('the sweeper ends expired sessions nobody is looking at, and drops never-started ones', async () => {
    const live = await newSession({ durationMinutes: 15 });
    await call('mentor-1', 'POST', `/${live.id}/start`);
    const neverStarted = await newSession({ durationMinutes: 15, scheduledAt: iso(5) });
    const later = await newSession({ durationMinutes: 15, scheduledAt: iso(240) });
    world.advance(25);
    const changed = await world.service.sweep();
    assert.ok(changed >= 2);
    assert.equal(world.sessions.rows.get(live.id)!.status, 'ended');
    assert.equal(world.sessions.rows.get(neverStarted.id)!.status, 'cancelled');
    assert.equal(world.sessions.rows.get(later.id)!.status, 'scheduled');
    assert.equal(await world.service.sweep(), 0, 'a second sweep has nothing to do');
  });
});

describe('session rooms over sockets', () => {
  type Reply = { ok?: true; status?: string; error?: string };
  const enter = (s: ReturnType<typeof api.socket>, sessionId: string) =>
    new Promise<Reply>((resolve) => s.emit('session:enter', { sessionId }, resolve));
  const connected = (s: ReturnType<typeof api.socket>) => new Promise<void>((resolve) => s.once('hello', () => resolve()));
  const next = <T>(s: ReturnType<typeof api.socket>, event: string, match: (x: T) => boolean = () => true) =>
    new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`no ${event}`)), 2000);
      const on = (x: T) => {
        if (!match(x)) return;
        clearTimeout(timer);
        s.off(event, on);
        resolve(x);
      };
      s.on(event, on);
    });

  test('only participants may enter; presence shows who is in; changes reach both', async () => {
    const s = await newSession();
    await call('student-1', 'POST', `/invite/${s.joinCode}/join`);

    const mentor = api.socket(tokens['mentor-1']);
    const student = api.socket(tokens['student-1']);
    const stranger = api.socket(tokens['student-2']);
    await Promise.all([connected(mentor), connected(student), connected(stranger)]);

    assert.deepEqual(await enter(stranger, s.id), { error: 'session_not_found' });
    assert.deepEqual(await enter(mentor, s.id), { ok: true, status: 'scheduled' });

    const bothOnline = next<{ online: string[] }>(mentor, 'session:presence', (p) => p.online.length === 2);
    assert.equal((await enter(student, s.id)).ok, true);
    assert.deepEqual((await bothOnline).online.sort(), ['mentor-1', 'student-1']);

    const changed = next<{ sessionId: string; status: string }>(student, 'session:changed');
    await call('mentor-1', 'POST', `/${s.id}/start`);
    assert.deepEqual(await changed, { sessionId: s.id, type: 'updated', status: 'live' });

    const studentLeft = next<{ online: string[] }>(mentor, 'session:presence', (p) => p.online.length === 1);
    student.close();
    assert.deepEqual((await studentLeft).online, ['mentor-1']);
  });

  test('the mentor hears about a student joining even with no room open', async () => {
    const s = await newSession();
    const mentor = api.socket(tokens['mentor-1']);
    await connected(mentor);
    const heard = next<{ sessionId: string }>(mentor, 'session:changed', (m) => m.sessionId === s.id);
    await call('student-2', 'POST', `/invite/${s.joinCode}/join`);
    assert.equal((await heard).sessionId, s.id);
  });
});
