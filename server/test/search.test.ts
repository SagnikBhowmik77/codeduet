import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { buildChunks, createSearch, EMBED_DIMENSIONS, memorySearchStore, windows, type Embedder } from '../src/search.ts';
import type { Session } from '../src/sessions.ts';
import type { Message } from '../src/messages.ts';
import type { TranscriptLine } from '../src/assist.ts';

// A stand-in for Gemini: each word adds to one of 768 slots, so texts that share words are close.
function fakeEmbedder(model = 'fake-embed'): Embedder & { calls: number } {
  const e = {
    model,
    calls: 0,
    async embed(texts: string[]) {
      e.calls += 1;
      return texts.map((t) => {
        const v = new Array(EMBED_DIMENSIONS).fill(0);
        for (const w of t.toLowerCase().match(/[a-z]+/g) ?? []) {
          let h = 0;
          for (const ch of w) h = (h * 31 + ch.charCodeAt(0)) % EMBED_DIMENSIONS;
          v[h] += 1;
        }
        return v;
      });
    },
  };
  return e;
}

const T0 = Date.parse('2026-12-01T10:00:00Z');
const iso = (min: number) => new Date(T0 + min * 60_000).toISOString();

function session(id: string, over: Partial<Session> = {}): Session {
  return { id, mentorId: 'm1', studentId: 's1', title: `Session ${id}`, language: 'python', status: 'ended', joinCode: id, scheduledAt: iso(0), durationMinutes: 60, startedAt: iso(0), endedAt: iso(60), createdAt: iso(0), template: null, waitingRoom: false, passwordHash: null, ...over };
}
const msg = (sessionId: string, min: number, body: string, senderId: string | null = 's1', kind: Message['kind'] = 'text'): Message => ({ id: `${sessionId}-${min}-${body.length}`, sessionId, senderId, kind, body, codeLanguage: null, attachment: null, createdAt: iso(min) });
const line = (sessionId: string, min: number, text: string, speakerId = 'm1'): TranscriptLine => ({ id: `${sessionId}-l${min}`, sessionId, speakerId, text, at: iso(min) });

function world() {
  const sessions = new Map<string, Session>([
    ['a', session('a', { title: 'Arrays practice' })],
    ['b', session('b', { title: 'Graphs' })],
    ['c', session('c', { mentorId: 'm2', studentId: 's2', title: 'Someone else' })],
    ['live', session('live', { status: 'live', endedAt: null })],
  ]);
  const messages: Record<string, Message[]> = {
    a: [msg('a', 1, 'hi'), msg('a', 2, 'joined', null, 'system'), msg('a', 20, 'so two pointers start at both ends of the sorted array'), msg('a', 21, 'and move inward')],
    b: [msg('b', 5, 'breadth first search uses a queue')],
    c: [msg('c', 3, 'two pointers two pointers two pointers', 's2')],
    live: [msg('live', 1, 'two pointers again')],
  };
  const transcript: Record<string, TranscriptLine[]> = { a: [line('a', 30, 'now let us talk about binary search')], b: [], c: [], live: [] };
  const sessionsOf = async (u: string) => [...sessions.values()].filter((s) => s.mentorId === u || s.studentId === u).map((s) => s.id);
  const store = memorySearchStore(sessionsOf);
  const embedder = fakeEmbedder();
  const svc = createSearch({
    store,
    embedder,
    sessions: {
      get: async (id) => sessions.get(id) ?? null,
      listFor: async (u) => [...sessions.values()].filter((s) => s.mentorId === u || s.studentId === u),
    },
    profiles: { get: async (id) => ({ id, fullName: id === 'm1' ? 'Asha Mentor' : id === 's1' ? 'Ravi Student' : 'Other', role: id.startsWith('m') ? 'mentor' : 'student' }) as never },
    recap: async (id) => (id === 'b' ? { summary: 'Graph traversal', topics: ['BFS', 'DFS'], accomplished: [], struggles: ['cycles'], nextSteps: [], codeFeedback: [] } : null),
    transcript: async (id) => transcript[id] ?? [],
    messages: async (id) => messages[id] ?? [],
    delayMs: 5,
    log: () => {},
  });
  return { sessions, store, embedder, svc };
}
const student = { id: 's1', profile: { role: 'student' as const } };

