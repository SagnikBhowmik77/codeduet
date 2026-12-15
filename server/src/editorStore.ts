import type { SupabaseClient } from '@supabase/supabase-js';
import { HttpError } from './errors.ts';
import type { Language } from './sessions.ts';

// Where the shared editor keeps its work: the live document of each session (Yjs state + plain
// text, overwritten as people type) and named snapshots.

export type SnapshotKind = 'manual' | 'final';

export type Snapshot = {
  id: string;
  sessionId: string;
  label: string;
  kind: SnapshotKind;
  language: Language;
  content: string;
  createdById: string | null;
  createdAt: string;
};

export type NewSnapshot = Omit<Snapshot, 'id' | 'createdAt'>;

// The code at one moment of a session, for the replay: recorded each time the editor saves (a few
// seconds apart while people type), skipping saves that changed nothing.
export type CodeFrame = { id: string; at: string; language: Language; content: string };
// A frame without its code, for picking versions (step 9C).
export type FrameInfo = { id: string; at: string; language: Language };

// The most frames one session keeps (about one every 3.6 s over 3 hours); later ones are not recorded.
export const MAX_FRAMES = 3000;

export interface EditorStore {
  loadDoc(sessionId: string): Promise<Uint8Array | null>;
  saveDoc(sessionId: string, state: Uint8Array, content: string): Promise<void>;
  listSnapshots(sessionId: string): Promise<Snapshot[]>;
  countSnapshots(sessionId: string): Promise<number>;
  addSnapshot(input: NewSnapshot): Promise<Snapshot>;
  addFrame(sessionId: string, language: Language, content: string): Promise<void>;
  // Oldest first, at most MAX_FRAMES.
  listFrames(sessionId: string): Promise<CodeFrame[]>;
  countFrames(sessionId: string): Promise<number>;
  // Step 9C: every frame's time (oldest first), and one frame's code.
  listFrameIndex(sessionId: string): Promise<FrameInfo[]>;
  getFrame(sessionId: string, id: string): Promise<CodeFrame | null>;
}

// One file's text (and, before step 9D, the whole code). Stored copies may be longer: see workspace.ts.
export const MAX_CONTENT = 200_000;
export const MAX_STORED = 450_000;

type SnapshotRow = {
  id: string;
  session_id: string;
  label: string;
  kind: SnapshotKind;
  language: Language;
  content: string;
  created_by: string | null;
  created_at: string;
};

const SNAPSHOT_COLUMNS = 'id, session_id, label, kind, language, content, created_by, created_at';

function fromRow(r: SnapshotRow): Snapshot {
  return {
    id: r.id,
    sessionId: r.session_id,
    label: r.label,
    kind: r.kind,
    language: r.language,
    content: r.content,
    createdById: r.created_by,
    createdAt: r.created_at,
  };
}

// PostgREST sends and returns bytea as a hex string: \x0a1b…
const toBytea = (bytes: Uint8Array) => `\\x${Buffer.from(bytes).toString('hex')}`;
const fromBytea = (value: string) => new Uint8Array(Buffer.from(value.startsWith('\\x') ? value.slice(2) : value, 'hex'));

const fail = (what: string) => new HttpError(500, 'db_error', `Could not ${what}`);

