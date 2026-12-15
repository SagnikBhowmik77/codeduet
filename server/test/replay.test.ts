import { test, after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as Y from 'yjs';
import { fakeWorld, json, profile, startServer } from './helpers.ts';
import { decodeFrames, encodeFrames } from '../src/replay.ts';
import type { CodeFrame } from '../src/editorStore.ts';

describe('frame encoding', () => {
  test('small changes travel as small deltas and decode back exactly', () => {
    const frames: Omit<CodeFrame, 'id'>[] = [
      { at: 't1', language: 'javascript', content: '// start\n' },
      { at: 't2', language: 'javascript', content: '// start\nconst x = 1;\n' },
      { at: 't3', language: 'javascript', content: '// start\nconst x = 42;\n' },
      { at: 't4', language: 'javascript', content: 'const x = 42;\n' },
      { at: 't5', language: 'python', content: 'x = 42\nprint(x)\n' },
      { at: 't6', language: 'python', content: '' },
      { at: 't7', language: 'python', content: 'aaa' },
      { at: 't8', language: 'python', content: 'aaaa' },
    ];
    const deltas = encodeFrames(frames);
    assert.deepEqual(decodeFrames(deltas), frames);
    // "1" → "42" keeps everything around it.
    assert.deepEqual({ p: deltas[2].p, s: deltas[2].s, t: deltas[2].t }, { p: 19, s: 2, t: '42' });
    // The language is sent only when it changes.
    assert.equal(deltas[0].language, 'javascript');
    assert.equal(deltas[1].language, undefined);
    assert.equal(deltas[4].language, 'python');
  });
});

describe('replay of a session', () => {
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

  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

  // A browser's editor: its own Y.Doc, synced through the server.
  async function editor(who: string, sessionId: string) {
    const socket = api.socket(tokens[who]);
    await new Promise<void>((resolve) => socket.once('hello', () => resolve()));
    await socket.emitWithAck('session:enter', { sessionId });
    const doc = new Y.Doc();
    const reply = await socket.emitWithAck('editor:join', { sessionId, stateVector: Y.encodeStateVector(doc) });
    Y.applyUpdate(doc, new Uint8Array(reply.update), 'server');
    doc.on('update', (update: Uint8Array, origin: unknown) => {
      if (origin !== 'server') socket.emit('editor:update', { sessionId, update });
    });
    const text = doc.getText('code');
    return { socket, doc, text };
  }

  test('the code is recorded as it changes, unchanged saves are skipped, and the replay has code and chat', async () => {
    const created = await call('mentor-1', 'POST', '', { title: 'Replay', durationMinutes: 30 });
    const id = created.body.session.id as string;
    await call('student-1', 'POST', `/invite/${created.body.session.joinCode}/join`);
    await call('mentor-1', 'POST', `/${id}/start`);

    const e = await editor('student-1', id);
    await wait(60); // the starter text is saved (frame 1)
    e.text.delete(0, e.text.length);
    e.text.insert(0, 'let total = 0;\n');
    await wait(60);
    e.text.insert(e.text.length, 'for (const n of [1, 2, 3]) total += n;\n');
    await wait(60);
    // A change and its undo between two saves: nothing new to record.
    e.text.insert(0, 'x');
    e.text.delete(0, 1);
    await wait(60);
    e.doc.getMap('meta').set('language', 'python');
    e.text.delete(0, e.text.length);
    e.text.insert(0, 'total = sum([1, 2, 3])\n');
    await wait(60);

    // Live sessions have no replay yet.
    assert.equal((await call('mentor-1', 'GET', `/${id}/replay`)).body.error.code, 'not_ended');

    const msg = await e.socket.emitWithAck('chat:send', { sessionId: id, body: 'Is sum() faster?' });
    assert.equal(msg.ok, true);
    await call('mentor-1', 'POST', `/${id}/end`);
    await wait(60);

    const r = await call('mentor-1', 'GET', `/${id}/replay`);
    assert.equal(r.status, 200);
    const frames = decodeFrames(r.body.replay.frames);
    const contents = frames.map((f) => f.content);
    assert.ok(contents[0].startsWith('//'), 'starts with the starter text');
    assert.deepEqual(contents.slice(1), [
      'let total = 0;\n',
      'let total = 0;\nfor (const n of [1, 2, 3]) total += n;\n',
      'total = sum([1, 2, 3])\n',
    ]);
    assert.equal(frames.at(-1)!.language, 'python');
    assert.ok(r.body.replay.startedAt && r.body.replay.endedAt);
    const bodies = r.body.replay.messages.map((m: { body: string }) => m.body);
    assert.ok(bodies.includes('Is sum() faster?'));
    assert.ok(bodies.includes('Asha Mentor ended the session'));

    // Only the two people in it can watch it.
    assert.equal((await call('student-2', 'GET', `/${id}/replay`)).status, 404);
    assert.equal((await call('student-1', 'GET', `/${id}/replay`)).status, 200);
    e.socket.close();
  });
});
