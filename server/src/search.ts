import type { SupabaseClient } from '@supabase/supabase-js';
import { HttpError } from './errors.ts';
import type { TranscriptLine } from './assist.ts';
import type { Message } from './messages.ts';
import type { Profile, ProfileStore } from './profiles.ts';
import type { RecapContent } from './recap.ts';
import type { Session, SessionStore } from './sessions.ts';

// Search past sessions by meaning (step 9O): "when did we cover two pointers?".
//
// When a session ends (and again when its recap is written), it is cut into pieces: the recap, the
// live captions and the chat, in windows of a few minutes. Each piece gets an embedding from Gemini
// (gemini-embedding-2, 768 numbers, free tier) and goes into session_chunks with the moment it
// starts, so a result can open the replay right there. A search embeds the question the same way
// and asks Postgres (pgvector) for the nearest pieces from sessions this person was in. Sessions
// that ended before this existed are indexed a few at a time as their people search.

export const EMBED_DIMENSIONS = 768;
export const WINDOW_MS = 3 * 60_000; // one piece of captions or chat covers at most this long…
export const MAX_PIECE = 1500; // …and this many characters
export const MAX_CHUNKS = 200; // per session
export const BACKFILL_PER_SEARCH = 3;
export const MAX_RESULTS = 20;
export const PER_SESSION = 3; // results from one session at most
const RETRY_AFTER_ERROR_MS = 10 * 60_000;

export type ChunkKind = 'recap' | 'transcript' | 'chat';
export type Chunk = { kind: ChunkKind; atMs: number; content: string };
export type StoredChunk = Chunk & { embedding: number[] };
export type IndexState = { sessionId: string; model: string; chunks: number; hasRecap: boolean; indexedAt: string; error: string | null };
export type Hit = { chunkId: string; sessionId: string; kind: ChunkKind; atMs: number; content: string; similarity: number };

export type SearchResult = {
  sessionId: string;
  title: string;
  endedAt: string | null;
  withName: string; // the other person
  kind: ChunkKind;
  atMs: number;
  snippet: string;
  score: number; // cosine similarity, 0–1
};

export type TaskType = 'RETRIEVAL_DOCUMENT' | 'RETRIEVAL_QUERY';
export interface Embedder {
  readonly model: string;
  embed(texts: string[], task: TaskType): Promise<number[][]>;
}

export interface SearchStore {
  states(sessionIds: string[]): Promise<Map<string, IndexState>>;
  // Swaps the session's pieces for these, and records it as indexed.
  replace(sessionId: string, model: string, chunks: StoredChunk[], hasRecap: boolean): Promise<void>;
  markError(sessionId: string, model: string, error: string): Promise<void>;
  search(userId: string, query: number[], model: string, limit: number): Promise<Hit[]>;
}

// ── Cutting a session into pieces ──

const clean = (s: string) => s.replace(/\s+/g, ' ').trim();

// Lines with their time (ms from the start) into windows of at most WINDOW_MS and MAX_PIECE characters.
export function windows(lines: { atMs: number; text: string }[]): { atMs: number; content: string }[] {
  const out: { atMs: number; content: string }[] = [];
  let cur: { atMs: number; content: string } | null = null;
  for (const l of lines) {
    const text = clean(l.text).slice(0, MAX_PIECE);
    if (!text) continue;
    if (!cur || l.atMs - cur.atMs > WINDOW_MS || cur.content.length + text.length + 1 > MAX_PIECE) {
      cur = { atMs: Math.max(0, l.atMs), content: text };
      out.push(cur);
    } else cur.content += `\n${text}`;
  }
  return out;
}

export function recapText(r: RecapContent): string {
  const list = (label: string, xs: string[]) => (xs.length ? `${label}: ${xs.join('; ')}` : '');
  return [r.summary, list('Topics', r.topics), list('Done', r.accomplished), list('Hard parts', r.struggles), list('Next', r.nextSteps), list('Code feedback', r.codeFeedback)]
    .map(clean)
    .filter(Boolean)
    .join('\n');
}