export function supabaseEditorStore(db: SupabaseClient): EditorStore {
  return {
    async loadDoc(sessionId) {
      const { data, error } = await db.from('session_docs').select('yjs_state').eq('session_id', sessionId).maybeSingle();
      if (error) throw fail('load the code');
      return data ? fromBytea((data as { yjs_state: string }).yjs_state) : null;
    },
    async saveDoc(sessionId, state, content) {
      const { error } = await db.from('session_docs').upsert(
        {
          session_id: sessionId,
          yjs_state: toBytea(state),
          content: content.slice(0, MAX_STORED),
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'session_id' },
      );
      if (error) throw fail('save the code');
    },
    async listSnapshots(sessionId) {
      const { data, error } = await db
        .from('code_snapshots')
        .select(SNAPSHOT_COLUMNS)
        .eq('session_id', sessionId)
        .order('created_at', { ascending: false })
        .limit(100);
      if (error) throw fail('list snapshots');
      return (data as SnapshotRow[]).map(fromRow);
    },
    async countSnapshots(sessionId) {
      const { count, error } = await db.from('code_snapshots').select('id', { count: 'exact', head: true }).eq('session_id', sessionId);
      if (error) throw fail('count snapshots');
      return count ?? 0;
    },
    async addSnapshot(input) {
      const { data, error } = await db
        .from('code_snapshots')
        .insert({
          session_id: input.sessionId,
          label: input.label,
          kind: input.kind,
          language: input.language,
          content: input.content.slice(0, MAX_STORED),
          created_by: input.createdById,
        })
        .select(SNAPSHOT_COLUMNS)
        .single();
      if (error) throw fail('save the snapshot');
      return fromRow(data as SnapshotRow);
    },
    async addFrame(sessionId, language, content) {
      const { error } = await db.from('code_frames').insert({ session_id: sessionId, language, content: content.slice(0, MAX_STORED) });
      if (error) throw fail('record the code for the replay');
    },
    async listFrames(sessionId) {
      const { data, error } = await db
        .from('code_frames')
        .select('id, language, content, created_at')
        .eq('session_id', sessionId)
        .order('created_at', { ascending: true })
        .order('id', { ascending: true })
        .limit(MAX_FRAMES);
      if (error) throw fail('load the replay');
      return (data as { id: number; language: Language; content: string; created_at: string }[]).map((r) => ({ id: String(r.id), at: r.created_at, language: r.language, content: r.content }));
    },
    async listFrameIndex(sessionId) {
      const { data, error } = await db
        .from('code_frames')
        .select('id, language, created_at')
        .eq('session_id', sessionId)
        .order('created_at', { ascending: true })
        .order('id', { ascending: true })
        .limit(MAX_FRAMES);
      if (error) throw fail('list the versions');
      return (data as { id: number; language: Language; created_at: string }[]).map((r) => ({ id: String(r.id), at: r.created_at, language: r.language }));
    },
    async getFrame(sessionId, id) {
      if (!/^\d{1,18}$/.test(id)) return null;
      const { data, error } = await db.from('code_frames').select('id, language, content, created_at').eq('session_id', sessionId).eq('id', id).maybeSingle();
      if (error) throw fail('load that version');
      const r = data as { id: number; language: Language; content: string; created_at: string } | null;
      return r ? { id: String(r.id), at: r.created_at, language: r.language, content: r.content } : null;
    },
    async countFrames(sessionId) {
      const { count, error } = await db.from('code_frames').select('id', { count: 'exact', head: true }).eq('session_id', sessionId);
      if (error) throw fail('count replay frames');
      return count ?? 0;
    },
  };
}

export function memoryEditorStore() {
  const docs = new Map<string, { state: Uint8Array; content: string }>();
  const snapshots: Snapshot[] = [];
  const frames: (CodeFrame & { sessionId: string })[] = [];
  let frameId = 0;
  let n = 0;
  let tick = 0;
  const store: EditorStore & { docs: typeof docs; snapshots: Snapshot[]; frames: typeof frames; saves: number; now: () => Date } = {
    docs,
    snapshots,
    frames,
    // Tests may set a fake clock for frame times.
    now: () => new Date(),
    saves: 0,
    async loadDoc(sessionId) {
      const d = docs.get(sessionId);
      return d ? d.state.slice() : null;
    },
    async saveDoc(sessionId, state, content) {
      store.saves += 1;
      docs.set(sessionId, { state: state.slice(), content });
    },
    async listSnapshots(sessionId) {
      return snapshots
        .filter((s) => s.sessionId === sessionId)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map((s) => ({ ...s }));
    },
    async countSnapshots(sessionId) {
      return snapshots.filter((s) => s.sessionId === sessionId).length;
    },
    async addSnapshot(input) {
      n += 1;
      tick += 1;
      // Strictly increasing timestamps so "newest first" is stable in tests.
      const s: Snapshot = { ...input, id: `snap-${n}`, createdAt: new Date(Date.UTC(2026, 11, 8, 10, 0, tick)).toISOString() };
      snapshots.push(s);
      return { ...s };
    },
    async addFrame(sessionId, language, content) {
      frameId += 1;
      frames.push({ sessionId, id: String(frameId), at: store.now().toISOString(), language, content });
    },
    async listFrames(sessionId) {
      return frames.filter((f) => f.sessionId === sessionId).slice(0, MAX_FRAMES).map(({ id, at, language, content }) => ({ id, at, language, content }));
    },
    async listFrameIndex(sessionId) {
      return frames.filter((f) => f.sessionId === sessionId).slice(0, MAX_FRAMES).map(({ id, at, language }) => ({ id, at, language }));
    },
    async getFrame(sessionId, id) {
      const f = frames.find((x) => x.sessionId === sessionId && x.id === id);
      return f ? { id: f.id, at: f.at, language: f.language, content: f.content } : null;
    },
    async countFrames(sessionId) {
      return frames.filter((f) => f.sessionId === sessionId).length;
    },
  };
  return store;
}
