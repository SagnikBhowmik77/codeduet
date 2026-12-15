import { gunzipSync } from 'node:zlib';
import { z } from 'zod';

// Step-through (step 9F). A program is traced in the browser of whoever presses "Step through"
// (Python with sys.settrace in Pyodide, JavaScript instrumented and run in a Web Worker); nothing
// runs on the server. The trace is gzipped JSON. The server unzips it with a cap, checks its
// shape, keeps the latest one per session in memory and shares it with the room, together with
// the step each person moves to, so both can follow the same step.
//
// Trace (v 1):
//   { v: 1, language, files: [{ name, content }], entry, output, status, error?, steps: [Step] }
//   Step  { f: file index, l: line, e: 'line' | 'call' | 'return' | 'exception',
//           o: characters of output printed so far, x?: the exception, s: [Frame] (outermost first),
//           h: [[id, HeapObject]] }
//   Frame { n: name, f: file index, l: line, v: [[name, Value]], r?: the value it returns }
//   Value { p: printed primitive } | { r: heap id }
//   HeapObject { k: kind, t: type name, i?: [Value], e?: [[Value, Value]], a?: [[name, Value]], more?: n }

export const MAX_STEPS = 1000;
export const MAX_GZIP_BYTES = 900_000; // under socket.io's 1 MB message limit
export const MAX_JSON_BYTES = 8_000_000;
export const SHARE_GAP_MS = 2000;
export const STEP_GAP_MS = 40;

const text = (max: number) => z.string().max(max);
const count = (max: number) => z.number().int().min(0).max(max);

const value = z.union([z.object({ p: text(400) }).strict(), z.object({ r: count(1e9) }).strict()]);
const heapObject = z
  .object({
    k: text(20),
    t: text(120),
    i: z.array(value).max(200).optional(),
    e: z.array(z.tuple([value, value])).max(200).optional(),
    a: z.array(z.tuple([text(200), value])).max(200).optional(),
    more: count(1e9).optional(),
  })
  .strict();
const frame = z
  .object({
    n: text(120),
    f: count(19),
    l: count(1e6),
    v: z.array(z.tuple([text(200), value])).max(300),
    r: value.optional(),
  })
  .strict();
const step = z
  .object({
    f: count(19),
    l: count(1e6),
    e: z.enum(['line', 'call', 'return', 'exception']),
    o: count(1e7),
    x: text(1000).optional(),
    s: z.array(frame).min(1).max(100),
    h: z.array(z.tuple([count(1e9), heapObject])).max(400),
  })
  .strict();
export const traceSchema = z
  .object({
    v: z.literal(1),
    language: z.enum(['javascript', 'python']),
    files: z
      .array(z.object({ name: text(200), content: text(200_000) }).strict())
      .min(1)
      .max(20),
    entry: count(19),
    output: text(200_000),
    status: z.enum(['ok', 'error', 'limit', 'timeout', 'stopped']),
    error: text(4000).optional(),
    steps: z.array(step).min(1).max(MAX_STEPS),
  })
  .strict()
  .refine((t) => t.entry < t.files.length && t.steps.every((s) => s.f < t.files.length), 'file index out of range');
export type Trace = z.infer<typeof traceSchema>;

export type TraceMeta = { traceId: string; by: string; language: Trace['language']; steps: number; status: Trace['status']; at: string };
type Kept = { meta: TraceMeta; data: Buffer; step: number };

const toBuffer = (data: unknown): Buffer | null => {
  if (Buffer.isBuffer(data)) return data;
  if (data instanceof ArrayBuffer) return Buffer.from(data);
  if (ArrayBuffer.isView(data)) return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  return null;
};

// { sessionId, data: gzipped trace JSON } → the checked trace (and the bytes to pass on), or why not.
export function parseShare(payload: unknown): { sessionId: string; data: Buffer; trace: Trace } | { error: string } {
  if (!payload || typeof payload !== 'object') return { error: 'bad_trace' };
  const p = payload as { sessionId?: unknown; data?: unknown };
  if (typeof p.sessionId !== 'string') return { error: 'bad_trace' };
  const data = toBuffer(p.data);
  if (!data || data.length === 0) return { error: 'bad_trace' };
  if (data.length > MAX_GZIP_BYTES) return { error: 'trace_too_big' };
  let json: string;
  try {
    json = gunzipSync(data, { maxOutputLength: MAX_JSON_BYTES }).toString('utf8');
  } catch (err) {
    return { error: (err as { code?: string }).code === 'ERR_BUFFER_TOO_LARGE' ? 'trace_too_big' : 'bad_trace' };
  }
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return { error: 'bad_trace' };
  }
  const r = traceSchema.safeParse(raw);
  if (!r.success) return { error: 'bad_trace' };
  return { sessionId: p.sessionId, data, trace: r.data };
}

const stepSchema = z.object({ sessionId: z.string(), traceId: z.string().max(64), step: count(MAX_STEPS) }).strip();
export function parseStep(payload: unknown) {
  const r = stepSchema.safeParse(payload);
  return r.success ? r.data : null;
}

// The latest trace of each session and the step it is on.
export function createTraceHub(deps: { now?: () => Date; newId?: () => string } = {}) {
  const now = deps.now ?? (() => new Date());
  const newId = deps.newId ?? (() => crypto.randomUUID());
  const kept = new Map<string, Kept>();

  return {
    share(sessionId: string, by: string, data: Buffer, trace: Trace): TraceMeta {
      const meta: TraceMeta = { traceId: newId(), by, language: trace.language, steps: trace.steps.length, status: trace.status, at: now().toISOString() };
      kept.set(sessionId, { meta, data, step: 0 });
      return meta;
    },
    // Moves to a step of the current trace; false for an old trace or a step it does not have.
    step(sessionId: string, traceId: string, step: number): boolean {
      const k = kept.get(sessionId);
      if (!k || k.meta.traceId !== traceId || step >= k.meta.steps) return false;
      k.step = step;
      return true;
    },
    state(sessionId: string) {
      const k = kept.get(sessionId);
      return k ? { trace: k.meta, data: k.data, step: k.step } : { trace: null, data: null, step: 0 };
    },
    clear(sessionId: string): boolean {
      return kept.delete(sessionId);
    },
    forget(sessionId: string) {
      kept.delete(sessionId);
    },
  };
}
export type TraceHub = ReturnType<typeof createTraceHub>;