export function buildChunks(input: { startedAt: string | null; recap: RecapContent | null; transcript: TranscriptLine[]; messages: Message[]; nameOf: (id: string | null) => string }): Chunk[] {
  const start = input.startedAt ? Date.parse(input.startedAt) : 0;
  const at = (iso: string) => Math.max(0, Date.parse(iso) - start);
  const chunks: Chunk[] = [];
  if (input.recap) {
    const text = recapText(input.recap);
    for (let i = 0; i < text.length; i += 3000) chunks.push({ kind: 'recap', atMs: 0, content: text.slice(i, i + 3000) });
  }
  for (const w of windows(input.transcript.map((l) => ({ atMs: at(l.at), text: `${input.nameOf(l.speakerId)}: ${l.text}` })))) chunks.push({ kind: 'transcript', ...w });
  const said = input.messages.filter((m) => m.kind !== 'system' && m.body.trim());
  for (const w of windows(said.map((m) => ({ atMs: at(m.createdAt), text: `${input.nameOf(m.senderId)}: ${m.kind === 'code' ? `[code] ${m.body}` : m.body}` })))) chunks.push({ kind: 'chat', ...w });
  return chunks.slice(0, MAX_CHUNKS);
}

const KIND_LABEL: Record<ChunkKind, string> = { recap: 'Session recap', transcript: 'What was said', chat: 'Chat' };
// What is embedded: the piece with the session's title, so a title word helps find it.
export const embedText = (title: string, c: Chunk) => `${title}\n${KIND_LABEL[c.kind]}:\n${c.content}`.slice(0, 6000);

// ── The service ──

export type SearchDeps = {
  store: SearchStore;
  embedder: Embedder | null;
  sessions: Pick<SessionStore, 'get' | 'listFor'>;
  profiles: Pick<ProfileStore, 'get'>;
  recap: (sessionId: string) => Promise<RecapContent | null>;
  transcript: (sessionId: string) => Promise<TranscriptLine[]>;
  messages: (sessionId: string) => Promise<Message[]>;
  // Wait this long after a session ends before indexing it (the last captions are still arriving).
  delayMs?: number;
  now?: () => number;
  log?: (message: string) => void;
};

