import { test, after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { fakeWorld, json, profile, startServer } from './helpers.ts';
import { createTraceHub, MAX_GZIP_BYTES, MAX_STEPS, parseShare, parseStep } from '../src/trace.ts';

// A small, valid trace: x = [1, 2]; y = x  (two names, one list).
function sampleTrace(steps = 2) {
  const list = { k: 'list', t: 'list', i: [{ p: '1' }, { p: '2' }] };
  return {
    v: 1,
    language: 'python',
    files: [{ name: 'main.py', content: 'x = [1, 2]\ny = x\nprint(y)\n' }],
    entry: 0,
    output: '[1, 2]\n',
    status: 'ok',
    steps: Array.from({ length: steps }, (_, i) => ({
      f: 0,
      l: (i % 3) + 1,
      e: 'line',
      o: 0,
      s: [{ n: 'Global', f: 0, l: (i % 3) + 1, v: [['x', { r: 1 }], ['y', { r: 1 }]] }],
      h: [[1, list]],
    })),
  };
}
const zip = (t: unknown) => gzipSync(Buffer.from(JSON.stringify(t)));

describe('checking a shared trace', () => {
  test('a valid gzipped trace passes, with the bytes kept as sent', () => {
    const data = zip(sampleTrace());
    const r = parseShare({ sessionId: 's1', data });
    assert.ok(!('error' in r));
    assert.equal(r.trace.steps.length, 2);
    assert.equal(r.data, data);
  });

  test('an ArrayBuffer or a typed array works as well as a Buffer', () => {
    const data = zip(sampleTrace());
    const ab = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
    assert.ok(!('error' in parseShare({ sessionId: 's1', data: ab })));
    assert.ok(!('error' in parseShare({ sessionId: 's1', data: new Uint8Array(ab) })));
  });

  test('not gzip, not JSON, or the wrong shape is refused', () => {
    assert.deepEqual(parseShare({ sessionId: 's1', data: Buffer.from('hello') }), { error: 'bad_trace' });
    assert.deepEqual(parseShare({ sessionId: 's1', data: gzipSync(Buffer.from('{not json')) }), { error: 'bad_trace' });
    assert.deepEqual(parseShare({ sessionId: 's1', data: zip({ ...sampleTrace(), v: 2 }) }), { error: 'bad_trace' });
    assert.deepEqual(parseShare({ sessionId: 's1', data: zip({ ...sampleTrace(), steps: [] }) }), { error: 'bad_trace' });
    assert.deepEqual(parseShare({ sessionId: 's1', data: zip({ ...sampleTrace(), extra: true }) }), { error: 'bad_trace' });
    assert.deepEqual(parseShare({ sessionId: 's1', data: 'text' }), { error: 'bad_trace' });
    assert.deepEqual(parseShare({ data: zip(sampleTrace()) }), { error: 'bad_trace' });
  });

  test('a step or entry pointing at a file that is not there is refused', () => {
    const t = sampleTrace();
    t.steps[0].f = 3;
    assert.deepEqual(parseShare({ sessionId: 's1', data: zip(t) }), { error: 'bad_trace' });
    assert.deepEqual(parseShare({ sessionId: 's1', data: zip({ ...sampleTrace(), entry: 1 }) }), { error: 'bad_trace' });
  });

  test('more than the step limit is refused', () => {
    assert.ok(!('error' in parseShare({ sessionId: 's1', data: zip(sampleTrace(MAX_STEPS)) })));
    assert.deepEqual(parseShare({ sessionId: 's1', data: zip(sampleTrace(MAX_STEPS + 1)) }), { error: 'bad_trace' });
  });

  test('too many bytes, zipped or unzipped (a zip bomb), is refused as too big', () => {
    assert.deepEqual(parseShare({ sessionId: 's1', data: Buffer.alloc(MAX_GZIP_BYTES + 1) }), { error: 'trace_too_big' });
    const bomb = gzipSync(Buffer.alloc(20_000_000, 32)); // 20 MB of spaces, a few KB zipped
    assert.ok(bomb.length < MAX_GZIP_BYTES);
    assert.deepEqual(parseShare({ sessionId: 's1', data: bomb }), { error: 'trace_too_big' });
  });

  test('a step message needs a session, a trace id and a whole step number', () => {
    assert.deepEqual(parseStep({ sessionId: 's', traceId: 't', step: 3 }), { sessionId: 's', traceId: 't', step: 3 });
    assert.equal(parseStep({ sessionId: 's', traceId: 't', step: -1 }), null);
    assert.equal(parseStep({ sessionId: 's', traceId: 't', step: 1.5 }), null);
    assert.equal(parseStep({ sessionId: 's', step: 1 }), null);
  });
});

describe('trace hub', () => {
  test('keeps the latest trace; steps only move within the current one', () => {
    let n = 0;
    const hub = createTraceHub({ newId: () => `t${++n}`, now: () => new Date('2026-12-09T10:00:00Z') });
    const p = parseShare({ sessionId: 's1', data: zip(sampleTrace(5)) });
    assert.ok(!('error' in p));
    const first = hub.share('s1', 'u1', p.data, p.trace);
    assert.deepEqual(first, { traceId: 't1', by: 'u1', language: 'python', steps: 5, status: 'ok', at: '2026-12-09T10:00:00.000Z' });
    assert.equal(hub.step('s1', 't1', 4), true);
    assert.equal(hub.step('s1', 't1', 5), false);
    assert.equal(hub.state('s1').step, 4);
    const second = hub.share('s1', 'u2', p.data, p.trace);
    assert.equal(hub.step('s1', first.traceId, 1), false);
    assert.equal(hub.state('s1').step, 0);
    assert.equal(hub.state('s1').trace?.traceId, second.traceId);
    assert.equal(hub.clear('s1'), true);
    assert.equal(hub.clear('s1'), false);
    assert.deepEqual(hub.state('s1'), { trace: null, data: null, step: 0 });
  });
});

describe('sharing traces over sockets', () => {
  let world: Awaited<ReturnType<typeof fakeWorld>>;
  let api: Awaited<ReturnType<typeof startServer>>;
  const tokens: Record<string, string> = {};

  before(async () => {
    world = await fakeWorld([profile('mentor-1', 'mentor', 'Asha Mentor'), profile('student-1', 'student', 'Ravi Student'), profile('student-2', 'student', 'Someone Else')]);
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

  async function session(start = true) {
    const s = (await call('mentor-1', 'POST', '', { title: 'Trace test', durationMinutes: 30 })).body.session;
    await call('student-1', 'POST', `/invite/${s.joinCode}/join`);
    if (start) await call('mentor-1', 'POST', `/${s.id}/start`);
    return s.id as string;
  }

  async function connect(who: string, sessionId?: string) {
    const socket = api.socket(tokens[who]);
    await new Promise<void>((resolve) => socket.once('hello', () => resolve()));
    if (sessionId) await socket.emitWithAck('session:enter', { sessionId });
    const got: { event: string; payload: any }[] = [];
    for (const event of ['trace:shared', 'trace:step', 'trace:cleared']) socket.on(event, (payload: unknown) => got.push({ event, payload }));
    return { socket, got };
  }

  const until = async (check: () => boolean) => {
    const end = Date.now() + 2000;
    while (!check()) {
      if (Date.now() > end) throw new Error('timed out waiting');
      await new Promise((r) => setTimeout(r, 10));
    }
  };

  test('a trace reaches the other person with its bytes; steps follow; a refresh gets both', async () => {
    const id = await session();
    const mentor = await connect('mentor-1', id);
    const student = await connect('student-1', id);
    const data = zip(sampleTrace(4));
    const shared = await mentor.socket.emitWithAck('trace:share', { sessionId: id, data });
    assert.equal(shared.ok, true);
    assert.equal(shared.trace.steps, 4);
    await until(() => student.got.some((g) => g.event === 'trace:shared'));
    const got = student.got.find((g) => g.event === 'trace:shared')!.payload;
    assert.equal(got.trace.by, 'mentor-1');
    assert.ok(Buffer.from(got.data).equals(data));
    assert.ok(!mentor.got.some((g) => g.event === 'trace:shared'));

    assert.equal((await student.socket.emitWithAck('trace:step', { sessionId: id, traceId: shared.trace.traceId, step: 3 })).ok, true);
    await until(() => mentor.got.some((g) => g.event === 'trace:step'));
    assert.deepEqual(mentor.got.find((g) => g.event === 'trace:step')!.payload, { sessionId: id, traceId: shared.trace.traceId, step: 3, by: 'student-1' });

    const again = await connect('student-1', id);
    const state = await again.socket.emitWithAck('trace:state', { sessionId: id });
    assert.equal(state.trace.traceId, shared.trace.traceId);
    assert.equal(state.step, 3);
    assert.ok(Buffer.from(state.data).equals(data));
    [mentor, student, again].forEach((c) => c.socket.close());
  });

  test('bad traces, sharing too fast, stale or out-of-range steps are refused', async () => {
    const id = await session();
    const student = await connect('student-1', id);
    assert.equal((await student.socket.emitWithAck('trace:share', { sessionId: id, data: Buffer.from('nope') })).error, 'bad_trace');
    const first = await student.socket.emitWithAck('trace:share', { sessionId: id, data: zip(sampleTrace(2)) });
    assert.equal(first.ok, true);
    assert.equal((await student.socket.emitWithAck('trace:share', { sessionId: id, data: zip(sampleTrace(2)) })).error, 'too_fast');
    assert.equal((await student.socket.emitWithAck('trace:step', { sessionId: id, traceId: first.trace.traceId, step: 2 })).error, 'stale_trace');
    await new Promise((r) => setTimeout(r, 50));
    assert.equal((await student.socket.emitWithAck('trace:step', { sessionId: id, traceId: 'old', step: 0 })).error, 'stale_trace');
    assert.equal((await student.socket.emitWithAck('trace:step', { sessionId: id, traceId: first.trace.traceId })).error, 'bad_request');
    student.socket.close();
  });

  test('stepping is rate limited', async () => {
    const id = await session();
    const student = await connect('student-1', id);
    const t = await student.socket.emitWithAck('trace:share', { sessionId: id, data: zip(sampleTrace(3)) });
    const [a, b] = await Promise.all([
      student.socket.emitWithAck('trace:step', { sessionId: id, traceId: t.trace.traceId, step: 1 }),
      student.socket.emitWithAck('trace:step', { sessionId: id, traceId: t.trace.traceId, step: 2 }),
    ]);
    assert.equal(a.ok, true);
    assert.equal(b.error, 'too_fast');
    student.socket.close();
  });

  test('outsiders and people not in the room cannot share or read; not before the session is live', async () => {
    const id = await session();
    const outsider = await connect('student-2');
    assert.equal((await outsider.socket.emitWithAck('trace:share', { sessionId: id, data: zip(sampleTrace()) })).error, 'not_in_session');
    assert.equal((await outsider.socket.emitWithAck('trace:state', { sessionId: id })).error, 'not_in_session');
    outsider.socket.close();

    const waiting = await session(false);
    const mentor = await connect('mentor-1', waiting);
    assert.equal((await mentor.socket.emitWithAck('trace:share', { sessionId: waiting, data: zip(sampleTrace()) })).error, 'not_live');
    mentor.socket.close();
  });

  test('clearing tells the room; when the session ends the trace is forgotten', async () => {
    const id = await session();
    const mentor = await connect('mentor-1', id);
    const student = await connect('student-1', id);
    await mentor.socket.emitWithAck('trace:share', { sessionId: id, data: zip(sampleTrace()) });
    assert.equal((await student.socket.emitWithAck('trace:clear', { sessionId: id })).ok, true);
    await until(() => mentor.got.some((g) => g.event === 'trace:cleared'));
    assert.equal((await mentor.socket.emitWithAck('trace:state', { sessionId: id })).trace, null);

    await new Promise((r) => setTimeout(r, 2050));
    await mentor.socket.emitWithAck('trace:share', { sessionId: id, data: zip(sampleTrace()) });
    await call('mentor-1', 'POST', `/${id}/end`);
    await new Promise((r) => setTimeout(r, 30));
    assert.equal((await student.socket.emitWithAck('trace:state', { sessionId: id })).trace, null);
    [mentor, student].forEach((c) => c.socket.close());
  });
});
