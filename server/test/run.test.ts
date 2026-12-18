import { test, after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import type { Socket } from 'socket.io-client';
import { fakeWorld, json, profile, startServer } from './helpers.ts';
import { createRunHub, MAX_LINE_CHARS, MAX_OUTPUT_CHARS, MAX_OUTPUT_LINES, parseResult } from '../src/run.ts';

describe('run output limits', () => {
  const base = { sessionId: 's1', runId: 'r1', status: 'ok', durationMs: 12.4 };

  test('a normal result passes through, duration rounded', () => {
    const r = parseResult({ ...base, output: [{ stream: 'out', text: 'hi' }, { stream: 'err', text: 'oops' }] });
    assert.deepEqual(r?.output, [{ stream: 'out', text: 'hi' }, { stream: 'err', text: 'oops' }]);
    assert.equal(r?.truncated, false);
    assert.equal(r?.durationMs, 12);
  });

  test('too many lines, long lines and too much text are cut and marked truncated', () => {
    const many = Array.from({ length: MAX_OUTPUT_LINES + 10 }, (_, i) => ({ stream: 'out', text: String(i) }));
    const a = parseResult({ ...base, output: many });
    assert.equal(a?.output.length, MAX_OUTPUT_LINES);
    assert.equal(a?.truncated, true);

    const b = parseResult({ ...base, output: [{ stream: 'out', text: 'x'.repeat(MAX_LINE_CHARS + 5) }] });
    assert.equal(b?.output[0].text.length, MAX_LINE_CHARS);
    assert.equal(b?.truncated, true);

    const big = Array.from({ length: 20 }, () => ({ stream: 'out', text: 'y'.repeat(MAX_LINE_CHARS) }));
    const c = parseResult({ ...base, output: big });
    assert.equal(c?.output.reduce((n, l) => n + l.text.length, 0), MAX_OUTPUT_CHARS);
    assert.equal(c?.truncated, true);
  });

  test('unknown status, stream or a missing run id are refused', () => {
    assert.equal(parseResult({ ...base, status: 'crashed', output: [] }), null);
    assert.equal(parseResult({ ...base, output: [{ stream: 'log', text: 'a' }] }), null);
    assert.equal(parseResult({ sessionId: 's1', status: 'ok', output: [], durationMs: 1 }), null);
  });
});

describe('run hub', () => {
  test('only the current run, from the socket that started it, can finish', () => {
    let n = 0;
    const hub = createRunHub({ newId: () => `run-${++n}` });
    const first = hub.start('s1', 'u1', 'python', 'sock-a');
    const second = hub.start('s1', 'u2', 'javascript', 'sock-b');
    const result = (runId: string) => parseResult({ sessionId: 's1', runId, status: 'ok', output: [], durationMs: 1 })!;
    assert.equal(hub.finish('s1', 'sock-a', result(first.runId)), null);
    assert.equal(hub.finish('s1', 'sock-a', result(second.runId)), null);
    const done = hub.finish('s1', 'sock-b', result(second.runId));
    assert.equal(done?.by, 'u2');
    assert.equal(done?.language, 'javascript');
    assert.deepEqual(hub.state('s1'), { running: null, last: done });
    hub.forget('s1');
    assert.deepEqual(hub.state('s1'), { running: null, last: null });
  });
});

describe('sharing runs over sockets', () => {
  let world: Awaited<ReturnType<typeof fakeWorld>>;
  let api: Awaited<ReturnType<typeof startServer>>;
  const tokens: Record<string, string> = {};

  before(async () => {
    world = await fakeWorld([
      profile('mentor-1', 'mentor', 'Asha Mentor'),
      profile('student-1', 'student', 'Ravi Student'),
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

  async function session() {
    const created = await call('mentor-1', 'POST', '', { title: 'Run test', durationMinutes: 30 });
    const s = created.body.session;
    await call('student-1', 'POST', `/invite/${s.joinCode}/join`);
    await call('mentor-1', 'POST', `/${s.id}/start`);
    return s.id as string;
  }

  async function connect(who: string, sessionId?: string) {
    const socket = api.socket(tokens[who]);
    await new Promise<void>((resolve) => socket.once('hello', () => resolve()));
    if (sessionId) await socket.emitWithAck('session:enter', { sessionId });
    const got: { event: string; payload: any }[] = [];
    for (const event of ['run:started', 'run:result', 'run:abandoned']) socket.on(event, (payload: unknown) => got.push({ event, payload }));
    return { socket, got };
  }

  const until = async (check: () => boolean) => {
    const end = Date.now() + 2000;
    while (!check()) {
      if (Date.now() > end) throw new Error('timed out waiting');
      await new Promise((r) => setTimeout(r, 10));
    }
  };

  async function run(s: Socket, sessionId: string, output: { stream: string; text: string }[], status = 'ok') {
    const started = await s.emitWithAck('run:start', { sessionId, language: 'python' });
    assert.equal(started.ok, true);
    return s.emitWithAck('run:result', { sessionId, runId: started.runId, status, output, durationMs: 42 });
  }

  test('a run by one person reaches the other: "running", then the output; a refresh still shows it', async () => {
    const id = await session();
    const mentor = await connect('mentor-1', id);
    const student = await connect('student-1', id);
    const reply = await run(student.socket, id, [{ stream: 'out', text: 'hello' }, { stream: 'err', text: 'Traceback…' }], 'error');
    assert.equal(reply.ok, true);
    await until(() => mentor.got.some((g) => g.event === 'run:result'));
    const started = mentor.got.find((g) => g.event === 'run:started')!.payload;
    assert.equal(started.by, 'student-1');
    assert.equal(started.language, 'python');
    const result = mentor.got.find((g) => g.event === 'run:result')!.payload.result;
    assert.equal(result.status, 'error');
    assert.deepEqual(result.output.map((l: { text: string }) => l.text), ['hello', 'Traceback…']);
    // The runner does not get its own result echoed back.
    assert.ok(!student.got.some((g) => g.event === 'run:result'));

    const again = await connect('mentor-1', id);
    const state = await again.socket.emitWithAck('run:state', { sessionId: id });
    assert.equal(state.running, null);
    assert.equal(state.last.runId, result.runId);
    [mentor, student, again].forEach((c) => c.socket.close());
  });

  test('someone outside the session, or not in the room, cannot run or read runs', async () => {
    const id = await session();
    const outsider = await connect('student-2');
    assert.equal((await outsider.socket.emitWithAck('session:enter', { sessionId: id })).error, 'session_not_found');
    assert.equal((await outsider.socket.emitWithAck('run:start', { sessionId: id, language: 'python' })).error, 'not_in_session');
    assert.equal((await outsider.socket.emitWithAck('run:state', { sessionId: id })).error, 'not_in_session');
    const notEntered = await connect('student-1');
    assert.equal((await notEntered.socket.emitWithAck('run:start', { sessionId: id, language: 'javascript' })).error, 'not_in_session');
    outsider.socket.close();
    notEntered.socket.close();
  });

  test('bad input, starting too fast and stale results are refused', async () => {
    const id = await session();
    const student = await connect('student-1', id);
    assert.equal((await student.socket.emitWithAck('run:start', { sessionId: id, language: 'cobol' })).error, 'bad_run');
    const first = await student.socket.emitWithAck('run:start', { sessionId: id, language: 'javascript' });
    assert.equal(first.ok, true);
    assert.equal((await student.socket.emitWithAck('run:start', { sessionId: id, language: 'javascript' })).error, 'too_fast');
    await new Promise((r) => setTimeout(r, 550));
    const second = await student.socket.emitWithAck('run:start', { sessionId: id, language: 'javascript' });
    // The first run was replaced by the second.
    const stale = await student.socket.emitWithAck('run:result', { sessionId: id, runId: first.runId, status: 'ok', output: [], durationMs: 1 });
    assert.equal(stale.error, 'stale_run');
    const ok = await student.socket.emitWithAck('run:result', { sessionId: id, runId: second.runId, status: 'ok', output: [], durationMs: 1 });
    assert.equal(ok.ok, true);
    student.socket.close();
  });

  test('if the runner leaves mid-run, the other person is told', async () => {
    const id = await session();
    const mentor = await connect('mentor-1', id);
    const student = await connect('student-1', id);
    const started = await student.socket.emitWithAck('run:start', { sessionId: id, language: 'python' });
    student.socket.close();
    await until(() => mentor.got.some((g) => g.event === 'run:abandoned'));
    assert.equal(mentor.got.find((g) => g.event === 'run:abandoned')!.payload.runId, started.runId);
    const state = await mentor.socket.emitWithAck('run:state', { sessionId: id });
    assert.equal(state.running, null);
    mentor.socket.close();
  });

  test('when the session ends, its runs are forgotten', async () => {
    const id = await session();
    const student = await connect('student-1', id);
    await run(student.socket, id, [{ stream: 'out', text: '1' }]);
    await call('mentor-1', 'POST', `/${id}/end`);
    await new Promise((r) => setTimeout(r, 30));
    const state = await student.socket.emitWithAck('run:state', { sessionId: id });
    assert.equal(state.last, null);
    student.socket.close();
  });
});
