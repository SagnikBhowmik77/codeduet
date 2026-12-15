import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { config } from '../src/config.ts';
import { Buckets } from '../src/limits.ts';
import { fakeWorld, profile, startServer } from './helpers.ts';

describe('rate limits', () => {
  test('a bucket refills over time and says how long to wait', () => {
    let t = 0;
    const b = new Buckets(3, 1, () => t);
    assert.deepEqual([b.take('a'), b.take('a'), b.take('a')], [0, 0, 0]);
    assert.equal(b.take('a'), 1000);
    assert.equal(b.take('b'), 0, 'each key has its own bucket');
    t = 1000;
    assert.equal(b.take('a'), 0);
    assert.equal(b.take('a'), 1000);
  });

  test('API: 429 with Retry-After past the limit; changes have a tighter one; /api/health never counts', async () => {
    const world = await fakeWorld([profile('student-1', 'student', 'Ravi Student')]);
    world.deps.counters = { apiRequests: 0, apiErrors: 0, rateLimited: 0, socketLimited: 0 };
    const api = await startServer(world.deps, world, { ...config, limits: { apiPerMinute: 5, apiWritesPerMinute: 2, socketScale: 1 } });
    try {
      const token = await world.sign({ sub: 'student-1' });
      const get = () => fetch(`${api.base}/api/me`, { headers: { authorization: `Bearer ${token}` } });
      const post = () => fetch(`${api.base}/api/notes-do-not-exist`, { method: 'POST', headers: { authorization: `Bearer ${token}` } });
      for (let i = 0; i < 10; i += 1) assert.equal((await fetch(`${api.base}/api/health`)).status, 200);
      assert.notEqual((await post()).status, 429);
      assert.notEqual((await post()).status, 429);
      const third = await post();
      assert.equal(third.status, 429, 'two changes a minute');
      assert.equal((await third.json()).error.code, 'rate_limited');
      assert.equal((await get()).status, 200, 'reads still have room');
      assert.equal((await get()).status, 200);
      const over = await get();
      assert.equal(over.status, 429);
      assert.ok(Number(over.headers.get('retry-after')) >= 1);
      assert.equal(world.deps.counters.rateLimited, 2);
      assert.equal(world.deps.counters.apiRequests, 6, 'health checks not counted');
    } finally {
      await api.close();
    }
  });

  test('sockets: events past the budget are dropped, acks say so, the socket is told once', async () => {
    const world = await fakeWorld([profile('student-1', 'student', 'Ravi Student')]);
    world.deps.counters = { apiRequests: 0, apiErrors: 0, rateLimited: 0, socketLimited: 0 };
    // Scale 0.05: "other" events get a budget of 6.
    const api = await startServer(world.deps, world, { ...config, limits: { apiPerMinute: 1000, apiWritesPerMinute: 1000, socketScale: 0.05 } });
    try {
      const s = api.socket(await world.sign({ sub: 'student-1' }));
      await new Promise((r) => s.once('hello', r));
      const told: unknown[] = [];
      s.on('rate_limited', (m) => told.push(m));
      const replies: { error?: string }[] = [];
      for (let i = 0; i < 10; i += 1) replies.push(await s.timeout(2000).emitWithAck('room:get', { sessionId: 'nope' }));
      const limited = replies.filter((r) => r?.error === 'rate_limited').length;
      assert.equal(limited, 4, '6 allowed, 4 dropped');
      assert.notEqual(replies[0]?.error, 'rate_limited');
      await new Promise((r) => setTimeout(r, 50));
      assert.equal(told.length, 1);
      assert.equal((told[0] as { event: string }).event, 'room:get');
      assert.equal(world.deps.counters.socketLimited, 4);
    } finally {
      await api.close();
    }
  });
});