export function createSearch(deps: SearchDeps) {
  const delay = deps.delayMs ?? 8000;
  const now = deps.now ?? (() => Date.now());
  const log = deps.log ?? ((m: string) => console.error(m));
  const running = new Map<string, Promise<number>>();
  const timers = new Map<string, ReturnType<typeof setTimeout>>();

  async function names(ids: (string | null)[]) {
    const map = new Map<string, string>();
    for (const id of new Set(ids.filter((x): x is string => Boolean(x)))) {
      const p: Profile | null = await deps.profiles.get(id).catch(() => null);
      map.set(id, p?.fullName || 'Someone');
    }
    return map;
  }

  async function index(sessionId: string): Promise<number> {
    const embedder = deps.embedder;
    if (!embedder) return 0;
    const s = await deps.sessions.get(sessionId);
    if (!s || s.status !== 'ended') return 0;
    try {
      const [recap, transcript, messages] = await Promise.all([deps.recap(s.id), deps.transcript(s.id), deps.messages(s.id)]);
      const who = await names([s.mentorId, s.studentId, ...transcript.map((l) => l.speakerId), ...messages.map((m) => m.senderId)]);
      const chunks = buildChunks({ startedAt: s.startedAt, recap, transcript, messages, nameOf: (id) => (id ? (who.get(id) ?? 'Someone') : 'CodeDuet') });
      const stored: StoredChunk[] = [];
      for (let i = 0; i < chunks.length; i += 50) {
        const part = chunks.slice(i, i + 50);
        const vectors = await embedder.embed(
          part.map((c) => embedText(s.title, c)),
          'RETRIEVAL_DOCUMENT',
        );
        if (vectors.length !== part.length || vectors.some((v) => v.length !== EMBED_DIMENSIONS)) throw new Error('the embeddings came back in the wrong shape');
        part.forEach((c, j) => stored.push({ ...c, embedding: vectors[j] }));
      }
      await deps.store.replace(s.id, embedder.model, stored, Boolean(recap));
      return stored.length;
    } catch (err) {
      const message = (err as Error).message.slice(0, 500);
      log(`search: indexing ${sessionId} failed: ${message}`);
      await deps.store.markError(s.id, embedder.model, message).catch(() => {});
      throw err;
    }
  }

  // One indexing of a session at a time; a second request waits for the first.
  function indexSession(sessionId: string): Promise<number> {
    const have = running.get(sessionId);
    if (have) return have;
    const p = index(sessionId).finally(() => running.delete(sessionId));
    running.set(sessionId, p);
    return p;
  }

  function later(sessionId: string) {
    if (!deps.embedder) return;
    const t = timers.get(sessionId);
    if (t) clearTimeout(t);
    timers.set(
      sessionId,
      setTimeout(() => {
        timers.delete(sessionId);
        indexSession(sessionId).catch(() => {}); // logged and marked in index()
      }, delay),
    );
  }

  // Sessions of this person that need (re)indexing: never indexed, indexed with another model, or
  // failed a while ago. Newest first.
  function stale(sessions: Session[], states: Map<string, IndexState>, model: string) {
    return sessions.filter((s) => {
      const st = states.get(s.id);
      if (!st || st.model !== model) return true;
      return Boolean(st.error) && now() - Date.parse(st.indexedAt) > RETRY_AFTER_ERROR_MS;
    });
  }

  return {
    configured: () => Boolean(deps.embedder),
    indexSession,
    // Called when a session ends, and when its recap is written: index it shortly.
    onSessionEnded: later,
    onRecap: later,

    async search(user: { id: string; profile: Pick<Profile, 'role'> }, raw: unknown): Promise<{ results: SearchResult[]; pending: number }> {
      const embedder = deps.embedder;
      if (!embedder) throw new HttpError(503, 'search_not_configured', 'Search is not set up on this server yet');
      const q = typeof raw === 'string' ? clean(raw) : '';
      if (q.length < 2 || q.length > 300) throw new HttpError(400, 'invalid', 'Ask in 2 to 300 characters');

      const mine = (await deps.sessions.listFor(user.id, user.profile.role)).filter((s) => s.status === 'ended');
      const byId = new Map(mine.map((s) => [s.id, s]));
      const todo = stale(mine, await deps.store.states(mine.map((s) => s.id)), embedder.model).sort((a, b) => (b.endedAt ?? '').localeCompare(a.endedAt ?? ''));
      let done = 0;
      for (const s of todo.slice(0, BACKFILL_PER_SEARCH)) {
        await indexSession(s.id).catch(() => {});
        done += 1;
      }

      const [vector] = await embedder.embed([q], 'RETRIEVAL_QUERY');
      const hits = await deps.store.search(user.id, vector, embedder.model, 50);
      const per = new Map<string, number>();
      const kept = hits.filter((h) => {
        if (!byId.has(h.sessionId)) return false; // belt and braces: the SQL already filters
        const n = (per.get(h.sessionId) ?? 0) + 1;
        per.set(h.sessionId, n);
        return n <= PER_SESSION;
      });
      const who = await names(kept.map((h) => byId.get(h.sessionId)!).map((s) => (s.mentorId === user.id ? s.studentId : s.mentorId)));
      const results = kept.slice(0, MAX_RESULTS).map((h) => {
        const s = byId.get(h.sessionId)!;
        const other = s.mentorId === user.id ? s.studentId : s.mentorId;
        return {
          sessionId: s.id,
          title: s.title,
          endedAt: s.endedAt,
          withName: other ? (who.get(other) ?? 'Someone') : 'Nobody joined',
          kind: h.kind,
          atMs: h.atMs,
          snippet: h.content.slice(0, 400),
          score: Math.round(h.similarity * 1000) / 1000,
        };
      });
      return { results, pending: Math.max(0, todo.length - done) };
    },
  };
}

export type Search = ReturnType<typeof createSearch>;

// ── Gemini embeddings ──

