import { test, after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { fakeWorld, json, profile, startServer } from './helpers.ts';
import { parseSignal } from '../src/call.ts';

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

async function session({ live = true } = {}) {
  const created = await call('mentor-1', 'POST', '', { title: 'Call test', language: 'javascript', durationMinutes: 30 });
  const s = created.body.session;
  await call('student-1', 'POST', `/invite/${s.joinCode}/join`);
  if (live) await call('mentor-1', 'POST', `/${s.id}/start`);
  return s.id as string;
}

type Event = { event: string; payload: Record<string, unknown> };
const MEDIA = { mic: true, cam: true, screen: false };

// A person's socket, with every call:* event it receives recorded in order.
async function person(who: string) {
  const socket = api.socket(tokens[who]);
  await new Promise<void>((resolve) => socket.once('hello', () => resolve()));
  const events: Event[] = [];
  socket.onAny((event: string, payload: Record<string, unknown>) => {
    if (event.startsWith('call:')) events.push({ event, payload });
  });
  const join = (sessionId: string, media = MEDIA) => socket.emitWithAck('call:join', { sessionId, media });
  const of = (event: string) => events.filter((e) => e.event === event).map((e) => e.payload);
  return { socket, events, join, of };
}

describe('joining a call', () => {
  test('the first person waits; the second gets the peer and the first is told to connect', async () => {
    const id = await session();
    const mentor = await person('mentor-1');
    const student = await person('student-1');
    const a = await mentor.join(id);
    assert.deepEqual(a, { ok: true, polite: false, peer: null });
    const b = await student.join(id, { mic: false, cam: true, screen: false });
    assert.equal(b.ok, true);
    assert.equal(b.polite, true); // the student gives way when both offer at once
    assert.deepEqual(b.peer, { userId: 'mentor-1', media: MEDIA });
    await until(() => mentor.of('call:peer-joined').length === 1);
    assert.deepEqual(mentor.of('call:peer-joined')[0], { sessionId: id, userId: 'student-1', media: { mic: false, cam: true, screen: false } });
    mentor.socket.close();
    student.socket.close();
  });

  test('only members of a live session can join', async () => {
    const scheduled = await session({ live: false });
    const live = await session();
    const stranger = await person('student-2');
    const mentor = await person('mentor-1');
    assert.equal((await stranger.join(live)).error, 'session_not_found');
    assert.equal((await mentor.join(scheduled)).error, 'not_started');
    await call('mentor-1', 'POST', `/${live}/end`);
    assert.equal((await mentor.join(live)).error, 'session_over');
    stranger.socket.close();
    mentor.socket.close();
  });

  test('joining from a second tab replaces the first', async () => {
    const id = await session();
    const tab1 = await person('mentor-1');
    const tab2 = await person('mentor-1');
    const student = await person('student-1');
    await student.join(id);
    await tab1.join(id);
    const r = await tab2.join(id);
    assert.equal(r.peer.userId, 'student-1');
    await until(() => tab1.of('call:replaced').length === 1);
    // The student is told to reconnect, now to the second tab.
    await until(() => student.of('call:peer-joined').length === 2);
    const sig = await student.socket.emitWithAck('call:signal', { sessionId: id, candidate: null });
    assert.equal(sig.ok, true);
    await until(() => tab2.of('call:signal').length === 1);
    assert.equal(tab1.of('call:signal').length, 0);
    for (const p of [tab1, tab2, student]) p.socket.close();
  });
});

describe('signalling', () => {
  test('offers, answers and candidates reach only the other person, marked with the sender', async () => {
    const id = await session();
    const mentor = await person('mentor-1');
    const student = await person('student-1');
    await mentor.join(id);
    await student.join(id);
    const offer = { type: 'offer', sdp: 'v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\n' };
    assert.equal((await student.socket.emitWithAck('call:signal', { sessionId: id, description: offer })).ok, true);
    await until(() => mentor.of('call:signal').length === 1);
    assert.deepEqual(mentor.of('call:signal')[0], { sessionId: id, from: 'student-1', description: offer });
    const cand = { candidate: 'candidate:1 1 udp 2122260223 192.168.1.2 54321 typ host', sdpMid: '0', sdpMLineIndex: 0, usernameFragment: 'abcd' };
    await mentor.socket.emitWithAck('call:signal', { sessionId: id, candidate: cand });
    await until(() => student.of('call:signal').length === 1);
    assert.deepEqual(student.of('call:signal')[0], { sessionId: id, from: 'mentor-1', candidate: cand });
    assert.equal(mentor.of('call:signal').length, 1); // nothing echoed back
    mentor.socket.close();
    student.socket.close();
  });

  test('refuses signals from outside the call, alone in it, or malformed', async () => {
    const id = await session();
    const mentor = await person('mentor-1');
    const outsider = await person('student-2');
    const offer = { type: 'offer', sdp: 'v=0' };
    assert.equal((await outsider.socket.emitWithAck('call:signal', { sessionId: id, description: offer })).error, 'not_in_call');
    await mentor.join(id);
    assert.equal((await mentor.socket.emitWithAck('call:signal', { sessionId: id, description: offer })).error, 'no_peer');
    assert.equal((await mentor.socket.emitWithAck('call:signal', { sessionId: id, description: { type: 'hack', sdp: 'x' } })).error, 'bad_signal');
    assert.equal((await mentor.socket.emitWithAck('call:signal', { sessionId: id })).error, 'bad_signal');
    mentor.socket.close();
    outsider.socket.close();
  });

  test('parseSignal keeps only the known fields', () => {
    assert.equal(parseSignal({ description: { type: 'offer', sdp: 'x'.repeat(100_001) } }), null);
    assert.deepEqual(parseSignal({ candidate: { candidate: 'c', sdpMid: 5, sdpMLineIndex: -1, extra: 'drop me' } }), {
      candidate: { candidate: 'c', sdpMid: null, sdpMLineIndex: null, usernameFragment: null },
    });
    assert.deepEqual(parseSignal({ candidate: null }), { candidate: null });
  });
});

describe('media state', () => {
  test('mic, camera and screen changes reach the other person', async () => {
    const id = await session();
    const mentor = await person('mentor-1');
    const student = await person('student-1');
    await mentor.join(id);
    await student.join(id);
    const r = await mentor.socket.emitWithAck('call:media', { sessionId: id, media: { mic: false, cam: true, screen: true } });
    assert.equal(r.ok, true);
    await until(() => student.of('call:media').length === 1);
    assert.deepEqual(student.of('call:media')[0], { sessionId: id, userId: 'mentor-1', media: { mic: false, cam: true, screen: true } });
    assert.equal((await mentor.socket.emitWithAck('call:media', { sessionId: id, media: { mic: 'yes' } })).error, 'bad_media');
    // Someone joining later sees the latest state.
    student.socket.emit('call:leave', { sessionId: id });
    await until(() => mentor.of('call:peer-left').length === 1);
    const again = await person('student-1');
    assert.deepEqual((await again.join(id)).peer, { userId: 'mentor-1', media: { mic: false, cam: true, screen: true } });
    for (const p of [mentor, student, again]) p.socket.close();
  });
});

describe('leaving', () => {
  test('leaving or dropping the connection tells the other person', async () => {
    const id = await session();
    const mentor = await person('mentor-1');
    const student = await person('student-1');
    await mentor.join(id);
    await student.join(id);
    await student.socket.emitWithAck('call:leave', { sessionId: id });
    await until(() => mentor.of('call:peer-left').length === 1);
    assert.deepEqual(mentor.of('call:peer-left')[0], { sessionId: id, userId: 'student-1' });
    await student.join(id);
    student.socket.close(); // connection lost
    await until(() => mentor.of('call:peer-left').length === 2);
    mentor.socket.close();
  });

  test('ending the session ends the call for both', async () => {
    const id = await session();
    const mentor = await person('mentor-1');
    const student = await person('student-1');
    await mentor.join(id);
    await student.join(id);
    await call('mentor-1', 'POST', `/${id}/end`);
    await until(() => mentor.of('call:ended').length === 1 && student.of('call:ended').length === 1);
    assert.equal((await student.socket.emitWithAck('call:signal', { sessionId: id, candidate: null })).error, 'not_in_call');
    mentor.socket.close();
    student.socket.close();
  });

  test('a leave that arrives while a join is still checking the session wins', async () => {
    const id = await session();
    const mentor = await person('mentor-1');
    const student = await person('student-1');
    await student.join(id);
    const joining = mentor.join(id);
    mentor.socket.emit('call:leave', { sessionId: id });
    assert.equal((await joining).error, 'superseded');
    const s = await student.socket.emitWithAck('call:signal', { sessionId: id, candidate: null });
    assert.equal(s.error, 'no_peer');
    mentor.socket.close();
    student.socket.close();
  });
});
