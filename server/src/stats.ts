import type { SupabaseClient } from '@supabase/supabase-js';

// Redesign phase 1: the real numbers on the landing page, instead of made-up testimonials.
// Counts only, nothing about any person. Cached for 10 minutes so a public page cannot be used to
// hammer the database; if a refresh fails, the last good numbers are kept and retried a minute later.

export type PublicCounts = {
  sessionsHeld: number; // sessions that ran and ended
  minutesTogether: number; // time mentors and students spent in those sessions
  homeworkChecked: number; // homework submissions run against their tests
  messages: number; // chat messages sent in sessions
  mentors: number;
};
export type PublicStats = PublicCounts & { liveNow: number; updatedAt: string };

export interface StatsStore {
  counts(): Promise<PublicCounts>;
}

const TTL_MS = 10 * 60_000;
const RETRY_MS = 60_000;

export function createStats(deps: { store: StatsStore; live: () => number; now?: () => Date; ttlMs?: number; log?: (m: string) => void }) {
  const now = () => (deps.now ? deps.now() : new Date()).getTime();
  const ttl = deps.ttlMs ?? TTL_MS;
  const log = deps.log ?? ((m: string) => console.warn(m));
  let cached: { at: number; counts: PublicCounts } | null = null;
  let pending: Promise<PublicCounts> | null = null;

  return {
    // null only when no numbers have ever been read.
    async get(): Promise<PublicStats | null> {
      const t = now();
      if (!cached || t - cached.at >= ttl) {
        pending ??= deps.store.counts().finally(() => {
          pending = null;
        });
        try {
          cached = { at: t, counts: await pending };
        } catch (err) {
          log(`public stats failed: ${err instanceof Error ? err.message : 'unknown error'}`);
          if (!cached) return null;
          cached = { ...cached, at: t - ttl + RETRY_MS };
        }
      }
      return { ...cached.counts, liveNow: deps.live(), updatedAt: new Date(cached.at).toISOString() };
    },
  };
}
export type Stats = ReturnType<typeof createStats>;

// Each session counts at most its booked length plus an hour, so one left open overnight
// can't inflate the total.
export function minutesOf(rows: { started_at: string | null; ended_at: string | null; duration_minutes: number }[]) {
  let total = 0;
  for (const r of rows) {
    if (!r.started_at || !r.ended_at) continue;
    const ms = Date.parse(r.ended_at) - Date.parse(r.started_at);
    if (!(ms > 0)) continue;
    total += Math.min(ms / 60_000, r.duration_minutes + 60);
  }
  return Math.round(total);
}

export function supabaseStatsStore(db: SupabaseClient): StatsStore {
  const count = async (table: string, filter?: (q: any) => any) => {
    let q = db.from(table).select('id', { count: 'exact', head: true });
    if (filter) q = filter(q);
    const { count: n, error } = await q;
    if (error) throw new Error(`${table}: ${error.message}`);
    return n ?? 0;
  };
  return {
    async counts() {
      const [sessionsHeld, homeworkChecked, messages, mentors, ended] = await Promise.all([
        count('sessions', (q) => q.eq('status', 'ended')),
        count('homework_submissions'),
        count('messages'),
        count('profiles', (q) => q.eq('role', 'mentor')),
        db.from('sessions').select('started_at, ended_at, duration_minutes').eq('status', 'ended').not('started_at', 'is', null).limit(20000),
      ]);
      if (ended.error) throw new Error(`sessions: ${ended.error.message}`);
      return { sessionsHeld, homeworkChecked, messages, mentors, minutesTogether: minutesOf(ended.data ?? []) };
    },
  };
}

export function memoryStatsStore(counts: PublicCounts): StatsStore & { calls: number; fail: boolean; set(c: PublicCounts): void } {
  let current = counts;
  const store = {
    calls: 0,
    fail: false,
    set(c: PublicCounts) {
      current = c;
    },
    async counts() {
      store.calls++;
      if (store.fail) throw new Error('database down');
      return current;
    },
  };
  return store;
}
