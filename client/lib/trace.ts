'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Language } from './api';
import { instrument } from './jsTrace';
import { traceLocally, type RunFiles, type TracePhase } from './run';
import { getSocket } from './socket';

// Step-through (step 9F): record a trace of the shared code in this browser, show it step by step,
// and share it with the other person (while the session is live) so you can both follow the
// same step. The format is the one in server/src/trace.ts.

export type Value = { p: string } | { r: number };
export type HeapObject = {
  k: string; // list, tuple, set, dict, array, map, object, function, class
  t: string;
  i?: Value[];
  e?: [Value, Value][];
  a?: [string, Value][];
  more?: number;
};
export type Frame = { n: string; f: number; l: number; v: [string, Value][]; r?: Value };
export type Step = { f: number; l: number; e: 'line' | 'call' | 'return' | 'exception'; o: number; x?: string; s: Frame[]; h: [number, HeapObject][] };
export type Trace = {
  v: 1;
  language: Language;
  files: { name: string; content: string }[];
  entry: number;
  output: string;
  status: 'ok' | 'error' | 'limit' | 'timeout' | 'stopped';
  error?: string;
  steps: Step[];
};
export type TraceMeta = { traceId: string; by: string; language: Language; steps: number; status: Trace['status']; at: string };

const MAX_SHARE_BYTES = 900_000; // what the server takes (gzipped)
const STEP_SEND_GAP_MS = 80;

// ── gzip, with the browser's own CompressionStream ──

async function pipe(bytes: Uint8Array, stream: CompressionStream | DecompressionStream) {
  const out = new Blob([bytes as BlobPart]).stream().pipeThrough(stream);
  return new Uint8Array(await new Response(out).arrayBuffer());
}
export const gzipText = (text: string) => pipe(new TextEncoder().encode(text), new CompressionStream('gzip'));
export async function gunzipText(data: ArrayBuffer | Uint8Array) {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  return new TextDecoder().decode(await pipe(bytes, new DecompressionStream('gzip')));
}

// ── Recording ──

const isScript = (name: string) => /\.(c|m)?js$/i.test(name);

export async function recordTrace(
  language: Language,
  ws: RunFiles,
  stdin: string,
  onPhase: (p: TracePhase | 'preparing') => void,
  setStop: (stop: (() => void) | null) => void,
): Promise<{ ok: true; trace: Trace } | { ok: false; error: string }> {
  if (language !== 'javascript' && language !== 'python') return { ok: false, error: 'Step through works for JavaScript and Python only' };
  const entryIndex = Math.max(0, ws.files.findIndex((f) => f.name === ws.entry));
  let files = ws.files;
  if (language === 'javascript') {
    onPhase('preparing');
    const prepared: { name: string; content: string }[] = [];
    for (const [i, f] of ws.files.entries()) {
      if (!isScript(f.name)) {
        prepared.push(f);
        continue;
      }
      const r = await instrument(f.content, i);
      if (!r.ok) return { ok: false, error: ws.files.length > 1 ? `${f.name}: ${r.error}` : r.error };
      prepared.push({ name: f.name, content: r.code });
    }
    files = prepared;
  }
  const h = traceLocally(language, files[entryIndex].content, stdin, { files, entry: ws.entry }, onPhase);
  setStop(h.stop);
  const out = await h.done;
  setStop(null);
  if (!out.ok) return out;
  if (!out.raw.steps.length) return { ok: false, error: out.raw.error ?? 'Nothing ran, so there is nothing to step through.' };
  return {
    ok: true,
    trace: {
      v: 1,
      language,
      files: ws.files.map(({ name, content }) => ({ name, content })),
      entry: entryIndex,
      output: out.raw.output,
      status: out.raw.status,
      ...(out.raw.error ? { error: out.raw.error } : {}),
      steps: out.raw.steps as Step[],
    },
  };
}

// ── The shared step-through of a session ──

const SHARE_ERRORS: Record<string, string> = {
  too_fast: 'You shared one a moment ago, so only you see this trace.',
  trace_too_big: 'This trace is too big to share, so only you see it.',
  not_live: 'The session is not live, so only you see this trace.',
};