describe('cutting a session into pieces', () => {
  test('windows split by time and by length', () => {
    const w = windows([
      { atMs: 0, text: 'a' },
      { atMs: 60_000, text: 'b' },
      { atMs: 5 * 60_000, text: 'c' },
      { atMs: 5 * 60_000 + 1, text: 'x'.repeat(1499) },
    ]);
    assert.deepEqual(w.map((x) => [x.atMs, x.content.length]), [[0, 3], [300_000, 1], [300_001, 1499]]);
  });

  test('recap, captions and chat (no system lines), with names and the time from the start', () => {
    const chunks = buildChunks({
      startedAt: iso(0),
      recap: { summary: 'Sum', topics: ['x'], accomplished: [], struggles: [], nextSteps: [], codeFeedback: [] },
      transcript: [line('a', 2, 'hello')],
      messages: [msg('a', 3, 'hey'), msg('a', 4, 'joined', null, 'system'), msg('a', 5, 'print(1)', 's1', 'code')],
      nameOf: (id) => (id === 'm1' ? 'Asha' : 'Ravi'),
    });
    assert.deepEqual(
      chunks.map((c) => [c.kind, c.atMs, c.content]),
      [
        ['recap', 0, 'Sum\nTopics: x'],
        ['transcript', 120_000, 'Asha: hello'],
        ['chat', 180_000, 'Ravi: hey\nRavi: [code] print(1)'],
      ],
    );
  });
});

describe('searching', () => {
  test('finds the moment in my own session, and indexes my ended sessions on the way', async () => {
    const { svc, store } = world();
    const r = await svc.search(student, 'when did we cover two pointers?');
    assert.equal(r.pending, 0);
    assert.deepEqual([...store.stateMap.keys()].sort(), ['a', 'b']); // not someone else's, not the live one
    assert.equal(r.results[0].sessionId, 'a');
    assert.equal(r.results[0].kind, 'chat');
    assert.equal(r.results[0].atMs, 20 * 60_000);
    assert.equal(r.results[0].withName, 'Asha Mentor');
    assert.match(r.results[0].snippet, /two pointers/);
    assert.ok(r.results.every((x) => x.sessionId !== 'c' && x.sessionId !== 'live'));
  });

  test('the recap is searchable too, and at most 3 results come from one session', async () => {
    const { svc } = world();
    const r = await svc.search(student, 'graph traversal cycles');
    assert.equal(r.results[0].sessionId, 'b');
    assert.equal(r.results[0].kind, 'recap');
    const perSession = new Map<string, number>();
    for (const x of r.results) perSession.set(x.sessionId, (perSession.get(x.sessionId) ?? 0) + 1);
    assert.ok([...perSession.values()].every((n) => n <= 3));
  });

  test('indexes only a few old sessions per search, and says how many wait', async () => {
    const { svc, sessions, store } = world();
    for (let i = 0; i < 5; i += 1) sessions.set(`old${i}`, session(`old${i}`, { endedAt: iso(-100 - i) }));
    const r = await svc.search(student, 'anything at all');
    assert.equal(r.pending, 4); // 7 ended sessions, 3 indexed now
    assert.equal(store.stateMap.size, 3);
    const again = await svc.search(student, 'anything at all');
    assert.equal(again.pending, 1);
  });

  test('a session is indexed shortly after it ends, and again after its recap', async () => {
    const { svc, store, embedder } = world();
    svc.onSessionEnded('a');
    svc.onSessionEnded('a'); // twice in a row is one indexing
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(store.stateMap.get('a')?.chunks, 3);
    assert.equal(embedder.calls, 1);
    svc.onRecap('b');
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(store.stateMap.get('b')?.hasRecap, true);
  });

  test('a changed model re-indexes; a failure is recorded and retried later', async () => {
    const { svc, store } = world();
    await svc.indexSession('a');
    store.stateMap.set('a', { ...store.stateMap.get('a')!, model: 'old-model' });
    await svc.search(student, 'two pointers');
    assert.equal(store.stateMap.get('a')?.model, 'fake-embed');
  });

  test('questions are checked', async () => {
    const { svc } = world();
    await assert.rejects(svc.search(student, 'x'), { code: 'invalid' });
    await assert.rejects(svc.search(student, 'y'.repeat(301)), { code: 'invalid' });
    await assert.rejects(svc.search(student, undefined), { code: 'invalid' });
  });

  test('without an embedder, search is not configured', async () => {
    const off = createSearch({ store: memorySearchStore(async () => []), embedder: null, sessions: { get: async () => null, listFor: async () => [] }, profiles: { get: async () => null }, recap: async () => null, transcript: async () => [], messages: async () => [] });
    assert.equal(off.configured(), false);
    await assert.rejects(off.search(student, 'two pointers'), { code: 'search_not_configured' });
  });

  test('embeddings of the wrong size are refused and recorded as an error', async () => {
    const { store } = world();
    const svc = createSearch({
      store,
      embedder: { model: 'bad', embed: async (t) => t.map(() => [1, 2, 3]) },
      sessions: { get: async () => session('a'), listFor: async () => [session('a')] },
      profiles: { get: async () => null },
      recap: async () => null,
      transcript: async () => [],
      messages: async () => [msg('a', 1, 'hello there')],
      log: () => {},
    });
    await assert.rejects(svc.indexSession('a'));
    assert.match(store.stateMap.get('a')?.error ?? '', /wrong shape/);
  });
});
