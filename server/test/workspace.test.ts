import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as Y from 'yjs';
import { createEditorHub } from '../src/editor.ts';
import { memoryEditorStore } from '../src/editorStore.ts';
import { encodeFrames, decodeFrames } from '../src/replay.ts';
import { bundle, bundleOf, describe as describeBundle, filesMap, MAIN, readWorkspace, textFor, unbundle, validName, writeWorkspace } from '../src/workspace.ts';

// A browser's document with these extra files beside the first one.
function docWith(main: string, extra: { id: string; name: string; content: string }[], entry?: string) {
  const doc = new Y.Doc();
  doc.transact(() => {
    textFor(doc, MAIN).insert(0, main);
    if (extra.length) filesMap(doc).set(MAIN, { name: 'main.py' });
    for (const f of extra) {
      filesMap(doc).set(f.id, { name: f.name });
      textFor(doc, f.id).insert(0, f.content);
    }
    if (entry) doc.getMap('meta').set('entry', entry);
  });
  return doc;
}

describe('workspace files', () => {
  test('a document without a file list is the one file it always was', () => {
    const doc = docWith('print(1)\n', []);
    assert.equal(bundleOf(doc, 'python'), 'print(1)\n', 'stored as plain text, exactly as before 9D');
    assert.deepEqual(readWorkspace(doc, 'python').files, [{ id: MAIN, name: 'main.py', content: 'print(1)\n' }]);
    assert.deepEqual(readWorkspace(doc, 'javascript').files[0].name, 'main.js', 'its name follows the language');
    const back = unbundle('print(1)\n', 'python');
    assert.equal(back.single, true);
    assert.equal(back.files[0].content, 'print(1)\n');
  });

  test('several files make a bundle that comes back the same, sorted by name, with the entry file', () => {
    const doc = docWith('from util import add\nprint(add(1, 2))\n', [{ id: 'u1', name: 'util.py', content: 'def add(a, b):\n    return a + b\n' }], 'u1');
    const s = bundleOf(doc, 'python');
    const ws = unbundle(s, 'python');
    assert.equal(ws.single, false);
    assert.equal(ws.entry, 'u1');
    assert.deepEqual(ws.files.map((f) => f.name), ['main.py', 'util.py']);
    assert.match(describeBundle(s, 'python'), /--- util\.py \(entry file\) ---\ndef add/);
  });

  test('bad names and repeated names are left out; paths are allowed', () => {
    assert.ok(validName('utils/math.py'));
    for (const bad of ['../x.py', 'a//b', '/abs.py', 'a b.py', '.hidden', 'a/./b', 'x'.repeat(41)]) assert.ok(!validName(bad), bad);
    const doc = docWith('x', [
      { id: 'a1', name: 'utils/math.py', content: '' },
      { id: 'a2', name: '../evil', content: '' },
      { id: 'a3', name: 'utils/math.py', content: '' },
    ]);
    assert.deepEqual(readWorkspace(doc, 'python').files.map((f) => f.name), ['main.py', 'utils/math.py']);
  });

  test('a broken bundle reads as plain text rather than failing', () => {
    const ws = unbundle('\u0001{not json', 'javascript');
    assert.equal(ws.single, true);
    assert.equal(ws.files[0].content, '\u0001{not json');
  });

  test('the replay deltas carry bundles like any text', () => {
    const a = bundle({ entry: MAIN, files: [{ id: MAIN, name: 'main.py', content: 'x = 1\n' }, { id: 'b', name: 'b.py', content: 'y = 2\n' }] });
    const b = bundle({ entry: MAIN, files: [{ id: MAIN, name: 'main.py', content: 'x = 1\n' }, { id: 'b', name: 'b.py', content: 'y = 3\n' }] });
    const frames = [
      { at: '2026-12-09T10:00:00Z', language: 'python' as const, content: 'x = 1\n' },
      { at: '2026-12-09T10:00:05Z', language: 'python' as const, content: a },
      { at: '2026-12-09T10:00:09Z', language: 'python' as const, content: b },
    ];
    const deltas = encodeFrames(frames);
    assert.ok(deltas[2].t.length < 5, 'one changed character, not the whole bundle');
    assert.deepEqual(decodeFrames(deltas).map((f) => f.content), frames.map((f) => f.content));
  });

  test('writing a version back adds, renames, empties and removes files, and can go back to one file', () => {
    const doc = docWith('old main', [{ id: 'k1', name: 'keep.py', content: 'keep' }, { id: 'g1', name: 'gone.py', content: 'gone' }]);
    doc.transact(() =>
      writeWorkspace(doc, {
        single: false,
        entry: 'n1',
        files: [
          { id: MAIN, name: 'main.py', content: 'new main' },
          { id: 'k1', name: 'kept.py', content: 'keep' },
          { id: 'n1', name: 'new.py', content: 'fresh' },
        ],
      }),
    );
    const ws = readWorkspace(doc, 'python');
    assert.deepEqual(ws.files.map((f) => [f.name, f.content]), [['kept.py', 'keep'], ['main.py', 'new main'], ['new.py', 'fresh']]);
    assert.equal(ws.entry, 'n1');
    assert.equal(textFor(doc, 'g1').toString(), '', 'a removed file is emptied as well');

    doc.transact(() => writeWorkspace(doc, unbundle('just one\n', 'python')));
    assert.equal(bundleOf(doc, 'python'), 'just one\n', 'back to the plain one-file form');
    assert.equal(filesMap(doc).size, 0);
  });
});

