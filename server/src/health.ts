import type { SupabaseClient } from '@supabase/supabase-js';
import { HttpError } from './errors.ts';
import type { CallQuality } from './call.ts';
import type { Counters } from './limits.ts';

// Step 9K: the health and analytics dashboard. Live numbers come from the running server
// (sockets, live sessions, calls, socket latency measured by pinging each tab); once a minute a
// sample is saved, so the dashboard can show the last hours and days. Browsers in a call report
// what they measure every 30 seconds. Rows older than 30 days are deleted.

export type Sample = {
  takenAt: string;
  sockets: number;
  liveSessions: number;
  calls: number;
  latencyP50Ms: number | null;
  latencyP95Ms: number | null;
  apiRequests: number;
  apiErrors: number;
  rateLimited: number;
};
export type QualityRow = CallQuality & { sessionId: string; userId: string; takenAt: string };

export interface HealthStore {
  addSample(s: Sample): Promise<void>;
  samples(since: string): Promise<Sample[]>;
  addQuality(q: QualityRow): Promise<void>;
  quality(since: string): Promise<QualityRow[]>;
  prune(before: string): Promise<void>;
}

export type LiveStats = { sockets: number; liveSessions: number; calls: number; peopleInCalls: number };

export const KEEP_DAYS = 30;
const LATENCY_WINDOW_MS = 120_000;

export function percentile(values: number[], p: number) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return Math.round(sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))]);
}

export type HealthDeps = {
  store: HealthStore | null;
  counters: Counters;
  live: () => LiveStats;
  now?: () => Date;
  log?: (m: string) => void;
};

