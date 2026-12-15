import { test, after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as Y from 'yjs';
import type { Socket } from 'socket.io-client';
import { fakeWorld, json, profile, startServer } from './helpers.ts';
import { canEdit, createLiveRooms, parseLaser, parseReaction, parseRoomSignal, parseTimer, type LiveState } from '../src/classroom.ts';

describe('live room state', () => {
  test('who may type under each control mode', () => {
    assert.equal(canEdit('both', 'student'), true);
    assert.equal(canEdit('mentor', 'mentor'), true);
    assert.equal(canEdit('mentor', 'student'), false);
    assert.equal(canEdit('student', 'student'), true);
    assert.equal(canEdit('student', 'mentor'), false);
  });

  test('signals, timer and pomodoro are kept per session and forgotten at the end', () => {
    let t = Date.parse('2026-12-09T10:00:00Z');
    const rooms = createLiveRooms({ now: () => t });
    rooms.setSignal('s1', 'u1', 'stuck');
    rooms.startTimer('s1', 'm1', 15, 'Two sum');
    rooms.setPomodoro('s1', true);
    const s = rooms.state('s1');
    assert.deepEqual(s.signals.u1, { kind: 'stuck', at: '2026-12-09T10:00:00.000Z' });
    assert.equal(s.timer?.endsAt, '2026-12-09T10:15:00.000Z');
    assert.equal(s.pomodoro, true);
    assert.equal(rooms.state('s2').timer, null, 'other sessions are untouched');
    t += 1000;
    rooms.setSignal('s1', 'u1', null);
    assert.deepEqual(rooms.state('s1').signals, {});
    rooms.forget('s1');
    assert.equal(rooms.state('s1').pomodoro, false);
  });

  test('payloads are checked', () => {
    assert.equal(parseReaction({ sessionId: 's', emoji: '💩' }), null);
    assert.ok(parseReaction({ sessionId: 's', emoji: '👍' }));
    assert.equal(parseTimer({ sessionId: 's', action: 'start', minutes: 0 }), null);
    assert.equal(parseTimer({ sessionId: 's', action: 'start', minutes: 181 }), null);
    assert.equal(parseTimer({ sessionId: 's', action: 'start', minutes: 15, label: 'x'.repeat(61) }), null);
    const started = parseTimer({ sessionId: 's', action: 'start', minutes: 15 });
    assert.equal(started && 'label' in started ? started.label : null, '');
    assert.equal(parseRoomSignal({ sessionId: 's', kind: 'shout' }), null);
    assert.equal(parseLaser({ sessionId: 's', at: { line: 0, column: 1 } }), null);
    assert.ok(parseLaser({ sessionId: 's', at: null }));
  });
});

describe('room toolkit over sockets and REST', () => {
  let world: Awaited<ReturnType<typeof fakeWorld>>;
  let api: Awaited<ReturnType<typeof startServer>>;
  const tokens: Record<string, string> = {};

  before(async () => {
    world = await fakeWorld([
      profile('mentor-1', 'mentor', 'Meera Mentor'),
      profile('student-1', 'student', 'Sam Student'),
      profile('student-2', 'student', 'Someone Else'),
    ]);
    api = await startServer(world.deps, world);
    for (const id of ['mentor-1', 'student-1', 'student-2']) tokens[id] = await world.sign({ sub: id });
  });
  after(() => api.close());

  const call = (who: string, method: string, path: string, body?: unknown) =>
    fetch(`${api.base}/api/sessions${path}`, {
      method,
      headers: { authorization: `Bearer ${tokens[who]}`, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    }).then(json);

  async function session({ start = true } = {}) {
    const created = await call('mentor-1', 'POST', '', { title: 'Room tools', durationMinutes: 60 });
    const id = created.body.session.id as string;
    await call('student-1', 'POST', `/invite/${created.body.session.joinCode}/join`);
    if (start) await call('mentor-1', 'POST', `/${id}/start`);
    return id;
  }

  async function enter(who: string, sessionId: string) {
    const s = api.socket(tokens[who]);
    await new Promise<void>((resolve) => s.once('hello', () => resolve()));
    await s.emitWithAck('session:enter', { sessionId });
    return s;
  }

  // Waits for the next event of this name (for this session).
  const next = <T>(s: Socket, event: string) => new Promise<T>((resolve) => s.once(event, (m: T) => resolve(m)));

  const chatLines = (id: string) => world.messageStore.rows.filter((m) => m.sessionId === id && m.kind === 'system').map((m) => m.body);

  test('the mentor locks the editor: the student reads only and their edits are refused', async () => {
    const id = await session();
    const mentor = await enter('mentor-1', id);
    const student = await enter('student-1', id);
    const joined = await student.emitWithAck('editor:join', { sessionId: id });
    assert.equal(joined.readOnly, false);

    const doc = new Y.Doc();
    Y.applyUpdate(doc, new Uint8Array(joined.update));
    doc.getText('code').insert(0, 'x');
    const edit = () => Y.encodeStateAsUpdate(doc);

    assert.deepEqual(await student.emitWithAck('room:control', { sessionId: id, control: 'mentor' }), { error: 'mentor_only' });
    const changed = next<{ state: LiveState }>(student, 'room:state');
    assert.deepEqual(await mentor.emitWithAck('room:control', { sessionId: id, control: 'mentor' }), { ok: true });
    assert.equal((await changed).state.control, 'mentor');

    assert.deepEqual(await student.emitWithAck('editor:update', { sessionId: id, update: edit() }), { error: 'locked' });
    const rejoined = await student.emitWithAck('editor:join', { sessionId: id });
    assert.equal(rejoined.readOnly, true, 'a rejoin while locked is read-only');

    // "Your turn": now the mentor is the one watching.
    await mentor.emitWithAck('room:control', { sessionId: id, control: 'student' });
    assert.deepEqual(await student.emitWithAck('editor:update', { sessionId: id, update: edit() }), { ok: true });
    await mentor.emitWithAck('editor:join', { sessionId: id });
    assert.deepEqual(await mentor.emitWithAck('editor:update', { sessionId: id, update: edit() }), { error: 'locked' });

    await mentor.emitWithAck('room:control', { sessionId: id, control: 'both' });
    await mentor.emitWithAck('room:control', { sessionId: id, control: 'both' }); // no change: no second line
    const lines = chatLines(id);
    assert.ok(lines.includes('Meera Mentor took the keyboard: watch for now'));
    assert.ok(lines.includes('Meera Mentor handed the keyboard to the student: your turn'));
    assert.equal(lines.filter((l) => l === 'Both people can type again').length, 1);
    mentor.close();
    student.close();
  });

  test('a raised hand and "I\'m stuck" reach the mentor, who can lower them', async () => {
    const id = await session();
    const mentor = await enter('mentor-1', id);
    const student = await enter('student-1', id);
    const seen = next<{ state: LiveState }>(mentor, 'room:state');
    assert.deepEqual(await student.emitWithAck('room:signal', { sessionId: id, kind: 'stuck' }), { ok: true });
    assert.equal((await seen).state.signals['student-1'].kind, 'stuck');
    assert.equal(chatLines(id).some((l) => l.includes('stuck')), false, 'a quiet signal: nothing in the chat');

    // The student cannot touch someone else's; the mentor can lower the student's.
    assert.deepEqual(await student.emitWithAck('room:signal', { sessionId: id, kind: 'hand', userId: 'mentor-1' }), { error: 'not_allowed' });
    assert.deepEqual(await mentor.emitWithAck('room:signal', { sessionId: id, kind: 'hand', userId: 'student-1' }), { error: 'not_allowed' });
    assert.deepEqual(await mentor.emitWithAck('room:signal', { sessionId: id, kind: null, userId: 'student-1' }), { ok: true });
    const after = await student.emitWithAck('room:get', { sessionId: id });
    assert.deepEqual(after.state.signals, {});
    mentor.close();
    student.close();
  });

  test('timer and break reminders: mentor only, shared with both, noted in the chat', async () => {
    const id = await session();
    const mentor = await enter('mentor-1', id);
    const student = await enter('student-1', id);
    assert.deepEqual(await student.emitWithAck('room:timer', { sessionId: id, action: 'start', minutes: 15 }), { error: 'mentor_only' });
    assert.deepEqual(await mentor.emitWithAck('room:timer', { sessionId: id, action: 'start', minutes: 0 }), { error: 'bad_request' });
    const seen = next<{ state: LiveState }>(student, 'room:state');
    await mentor.emitWithAck('room:timer', { sessionId: id, action: 'start', minutes: 15, label: 'Two sum' });
    const timer = (await seen).state.timer!;
    assert.equal(timer.minutes, 15);
    assert.equal(Date.parse(timer.endsAt) - Date.parse(timer.startedAt), 15 * 60_000);
    assert.equal(timer.startedAt, world.clock.now.toISOString(), 'uses the server clock');
    await mentor.emitWithAck('room:timer', { sessionId: id, action: 'stop' });
    await mentor.emitWithAck('room:pomodoro', { sessionId: id, on: true });
    const state = (await student.emitWithAck('room:get', { sessionId: id })).state as LiveState;
    assert.equal(state.timer, null);
    assert.equal(state.pomodoro, true);
    const lines = chatLines(id);
    assert.ok(lines.includes('Meera Mentor started a 15-minute timer: “Two sum”'));
    assert.ok(lines.includes('Meera Mentor stopped the timer'));
    assert.ok(lines.includes('Break reminders are on: a 5-minute break every 25 minutes'));
    mentor.close();
    student.close();
  });

  test('reactions float to both; the laser pointer goes from the mentor to the student only', async () => {
    const id = await session();
    const mentor = await enter('mentor-1', id);
    const student = await enter('student-1', id);
    const both = Promise.all([next<{ emoji: string; userId: string }>(mentor, 'room:reaction'), next<{ emoji: string }>(student, 'room:reaction')]);
    assert.deepEqual(await student.emitWithAck('room:react', { sessionId: id, emoji: '🤯' }), { ok: true });
    const [m, s] = await both;
    assert.equal(m.emoji, '🤯');
    assert.equal(m.userId, 'student-1');
    assert.equal(s.emoji, '🤯');
    assert.deepEqual(await student.emitWithAck('room:react', { sessionId: id, emoji: '👍' }), { error: 'too_fast' });
    assert.deepEqual(await student.emitWithAck('room:react', { sessionId: id, emoji: '🍕' }), { error: 'bad_request' });

    const lasers: unknown[] = [];
    mentor.on('room:laser', (x) => lasers.push(['mentor', x]));
    const got = next<{ at: { line: number } | null }>(student, 'room:laser');
    student.emit('room:laser', { sessionId: id, at: { line: 9, column: 1 } }); // dropped
    mentor.emit('room:laser', { sessionId: id, at: { line: 3, column: 5 } });
    assert.deepEqual((await got).at, { line: 3, column: 5, file: 'main' }, 'no file means the first one (step 9D)');
    await new Promise((r) => setTimeout(r, 50));
    assert.deepEqual(lasers, [], 'the mentor never gets the student\'s, nor their own');
    mentor.close();
    student.close();
  });

  test('outsiders get nothing; the live state is dropped when the session ends', async () => {
    const id = await session();
    const outsider = api.socket(tokens['student-2']);
    await new Promise<void>((resolve) => outsider.once('hello', () => resolve()));
    assert.deepEqual(await outsider.emitWithAck('session:enter', { sessionId: id }), { error: 'session_not_found' });
    assert.deepEqual(await outsider.emitWithAck('room:react', { sessionId: id, emoji: '👍' }), { error: 'not_in_session' });
    assert.deepEqual(await outsider.emitWithAck('room:get', { sessionId: id }), { error: 'not_in_session' });

    const mentor = await enter('mentor-1', id);
    await mentor.emitWithAck('room:control', { sessionId: id, control: 'mentor' });
    await call('mentor-1', 'POST', `/${id}/end`);
    assert.equal((await mentor.emitWithAck('room:get', { sessionId: id })).state.control, 'both');
    assert.deepEqual(await mentor.emitWithAck('room:control', { sessionId: id, control: 'mentor' }), { error: 'not_live' });
    outsider.close();
    mentor.close();
  });

  test('the agenda: planned before the start, edited by both, sent to the room, read-only after', async () => {
    const id = await session({ start: false });
    const first = await call('mentor-1', 'POST', `/${id}/agenda`, { text: 'Recursion basics' });
    assert.equal(first.status, 201);
    assert.deepEqual(
      first.body.items.map((i: { text: string; done: boolean }) => [i.text, i.done]),
      [['Recursion basics', false]],
    );
    await call('mentor-1', 'POST', `/${id}/start`);

    const mentor = await enter('mentor-1', id);
    const changed = next<{ items: { text: string }[] }>(mentor, 'agenda:changed');
    const added = await call('student-1', 'POST', `/${id}/agenda`, { text: '  Base case  ' });
    assert.deepEqual((await changed).items.map((i) => i.text), ['Recursion basics', 'Base case']);
    const itemId = added.body.items[1].id as string;

    const ticked = await call('mentor-1', 'PATCH', `/${id}/agenda/${itemId}`, { done: true, text: 'The base case' });
    assert.deepEqual(ticked.body.items[1], { ...ticked.body.items[1], text: 'The base case', done: true });
    assert.equal((await call('mentor-1', 'PATCH', `/${id}/agenda/${itemId}`, {})).status, 400);
    assert.equal((await call('mentor-1', 'PATCH', `/${id}/agenda/not-an-item`, { done: true })).status, 404);
    assert.equal((await call('student-2', 'GET', `/${id}/agenda`)).status, 404);
    assert.equal((await call('mentor-1', 'POST', `/${id}/agenda`, { text: '' })).status, 400);

    const removed = await call('student-1', 'DELETE', `/${id}/agenda/${itemId}`);
    assert.equal(removed.body.items.length, 1);

    for (let i = 0; i < 19; i++) await call('mentor-1', 'POST', `/${id}/agenda`, { text: `Item ${i}` });
    const full = await call('mentor-1', 'POST', `/${id}/agenda`, { text: 'One too many' });
    assert.equal(full.status, 422);
    assert.equal(full.body.error.code, 'agenda_full');

    await call('mentor-1', 'POST', `/${id}/end`);
    const late = await call('mentor-1', 'POST', `/${id}/agenda`, { text: 'Too late' });
    assert.equal(late.status, 409);
    assert.equal((await call('student-1', 'GET', `/${id}/agenda`)).body.items.length, 20, 'still readable');
    mentor.close();
  });

  test('bookmarks: marked while live at the server time, removed only by their author, part of the replay', async () => {
    const id = await session({ start: false });
    const early = await call('student-1', 'POST', `/${id}/bookmarks`, { note: 'too early' });
    assert.equal(early.status, 409);
    assert.equal(early.body.error.code, 'not_live');
    await call('mentor-1', 'POST', `/${id}/start`);

    world.advance(10);
    const marked = await call('student-1', 'POST', `/${id}/bookmarks`, { note: 'explained the base case' });
    assert.equal(marked.status, 201);
    const b = marked.body.items[0];
    assert.equal(b.at, world.clock.now.toISOString());
    assert.equal(b.note, 'explained the base case');
    assert.equal(b.createdById, 'student-1');
    world.advance(1);
    await call('mentor-1', 'POST', `/${id}/bookmarks`, {});

    assert.equal((await call('mentor-1', 'DELETE', `/${id}/bookmarks/${b.id}`)).status, 404, 'not the mentor\'s to remove');
    await call('mentor-1', 'POST', `/${id}/end`);
    const replay = await call('mentor-1', 'GET', `/${id}/replay`);
    assert.deepEqual(
      replay.body.replay.bookmarks.map((x: { note: string }) => x.note),
      ['explained the base case', ''],
    );
    assert.equal((await call('student-1', 'DELETE', `/${id}/bookmarks/${b.id}`)).status, 200, 'the author may remove it later');
  });
});
