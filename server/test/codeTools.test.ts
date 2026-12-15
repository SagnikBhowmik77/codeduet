import { test, after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as Y from 'yjs';
import type { Socket } from 'socket.io-client';
import { fakeWorld, json, profile, startServer } from './helpers.ts';
import { MAX_TESTS } from '../src/codeTools.ts';

// Step 9C: test cases, review comments, versions (diff) and restoring one.

describe('code tools', () => {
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
    const created = await call('mentor-1', 'POST', '', { title: 'Code tools', durationMinutes: 60 });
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
  const next = <T>(s: Socket, event: string) =>
    new Promise<T>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error(`no ${event}`)), 2000);
      s.once(event, (m: T) => {
        clearTimeout(t);
        resolve(m);
      });
    });
  const chatLines = (id: string) => world.messageStore.rows.filter((m) => m.sessionId === id && m.kind === 'system').map((m) => m.body);

  test('test cases: both people write them, the room hears each change, and they freeze at the end', async () => {
    const id = await session({ start: false });
    // Written before the session starts.
    const added = await call('mentor-1', 'POST', `/${id}/tests`, { name: 'two numbers', input: '1 2\n', expected: '3\n' });
    assert.equal(added.status, 201);
    assert.equal(added.body.items[0].expected, '3\n', 'whitespace is kept as written');
    await call('mentor-1', 'POST', `/${id}/start`);

    const mentor = await enter('mentor-1', id);
    const heard = next<{ sessionId: string; items: { name: string }[] }>(mentor, 'tests:changed');
    const second = await call('student-1', 'POST', `/${id}/tests`, { name: 'negatives', input: '-1 -2', expected: '-3' });
    assert.deepEqual(second.body.items.map((t: { name: string }) => t.name), ['two numbers', 'negatives']);
    assert.deepEqual((await heard).items.map((t) => t.name), ['two numbers', 'negatives']);

    const testId = second.body.items[1].id as string;
    const changed = await call('student-1', 'PATCH', `/${id}/tests/${testId}`, { expected: '-3\n' });
    assert.equal(changed.body.items[1].expected, '-3\n');
    assert.equal((await call('student-1', 'PATCH', `/${id}/tests/${testId}`, {})).status, 400);
    assert.equal((await call('student-1', 'DELETE', `/${id}/tests/not-a-test`)).status, 404);
    assert.equal((await call('student-2', 'GET', `/${id}/tests`)).status, 404, 'outsiders see nothing');
    assert.equal((await call('mentor-1', 'POST', `/${id}/tests`, { input: 'x'.repeat(10_001) })).status, 400);

    await call('mentor-1', 'POST', `/${id}/end`);
    assert.equal((await call('mentor-1', 'POST', `/${id}/tests`, { name: 'late' })).status, 409);
    assert.equal((await call('mentor-1', 'GET', `/${id}/tests`)).body.items.length, 2, 'still readable after the end');
    mentor.close();
  });

  test('test cases: a session holds a limited number', async () => {
    const id = await session();
    for (let i = 0; i < MAX_TESTS; i += 1) world.codeToolsStore.tests.push({ id: `t-${i}`, sessionId: id, name: '', input: '', expected: '', position: i, createdById: null, createdAt: 'x', updatedAt: 'x' });
    const r = await call('mentor-1', 'POST', `/${id}/tests`, {});
    assert.equal(r.status, 422);
    assert.equal(r.body.error.code, 'tests_full');
  });

  test('a test run is shared with the room and kept for whoever comes later', async () => {
    const id = await session();
    const mentor = await enter('mentor-1', id);
    const student = await enter('student-1', id);
    const results = [
      { id: 'a', status: 'pass', output: '3\n', durationMs: 12 },
      { id: 'b', status: 'fail', output: '-1\n', durationMs: 9 },
    ];
    const heard = next<{ run: { by: string; results: typeof results } }>(mentor, 'tests:result');
    assert.deepEqual(await student.emitWithAck('tests:result', { sessionId: id, results }), { ok: true });
    const run = (await heard).run;
    assert.equal(run.by, 'student-1');
    assert.deepEqual(run.results, results);
    assert.deepEqual(await student.emitWithAck('tests:result', { sessionId: id, results }), { error: 'too_fast' });
    assert.deepEqual(await student.emitWithAck('tests:result', { sessionId: id, results: [{ id: 'a', status: 'maybe' }] }), { error: 'bad_request' });

    const later = await enter('mentor-1', id);
    const state = await later.emitWithAck('tests:state', { sessionId: id });
    assert.deepEqual(state.run.results, results);

    const outsider = api.socket(tokens['student-2']);
    await new Promise<void>((resolve) => outsider.once('hello', () => resolve()));
    assert.deepEqual(await outsider.emitWithAck('tests:result', { sessionId: id, results }), { error: 'not_in_session' });
    [mentor, student, later, outsider].forEach((s) => s.close());
  });

  test('review threads: the mentor starts one, the student replies, and resolving works both ways', async () => {
    const id = await session();
    const student = await enter('student-1', id);
    const thread = { fileId: 'u1', anchor: 'AQID', line: 3, quote: 'for (let i = 0; i <= n; i++)', body: 'Off by one: should this be < n?' };
    assert.equal((await call('student-1', 'POST', `/${id}/comments`, thread)).status, 403, 'only the mentor starts threads');
    assert.equal((await call('mentor-1', 'POST', `/${id}/comments`, { ...thread, anchor: 'not base64!' })).status, 400);

    const heard = next<{ items: unknown[] }>(student, 'comments:changed');
    const started = await call('mentor-1', 'POST', `/${id}/comments`, thread);
    assert.equal(started.status, 201);
    assert.equal((await heard).items.length, 1);
    const root = started.body.items[0];
    assert.equal(root.line, 3);
    assert.equal(root.anchor, 'AQID');
    assert.equal(root.parentId, null);
    assert.equal(root.fileId, 'u1', 'a thread is on a file (step 9D)');
    assert.equal((await call('mentor-1', 'POST', `/${id}/comments`, { ...thread, fileId: '../x' })).status, 400);

    const reply = await call('student-1', 'POST', `/${id}/comments`, { parentId: root.id, body: 'Yes, fixed it.' });
    assert.equal(reply.body.items[1].parentId, root.id);
    assert.equal(reply.body.items[1].fileId, 'u1', 'a reply is on the same file as its thread');
    assert.equal((await call('student-1', 'POST', `/${id}/comments`, { parentId: reply.body.items[1].id, body: 'nested?' })).status, 404, 'replies go on threads, not on replies');

    assert.equal((await call('student-1', 'PATCH', `/${id}/comments/${root.id}`, { resolved: true })).status, 403);
    const resolved = await call('mentor-1', 'PATCH', `/${id}/comments/${root.id}`, { resolved: true });
    assert.equal(resolved.body.items[0].resolved, true);
    // A new reply opens it again.
    const reopened = await call('student-1', 'POST', `/${id}/comments`, { parentId: root.id, body: 'One more question.' });
    assert.equal(reopened.body.items[0].resolved, false);

    // Only your own comments can be removed; removing a thread removes its replies.
    assert.equal((await call('student-1', 'DELETE', `/${id}/comments/${root.id}`)).status, 404);
    const removed = await call('mentor-1', 'DELETE', `/${id}/comments/${root.id}`);
    assert.deepEqual(removed.body.items, []);

    // Reviewing works after the session too.
    await call('mentor-1', 'POST', `/${id}/end`);
    assert.equal((await call('mentor-1', 'POST', `/${id}/comments`, thread)).status, 201);
    assert.equal((await call('student-2', 'GET', `/${id}/comments`)).status, 404);
    student.close();
  });

  test('versions: the recorded frames and snapshots, each one\'s code, and restoring one', async () => {
    const id = await session();
    const mentor = await enter('mentor-1', id);
    const student = await enter('student-1', id);
    const joined = await mentor.emitWithAck('editor:join', { sessionId: id });
    const doc = new Y.Doc();
    Y.applyUpdate(doc, new Uint8Array(joined.update));
    const studentJoin = await student.emitWithAck('editor:join', { sessionId: id });
    const studentDoc = new Y.Doc();
    Y.applyUpdate(studentDoc, new Uint8Array(studentJoin.update));
    student.on('editor:update', (m: { update: ArrayBuffer }) => Y.applyUpdate(studentDoc, new Uint8Array(m.update)));

    // Two versions: the first attempt, then a rewrite.
    const send = async (text: string) => {
      const before = Y.encodeStateVector(doc);
      const t = doc.getText('code');
      doc.transact(() => {
        t.delete(0, t.length);
        t.insert(0, text);
      });
      assert.deepEqual(await mentor.emitWithAck('editor:update', { sessionId: id, update: Y.encodeStateAsUpdate(doc, before) }), { ok: true });
      await world.editor.flushAll();
    };
    await send('function add(a, b) {\n  return a - b;\n}\n');
    await send('function add(a, b) {\n  return a + b;\n}\n');
    await call('mentor-1', 'POST', `/${id}/snapshots`, { label: 'fixed' });

    const versions = await call('student-1', 'GET', `/${id}/versions`);
    assert.equal(versions.status, 200);
    assert.ok(versions.body.frames.length >= 2);
    assert.equal(versions.body.frames[0].content, undefined, 'the list carries times, not code');
    assert.equal(versions.body.snapshots[0].label, 'fixed');

    const firstAttempt = versions.body.frames.find((f: { id: string }) => f.id) as { id: string };
    const frames = await Promise.all(versions.body.frames.map((f: { id: string }) => call('student-1', 'GET', `/${id}/versions/frame/${f.id}`)));
    const minus = frames.find((f) => f.body.version.content.includes('a - b'));
    assert.ok(minus, 'the first attempt is one of the versions');
    assert.ok(firstAttempt);
    assert.equal((await call('student-1', 'GET', `/${id}/versions/frame/99999`)).status, 404);
    assert.equal((await call('student-1', 'GET', `/${id}/versions/other/1`)).status, 404);
    const snap = await call('student-1', 'GET', `/${id}/versions/snapshot/${versions.body.snapshots[0].id}`);
    assert.match(snap.body.version.content, /a \+ b/);

    // Only the mentor restores, and only while live.
    const body = { kind: 'frame', id: minus!.body.version.id };
    assert.equal((await call('student-1', 'POST', `/${id}/restore`, body)).status, 403);
    const updated = next(student, 'editor:update');
    const restored = await call('mentor-1', 'POST', `/${id}/restore`, body);
    assert.deepEqual(restored.body, { changed: true });
    await updated;
    assert.equal(studentDoc.getText('code').toString(), 'function add(a, b) {\n  return a - b;\n}\n', 'the student\'s editor has the old code');
    assert.equal((await world.editor.current(id))?.content, 'function add(a, b) {\n  return a - b;\n}\n');
    assert.ok(chatLines(id).includes('Meera Mentor restored an earlier version of the code'));
    // Restoring the same code again changes nothing (and says nothing).
    assert.deepEqual((await call('mentor-1', 'POST', `/${id}/restore`, body)).body, { changed: false });

    const back = await call('mentor-1', 'POST', `/${id}/restore`, { kind: 'snapshot', id: versions.body.snapshots[0].id });
    assert.deepEqual(back.body, { changed: true });
    assert.ok(chatLines(id).includes('Meera Mentor restored the code to “fixed”'));

    await call('mentor-1', 'POST', `/${id}/end`);
    assert.equal((await call('mentor-1', 'POST', `/${id}/restore`, body)).status, 409);
    mentor.close();
    student.close();
  });

  test('restoring works when nobody has the editor open', async () => {
    const id = await session();
    await world.editor.seed(id, 'javascript', 'console.log(1);\n');
    await world.editorStore.addFrame(id, 'python', 'print(2)\n');
    const frames = (await call('mentor-1', 'GET', `/${id}/versions`)).body.frames as { id: string; language: string }[];
    const py = frames.find((f) => f.language === 'python')!;
    assert.deepEqual((await call('mentor-1', 'POST', `/${id}/restore`, { kind: 'frame', id: py.id })).body, { changed: true });
    assert.deepEqual(await world.editor.current(id), { content: 'print(2)\n', language: 'python' }, 'the language comes back too');
  });
});
