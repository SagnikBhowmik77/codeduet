'use client';

import { useEffect, useState } from 'react';
import type { Socket } from 'socket.io-client';
import * as Y from 'yjs';
import { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate, removeAwarenessStates } from 'y-protocols/awareness';
import type { Language, Role } from './api';
import { isLanguage } from './languages';
import { getSocket } from './socket';
import { defaultName, entryOf, listFiles, MAIN, newFileId, readWorkspace, textFor, unbundle, writeWorkspace, type FileInfo } from './workspace';

// The browser half of the shared editor. It keeps a local copy of the session's Yjs document,
// syncs it with the server over the shared socket, and rejoins (sending only what is missing,
// both ways) after any reconnect. See server/src/realtime.ts for the protocol.

export type CollabUser = { id: string; name: string; role: Role };
// What each person shares about themselves: who they are and where their cursor is.
export type CursorState = {
  user: CollabUser;
  cursor?: { anchor: unknown; head: unknown } | null;
  // The file open in their editor (step 9D).
  file?: string;
};

export type CollabStatus =
  | { kind: 'connecting' }
  | { kind: 'synced'; readOnly: boolean }
  // The connection dropped while editing: typing still works and is sent on reconnect.
  | { kind: 'offline' }
  | { kind: 'error'; code: string };

type Reply = { ok?: true; error?: string; retryAfterMs?: number; update?: ArrayBuffer; stateVector?: ArrayBuffer; awareness?: ArrayBuffer; readOnly?: boolean };

const REMOTE = 'remote';
const bytes = (x: ArrayBuffer | Uint8Array) => (x instanceof Uint8Array ? x : new Uint8Array(x));

export class Collab {
  readonly doc = new Y.Doc();
  readonly awareness = new Awareness(this.doc);
  readonly text = this.doc.getText('code');
  readonly meta = this.doc.getMap<unknown>('meta');
  // The workspace's file list (step 9D; see lib/workspace.ts).
  readonly files = this.doc.getMap<unknown>('files');
  // The shared whiteboard (step 9N; see components/Whiteboard.tsx): element id → Excalidraw element.
  readonly board = this.doc.getMap<unknown>('board');
  private refusedListeners = new Set<(code: string) => void>();
  status: CollabStatus = { kind: 'connecting' };
  private listeners = new Set<() => void>();
  private destroyed = false;
  private socket: Socket;
  readonly sessionId: string;
  readonly user: CollabUser;

  constructor(socket: Socket, sessionId: string, user: CollabUser) {
    this.socket = socket;
    this.sessionId = sessionId;
    this.user = user;
    this.awareness.setLocalState({ user } satisfies CursorState);
    socket.on('connect', this.join);
    socket.on('disconnect', this.onDisconnect);
    socket.on('editor:update', this.onRemoteUpdate);
    socket.on('editor:awareness', this.onRemoteAwareness);
    this.doc.on('update', this.onLocalUpdate);
    this.awareness.on('update', this.onLocalAwareness);
    if (socket.connected) this.join();
  }

