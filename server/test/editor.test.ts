import { test, after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as Y from 'yjs';
import { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate } from 'y-protocols/awareness';
import { fakeWorld, json, profile, startServer } from './helpers.ts';

let world: Awaited<ReturnType<typeof fakeWorld>>;
let api: Awaited<ReturnType<typeof startServer>>;
const tokens: Record<string, string> = {};
const people = ['mentor-1', 'student-1', 'student-2'];

before(async () => {
  world = await fakeWorld([
    profile('mentor-1', 'mentor', 'Asha Mentor'),
    profile('student-1', 'student', 'Ravi Student'),
    profile('student-2', 'student', 'Second Student'),
  ]);
  api = await startServer(world.deps, world);
  for (const id of people) tokens[id] = await world.sign({ sub: id });
});
after(() => api.close());

function call(who: string, method: string, path: string, body?: unknown) {
  return fetch(`${api.base}/api/sessions${path}`, {
    method,
    headers: { authorization: `Bearer ${tokens[who]}`, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  }).then(json);
}

// A session with mentor-1 and student-1 in it; live unless asked otherwise.
async function session({ live = true, language = 'javascript' } = {}) {
  const created = await call('mentor-1', 'POST', '', { title: 'Editor test', language, durationMinutes: 60 });
  const s = created.body.session;
  await call('student-1', 'POST', `/invite/${s.joinCode}/join`);
  if (live) await call('mentor-1', 'POST', `/${s.id}/start`);
  return s.id as string;
}

async function until(check: () => boolean, ms = 2000) {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out waiting');
    await new Promise((r) => setTimeout(r, 10));
  }
}

type Reply = { ok?: true; error?: string; update?: ArrayBuffer; stateVector?: ArrayBuffer; awareness?: ArrayBuffer; readOnly?: boolean; language?: string };

// What a browser does: its own Y.Doc, synced through the server, edits sent as they happen.
async function editor(who: string, sessionId: string, doc = new Y.Doc()) {
  const socket = api.socket(tokens[who]);
  await new Promise<void>((resolve) => socket.once('hello', () => resolve()));
  const reply: Reply = await socket.emitWithAck('editor:join', { sessionId, stateVector: Y.encodeStateVector(doc) });
  if (reply.error) {
    socket.close();
    return { error: reply.error } as const;
  }
  const awareness = new Awareness(doc);
  awareness.setLocalState(null);
  const errors: string[] = [];
  Y.applyUpdate(doc, new Uint8Array(reply.update!), 'server');
  // Like a reconnecting browser: send what the server is missing.
  const missing = Y.encodeStateAsUpdate(doc, new Uint8Array(reply.stateVector!));
  if (missing.byteLength > 2) socket.emit('editor:update', { sessionId, update: missing });
  applyAwarenessUpdate(awareness, new Uint8Array(reply.awareness!), 'server');
  doc.on('update', (update: Uint8Array, origin: unknown) => {
    if (origin === 'server') return;
    socket.emit('editor:update', { sessionId, update }, (r: Reply) => r.error && errors.push(r.error));
  });
  socket.on('editor:update', (m: { sessionId: string; update: ArrayBuffer }) => Y.applyUpdate(doc, new Uint8Array(m.update), 'server'));
  socket.on('editor:awareness', (m: { sessionId: string; update: ArrayBuffer }) =>
    applyAwarenessUpdate(awareness, new Uint8Array(m.update), 'server'),
  );
  return {
    error: undefined,
    doc,
    text: doc.getText('code'),
    awareness,
    errors,
    readOnly: reply.readOnly,
    language: reply.language,
    // Sends a cursor state the way the browser binding does.
    async cursor(state: Record<string, unknown>): Promise<Reply> {
      awareness.setLocalState(state);
      return socket.emitWithAck('editor:awareness', { sessionId, update: encodeAwarenessUpdate(awareness, [doc.clientID]) });
    },
    close() {
      awareness.destroy();
      socket.close();
    },
  };
}

async function open(who: string, id: string, doc?: Y.Doc) {
  const e = await editor(who, id, doc);
  if (e.error !== undefined) throw new Error(`could not open the editor: ${e.error}`);
  return e;
}

describe('who may open the editor', () => {
  test('someone outside the session cannot', async () => {
    const id = await session();
    assert.equal((await editor('student-2', id)).error, 'session_not_found');
  });

  test('not before the mentor starts the session', async () => {
    const id = await session({ live: false });
    assert.equal((await editor('student-1', id)).error, 'not_started');
  });

  test('join, leave, join in quick succession (a page remounting) ends up joined once', async () => {
    const id = await session();
    const socket = api.socket(tokens['student-1']);
    await new Promise<void>((resolve) => socket.once('hello', () => resolve()));
    const first: Promise<Reply> = socket.emitWithAck('editor:join', { sessionId: id });
    socket.emit('editor:leave', { sessionId: id });
    const second: Promise<Reply> = socket.emitWithAck('editor:join', { sessionId: id });
    assert.equal((await first).error, 'superseded');
    assert.equal((await second).ok, true);
    // Still joined: the mentor's typing reaches this socket.
    const got = new Promise((resolve) => socket.once('editor:update', resolve));
    const mentor = await open('mentor-1', id);
    mentor.text.insert(0, 'x');
    await got;
    mentor.close();
    socket.close();
  });

  test('a join cancelled by a leave does not keep the document open', async () => {
    const id = await session();
    const socket = api.socket(tokens['student-1']);
    await new Promise<void>((resolve) => socket.once('hello', () => resolve()));
    const first: Promise<Reply> = socket.emitWithAck('editor:join', { sessionId: id });
    socket.emit('editor:leave', { sessionId: id });
    assert.equal((await first).error, 'superseded');
    assert.equal(world.editor.isOpen(id), false);
    socket.close();
  });

  test('a live session opens with starter code in its language', async () => {
    const id = await session({ language: 'python' });
    const e = await open('student-1', id);
    assert.equal(e.readOnly, false);
    assert.equal(e.language, 'python');
    assert.match(e.text.toString(), /^# Shared editor/);
    e.close();
  });
});

describe('editing together', () => {
  test('each keystroke reaches the other person', async () => {
    const id = await session();
    const mentor = await open('mentor-1', id);
    const student = await open('student-1', id);
    mentor.text.insert(mentor.text.length, 'const x = 1;\n');
    await until(() => student.text.toString().includes('const x = 1;'));
    student.text.insert(student.text.length, 'const y = 2;\n');
    await until(() => mentor.text.toString().includes('const y = 2;'));
    assert.equal(mentor.text.toString(), student.text.toString());
    mentor.close();
    student.close();
  });

  test('typing at the same moment merges, nobody loses text', async () => {
    const id = await session();
    const mentor = await open('mentor-1', id);
    const student = await open('student-1', id);
    // Both type at the very end before either sees the other's change.
    mentor.text.insert(mentor.text.length, 'MENTOR');
    student.text.insert(student.text.length, 'STUDENT');
    await until(() => {
      const m = mentor.text.toString();
      return m === student.text.toString() && m.includes('MENTOR') && m.includes('STUDENT');
    });
    mentor.close();
    student.close();
  });

  test('the code is saved, and survives the document leaving memory', async () => {
    const id = await session();
    const mentor = await open('mentor-1', id);
    mentor.text.insert(mentor.text.length, 'function saved() {}\n');
    await until(() => world.editorStore.docs.get(id)?.content.includes('function saved()') ?? false);
    mentor.close();
    await until(() => !world.editor.isOpen(id)); // unloaded after everyone left
    const back = await open('student-1', id);
    assert.match(back.text.toString(), /function saved\(\)/);
    back.close();
  });

  test('a browser that kept its copy rejoins without duplicating anything', async () => {
    const id = await session();
    const doc = new Y.Doc();
    const first = await open('mentor-1', id, doc);
    first.text.insert(first.text.length, 'line A\n');
    await until(() => world.editorStore.docs.get(id)?.content.includes('line A') ?? false);
    first.close();
    await until(() => !world.editor.isOpen(id));
    // An edit made while disconnected, then a reconnect with the same document.
    doc.getText('code').insert(doc.getText('code').length, 'line B\n');
    const again = await open('mentor-1', id, doc);
    await until(() => world.editorStore.docs.get(id)?.content.includes('line B') ?? false);
    const content = world.editorStore.docs.get(id)!.content;
    assert.equal(content.split('line A').length - 1, 1);
    assert.equal(content.split('Shared editor').length - 1, 1);
    again.close();
  });

  test('switching language updates the session for both people', async () => {
    const id = await session();
    const mentor = await open('mentor-1', id);
    const student = await open('student-1', id);
    student.doc.getMap('meta').set('language', 'python');
    await until(() => mentor.doc.getMap('meta').get('language') === 'python');
    await until(() => world.sessions.rows.get(id)?.language === 'python');
    assert.ok(world.events.some((e) => e.session.id === id && e.session.language === 'python'));
    mentor.close();
    student.close();
  });
});

describe('cursors', () => {
  test('the other person sees your cursor with your name, until you leave', async () => {
    const id = await session();
    const mentor = await open('mentor-1', id);
    const student = await open('student-1', id);
    const r = await mentor.cursor({ user: { id: 'mentor-1', name: 'Asha Mentor', role: 'mentor' }, cursor: { anchor: 1, head: 3 } });
    assert.deepEqual(r, { ok: true });
    const seen = () => student.awareness.getStates().get(mentor.doc.clientID) as { user?: { name?: string } } | undefined;
    await until(() => seen()?.user?.name === 'Asha Mentor');
    mentor.close();
    await until(() => !student.awareness.getStates().has(mentor.doc.clientID));
    student.close();
  });

  test('you cannot show a cursor under someone else’s name', async () => {
    const id = await session();
    const mentor = await open('mentor-1', id);
    const r = await mentor.cursor({ user: { id: 'student-1', name: 'Ravi Student' } });
    assert.equal(r.error, 'bad_awareness');
    mentor.close();
  });
});

describe('when the session ends', () => {
  test('the code freezes and is kept as the final snapshot', async () => {
    const id = await session();
    const mentor = await open('mentor-1', id);
    const student = await open('student-1', id);
    mentor.text.insert(mentor.text.length, 'final answer\n');
    await until(() => student.text.toString().includes('final answer'));
    await call('mentor-1', 'POST', `/${id}/end`);
    await until(() => world.editorStore.snapshots.some((s) => s.sessionId === id && s.kind === 'final'));
    const final = world.editorStore.snapshots.find((s) => s.sessionId === id && s.kind === 'final')!;
    assert.match(final.content, /final answer/);
    assert.equal(final.createdById, null);
    // Edits are refused now and do not reach the other side.
    student.text.insert(0, 'too late ');
    await until(() => student.errors.includes('read_only'));
    assert.doesNotMatch(mentor.text.toString(), /too late/);
    mentor.close();
    student.close();
  });

  test('both can still open it to read the code', async () => {
    const id = await session();
    const mentor = await open('mentor-1', id);
    mentor.text.insert(mentor.text.length, 'kept\n');
    await until(() => world.editor.isOpen(id) && (world.editorStore.docs.get(id)?.content.includes('kept') ?? false));
    await call('mentor-1', 'POST', `/${id}/end`);
    mentor.close();
    const later = await open('student-1', id);
    assert.equal(later.readOnly, true);
    assert.match(later.text.toString(), /kept/);
    later.close();
  });
});

describe('snapshots', () => {
  test('save one while live: it holds the code as the server has it', async () => {
    const id = await session();
    const mentor = await open('mentor-1', id);
    mentor.text.insert(mentor.text.length, 'version one\n');
    await until(() => world.editorStore.docs.get(id)?.content.includes('version one') ?? false);
    const r = await call('student-1', 'POST', `/${id}/snapshots`, { label: '  Before refactor  ' });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.snapshot.label, 'Before refactor');
    assert.equal(r.body.snapshot.kind, 'manual');
    assert.equal(r.body.snapshot.createdById, 'student-1');
    assert.match(r.body.snapshot.content, /version one/);
    const list = await call('mentor-1', 'GET', `/${id}/snapshots`);
    assert.equal(list.status, 200);
    assert.equal(list.body.snapshots[0].label, 'Before refactor');
    mentor.close();
  });

  test('outsiders cannot list or save them', async () => {
    const id = await session();
    assert.equal((await call('student-2', 'GET', `/${id}/snapshots`)).status, 404);
    assert.equal((await call('student-2', 'POST', `/${id}/snapshots`, {})).status, 404);
  });

  test('labels are checked, and saving needs a live session', async () => {
    const id = await session();
    const long = await call('mentor-1', 'POST', `/${id}/snapshots`, { label: 'x'.repeat(61) });
    assert.equal(long.status, 400);
    await call('mentor-1', 'POST', `/${id}/end`);
    const late = await call('mentor-1', 'POST', `/${id}/snapshots`, {});
    assert.equal(late.status, 409);
    assert.equal(late.body.error.code, 'not_live');
  });
});

describe('the whiteboard (step 9N)', () => {
  const shape = (id: string, extra: Record<string, unknown> = {}) => ({ id, type: 'rectangle', version: 1, versionNonce: 1, isDeleted: false, x: 10, y: 20, width: 30, height: 40, index: 'a0', ...extra });
  const board = (who: string, id: string) => call(who, 'GET', `/${id}/board`);

  test('a shape drawn by one person reaches the other, and the board lists what is on it', async () => {
    const id = await session();
    const mentor = await open('mentor-1', id);
    const student = await open('student-1', id);
    mentor.doc.transact(() => {
      const b = mentor.doc.getMap('board');
      b.set('box', shape('box', { index: 'a1' }));
      b.set('first', shape('first', { type: 'ellipse', index: 'a0' }));
      b.set('gone', shape('gone', { isDeleted: true, version: 2 }));
      b.set('pic', shape('pic', { type: 'image' })); // pictures are not allowed
      b.set('liar', shape('other-id')); // the key must be the element's id
    });
    await until(() => student.doc.getMap('board').size === 5);
    assert.equal(mentor.errors.length, 0);
    const r = await board('student-1', id);
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.elements.map((e: { id: string }) => e.id), ['first', 'box']);
    assert.equal((await board('student-2', id)).status, 404);
    mentor.close();
    student.close();
  });

  test('it is saved with the code, survives the document leaving memory, and freezes at the end', async () => {
    const id = await session();
    const mentor = await open('mentor-1', id);
    mentor.doc.getMap('board').set('kept', shape('kept'));
    const savedHas = (key: string) => {
      const saved = world.editorStore.docs.get(id);
      if (!saved) return false;
      const d = new Y.Doc();
      Y.applyUpdate(d, saved.state);
      return d.getMap('board').has(key);
    };
    await until(() => savedHas('kept'), 5000);
    mentor.close();
    await until(() => !world.editor.isOpen(id));
    assert.deepEqual((await board('mentor-1', id)).body.elements.map((e: { id: string }) => e.id), ['kept']); // read from the database
    const back = await open('student-1', id);
    assert.equal(back.doc.getMap('board').size, 1);
    await call('mentor-1', 'POST', `/${id}/end`);
    back.doc.getMap('board').set('late', shape('late'));
    await until(() => back.errors.includes('read_only'));
    back.close();
    assert.deepEqual((await board('student-1', id)).body.elements.map((e: { id: string }) => e.id), ['kept']);
  });

  test('a full board takes no more shapes', async () => {
    const id = await session();
    const mentor = await open('mentor-1', id);
    mentor.doc.transact(() => {
      const b = mentor.doc.getMap('board');
      for (let i = 0; i <= 3000; i += 1) b.set(`s${i}`, { id: `s${i}`, type: 'line', version: 1 });
    });
    await until(() => world.editor.isOpen(id));
    mentor.doc.getMap('board').set('one-more', shape('one-more'));
    await until(() => mentor.errors.includes('too_large'));
    mentor.close();
  });
});