export function useTrace(sessionId: string, live: boolean) {
  const [view, setView] = useState<{ trace: Trace; meta: TraceMeta | null } | null>(null);
  const [step, setStep] = useState(0);
  const [open, setOpen] = useState(false);
  const [follow, setFollow] = useState(true);
  const [phase, setPhase] = useState<TracePhase | 'preparing' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const stopRef = useRef<(() => void) | null>(null);
  const metaRef = useRef<TraceMeta | null>(null);
  const followRef = useRef(follow);
  useEffect(() => {
    metaRef.current = view?.meta ?? null;
    followRef.current = follow;
  });

  // Someone else's trace, and the step they move to.
  useEffect(() => {
    const socket = getSocket();
    const adopt = async (meta: TraceMeta, data: ArrayBuffer | Uint8Array, at: number, show: boolean) => {
      try {
        const trace = JSON.parse(await gunzipText(data)) as Trace;
        setView({ trace, meta });
        setStep(Math.min(Math.max(0, at), trace.steps.length - 1));
        setNote(null);
        setError(null);
        if (show) {
          setFollow(true);
          setOpen(true);
        }
      } catch {
        // A trace this browser cannot read: keep what is on screen.
      }
    };
    const onShared = (m: { sessionId: string; trace: TraceMeta; data: ArrayBuffer }) => {
      if (m.sessionId === sessionId) void adopt(m.trace, m.data, 0, followRef.current);
    };
    const onStep = (m: { sessionId: string; traceId: string; step: number }) => {
      if (m.sessionId === sessionId && followRef.current && metaRef.current?.traceId === m.traceId) setStep(m.step);
    };
    const onCleared = (m: { sessionId: string }) => {
      if (m.sessionId !== sessionId || !metaRef.current) return;
      setView(null);
      setOpen(false);
    };
    // After a refresh or a reconnect: the latest trace, ready to open (not opened by itself).
    let pending: ReturnType<typeof setTimeout> | null = null;
    const sync = () =>
      socket.emit('trace:state', { sessionId }, (r: { ok?: true; trace?: TraceMeta | null; data?: ArrayBuffer | null; step?: number }) => {
        if (r?.ok && r.trace && r.data && metaRef.current?.traceId !== r.trace.traceId) void adopt(r.trace, r.data, r.step ?? 0, false);
      });
    const syncSoon = () => {
      if (pending) clearTimeout(pending);
      pending = setTimeout(sync, 300);
    };
    socket.on('trace:shared', onShared);
    socket.on('trace:step', onStep);
    socket.on('trace:cleared', onCleared);
    socket.on('connect', syncSoon);
    if (socket.connected) syncSoon();
    return () => {
      if (pending) clearTimeout(pending);
      socket.off('trace:shared', onShared);
      socket.off('trace:step', onStep);
      socket.off('trace:cleared', onCleared);
      socket.off('connect', syncSoon);
    };
  }, [sessionId]);

  // Moving: sent to the other person while following, at most every STEP_SEND_GAP_MS (the last
  // move always goes).
  const sendTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingStep = useRef<number | null>(null);
  const lastSent = useRef(0);
  const goTo = useCallback(
    (n: number) => {
      setStep(n);
      const meta = metaRef.current;
      if (!meta || !followRef.current) return;
      pendingStep.current = n;
      if (sendTimer.current) return;
      sendTimer.current = setTimeout(
        () => {
          sendTimer.current = null;
          const at = pendingStep.current;
          pendingStep.current = null;
          if (at === null || metaRef.current?.traceId !== meta.traceId) return;
          lastSent.current = Date.now();
          getSocket().emit('trace:step', { sessionId, traceId: meta.traceId, step: at });
        },
        Math.max(0, STEP_SEND_GAP_MS - (Date.now() - lastSent.current)),
      );
    },
    [sessionId],
  );
  useEffect(() => () => {
    if (sendTimer.current) clearTimeout(sendTimer.current);
    stopRef.current?.();
  }, []);

  const start = useCallback(
    async (language: Language, ws: RunFiles, stdin: string) => {
      if (stopRef.current) return;
      setError(null);
      setNote(null);
      const result = await recordTrace(language, ws, stdin, setPhase, (stop) => (stopRef.current = stop));
      setPhase(null);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      const trace = result.trace;
      setView({ trace, meta: null });
      setStep(0);
      setFollow(true);
      setOpen(true);
      if (!live) return; // after the session, a trace is only for you
      const data = await gzipText(JSON.stringify(trace));
      if (data.byteLength > MAX_SHARE_BYTES) {
        setNote(SHARE_ERRORS.trace_too_big);
        return;
      }
      const reply = (await getSocket()
        .timeout(8000)
        .emitWithAck('trace:share', { sessionId, data })
        .catch(() => null)) as { ok?: true; trace?: TraceMeta; error?: string } | null;
      if (reply?.ok && reply.trace) {
        const meta = reply.trace;
        setView((v) => (v && v.trace === trace ? { trace, meta } : v));
      } else setNote(SHARE_ERRORS[reply?.error ?? ''] ?? 'This trace could not be shared, so only you see it.');
    },
    [sessionId, live],
  );

  return {
    trace: view?.trace ?? null,
    meta: view?.meta ?? null,
    step,
    open,
    follow,
    phase,
    error,
    note,
    start,
    stop: () => stopRef.current?.(),
    goTo,
    show: () => setOpen(true),
    close: () => setOpen(false),
    setFollow: (on: boolean) => {
      setFollow(on);
      followRef.current = on;
    },
    clearError: () => setError(null),
  };
}
export type TraceState = ReturnType<typeof useTrace>;