export function createHealth(deps: HealthDeps) {
  const now = () => (deps.now ? deps.now() : new Date()).getTime();
  const log = deps.log ?? ((m: string) => console.warn(m));
  const started = now();
  const latencies: { at: number; ms: number }[] = [];
  // Per session, the last quality reported by each person (for the "calls now" list).
  const lastQuality = new Map<string, Map<string, QualityRow>>();
  let lastPrune = 0;

  const recentLatencies = () => {
    const since = now() - LATENCY_WINDOW_MS;
    while (latencies.length && latencies[0].at < since) latencies.shift();
    return latencies.map((l) => l.ms);
  };

  return {
    addLatency(ms: number) {
      latencies.push({ at: now(), ms });
      if (latencies.length > 20_000) latencies.splice(0, latencies.length - 20_000);
    },

    async recordQuality(sessionId: string, userId: string, q: CallQuality) {
      const row: QualityRow = { ...q, sessionId, userId, takenAt: new Date(now()).toISOString() };
      const per = lastQuality.get(sessionId) ?? new Map<string, QualityRow>();
      per.set(userId, row);
      lastQuality.set(sessionId, per);
      await deps.store?.addQuality(row);
    },
    callEnded(sessionId: string) {
      lastQuality.delete(sessionId);
    },

    // Once a minute: save what happened and start counting again.
    async tick() {
      const values = recentLatencies();
      const live = deps.live();
      const c = deps.counters;
      const sample: Sample = {
        takenAt: new Date(now()).toISOString(),
        sockets: live.sockets,
        liveSessions: live.liveSessions,
        calls: live.calls,
        latencyP50Ms: percentile(values, 50),
        latencyP95Ms: percentile(values, 95),
        apiRequests: c.apiRequests,
        apiErrors: c.apiErrors,
        rateLimited: c.rateLimited + c.socketLimited,
      };
      c.apiRequests = 0;
      c.apiErrors = 0;
      c.rateLimited = 0;
      c.socketLimited = 0;
      if (!deps.store) return sample;
      try {
        await deps.store.addSample(sample);
        if (now() - lastPrune > 3_600_000) {
          lastPrune = now();
          await deps.store.prune(new Date(now() - KEEP_DAYS * 86_400_000).toISOString());
        }
      } catch (err) {
        log(`Health sample failed: ${err instanceof Error ? err.message : 'unknown error'}`);
      }
      return sample;
    },

    // Runs tick() every minute until stop() is called.
    start(everyMs = 60_000) {
      const timer = setInterval(() => void this.tick(), everyMs);
      timer.unref?.();
      return () => clearInterval(timer);
    },

    async dashboard(hours: number) {
      const h = Math.min(Math.max(Math.round(hours) || 24, 1), KEEP_DAYS * 24);
      const since = new Date(now() - h * 3_600_000).toISOString();
      const values = recentLatencies();
      const live = deps.live();
      const c = deps.counters;
      const [samples, quality] = deps.store ? await Promise.all([deps.store.samples(since), deps.store.quality(since)]) : [[], []];

      // Call quality over the period: averages, the share of time on voice only, and per hour.
      const nums = (k: 'rttMs' | 'lossPct' | 'jitterMs') => quality.map((q) => q[k]).filter((x): x is number => x !== null);
      const avg = (xs: number[]) => (xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10 : null);
      const byHour = new Map<string, QualityRow[]>();
      for (const q of quality) {
        const k = `${q.takenAt.slice(0, 13)}:00:00.000Z`;
        byHour.set(k, [...(byHour.get(k) ?? []), q]);
      }
      const calls = new Set(quality.map((q) => q.sessionId));
      const fellBack = new Set(quality.filter((q) => q.voiceOnly).map((q) => q.sessionId));

      const callsNow = [...lastQuality.entries()]
        .map(([sessionId, per]) => {
          const rows = [...per.values()].filter((r) => now() - Date.parse(r.takenAt) < 90_000);
          if (!rows.length) return null;
          return {
            sessionId: sessionId.slice(0, 8),
            people: rows.length,
            worstRttMs: Math.max(...rows.map((r) => r.rttMs ?? 0)),
            worstLossPct: Math.max(...rows.map((r) => r.lossPct ?? 0)),
            voiceOnly: rows.some((r) => r.voiceOnly),
          };
        })
        .filter((x): x is NonNullable<typeof x> => Boolean(x));

      return {
        stored: Boolean(deps.store),
        now: {
          ...live,
          latencyP50Ms: percentile(values, 50),
          latencyP95Ms: percentile(values, 95),
          latencySamples: values.length,
          uptimeSec: Math.round((now() - started) / 1000),
          memoryMb: Math.round(process.memoryUsage().rss / 1_048_576),
          // Since the last saved sample (at most a minute).
          apiRequests: c.apiRequests,
          apiErrors: c.apiErrors,
          rateLimited: c.rateLimited + c.socketLimited,
          callsNow,
        },
        hours: h,
        samples: downsample(samples, 360),
        quality: {
          reports: quality.length,
          calls: calls.size,
          callsWithVoiceOnly: fellBack.size,
          avgRttMs: avg(nums('rttMs')),
          p95RttMs: percentile(nums('rttMs'), 95),
          avgLossPct: avg(nums('lossPct')),
          avgJitterMs: avg(nums('jitterMs')),
          voiceOnlyShare: quality.length ? Math.round((quality.filter((q) => q.voiceOnly).length / quality.length) * 1000) / 10 : null,
          byHour: [...byHour.entries()]
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([hour, rows]) => ({
              hour,
              reports: rows.length,
              avgRttMs: avg(rows.map((r) => r.rttMs).filter((x): x is number => x !== null)),
              avgLossPct: avg(rows.map((r) => r.lossPct).filter((x): x is number => x !== null)),
              voiceOnly: rows.filter((r) => r.voiceOnly).length,
            })),
        },
      };
    },
  };
}
export type Health = ReturnType<typeof createHealth>;

// At most `points` samples for the chart: neighbours are merged (gauges averaged, counts added,
// latency as the worst of the group).
export function downsample(samples: Sample[], points: number): Sample[] {
  if (samples.length <= points) return samples;
  const size = Math.ceil(samples.length / points);
  const out: Sample[] = [];
  for (let i = 0; i < samples.length; i += size) {
    const g = samples.slice(i, i + size);
    const mean = (k: 'sockets' | 'liveSessions' | 'calls') => Math.round(g.reduce((a, x) => a + x[k], 0) / g.length);
    const sum = (k: 'apiRequests' | 'apiErrors' | 'rateLimited') => g.reduce((a, x) => a + x[k], 0);
    const worst = (k: 'latencyP50Ms' | 'latencyP95Ms') => {
      const xs = g.map((x) => x[k]).filter((x): x is number => x !== null);
      return xs.length ? Math.max(...xs) : null;
    };
    out.push({ takenAt: g[0].takenAt, sockets: mean('sockets'), liveSessions: mean('liveSessions'), calls: mean('calls'), latencyP50Ms: worst('latencyP50Ms'), latencyP95Ms: worst('latencyP95Ms'), apiRequests: sum('apiRequests'), apiErrors: sum('apiErrors'), rateLimited: sum('rateLimited') });
  }
  return out;
}

// ── Supabase ────────────────────────────────────────────────────────────────