type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export function geminiEmbedder(config: { apiKey: string; baseUrl: string; model: string; timeoutMs: number }, fetchImpl: FetchLike = (u, i) => fetch(u, i)): Embedder {
  return {
    model: config.model,
    async embed(texts, task) {
      const url = `${config.baseUrl}/v1beta/models/${encodeURIComponent(config.model)}:batchEmbedContents`;
      const body = { requests: texts.map((text) => ({ model: `models/${config.model}`, content: { parts: [{ text }] }, taskType: task, outputDimensionality: EMBED_DIMENSIONS })) };
      let res: Response;
      try {
        res = await fetchImpl(url, { method: 'POST', headers: { 'x-goog-api-key': config.apiKey, 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(config.timeoutMs) });
      } catch {
        throw new HttpError(503, 'search_unavailable', 'Search could not reach the AI service; try again');
      }
      if (res.status === 429) throw new HttpError(503, 'search_busy', 'Search is busy right now; try again in a minute');
      if (!res.ok) throw new HttpError(502, 'search_failed', `The AI service answered ${res.status}`);
      const json = (await res.json()) as { embeddings?: { values?: number[] }[] };
      return (json.embeddings ?? []).map((e) => e.values ?? []);
    },
  };
}

// ── Stores ──

type StateRow = { session_id: string; model: string; chunks: number; has_recap: boolean; indexed_at: string; error: string | null };
const stateFromRow = (r: StateRow): IndexState => ({ sessionId: r.session_id, model: r.model, chunks: r.chunks, hasRecap: r.has_recap, indexedAt: r.indexed_at, error: r.error });
const fail = (what: string) => new HttpError(500, 'db_error', `Could not ${what}`);

export function supabaseSearchStore(db: SupabaseClient): SearchStore {
  return {
    async states(ids) {
      const map = new Map<string, IndexState>();
      for (let i = 0; i < ids.length; i += 200) {
        const { data, error } = await db.from('session_search_index').select('session_id, model, chunks, has_recap, indexed_at, error').in('session_id', ids.slice(i, i + 200));
        if (error) throw fail('read the search index');
        for (const r of data as StateRow[]) map.set(r.session_id, stateFromRow(r));
      }
      return map;
    },
    async replace(sessionId, model, chunks, hasRecap) {
      const del = await db.from('session_chunks').delete().eq('session_id', sessionId);
      if (del.error) throw fail('clear the old search pieces');
      for (let i = 0; i < chunks.length; i += 50) {
        const rows = chunks.slice(i, i + 50).map((c) => ({ session_id: sessionId, kind: c.kind, at_ms: Math.round(c.atMs), content: c.content, embedding: JSON.stringify(c.embedding), model }));
        const { error } = await db.from('session_chunks').insert(rows);
        if (error) throw fail('save the search pieces');
      }
      const { error } = await db
        .from('session_search_index')
        .upsert({ session_id: sessionId, model, chunks: chunks.length, has_recap: hasRecap, indexed_at: new Date().toISOString(), error: null }, { onConflict: 'session_id' });
      if (error) throw fail('record the search index');
    },
    async markError(sessionId, model, message) {
      await db
        .from('session_search_index')
        .upsert({ session_id: sessionId, model, chunks: 0, has_recap: false, indexed_at: new Date().toISOString(), error: message.slice(0, 500) }, { onConflict: 'session_id' });
    },
    async search(userId, query, model, limit) {
      const { data, error } = await db.rpc('search_session_chunks', { p_user: userId, p_query: JSON.stringify(query), p_model: model, p_limit: limit });
      if (error) throw fail('search the sessions');
      return (data as { chunk_id: string; session_id: string; kind: ChunkKind; at_ms: number; content: string; similarity: number }[]).map((r) => ({
        chunkId: r.chunk_id,
        sessionId: r.session_id,
        kind: r.kind,
        atMs: r.at_ms,
        content: r.content,
        similarity: r.similarity,
      }));
    },
  };
}

// For tests: cosine similarity in memory, with the same "only my sessions" rule.
export function memorySearchStore(sessionsOf: (userId: string) => Promise<string[]>) {
  const chunks: (StoredChunk & { id: string; sessionId: string; model: string })[] = [];
  const states = new Map<string, IndexState>();
  let n = 0;
  const cos = (a: number[], b: number[]) => {
    let d = 0, x = 0, y = 0;
    for (let i = 0; i < a.length; i += 1) {
      d += a[i] * b[i];
      x += a[i] * a[i];
      y += b[i] * b[i];
    }
    return x && y ? d / Math.sqrt(x * y) : 0;
  };
  const store: SearchStore & { chunks: typeof chunks; stateMap: typeof states } = {
    chunks,
    stateMap: states,
    async states(ids) {
      return new Map(ids.filter((id) => states.has(id)).map((id) => [id, states.get(id)!]));
    },
    async replace(sessionId, model, list, hasRecap) {
      for (let i = chunks.length - 1; i >= 0; i -= 1) if (chunks[i].sessionId === sessionId) chunks.splice(i, 1);
      for (const c of list) chunks.push({ ...c, id: `c${++n}`, sessionId, model });
      states.set(sessionId, { sessionId, model, chunks: list.length, hasRecap, indexedAt: new Date().toISOString(), error: null });
    },
    async markError(sessionId, model, error) {
      states.set(sessionId, { sessionId, model, chunks: 0, hasRecap: false, indexedAt: new Date().toISOString(), error });
    },
    async search(userId, query, model, limit) {
      const mine = new Set(await sessionsOf(userId));
      return chunks
        .filter((c) => mine.has(c.sessionId) && c.model === model)
        .map((c) => ({ chunkId: c.id, sessionId: c.sessionId, kind: c.kind, atMs: c.atMs, content: c.content, similarity: cos(c.embedding, query) }))
        .sort((a, b) => b.similarity - a.similarity)
        .slice(0, limit);
    },
  };
  return store;
}