  subscribe(fn: () => void) {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  private setStatus(status: CollabStatus) {
    this.status = status;
    this.listeners.forEach((fn) => fn());
  }

  get language(): Language {
    const l = this.meta.get('language');
    return isLanguage(l) ? l : 'javascript';
  }

  setLanguage(language: Language) {
    this.meta.set('language', language);
  }

  // Replaces every file with a stored version (a snapshot, plain text or a bundle), as one change
  // both people see.
  replaceAll(content: string, language?: Language) {
    this.doc.transact(() => {
      writeWorkspace(this.doc, unbundle(content, language ?? this.language));
      if (language) this.meta.set('language', language);
    });
  }

  // ── Files (step 9D) ──
  fileList(): FileInfo[] {
    return listFiles(this.doc, this.language);
  }
  fileText(id: string) {
    return textFor(this.doc, id);
  }
  get entry() {
    return entryOf(this.doc, this.fileList());
  }
  workspace() {
    return readWorkspace(this.doc, this.language);
  }
  // The first file's name follows the language until there is a second file; then it is written down.
  private writeDownFirst() {
    if (this.files.size === 0) this.files.set(MAIN, { name: defaultName(this.language) });
  }
  addFile(name: string, content = '') {
    const id = newFileId();
    this.doc.transact(() => {
      this.writeDownFirst();
      this.files.set(id, { name });
      if (content) textFor(this.doc, id).insert(0, content);
    });
    return id;
  }
  renameFile(id: string, name: string) {
    this.doc.transact(() => {
      this.writeDownFirst();
      this.files.set(id, { name });
    });
  }
  // The first file cannot be deleted (it is the one older sessions had); it can be emptied.
  removeFile(id: string) {
    if (id === MAIN) return;
    this.doc.transact(() => {
      const t = textFor(this.doc, id);
      if (t.length) t.delete(0, t.length);
      this.files.delete(id);
      if (this.meta.get('entry') === id) this.meta.delete('entry');
    });
  }
  setEntry(id: string) {
    this.doc.transact(() => {
      this.writeDownFirst();
      this.meta.set('entry', id);
    });
  }

  private join = () => {
    if (this.destroyed) return;
    // Offline edits stay editable while the rejoin is on its way.
    if (this.status.kind !== 'offline') this.setStatus({ kind: 'connecting' });
    this.socket.emit('editor:join', { sessionId: this.sessionId, stateVector: Y.encodeStateVector(this.doc) }, (reply: Reply) => {
      // 'superseded': a newer join from this tab is already on its way.
      if (this.destroyed || reply.error === 'superseded') return;
      if (reply.error) return this.setStatus({ kind: 'error', code: reply.error });
      Y.applyUpdate(this.doc, bytes(reply.update!), REMOTE);
      applyAwarenessUpdate(this.awareness, bytes(reply.awareness!), REMOTE);
      this.setStatus({ kind: 'synced', readOnly: Boolean(reply.readOnly) });
      // Anything typed while disconnected goes up now; then our cursor.
      const missing = Y.encodeStateAsUpdate(this.doc, bytes(reply.stateVector!));
      if (!reply.readOnly && missing.byteLength > 2) this.send('editor:update', missing);
      this.send('editor:awareness', encodeAwarenessUpdate(this.awareness, [this.doc.clientID]));
    });
  };

  private send(event: 'editor:update' | 'editor:awareness', update: Uint8Array) {
    this.socket.emit(event, { sessionId: this.sessionId, update }, (reply: Reply) => {
      if (this.destroyed || !reply.error) return;
      if (reply.error === 'not_joined') this.join(); // the server restarted or dropped us
      else if (reply.error === 'rate_limited') this.resyncLater(reply.retryAfterMs);
      else if (reply.error === 'read_only' || reply.error === 'locked') this.setStatus({ kind: 'synced', readOnly: true });
      else for (const cb of this.refusedListeners) cb(reply.error); // too_large and the like
    });
  }

  // Hears about changes the server would not take (a full whiteboard, too much code).
  onRefused(cb: (code: string) => void) {
    this.refusedListeners.add(cb);
    return () => void this.refusedListeners.delete(cb);
  }

  // Step 9K: the server dropped an update for going too fast. Join again once there is room: the
  // join sends everything the server is missing, so nothing typed is lost.
  private resyncTimer: ReturnType<typeof setTimeout> | null = null;
  private resyncLater(ms = 1000) {
    if (this.resyncTimer || this.destroyed) return;
    this.resyncTimer = setTimeout(() => {
      this.resyncTimer = null;
      this.rejoin();
    }, Math.min(Math.max(ms, 250), 10_000));
  }

  // Joins again (the mentor changed who may type): the server answers with whether we may edit,
  // and anything typed meanwhile is sent if we may.
  rejoin() {
    if (this.socket.connected) this.join();
  }

  private onLocalUpdate = (update: Uint8Array, origin: unknown) => {
    if (this.destroyed || origin === REMOTE || this.status.kind !== 'synced' || this.status.readOnly) return;
    this.send('editor:update', update);
  };

  private onLocalAwareness = ({ added, updated, removed }: { added: number[]; updated: number[]; removed: number[] }, origin: unknown) => {
    if (this.destroyed || origin === REMOTE || this.status.kind !== 'synced') return;
    const mine = [...added, ...updated, ...removed].includes(this.doc.clientID);
    if (mine) this.send('editor:awareness', encodeAwarenessUpdate(this.awareness, [this.doc.clientID]));
  };

  private onDisconnect = () => {
    if (this.destroyed) return;
    // The other person's cursor is out of date until we are back.
    const others = [...this.awareness.getStates().keys()].filter((id) => id !== this.doc.clientID);
    if (others.length) removeAwarenessStates(this.awareness, others, REMOTE);
    if (this.status.kind === 'synced' && !this.status.readOnly) this.setStatus({ kind: 'offline' });
    else if (this.status.kind !== 'error') this.setStatus({ kind: 'connecting' });
  };

  private onRemoteUpdate = (m: { sessionId: string; update: ArrayBuffer }) => {
    if (m.sessionId === this.sessionId) Y.applyUpdate(this.doc, bytes(m.update), REMOTE);
  };

  private onRemoteAwareness = (m: { sessionId: string; update: ArrayBuffer }) => {
    if (m.sessionId === this.sessionId) applyAwarenessUpdate(this.awareness, bytes(m.update), REMOTE);
  };

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    if (this.resyncTimer) clearTimeout(this.resyncTimer);
    this.socket.off('connect', this.join);
    this.socket.off('disconnect', this.onDisconnect);
    this.socket.off('editor:update', this.onRemoteUpdate);
    this.socket.off('editor:awareness', this.onRemoteAwareness);
    this.socket.emit('editor:leave', { sessionId: this.sessionId });
    removeAwarenessStates(this.awareness, [this.doc.clientID], 'destroy');
    this.awareness.destroy();
    this.doc.destroy();
    this.listeners.clear();
  }
}

// One Collab for as long as the component shows this session's editor.
export function useCollab(sessionId: string, user: CollabUser) {
  const [collab, setCollab] = useState<Collab | null>(null);
  const [status, setStatus] = useState<CollabStatus>({ kind: 'connecting' });
  const { id, name, role } = user;

  useEffect(() => {
    const c = new Collab(getSocket(), sessionId, { id, name, role });
    setCollab(c);
    setStatus(c.status);
    const off = c.subscribe(() => setStatus(c.status));
    return () => {
      off();
      c.destroy();
    };
  }, [sessionId, id, name, role]);

  return { collab, status };
}