const fail = (what: string) => new HttpError(500, 'db_error', `Could not ${what}`);
// Supabase answers at most 1,000 rows a request: read in pages (up to 50,000 rows).
async function readAll<T>(page: (from: number, to: number) => PromiseLike<{ data: unknown; error: unknown }>, what: string): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; from < 50_000; from += 1000) {
    const { data, error } = await page(from, from + 999);
    if (error) throw fail(what);
    const rows = (data ?? []) as T[];
    out.push(...rows);
    if (rows.length < 1000) break;
  }
  return out;
}
type SampleRow = { taken_at: string; sockets: number; live_sessions: number; calls: number; latency_p50_ms: number | null; latency_p95_ms: number | null; api_requests: number; api_errors: number; rate_limited: number };
type QualityDbRow = { session_id: string; user_id: string; taken_at: string; rtt_ms: number | null; loss_pct: string | number | null; jitter_ms: number | null; out_kbps: number | null; in_kbps: number | null; video_sending: boolean; voice_only: boolean };

export function supabaseHealthStore(db: SupabaseClient): HealthStore {
  return {
    async addSample(s) {
      const { error } = await db.from('health_samples').insert({
        taken_at: s.takenAt,
        sockets: s.sockets,
        live_sessions: s.liveSessions,
        calls: s.calls,
        latency_p50_ms: s.latencyP50Ms,
        latency_p95_ms: s.latencyP95Ms,
        api_requests: s.apiRequests,
        api_errors: s.apiErrors,
        rate_limited: s.rateLimited,
      });
      if (error) throw fail('save a health sample');
    },
    async samples(since) {
      // One a minute: 30 days is 43,200 rows.
      const data = await readAll<SampleRow>((a, b) => db.from('health_samples').select('*').gte('taken_at', since).order('taken_at').range(a, b), 'load health samples');
      return data.map((r) => ({
        takenAt: r.taken_at,
        sockets: r.sockets,
        liveSessions: r.live_sessions,
        calls: r.calls,
        latencyP50Ms: r.latency_p50_ms,
        latencyP95Ms: r.latency_p95_ms,
        apiRequests: r.api_requests,
        apiErrors: r.api_errors,
        rateLimited: r.rate_limited,
      }));
    },
    async addQuality(q) {
      const { error } = await db.from('call_quality').insert({
        session_id: q.sessionId,
        user_id: q.userId,
        taken_at: q.takenAt,
        rtt_ms: q.rttMs,
        loss_pct: q.lossPct,
        jitter_ms: q.jitterMs,
        out_kbps: q.outKbps,
        in_kbps: q.inKbps,
        video_sending: q.videoSending,
        voice_only: q.voiceOnly,
      });
      if (error) throw fail('save call quality');
    },
    async quality(since) {
      const data = await readAll<QualityDbRow>((a, b) => db.from('call_quality').select('*').gte('taken_at', since).order('taken_at').range(a, b), 'load call quality');
      return data.map((r) => ({
        sessionId: r.session_id,
        userId: r.user_id,
        takenAt: r.taken_at,
        rttMs: r.rtt_ms,
        lossPct: r.loss_pct === null ? null : Number(r.loss_pct),
        jitterMs: r.jitter_ms,
        outKbps: r.out_kbps,
        inKbps: r.in_kbps,
        videoSending: r.video_sending,
        voiceOnly: r.voice_only,
      }));
    },
    async prune(before) {
      const a = await db.from('health_samples').delete().lt('taken_at', before);
      const b = await db.from('call_quality').delete().lt('taken_at', before);
      if (a.error || b.error) throw fail('delete old health data');
    },
  };
}

// ── In memory (tests) ───────────────────────────────────────────────────────

export function memoryHealthStore() {
  const samples: Sample[] = [];
  const quality: QualityRow[] = [];
  const store: HealthStore & { rows: { samples: Sample[]; quality: QualityRow[] } } = {
    rows: { samples, quality },
    async addSample(s) {
      samples.push({ ...s });
    },
    async samples(since) {
      return samples.filter((s) => s.takenAt >= since);
    },
    async addQuality(q) {
      quality.push({ ...q });
    },
    async quality(since) {
      return quality.filter((q) => q.takenAt >= since);
    },
    async prune(before) {
      for (const list of [samples, quality] as { takenAt: string }[][]) {
        for (let i = list.length - 1; i >= 0; i -= 1) if (list[i].takenAt < before) list.splice(i, 1);
      }
    },
  };
  return store;
}
