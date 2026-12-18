import * as Y from 'yjs';
import { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate, removeAwarenessStates } from 'y-protocols/awareness';
import * as decoding from 'lib0/decoding';
import { HttpError } from './errors.ts';
import { MAX_FRAMES, type CodeFrame, type EditorStore, type Snapshot } from './editorStore.ts';
import type { SessionStatus } from './sessions.ts';
import { LANGUAGE_INFO, LANGUAGES, type Language } from './languages.ts';
import { boardSize, MAX_BOARD_ELEMENTS, readBoard, type BoardElement } from './board.ts';
import { bundleOf, MAX_BUNDLE_CHARS, MAX_FILES, MAX_WORKSPACE_CHARS, unbundle, workspaceSize, writeWorkspace } from './workspace.ts';

// The shared editor. Each session has one Yjs document (a CRDT): the code lives in the Y.Text
// "code" (and, since step 9D, more files beside it: see workspace.ts) and the chosen language in
// the Y.Map "meta". Edits from both people merge without
// conflicts, in any order. The server keeps the document of every open session in memory, is the
// one copy everybody syncs with, and saves it to the database a moment after people stop typing.
//
// Cursors and selections travel as Yjs "awareness" states. Each state must carry the sender's own
// user id ({ user: { id, … } }), so nobody can show a cursor under somebody else's name.

export { LANGUAGES };
export const MAX_UPDATE_BYTES = 256 * 1024;
export const MAX_SNAPSHOTS = 50;

const starter = (l: Language) => {
  const { comment, label, head = '', body = '' } = LANGUAGE_INFO[l];
  return `${head}${comment} Shared editor: you both see every keystroke, live.\n${comment} Write ${label} here.\n\n${body}`;
};
export const STARTER = Object.fromEntries(LANGUAGES.map((l) => [l, starter(l)])) as Record<Language, string>;

export class EditorError extends Error {
  readonly code: string;
  constructor(code: string, message = code) {
    super(message);
    this.code = code;
  }
}

type Entry = {
  sessionId: string;
  doc: Y.Doc;
  awareness: Awareness;
  // Connection id → the Yjs client ids (cursors) that connection owns.
  conns: Map<string, Set<number>>;
  readOnly: boolean;
  language: Language;
  dirty: boolean;
  firstDirtyAt: number;
  saveTimer: ReturnType<typeof setTimeout> | null;
  unloadTimer: ReturnType<typeof setTimeout> | null;
  saving: Promise<void>;
  // The replay's newest recorded frame, and how many this session has (null: not counted yet).
  lastFrame: { content: string; language: Language } | null;
  frameCount: number | null;
};

export type EditorHubDeps = {
  store: EditorStore;
  // Save this long after the last edit…
  saveDelayMs?: number;
  // …but never later than this after the first unsaved edit, even while people keep typing.
  maxSaveWaitMs?: number;
  // Keep a document in memory this long after the last person closes it (page reloads are quick).
  unloadDelayMs?: number;
  onLanguage?: (sessionId: string, language: Language) => void | Promise<void>;
  // A change the server itself made (restoring a version, step 9C), for the realtime layer to send
  // to everyone with the editor open.
  onServerUpdate?: (sessionId: string, update: Uint8Array) => void;
  log?: (message: string) => void;
};

export type AttachResult = {
  update: Uint8Array;
  stateVector: Uint8Array;
  awareness: Uint8Array;
  readOnly: boolean;
  language: Language;
};

const isLanguage = (x: unknown): x is Language => LANGUAGES.includes(x as Language);

// Reads an awareness update without applying it: [count, (clientId, clock, stateJSON)…].
export function readAwarenessUpdate(update: Uint8Array) {
  const decoder = decoding.createDecoder(update);
  const count = decoding.readVarUint(decoder);
  const states: { clientId: number; state: unknown }[] = [];
  for (let i = 0; i < count; i += 1) {
    const clientId = decoding.readVarUint(decoder);
    decoding.readVarUint(decoder); // clock
    states.push({ clientId, state: JSON.parse(decoding.readVarString(decoder)) });
  }
  return states;
}

