import { test, after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { fakeWorld, json, profile, startServer } from './helpers.ts';
import { config } from '../src/config.ts';

// Step 6: people leaving and coming back, abandoned sessions, the 5-minute warning.
const GRACE_MS = 80;

let world: Awaited<ReturnType<typeof fakeWorld>>;
let api: Awaited<ReturnType<typeof startServer>>;
const tokens: Record<string, string> = {};

before(async () => {
  world = await fakeWorld([profile('mentor-1', 'mentor', 'Asha Mentor'), profile('student-1', 'student', 'Ravi Student')]);
  api = await startServer(world.deps, world, { ...config, presenceGraceMs: GRACE_MS });
  for (const id of ['mentor-1', 'student-1']) tokens[id] = await world.sign({ sub: id });
});
after(() => api.close());

function call(who: string, method: string, path: string, body?: unknown) {
  return fetch(`${api.base}/api/sessions${path}`, {
    method,
    headers: { authorization: `Bearer ${tokens[who]}`, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  }).then(json);
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(check: () => boolean, ms = 2000) {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out waiting');
    await wait(10);
  }
}

async function session({ live = true } = {}) {
  const created = await call('mentor-1', 'POST', '', { title: 'Integration', durationMinutes: 30 });
  const s = created.body.session;
  await call('student-1', 'POST', `/invite/${s.joinCode}/join`);
  if (live) await call('mentor-1', 'POST', `/${s.id}/start`);
  return s.id as string;
}

async function enter(who: string, sessionId: string) {
  const socket = api.socket(tokens[who]);
  await new Promise<void>((resolve) => socket.once('hello', () => resolve()));
  const r: { ok?: true } = await socket.emitWithAck('session:enter', { sessionId });
  assert.equal(r.ok, true);
  return socket;
}

const said = (id: string) => world.messageStore.rows.filter((m) => m.sessionId === id && m.kind === 'system').map((m) => m.body);
const status = async (id: string) => (await call('mentor-1', 'GET', `/${id}`)).body.session.status as string;

describe('leaving mid-session', () => {
  test('someone who closes the room is announced after the grace period, and again when back', async () => {
    const id = await session();
    const mentor = await enter('mentor-1', id);
    let student = await enter('student-1', id);
    student.close();
    await until(() => said(id).includes('Ravi Student left the room'));
    student = await enter('student-1', id);
    await until(() => said(id).includes('Ravi Student is back in the room'));
    assert.equal(said(id).filter((b) => b === 'Ravi Student left the room').length, 1);
    mentor.close();
    student.close();
  });

  test('a refresh (back within the grace period) says nothing', async () => {
    const id = await session();
    const mentor = await enter('mentor-1', id);
    const student = await enter('student-1', id);
    student.close();
    const again = await enter('student-1', id);
    await wait(GRACE_MS * 3);
    assert.ok(!said(id).some((b) => b.includes('left the room') || b.includes('back in the room')));
    mentor.close();
    again.close();
  });

  test('nothing is said before the session starts', async () => {
    const id = await session({ live: false });
    const mentor = await enter('mentor-1', id);
    const student = await enter('student-1', id);
    student.close();
    await wait(GRACE_MS * 3);
    assert.ok(!said(id).some((b) => b.includes('left the room')));
    mentor.close();
  });
});

describe('abandoned sessions', () => {
  test('a live session nobody is in is ended after the idle time; one with someone in it is not', async () => {
    const empty = await session();
    const busy = await session();
    const a = await enter('mentor-1', empty);
    const b = await enter('student-1', busy);
    a.close();
    await until(() => api.emptySince(empty) !== null);
    world.advance(5);
    await world.service.endIdle(api.emptySince, 10);
    assert.equal(await status(empty), 'live');
    world.advance(6);
    await world.service.endIdle(api.emptySince, 10);
    assert.equal(await status(empty), 'ended');
    assert.equal(await status(busy), 'live');
    await until(() => said(empty).includes('The session ended because nobody was in the room'));
    // 0 turns the idle end off.
    b.close();
    await until(() => api.emptySince(busy) !== null);
    world.advance(60);
    assert.equal(await world.service.endIdle(api.emptySince, 0), 0);
  });

  test('a session just started is not ended because the server has been up for a long time', async () => {
    const id = await session();
    const serverStart = () => Date.parse('2026-12-01T00:00:00.000Z'); // nobody has been in the room yet
    world.advance(9);
    await world.service.endIdle(serverStart, 10);
    assert.equal(await status(id), 'live');
    world.advance(2);
    await world.service.endIdle(serverStart, 10);
    assert.equal(await status(id), 'ended');
  });
});

describe('session timeout', () => {
  test('a 5-minute warning appears once, then the session ends on time', async () => {
    const id = await session();
    world.advance(20);
    await world.service.sweep();
    assert.ok(!said(id).includes('Less than 5 minutes left in this session'));
    world.advance(6);
    await world.service.sweep();
    await world.service.sweep();
    await until(() => said(id).includes('Less than 5 minutes left in this session'));
    await wait(30);
    assert.equal(said(id).filter((b) => b === 'Less than 5 minutes left in this session').length, 1);
    // The warning changes nothing about the session.
    assert.equal(await status(id), 'live');
    world.advance(5);
    await world.service.sweep();
    assert.equal(await status(id), 'ended');
    await until(() => said(id).includes('Time is up: the session has ended'));
  });
});