describe('the editor hub with several files', () => {
  async function open() {
    const store = memoryEditorStore();
    const updates: Uint8Array[] = [];
    const hub = createEditorHub({ store, saveDelayMs: 5, maxSaveWaitMs: 20, unloadDelayMs: 60_000, onServerUpdate: (_id, u) => updates.push(u), log: () => {} });
    const sessionId = 'sess-ws';
    const first = await hub.attach(sessionId, 'conn-1', { status: 'live', language: 'python' });
    const doc = new Y.Doc();
    Y.applyUpdate(doc, first.update);
    // Every local edit goes to the server, as the browser does.
    doc.on('update', (u: Uint8Array, origin: unknown) => {
      if (origin !== 'server') hub.applyUpdate(sessionId, 'conn-1', u);
    });
    return { store, hub, sessionId, doc, updates };
  }

  test('saves, frames and snapshots keep every file', async () => {
    const { store, hub, sessionId, doc } = await open();
    doc.transact(() => {
      filesMap(doc).set(MAIN, { name: 'main.py' });
      filesMap(doc).set('u1', { name: 'util.py' });
      textFor(doc, 'u1').insert(0, 'def f():\n    return 1\n');
    });
    await hub.flushAll();
    const saved = store.docs.get(sessionId)!.content;
    assert.equal(unbundle(saved, 'python').files.length, 2);
    const frames = await hub.frames(sessionId);
    assert.ok(unbundle(frames.at(-1)!.content, 'python').files.some((f) => f.name === 'util.py'));
    const snap = await hub.saveSnapshot(sessionId, 'mentor-1', 'two files', 'python');
    assert.equal(unbundle(snap.content, 'python').files.length, 2);
    await hub.close();
  });

  test('all files together are limited, not one file', async () => {
    const { hub, sessionId, doc } = await open();
    doc.transact(() => {
      filesMap(doc).set(MAIN, { name: 'main.py' });
      filesMap(doc).set('big', { name: 'big.py' });
      textFor(doc, 'big').insert(0, 'x'.repeat(200_001));
    });
    assert.throws(() => doc.transact(() => textFor(doc, MAIN).insert(0, 'more')), /too large/);
    await hub.close();
  });

  test('restoring a one-file version removes the files added since, and everyone is sent the change', async () => {
    const { hub, sessionId, doc, updates } = await open();
    const before = (await hub.current(sessionId))!.content;
    doc.transact(() => {
      filesMap(doc).set(MAIN, { name: 'main.py' });
      filesMap(doc).set('u1', { name: 'util.py' });
      textFor(doc, 'u1').insert(0, 'y = 2\n');
    });
    const r = await hub.restore(sessionId, before, 'python');
    assert.deepEqual(r, { changed: true });
    assert.equal((await hub.current(sessionId))!.content, before);
    // The browser gets the restore as an update and ends up with one file too.
    for (const u of updates) Y.applyUpdate(doc, u, 'server');
    assert.equal(readWorkspace(doc, 'python').files.length, 1);
    assert.equal(textFor(doc, 'u1').toString(), '');
    await hub.close();
  });
});