export function createEditorHub(deps: EditorHubDeps) {
  const saveDelay = deps.saveDelayMs ?? 2000;
  const maxWait = deps.maxSaveWaitMs ?? 10_000;
  const unloadDelay = deps.unloadDelayMs ?? 60_000;
  const log = deps.log ?? ((m: string) => console.error(m));
  const entries = new Map<string, Entry>();
  const loading = new Map<string, Promise<Entry>>();

  const code = (doc: Y.Doc) => doc.getText('code');
  const meta = (doc: Y.Doc) => doc.getMap<unknown>('meta');

  async function load(sessionId: string, language: Language): Promise<Entry> {
    const doc = new Y.Doc();
    const saved = await deps.store.loadDoc(sessionId);
    let fresh = false;
    if (saved) {
      Y.applyUpdate(doc, saved, 'load');
    } else {
      fresh = true;
      doc.transact(() => {
        code(doc).insert(0, STARTER[language]);
        meta(doc).set('language', language);
      }, 'server');
    }
    const awareness = new Awareness(doc);
    awareness.setLocalState(null); // the server has no cursor of its own
    const stored = meta(doc).get('language');
    const entry: Entry = {
      sessionId,
      doc,
      awareness,
      conns: new Map(),
      readOnly: true,
      language: isLanguage(stored) ? stored : language,
      dirty: false,
      firstDirtyAt: 0,
      saveTimer: null,
      unloadTimer: null,
      saving: Promise.resolve(),
      lastFrame: saved ? { content: bundleOf(doc, isLanguage(stored) ? stored : language), language: isLanguage(stored) ? stored : language } : null,
      frameCount: null,
    };
    // Save the starter text right away: if the server restarted before the first save, a browser
    // still holding the old starter would otherwise merge in a second copy of it.
    if (fresh) {
      entry.dirty = true;
      await save(entry);
    }
    return entry;
  }

  async function open(sessionId: string, language: Language) {
    const have = entries.get(sessionId);
    if (have) return have;
    let pending = loading.get(sessionId);
    if (!pending) {
      pending = load(sessionId, language).then((e) => {
        entries.set(sessionId, e);
        return e;
      });
      loading.set(sessionId, pending);
      pending.finally(() => loading.delete(sessionId)).catch(() => {});
    }
    return pending;
  }

  function save(entry: Entry): Promise<void> {
    if (entry.saveTimer) clearTimeout(entry.saveTimer);
    entry.saveTimer = null;
    // Saves run one after another, each writing the newest state, so an older one never lands last.
    entry.saving = entry.saving.then(async () => {
      if (!entry.dirty) return;
      entry.dirty = false;
      entry.firstDirtyAt = 0;
      try {
        const text = bundleOf(entry.doc, entry.language);
        await deps.store.saveDoc(entry.sessionId, Y.encodeStateAsUpdate(entry.doc), text.length <= MAX_BUNDLE_CHARS ? text : '');
      } catch (err) {
        entry.dirty = true;
        log(`editor: saving ${entry.sessionId} failed: ${(err as Error).message}`);
        if (!entry.saveTimer) entry.saveTimer = setTimeout(() => void save(entry), saveDelay * 5);
        return;
      }
      await recordFrame(entry);
    });
    return entry.saving;
  }

  // A frame for the replay, when the code or the language changed since the last one. A failure
  // here only loses a frame; the code itself is already saved.
  async function recordFrame(entry: Entry) {
    const content = bundleOf(entry.doc, entry.language);
    const last = entry.lastFrame;
    if (last && last.content === content && last.language === entry.language) return;
    if (content.length > MAX_BUNDLE_CHARS) return;
    try {
      entry.frameCount ??= await deps.store.countFrames(entry.sessionId);
      if (entry.frameCount >= MAX_FRAMES) return;
      await deps.store.addFrame(entry.sessionId, entry.language, content);
      entry.frameCount += 1;
      entry.lastFrame = { content, language: entry.language };
    } catch (err) {
      log(`editor: replay frame for ${entry.sessionId} failed: ${(err as Error).message}`);
    }
  }

  function markDirty(entry: Entry) {
    entry.dirty = true;
    const now = Date.now();
    if (!entry.firstDirtyAt) entry.firstDirtyAt = now;
    if (entry.saveTimer) clearTimeout(entry.saveTimer);
    const wait = Math.max(0, Math.min(saveDelay, entry.firstDirtyAt + maxWait - now));
    entry.saveTimer = setTimeout(() => void save(entry), wait);
  }

  function joined(sessionId: string, connId: string) {
    const entry = entries.get(sessionId);
    if (!entry || !entry.conns.has(connId)) throw new EditorError('not_joined', 'Open the editor first');
    return entry;
  }

  async function unload(entry: Entry) {
    if (entry.conns.size > 0 || entries.get(entry.sessionId) !== entry) return;
    await save(entry);
    if (entry.conns.size > 0) return; // somebody came back while it was saving
    entries.delete(entry.sessionId);
    entry.awareness.destroy();
    entry.doc.destroy();
  }

  // The code (a bundle when there are several files) and language of a session, from memory if it
  // is open, else from the database.
  async function current(sessionId: string): Promise<{ content: string; language: Language } | null> {
    return readDoc(sessionId, (doc, l) => ({ content: bundleOf(doc, l), language: l }));
  }

  // Reads a session's document: the open one in memory, else a copy loaded from the database.
  async function readDoc<T>(sessionId: string, read: (doc: Y.Doc, language: Language) => T): Promise<T | null> {
    const entry = entries.get(sessionId);
    if (entry) return read(entry.doc, entry.language);
    const saved = await deps.store.loadDoc(sessionId);
    if (!saved) return null;
    const doc = new Y.Doc();
    try {
      Y.applyUpdate(doc, saved);
      const lang = meta(doc).get('language');
      return read(doc, isLanguage(lang) ? lang : 'javascript');
    } finally {
      doc.destroy();
    }
  }

  return {
    // Opens the session's document for one connection. stateVector says what the connection
    // already has (after a reconnect); the reply carries only what it is missing.
    async attach(
      sessionId: string,
      connId: string,
      opts: { status: SessionStatus; language: Language; stateVector?: Uint8Array | null },
    ): Promise<AttachResult> {
      const entry = await open(sessionId, opts.language);
      if (entry.unloadTimer) clearTimeout(entry.unloadTimer);
      entry.unloadTimer = null;
      entry.readOnly = opts.status !== 'live';
      if (!entry.conns.has(connId)) entry.conns.set(connId, new Set());
      let update: Uint8Array;
      try {
        update = opts.stateVector ? Y.encodeStateAsUpdate(entry.doc, opts.stateVector) : Y.encodeStateAsUpdate(entry.doc);
      } catch {
        update = Y.encodeStateAsUpdate(entry.doc);
      }
      return {
        update,
        stateVector: Y.encodeStateVector(entry.doc),
        awareness: encodeAwarenessUpdate(entry.awareness, [...entry.awareness.getStates().keys()]),
        readOnly: entry.readOnly,
        language: entry.language,
      };
    },

    // An edit from one connection. The caller passes it on to the others when this returns.
    applyUpdate(sessionId: string, connId: string, update: Uint8Array) {
      const entry = joined(sessionId, connId);
      if (entry.readOnly) throw new EditorError('read_only', 'The session is not live, so the code cannot change');
      if (update.byteLength > MAX_UPDATE_BYTES) throw new EditorError('too_large', 'That change is too large');
      const size = workspaceSize(entry.doc);
      if (size.chars > MAX_WORKSPACE_CHARS) throw new EditorError('too_large', 'The files are too large');
      // The browser stops at MAX_FILES; this only stops a client that does not.
      if (size.files > MAX_FILES * 2) throw new EditorError('too_large', 'Too many files');
      // The whiteboard (step 9N): the browser clears deleted shapes out before this; same idea.
      if (boardSize(entry.doc) > MAX_BOARD_ELEMENTS) throw new EditorError('too_large', 'The whiteboard is full');
      try {
        Y.applyUpdate(entry.doc, update, connId);
      } catch {
        throw new EditorError('bad_update', 'That change could not be read');
      }
      markDirty(entry);
      const lang = meta(entry.doc).get('language');
      if (isLanguage(lang) && lang !== entry.language) {
        entry.language = lang;
        Promise.resolve(deps.onLanguage?.(sessionId, lang)).catch((err) => log(`editor: language change failed: ${(err as Error).message}`));
      }
    },

    // A cursor / selection change. Every state in it must belong to this connection's user.
    applyAwareness(sessionId: string, connId: string, userId: string, update: Uint8Array) {
      const entry = joined(sessionId, connId);
      if (update.byteLength > 16 * 1024) throw new EditorError('too_large', 'Cursor update too large');
      let states;
      try {
        states = readAwarenessUpdate(update);
      } catch {
        throw new EditorError('bad_awareness', 'Cursor update could not be read');
      }
      const mine = entry.conns.get(connId)!;
      for (const { clientId, state } of states) {
        for (const [other, ids] of entry.conns) {
          if (other !== connId && ids.has(clientId)) throw new EditorError('bad_awareness', 'Not your cursor');
        }
        const owner = (state as { user?: { id?: unknown } } | null)?.user?.id;
        if (state !== null && owner !== userId) throw new EditorError('bad_awareness', 'Not your cursor');
      }
      applyAwarenessUpdate(entry.awareness, update, connId);
      for (const { clientId, state } of states) {
        if (state === null) mine.delete(clientId);
        else mine.add(clientId);
      }
    },

    // A connection closed the editor (or went away). Returns an awareness update that removes its
    // cursors, for the caller to send to everyone else, or null.
    detach(sessionId: string, connId: string): Uint8Array | null {
      const entry = entries.get(sessionId);
      const ids = entry?.conns.get(connId);
      if (!entry || !ids) return null;
      entry.conns.delete(connId);
      let removal: Uint8Array | null = null;
      if (ids.size > 0) {
        removeAwarenessStates(entry.awareness, [...ids], 'detach');
        removal = encodeAwarenessUpdate(entry.awareness, [...ids]);
      }
      if (entry.conns.size === 0) {
        void save(entry);
        if (entry.unloadTimer) clearTimeout(entry.unloadTimer);
        entry.unloadTimer = setTimeout(() => void unload(entry), unloadDelay);
      }
      return removal;
    },

    // The session went live, ended or was cancelled: only a live session can be edited.
    setStatus(sessionId: string, status: SessionStatus) {
      const entry = entries.get(sessionId);
      if (entry) entry.readOnly = status !== 'live';
    },

    // Freezes the code and keeps it as the session's final snapshot.
    async sessionEnded(sessionId: string) {
      const entry = entries.get(sessionId);
      if (entry) {
        entry.readOnly = true;
        await save(entry);
      }
      const now = await current(sessionId);
      if (!now) return null; // the editor was never opened
      if (now.content.length > MAX_BUNDLE_CHARS) return null; // too large to keep twice; the document has it
      return deps.store.addSnapshot({
        sessionId,
        label: 'End of session',
        kind: 'final',
        language: now.language,
        content: now.content,
        createdById: null,
      });
    },

    current,

    // What is on the whiteboard (step 9N), for the replay and the export. Empty if it was never used.
    async board(sessionId: string): Promise<BoardElement[]> {
      return (await readDoc(sessionId, (doc) => readBoard(doc))) ?? [];
    },

    // The code over time, for the replay (oldest first).
    frames(sessionId: string): Promise<CodeFrame[]> {
      return deps.store.listFrames(sessionId);
    },

    // Writes a template's starter code as the session's first document (step 9B). Does nothing if
    // the session already has a document or is open in the editor.
    async seed(sessionId: string, language: Language, text: string) {
      if (entries.has(sessionId) || loading.has(sessionId) || (await deps.store.loadDoc(sessionId))) return;
      const doc = new Y.Doc();
      doc.transact(() => {
        code(doc).insert(0, text);
        meta(doc).set('language', language);
      }, 'server');
      await deps.store.saveDoc(sessionId, Y.encodeStateAsUpdate(doc), text);
    },

    // Every recorded version's time, and one version's code (step 9C: diff and restore).
    frameIndex: (sessionId: string) => deps.store.listFrameIndex(sessionId),
    frame: (sessionId: string, id: string) => deps.store.getFrame(sessionId, id),

    // Puts older code back (step 9C; all its files since 9D). Only the changed middle of each text
    // is replaced, so cursors above and below it stay where they were. The change reaches the browsers like any edit, and
    // the replay records it as a new frame, so a restore can itself be undone by restoring again.
    async restore(sessionId: string, content: string, language: Language) {
      if (content.length > MAX_BUNDLE_CHARS) throw new EditorError('too_large', 'That version is too large');
      const target = unbundle(content, language);
      if (target.files.reduce((n, f) => n + f.content.length, 0) > MAX_WORKSPACE_CHARS) throw new EditorError('too_large', 'That version is too large');
      const entry = await open(sessionId, language);
      const updates: Uint8Array[] = [];
      const onUpdate = (u: Uint8Array, origin: unknown) => {
        if (origin === 'restore') updates.push(u);
      };
      entry.doc.on('update', onUpdate);
      try {
        entry.doc.transact(() => {
          writeWorkspace(entry.doc, target);
          if (meta(entry.doc).get('language') !== language) meta(entry.doc).set('language', language);
        }, 'restore');
      } finally {
        entry.doc.off('update', onUpdate);
      }
      if (updates.length === 0) return { changed: false };
      if (entry.language !== language) {
        entry.language = language;
        Promise.resolve(deps.onLanguage?.(sessionId, language)).catch((err) => log(`editor: language change failed: ${(err as Error).message}`));
      }
      deps.onServerUpdate?.(sessionId, Y.mergeUpdates(updates));
      markDirty(entry);
      // Nobody has the editor open: let it unload again after saving.
      if (entry.conns.size === 0) {
        if (entry.unloadTimer) clearTimeout(entry.unloadTimer);
        entry.unloadTimer = setTimeout(() => void unload(entry), unloadDelay);
      }
      return { changed: true };
    },

    listSnapshots(sessionId: string): Promise<Snapshot[]> {
      return deps.store.listSnapshots(sessionId);
    },

    // Keeps the code as it is right now under a name. The server's copy is used, not the browser's.
    async saveSnapshot(sessionId: string, userId: string, label: string, fallbackLanguage: Language) {
      if ((await deps.store.countSnapshots(sessionId)) >= MAX_SNAPSHOTS) {
        throw new HttpError(409, 'too_many_snapshots', `A session can keep up to ${MAX_SNAPSHOTS} snapshots`);
      }
      const now = (await current(sessionId)) ?? { content: '', language: fallbackLanguage };
      if (now.content.length > MAX_BUNDLE_CHARS) throw new HttpError(413, 'too_large', 'The files are too large to keep as a snapshot');
      return deps.store.addSnapshot({
        sessionId,
        label,
        kind: 'manual',
        language: now.language,
        content: now.content,
        createdById: userId,
      });
    },

    // For tests and shutdown.
    isOpen: (sessionId: string) => entries.has(sessionId),
    async flushAll() {
      await Promise.all([...entries.values()].map((e) => save(e)));
    },
    async close() {
      for (const e of entries.values()) {
        if (e.unloadTimer) clearTimeout(e.unloadTimer);
      }
      await Promise.all([...entries.values()].map((e) => save(e)));
      for (const e of entries.values()) {
        if (e.saveTimer) clearTimeout(e.saveTimer);
        e.awareness.destroy();
        e.doc.destroy();
      }
      entries.clear();
    },
  };
}

export type EditorHub = ReturnType<typeof createEditorHub>;
