import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStats, memoryStatsStore, minutesOf } from '../src/stats.ts';
import { startServer } from './helpers.ts';

// Redesign phase 1: the landing page's real numbers.

const COUNTS = { sessionsHeld: 12, minutesTogether: 640, homeworkChecked: 31, messages: 420, mentors: 3 };

function clock(start = Date.parse('2026-12-11T10:00:00Z')) {
  let t = start;
  return { now: () => new Date(t), advance: (ms: number) => (t += ms) };
}

test('numbers are read once and cached for 10 minutes; live sessions are always fresh', async () => {
  const store = memoryStatsStore(COUNTS);
  const c = clock();
  let live = 2;
  const stats = createStats({ store, live: () => live, now: c.now });
  assert.deepEqual(await stats.get(), { ...COUNTS, liveNow: 2, updatedAt: '2026-12-11T10:00:00.000Z' });
  store.set({ ...COUNTS, sessionsHeld: 13 });
  live = 3;
  c.advance(9 * 60_000);
  const again = await stats.get();
  assert.equal(again?.sessionsHeld, 12);
  assert.equal(again?.liveNow, 3);
  assert.equal(store.calls, 1);
  c.advance(60_000);
  assert.equal((await stats.get())?.sessionsHeld, 13);
  assert.equal(store.calls, 2);
});

test('requests at the same moment share one database read', async () => {
  const store = memoryStatsStore(COUNTS);
  const stats = createStats({ store, live: () => 0 });
  await Promise.all([stats.get(), stats.get(), stats.get()]);
  assert.equal(store.calls, 1);
});

test('a failed refresh keeps the last numbers and tries again a minute later', async () => {
  const store = memoryStatsStore(COUNTS);
  const c = clock();
  const logs: string[] = [];
  const stats = createStats({ store, live: () => 0, now: c.now, log: (m) => logs.push(m) });
  await stats.get();
  store.fail = true;
  c.advance(10 * 60_000);
  assert.equal((await stats.get())?.sessionsHeld, 12);
  assert.match(logs[0], /database down/);
  c.advance(30_000);
  await stats.get();
  assert.equal(store.calls, 2, 'no retry within the minute');
  store.fail = false;
  store.set({ ...COUNTS, mentors: 4 });
  c.advance(31_000);
  assert.equal((await stats.get())?.mentors, 4);
});

test('with no numbers ever read, a failure gives null', async () => {
  const store = memoryStatsStore(COUNTS);
  store.fail = true;
  assert.equal(await createStats({ store, live: () => 0, log: () => {} }).get(), null);
});

test('minutes: only sessions that started and ended, each capped at its length plus an hour', () => {
  const at = (m: number) => new Date(Date.parse('2026-12-11T10:00:00Z') + m * 60_000).toISOString();
  assert.equal(
    minutesOf([
      { started_at: at(0), ended_at: at(45), duration_minutes: 60 },
      { started_at: at(0), ended_at: at(600), duration_minutes: 30 }, // left open: counts 90
      { started_at: null, ended_at: at(10), duration_minutes: 60 },
      { started_at: at(10), ended_at: at(5), duration_minutes: 60 },
    ]),
    135,
  );
});

test('GET /api/stats is public, cacheable and holds counts only', async () => {
  const api = await startServer({ auth: null, sessions: null, stats: createStats({ store: memoryStatsStore(COUNTS), live: () => 1 }) });
  try {
    const res = await fetch(`${api.base}/api/stats`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('cache-control') ?? '', /max-age=300/);
    const body = await res.json();
    assert.deepEqual(Object.keys(body).sort(), ['homeworkChecked', 'liveNow', 'mentors', 'messages', 'minutesTogether', 'sessionsHeld', 'updatedAt']);
    assert.equal(body.liveNow, 1);
  } finally {
    await api.close();
  }
});

test('GET /api/stats says so when numbers are not available', async () => {
  const api = await startServer(null);
  try {
    const res = await fetch(`${api.base}/api/stats`);
    assert.equal(res.status, 503);
    assert.equal((await res.json()).error.code, 'stats_unavailable');
  } finally {
    await api.close();
  }
});