describe('health dashboard', () => {
  test('live numbers, latency, call quality, saved samples; admins only', async () => {
    const world = await fakeWorld([profile('mentor-1', 'mentor', 'Asha Mentor'), profile('student-1', 'student', 'Ravi Student')]);
    world.trustStore.admins.add('mentor-1');
    const api = await startServer(world.deps, world);
    const tokens = { m: await world.sign({ sub: 'mentor-1', aal: 'aal2' }), s: await world.sign({ sub: 'student-1' }) };
    const call = (t: string, method: string, path: string, body?: unknown) =>
      fetch(`${api.base}/api${path}`, { method, headers: { authorization: `Bearer ${t}`, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => ({ status: r.status, body: await r.json() }));
    try {
      const made = await call(tokens.m, 'POST', '/sessions', { title: 'Health', language: 'python', durationMinutes: 30 });
      const sid = made.body.session.id;
      await call(tokens.s, 'POST', `/sessions/invite/${made.body.session.joinCode}/join`);
      await call(tokens.m, 'POST', `/sessions/${sid}/start`);

      const ms = api.socket(tokens.m);
      const ss = api.socket(tokens.s);
      await Promise.all([ms, ss].map((x) => new Promise((r) => x.once('hello', r))));
      // Browsers answer the latency ping (lib/socket.ts does the same).
      for (const x of [ms, ss]) x.on('health:ping', (_p: unknown, ack: (r: unknown) => void) => ack({}));
      await ms.emitWithAck('session:enter', { sessionId: sid });
      const media = { mic: true, cam: true, screen: false };
      await ms.emitWithAck('call:join', { sessionId: sid, media });

      // Quality only from someone in the call.
      const q = { rttMs: 180, lossPct: 12.5, jitterMs: 20, outKbps: 90, inKbps: 400, videoSending: false, voiceOnly: true };
      assert.equal((await ss.emitWithAck('call:quality', { sessionId: sid, quality: q })).error, 'not_in_call');
      assert.equal((await ms.emitWithAck('call:quality', { sessionId: sid, quality: 'x' })).error, 'bad_quality');
      assert.equal((await ms.emitWithAck('call:quality', { sessionId: sid, quality: q })).ok, true);

      // Voice only is passed on to the other person with the rest of the media state.
      const seen = new Promise<{ media: { voiceOnly: boolean } }>((r) => ss.once('call:media', r));
      await ss.emitWithAck('call:join', { sessionId: sid, media });
      await ms.emitWithAck('call:media', { sessionId: sid, media: { ...media, voiceOnly: true } });
      assert.equal((await seen).media.voiceOnly, true);

      await api.pingAll((x) => world.deps.health!.addLatency(x));
      assert.equal((await call(tokens.s, 'GET', '/admin/health')).status, 403);
      const d = (await call(tokens.m, 'GET', '/admin/health?hours=6')).body;
      assert.equal(d.hours, 6);
      assert.equal(d.now.sockets, 2);
      assert.equal(d.now.liveSessions, 1);
      assert.equal(d.now.calls, 1);
      assert.equal(d.now.peopleInCalls, 2);
      assert.equal(d.now.latencySamples, 2);
      assert.ok(d.now.latencyP95Ms >= 0);
      assert.deepEqual([d.quality.reports, d.quality.calls, d.quality.callsWithVoiceOnly, d.quality.avgLossPct], [1, 1, 1, 12.5]);
      assert.equal(d.now.callsNow[0].voiceOnly, true);
      assert.ok(d.now.apiRequests >= 5, 'requests since the last sample');

      // Once everyone has left the call, it is no longer listed as a call right now.
      await ms.emitWithAck('call:leave', { sessionId: sid });
      await ss.emitWithAck('call:leave', { sessionId: sid });
      assert.equal((await call(tokens.m, 'GET', '/admin/health')).body.now.callsNow.length, 0);

      // A minute passes: one sample saved, counters start again.
      const sample = await world.deps.health!.tick();
      assert.equal(sample.sockets, 2);
      assert.equal(world.healthStore.rows.samples.length, 1);
      assert.equal(world.deps.counters!.apiRequests, 0);
      assert.equal((await call(tokens.m, 'GET', '/admin/health')).body.samples.length, 1);
    } finally {
      await api.close();
    }
  });

  test('long periods are merged into at most the chart’s points', async () => {
    const { downsample } = await import('../src/health.ts');
    const samples = Array.from({ length: 1000 }, (_, i) => ({ takenAt: new Date(i * 60_000).toISOString(), sockets: i % 2, liveSessions: 1, calls: 0, latencyP50Ms: i, latencyP95Ms: null, apiRequests: 1, apiErrors: 0, rateLimited: 0 }));
    const out = downsample(samples, 100);
    assert.equal(out.length, 100);
    assert.equal(out[0].apiRequests, 10, 'counts are added');
    assert.equal(out[0].latencyP50Ms, 9, 'latency is the worst of the group');
    assert.equal(out.reduce((a, s) => a + s.apiRequests, 0), 1000);
  });
});
