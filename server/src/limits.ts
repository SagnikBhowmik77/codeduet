import type { NextFunction, Request, Response } from 'express';
import type { Socket } from 'socket.io';

// Step 9K: rate limits on every API request and every socket event (on top of the limits single
// features already had, like chat's 20 messages per 10 s). Token buckets in memory: the API runs
// as one process. Requests over the limit get 429 with Retry-After; socket events over the limit
// are dropped, their ack (if any) gets { error: 'rate_limited' }, and the socket is told once.

export class Buckets {
  private readonly buckets = new Map<string, { tokens: number; at: number }>();
  readonly capacity: number;
  readonly perSecond: number;
  private readonly now: () => number;
  constructor(capacity: number, perSecond: number, now: () => number = Date.now) {
    this.capacity = capacity;
    this.perSecond = perSecond;
    this.now = now;
  }

  // 0 when allowed, otherwise how many ms until there is room.
  take(key: string, cost = 1): number {
    const t = this.now();
    const b = this.buckets.get(key) ?? { tokens: this.capacity, at: t };
    b.tokens = Math.min(this.capacity, b.tokens + ((t - b.at) / 1000) * this.perSecond);
    b.at = t;
    if (b.tokens >= cost) {
      b.tokens -= cost;
      this.buckets.set(key, b);
      if (this.buckets.size > 50_000) this.sweep();
      return 0;
    }
    this.buckets.set(key, b);
    return Math.ceil(((cost - b.tokens) / this.perSecond) * 1000);
  }

  // Forget buckets that are full again (nobody used them for a while).
  sweep() {
    const t = this.now();
    for (const [k, b] of this.buckets) if (b.tokens + ((t - b.at) / 1000) * this.perSecond >= this.capacity) this.buckets.delete(k);
  }
}

// Counts for the health dashboard, read and reset once a minute.
export type Counters = { apiRequests: number; apiErrors: number; rateLimited: number; socketLimited: number };
export const newCounters = (): Counters => ({ apiRequests: 0, apiErrors: 0, rateLimited: 0, socketLimited: 0 });

export type ApiLimits = { perMinute: number; writesPerMinute: number };
export const DEFAULT_API_LIMITS: ApiLimits = { perMinute: 300, writesPerMinute: 90 };

// Per client address: all requests, and a tighter bucket for changes. /api/health is exempt (uptime pings).
export function apiLimiter(limits: ApiLimits, counters: Counters, now: () => number = Date.now) {
  const all = new Buckets(limits.perMinute, limits.perMinute / 60, now);
  const writes = new Buckets(limits.writesPerMinute, limits.writesPerMinute / 60, now);
  return (req: Request, res: Response, next: NextFunction) => {
    if (req.path === '/api/health') return next();
    counters.apiRequests += 1;
    res.on('finish', () => {
      if (res.statusCode >= 500) counters.apiErrors += 1;
    });
    const key = req.ip ?? 'unknown';
    const write = req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS';
    const wait = Math.max(all.take(key), write ? writes.take(key) : 0);
    if (!wait) return next();
    counters.rateLimited += 1;
    res.setHeader('Retry-After', String(Math.max(1, Math.ceil(wait / 1000))));
    res.status(429).json({ error: { code: 'rate_limited', message: 'Too many requests. Wait a moment and try again.' } });
  };
}

// Socket events by how often a normal person sends them.
export const SOCKET_CLASSES = {
  // Typing, cursors, the laser and stepping send many small messages.
  stream: { capacity: 600, perSecond: 100, events: ['editor:update', 'editor:awareness', 'room:laser', 'trace:step', 'chat:typing'] },
  // Call setup sends bursts of ICE candidates.
  call: { capacity: 300, perSecond: 30, events: ['call:signal', 'call:media'] },
  // Entering and leaving rooms.
  join: { capacity: 40, perSecond: 2, events: ['session:enter', 'session:leave', 'editor:join', 'editor:leave', 'call:join', 'call:leave'] },
  // Everything else (chat, runs, timers, reactions, tests, traces, captions…).
  other: { capacity: 120, perSecond: 8, events: [] as string[] },
} as const;
type SocketClass = keyof typeof SOCKET_CLASSES;
const classOf = new Map<string, SocketClass>();
for (const [name, c] of Object.entries(SOCKET_CLASSES)) for (const e of c.events) classOf.set(e, name as SocketClass);

// One set of buckets per server, keyed by person: opening more tabs does not give more room.
export function socketLimiter(counters: Counters, opts: { scale?: number; now?: () => number } = {}) {
  const scale = opts.scale ?? 1;
  const buckets = Object.fromEntries(
    Object.entries(SOCKET_CLASSES).map(([name, c]) => [name, new Buckets(Math.max(1, Math.round(c.capacity * scale)), c.perSecond * scale, opts.now)]),
  ) as Record<SocketClass, Buckets>;
  return (socket: Socket, userId: string) => {
    let toldAt = 0;
    socket.use((packet, next) => {
      const event = String(packet[0]);
      const cls = classOf.get(event) ?? 'other';
      const wait = buckets[cls].take(`${userId}`);
      if (!wait) return next();
      counters.socketLimited += 1;
      const ack = packet[packet.length - 1];
      if (typeof ack === 'function') (ack as (r: unknown) => void)({ error: 'rate_limited', retryAfterMs: wait });
      const t = Date.now();
      if (t - toldAt > 5000) {
        toldAt = t;
        socket.emit('rate_limited', { event, retryAfterMs: wait });
      }
      // Dropped: next() is not called, so no handler runs.
    });
  };
}
