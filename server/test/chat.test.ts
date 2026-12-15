import { test, after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { fakeWorld, json, profile, startServer } from './helpers.ts';
import { RATE_LIMIT, RATE_WINDOW_MS } from '../src/chat.ts';

let world: Awaited<ReturnType<typeof fakeWorld>>;
let api: Awaited<ReturnType<typeof startServer>>;
const tokens: Record<string, string> = {};

before(async () => {
  world = await fakeWorld([
    profile('mentor-1', 'mentor', 'Asha Mentor'),
    profile('student-1', 'student', 'Ravi Student'),
    profile('student-2', 'student', 'Second Student'),
  ]);
  api = await startServer(world.deps, world);
  for (const id of ['mentor-1', 'student-1', 'student-2']) tokens[id] = await world.sign({ sub: id });
});
after(() => api.close());

function call(who: string, method: string, path: string, body?: unknown) {
  return fetch(`${api.base}/api/sessions${path}`, {
    method,
    headers: { authorization: `Bearer ${tokens[who]}`, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  }).then(json);
}

async function until(check: () => boolean, ms = 2000) {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out waiting');
    await new Promise((r) => setTimeout(r, 10));
  }
}

type Msg = { id: string; senderId: string | null; kind: string; body: string; codeLanguage: string | null; createdAt: string };
type Reply = { ok?: true; error?: string; message?: Msg };

// A session with mentor-1 and student-1 in it.
async function session({ live = true, language = 'javascript' } = {}) {
  const created = await call('mentor-1', 'POST', '', { title: 'Chat test', language, durationMinutes: 30 });
  const s = created.body.session;
  await call('student-1', 'POST', `/invite/${s.joinCode}/join`);
  if (live) await call('mentor-1', 'POST', `/${s.id}/start`);
  return s.id as string;
}

// Somebody with the room open: their socket, and everything the chat delivered to it.
async function inRoom(who: string, sessionId: string) {
  const socket = api.socket(tokens[who]);
  await new Promise<void>((resolve) => socket.once('hello', () => resolve()));
  const entered: { ok?: true; error?: string } = await socket.emitWithAck('session:enter', { sessionId });
  const got: Msg[] = [];
  const typing: { userId: string; typing: boolean }[] = [];
  socket.on('chat:message', (m: { sessionId: string; message: Msg }) => got.push(m.message));
  socket.on('chat:typing', (t: { userId: string; typing: boolean }) => typing.push(t));
  const send = (body: unknown, extra: Record<string, unknown> = {}): Promise<Reply> =>
    socket.emitWithAck('chat:send', { sessionId, body, ...extra });
  return { socket, entered, got, typing, send };
}

const bodies = (msgs: Msg[]) => msgs.map((m) => m.body);
const history = async (who: string, id: string, query = '') => (await call(who, 'GET', `/${id}/messages${query}`)).body.messages as Msg[];

describe('sending and receiving', () => {
  test('a message reaches both people at once and is saved', async () => {
    const id = await session();
    const mentor = await inRoom('mentor-1', id);
    const student = await inRoom('student-1', id);
    const r = await student.send('  Hi! Can you check my loop?  ');
    assert.equal(r.ok, true);
    assert.equal(r.message!.body, 'Hi! Can you check my loop?');
    assert.equal(r.message!.senderId, 'student-1');
    assert.equal(r.message!.kind, 'text');
    assert.ok(Date.parse(r.message!.createdAt));
    await until(() => mentor.got.some((m) => m.id === r.message!.id));
    await until(() => student.got.some((m) => m.id === r.message!.id)); // the sender gets it too
    assert.ok(bodies(await history('mentor-1', id)).includes('Hi! Can you check my loop?'));
    mentor.socket.close();
    student.socket.close();
  });

  test('someone outside the session can neither send nor read', async () => {
    const id = await session();
    const stranger = await inRoom('student-2', id);
    assert.equal(stranger.entered.error, 'session_not_found');
    assert.equal((await stranger.send('let me in')).error, 'session_not_found');
    assert.equal((await call('student-2', 'GET', `/${id}/messages`)).status, 404);
    stranger.socket.close();
  });

  test('empty, too long and unknown kinds are refused', async () => {
    const id = await session();
    const s = await inRoom('student-1', id);
    assert.equal((await s.send('   ')).error, 'empty');
    assert.equal((await s.send('x'.repeat(4001))).error, 'too_long');
    assert.equal((await s.send('hi', { kind: 'html' })).error, 'invalid');
    assert.equal((await s.send(42)).error, 'invalid');
    s.socket.close();
  });

  test('code snippets keep their indentation and default to the session language', async () => {
    const id = await session({ language: 'python' });
    const s = await inRoom('mentor-1', id);
    const r = await s.send('\n\ndef f(x):\n    return x * 2\n\n', { kind: 'code' });
    assert.equal(r.message!.kind, 'code');
    assert.equal(r.message!.body, 'def f(x):\n    return x * 2');
    assert.equal(r.message!.codeLanguage, 'python');
    const js = await s.send('let a = 1;', { kind: 'code', codeLanguage: 'javascript' });
    assert.equal(js.message!.codeLanguage, 'javascript');
    assert.equal((await s.send('x', { kind: 'code', codeLanguage: 'cobol' })).error, 'invalid');
    s.socket.close();
  });

  test('typing shows for the other person only, and only from inside the room', async () => {
    const id = await session();
    const mentor = await inRoom('mentor-1', id);
    const student = await inRoom('student-1', id);
    student.socket.emit('chat:typing', { sessionId: id, typing: true });
    await until(() => mentor.typing.some((t) => t.userId === 'student-1' && t.typing));
    assert.equal(student.typing.length, 0);
    // A socket that never entered the room cannot send typing signals into it.
    const outsider = api.socket(tokens['student-2']);
    await new Promise<void>((resolve) => outsider.once('hello', () => resolve()));
    outsider.emit('chat:typing', { sessionId: id, typing: true });
    await new Promise((r) => setTimeout(r, 100));
    assert.ok(mentor.typing.every((t) => t.userId !== 'student-2'));
    outsider.close();
    mentor.socket.close();
    student.socket.close();
  });

  test('too many messages too fast are slowed down', async () => {
    const id = await session();
    const s = await inRoom('student-1', id);
    for (let i = 0; i < RATE_LIMIT; i += 1) assert.equal((await s.send(`m${i}`)).ok, true);
    assert.equal((await s.send('one more')).error, 'slow_down');
    world.chatClock.now += RATE_WINDOW_MS;
    assert.equal((await s.send('after a pause')).ok, true);
    s.socket.close();
  });
});

describe('history', () => {
  test('oldest first, a page at a time', async () => {
    const id = await session({ live: false });
    const s = await inRoom('mentor-1', id);
    for (let i = 1; i <= 5; i += 1) await s.send(`line ${i}`);
    const all = await history('student-1', id);
    const mine = all.filter((m) => m.kind === 'text');
    assert.deepEqual(bodies(mine), ['line 1', 'line 2', 'line 3', 'line 4', 'line 5']);
    const older = await history('student-1', id, `?before=${encodeURIComponent(mine[2].createdAt)}`);
    assert.ok(bodies(older).includes('line 2'));
    assert.ok(!bodies(older).includes('line 3'));
    s.socket.close();
  });
});

describe('system messages', () => {
  test('joining, starting, switching language, snapshots and ending appear in the chat', async () => {
    const created = await call('mentor-1', 'POST', '', { title: 'Timeline', durationMinutes: 30 });
    const id = created.body.session.id;
    const mentor = await inRoom('mentor-1', id);
    await call('student-1', 'POST', `/invite/${created.body.session.joinCode}/join`);
    await call('mentor-1', 'POST', `/${id}/start`);
    await world.service.setLanguage(id, 'python');
    await call('student-1', 'POST', `/${id}/snapshots`, { label: 'First try' });
    await call('mentor-1', 'POST', `/${id}/end`);
    const expected = [
      'Ravi Student joined the session',
      'Asha Mentor started the session',
      'Language switched to Python',
      'Ravi Student saved a snapshot: “First try”',
      'Asha Mentor ended the session',
    ];
    await until(() => expected.every((b) => mentor.got.some((m) => m.body === b)));
    const sys = (await history('mentor-1', id)).filter((m) => m.kind === 'system');
    assert.deepEqual(bodies(sys), expected);
    assert.ok(sys.every((m) => m.senderId === null));
    mentor.socket.close();
  });

  test('when time runs out, the chat says so', async () => {
    const id = await session();
    world.advance(31);
    await world.service.sweep();
    await until(() => world.messageStore.rows.some((m) => m.sessionId === id && m.body === 'Time is up: the session has ended'));
  });
});

describe('after the session', () => {
  test('the chat becomes read-only, the history stays', async () => {
    const id = await session();
    const s = await inRoom('student-1', id);
    await s.send('thanks!');
    await call('mentor-1', 'POST', `/${id}/end`);
    assert.equal((await s.send('one more thing')).error, 'session_over');
    assert.ok(bodies(await history('student-1', id)).includes('thanks!'));
    s.socket.close();
  });

  test('chatting before the start is fine', async () => {
    const id = await session({ live: false });
    const s = await inRoom('student-1', id);
    assert.equal((await s.send('see you at 6?')).ok, true);
    s.socket.close();
  });
});
