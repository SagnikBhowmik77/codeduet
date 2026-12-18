'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Language } from './api';
import { LANGUAGE_INFO } from './languages';
import { getSocket } from './socket';

// Running code: everything executes in this browser, in a Web Worker (public/runners/*.worker.js),
// never on the server. When the run ends, its output is sent over the socket so the other person
// sees the same thing; the server keeps the latest one so a refresh still shows it.

export type RunStatus = 'ok' | 'error' | 'timeout' | 'stopped';
export type OutputLine = { stream: 'out' | 'err'; text: string };
export type RunResult = {
  runId: string | null;
  by: string;
  language: Language;
  status: RunStatus;
  output: OutputLine[];
  truncated: boolean;
  durationMs: number;
  at: string;
};

// Time limits, counted from when the program starts (not while its runtime is loading).
export const TIME_LIMIT_MS = Object.fromEntries(Object.entries(LANGUAGE_INFO).map(([l, i]) => [l, i.timeLimitMs])) as Record<Language, number>;
// A one-run worker says "started" once its runtime has loaded; if it never does, give up.
const START_LIMIT_MS = 30_000;
const startFailed = (language: Language) => `Could not start ${LANGUAGE_INFO[language].label}. Check your connection and press Run again.`;

// What the server accepts (see server/src/run.ts); longer output is cut before sharing.
const SHARE_MAX_LINES = 500;
const SHARE_MAX_CHARS = 20_000;

type Phase = 'loading' | 'running';
type Ending = { status: RunStatus; durationMs: number; truncated: boolean };
type Handle = { done: Promise<Ending>; stop: () => void };
// The workspace's files (step 9D), so the entry file can import the others; entry is its name.
export type RunFiles = { files: { name: string; content: string }[]; entry: string };

// ── The workers ──

let python: { worker: Worker; ready: Promise<void> } | null = null;

function pythonWorker(): { worker: Worker; ready: Promise<void> } {
  if (python) return python;
  const worker = new Worker('/runners/py.worker.js', { type: 'module' });
  const ready = new Promise<void>((resolve, reject) => {
    const on = (e: MessageEvent) => {
      if (e.data?.type === 'ready') resolve();
      else if (e.data?.type === 'failed') reject(new Error(e.data.text));
      else return;
      worker.removeEventListener('message', on);
    };
    worker.addEventListener('message', on);
    worker.addEventListener('error', () => reject(new Error('Could not start Python.')), { once: true });
  });
  ready.catch(() => {
    worker.terminate();
    if (python?.worker === worker) python = null;
  });
  python = { worker, ready };
  return python;
}

// A Python program that did not finish leaves Pyodide busy: throw the worker away (the next run
// loads it again, from the browser's cache).
function killPython() {
  python?.worker.terminate();
  python = null;
}

// Starts Python loading early (the first load downloads about 10 MB, then the browser caches it).
export function warmUpPython() {
  pythonWorker();
}

// C and C++: one compiler worker (Clang), kept loaded between runs. It only compiles; each compiled
// program runs in its own wasi.worker.js, ended after the time limit like the other languages.
let compiler: Worker | null = null;
let compileId = 0;
function compilerWorker(): Worker {
  compiler ??= new Worker('/runners/cc.worker.js', { type: 'module' });
  return compiler;
}
function killCompiler() {
  compiler?.terminate();
  compiler = null;
}

// Starts a language's runtime loading early, when the editor opens: Python (about 10 MB) and the
// C/C++ compiler (about 27 MB) are downloaded once, then the browser caches them.
export function warmUp(language: Language) {
  if (language === 'python') pythonWorker();
  else if (LANGUAGE_INFO[language].compiled) compilerWorker();
}

// echo: Python writes each input line into the output, as a terminal shows it; test runs turn it
// off so the output can be compared with the expected output.
function runLocally(language: Language, code: string, stdin: string, onLine: (l: OutputLine) => void, onPhase: (p: Phase) => void, ws?: RunFiles, echo = true): Handle {
  let finish!: (r: Ending) => void;
  const done = new Promise<Ending>((resolve) => (finish = resolve));
  let started = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let over = false;
  let worker: Worker | null = null;

  let startup: ReturnType<typeof setTimeout> | null = null;

  const end = (status: RunStatus, truncated = false) => {
    if (over) return;
    over = true;
    if (timer) clearTimeout(timer);
    if (startup) clearTimeout(startup);
    worker?.removeEventListener('message', onMessage);
    const durationMs = started ? performance.now() - started : 0;
    if (language !== 'python') worker?.terminate(); // one program per worker
    else if (status === 'timeout' || status === 'stopped') killPython();
    finish({ status, durationMs, truncated });
  };

  const begin = () => {
    if (timer || over) return;
    if (startup) clearTimeout(startup);
    started = performance.now();
    onPhase('running');
    timer = setTimeout(() => {
      onLine({ stream: 'err', text: `Stopped: the program ran for more than ${TIME_LIMIT_MS[language] / 1000} seconds.` });
      end('timeout');
    }, TIME_LIMIT_MS[language]);
  };

  function onMessage(e: MessageEvent) {
    const m = e.data as { type: string; text?: string; status?: RunStatus };
    if (m.type === 'out' || m.type === 'err') onLine({ stream: m.type, text: m.text ?? '' });
    else if (m.type === 'started') begin();
    else if (m.type === 'done') end(m.status === 'error' ? 'error' : 'ok');
    else if (m.type === 'failed') {
      onLine({ stream: 'err', text: m.text || startFailed(language) });
      end('error');
    } else if (m.type === 'limit') {
      onLine({ stream: 'err', text: 'Stopped: the program printed too much output.' });
      end('stopped', true);
    }
  }

  const info = LANGUAGE_INFO[language];
  // One worker per run (every language but Python), told what to run by `message`.
  const runWorker = (message: unknown, transfer: Transferable[] = []) => {
    worker = new Worker(info.worker, { type: info.module ? 'module' : 'classic' });
    worker.addEventListener('message', onMessage);
    worker.addEventListener('error', (e) => {
      e.preventDefault();
      onLine({ stream: 'err', text: startFailed(language) });
      end('error');
    });
    worker.postMessage(message, transfer);
  };

  if (language !== 'python') {
    // The time limit starts when the worker says "started" (begin), after its runtime has loaded
    // (and, for C and C++, after the program has compiled).
    onPhase(language === 'javascript' ? 'running' : 'loading');
    startup = setTimeout(() => {
      onLine({ stream: 'err', text: startFailed(language) });
      if (info.compiled) killCompiler(); // a compile that never ends: start the compiler afresh
      end('error');
    }, info.startLimitMs ?? START_LIMIT_MS);
    if (info.compiled) {
      // C and C++: compile first (the files as the editor has them, `code` as the entry file).
      const entry = ws?.entry ?? `main.${info.ext}`;
      const files = [...(ws?.files ?? []).filter((f) => f.name !== entry), { name: entry, content: code }];
      const id = ++compileId;
      const cc = compilerWorker();
      const onCompiled = (e: MessageEvent) => {
        const m = e.data as { type: string; id: number; wasm?: ArrayBuffer; text?: string; warnings?: string };
        if (m.id !== id) return;
        cc.removeEventListener('message', onCompiled);
        if (over) return;
        if (m.type === 'compiled' && m.wasm) {
          for (const text of m.warnings ? m.warnings.split('\n') : []) onLine({ stream: 'err', text });
          runWorker({ wasm: m.wasm, stdin }, [m.wasm]);
        } else {
          for (const text of (m.text || startFailed(language)).split('\n')) onLine({ stream: 'err', text });
          if (m.type === 'failed') killCompiler();
          end('error');
        }
      };
      cc.addEventListener('message', onCompiled);
      cc.postMessage({ id, lang: language, files, entry });
    } else {
      runWorker({ code, stdin, files: ws?.files, entry: ws?.entry, lang: language });
    }
  } else {
    onPhase('loading');
    const py = pythonWorker();
    worker = py.worker;
    py.ready.then(
      () => {
        if (over) return;
        worker!.addEventListener('message', onMessage);
        worker!.postMessage({ code, stdin, files: ws?.files, entry: ws?.entry, echo });
      },
      (err: Error) => {
        onLine({ stream: 'err', text: err.message || 'Could not load Python.' });
        end('error');
      },
    );
  }

  return {
    done,
    stop: () => {
      if (over) return;
      onLine({ stream: 'err', text: 'Stopped.' });
      end('stopped');
    },
  };
}

// One run for a test case (step 9C): the same sandbox and time limits as ▶ Run, but nothing is
// shown or shared while it runs. Resolves to what it printed.
export type QuietRun = { status: RunStatus; out: string; err: string; durationMs: number };
export function runQuietly(language: Language, code: string, stdin: string, ws?: RunFiles): { done: Promise<QuietRun>; stop: () => void } {
  const out: string[] = [];
  const err: string[] = [];
  const h = runLocally(language, code, stdin, (l) => (l.stream === 'out' ? out : err).push(l.text), () => {}, ws, false);
  return {
    done: h.done.then((end) => ({ status: end.status, out: out.join('\n'), err: err.join('\n'), durationMs: Math.round(end.durationMs) })),
    stop: h.stop,
  };
}

// ── Shared state for a session ──

export type RunState = {
  // This tab's own run, while it goes on.
  phase: Phase | null;
  // Someone else's run, while it goes on (only who and which language are known).
  othersRun: { by: string; language: Language } | null;
  // The latest finished run (anyone's), and this tab's own output as it prints.
  result: RunResult | null;
  live: OutputLine[] | null;
};

function forSharing(output: OutputLine[]) {
  const kept: OutputLine[] = [];
  let total = 0;
  for (const line of output) {
    if (kept.length >= SHARE_MAX_LINES || total + line.text.length > SHARE_MAX_CHARS) return { output: kept, truncated: true };
    kept.push(line);
    total += line.text.length;
  }
  return { output: kept, truncated: false };
}

export function useRun(sessionId: string, meId: string) {
  const [state, setState] = useState<RunState>({ phase: null, othersRun: null, result: null, live: null });
  const handle = useRef<Handle | null>(null);
  const buffer = useRef<OutputLine[]>([]);
  const frame = useRef<number | null>(null);

  // Latest state from the server (on mount and after every reconnect).
  useEffect(() => {
    const socket = getSocket();
    const sync = () => {
      socket.emit('run:state', { sessionId }, (reply: { ok?: true; running?: { by: string; language: Language } | null; last?: RunResult | null }) => {
        if (!reply?.ok) return;
        setState((s) => {
          if (s.phase) return s; // our own run is on screen
          const result = reply.last && (!s.result || reply.last.at > s.result.at) ? reply.last : s.result;
          const othersRun = reply.running && reply.running.by !== meId ? { by: reply.running.by, language: reply.running.language } : null;
          return { ...s, result, othersRun };
        });
      });
    };
    // A short wait: the room is entered on connect as well, and run:state needs that first.
    let pending: ReturnType<typeof setTimeout> | null = null;
    const syncSoon = () => {
      if (pending) clearTimeout(pending);
      pending = setTimeout(sync, 300);
    };
    const onStarted = (m: { sessionId: string; by: string; language: Language }) => {
      if (m.sessionId === sessionId) setState((s) => ({ ...s, othersRun: { by: m.by, language: m.language } }));
    };
    const onResult = (m: { sessionId: string; result: RunResult }) => {
      if (m.sessionId !== sessionId) return;
      // While our own run is printing, keep it on screen.
      setState((s) => (s.phase ? { ...s, othersRun: null } : { ...s, othersRun: null, result: m.result }));
    };
    const onAbandoned = (m: { sessionId: string }) => {
      if (m.sessionId === sessionId) setState((s) => ({ ...s, othersRun: null }));
    };
    socket.on('connect', syncSoon);
    socket.on('run:started', onStarted);
    socket.on('run:result', onResult);
    socket.on('run:abandoned', onAbandoned);
    if (socket.connected) syncSoon();
    return () => {
      if (pending) clearTimeout(pending);
      socket.off('connect', syncSoon);
      socket.off('run:started', onStarted);
      socket.off('run:result', onResult);
      socket.off('run:abandoned', onAbandoned);
    };
  }, [sessionId, meId]);

  // Stop a run when leaving the page.
  useEffect(() => () => handle.current?.stop(), []);

  const run = useCallback(
    async (code: string, language: Language, stdin: string, ws?: RunFiles) => {
      if (handle.current) return;
      buffer.current = [];
      setState((s) => ({ ...s, phase: language === 'javascript' ? 'running' : 'loading', live: [] }));
      const socket = getSocket();
      // Tell the other person; if the server cannot be reached, the run still happens here.
      const runId: string | null = socket.connected
        ? await socket
            .timeout(3000)
            .emitWithAck('run:start', { sessionId, language })
            .then((r: { ok?: true; runId?: string }) => r.runId ?? null)
            .catch(() => null)
        : null;

      const flush = () => {
        frame.current = null;
        setState((s) => ({ ...s, live: buffer.current.slice() }));
      };
      const h = runLocally(
        language,
        code,
        stdin,
        (line) => {
          buffer.current.push(line);
          if (frame.current === null) frame.current = requestAnimationFrame(flush);
        },
        (phase) => setState((s) => ({ ...s, phase })),
        ws,
      );
      handle.current = h;
      const end = await h.done;
      handle.current = null;
      if (frame.current !== null) cancelAnimationFrame(frame.current);
      frame.current = null;

      const result: RunResult = {
        runId,
        by: meId,
        language,
        status: end.status,
        output: buffer.current.slice(),
        truncated: end.truncated,
        durationMs: Math.round(end.durationMs),
        at: new Date().toISOString(),
      };
      setState((s) => ({ ...s, phase: null, live: null, result }));
      if (runId) {
        const shared = forSharing(result.output);
        socket.emit('run:result', {
          sessionId,
          runId,
          status: end.status,
          output: shared.output,
          truncated: end.truncated || shared.truncated,
          durationMs: result.durationMs,
        });
      }
    },
    [sessionId, meId],
  );

  const stop = useCallback(() => handle.current?.stop(), []);
  const clear = useCallback(() => setState((s) => (s.phase ? s : { ...s, result: null })), []);

  return { ...state, run, stop, clear };
}

// ── Step-through (step 9F) ──

// A trace runs the program more slowly (every step is recorded), so it gets longer.
export const TRACE_TIME_LIMIT_MS: Record<TraceLanguage, number> = { javascript: 10_000, python: 15_000 };
export type TraceLanguage = 'javascript' | 'python';

export type RawTrace = { status: 'ok' | 'error' | 'limit'; error?: string; output: string; steps: unknown[] };
export type TraceOutcome = { ok: true; raw: RawTrace } | { ok: false; error: string };
export type TracePhase = Phase;

// Runs code that records its own trace: JavaScript already instrumented by lib/jsTrace.ts, Python
// as it is (the Python worker traces it with pytracer.py). `files` and `entry` as for a run.
export function traceLocally(
  language: TraceLanguage,
  code: string,
  stdin: string,
  ws: RunFiles,
  onPhase: (p: Phase) => void,
): { done: Promise<TraceOutcome>; stop: () => void } {
  let finish!: (r: TraceOutcome) => void;
  const done = new Promise<TraceOutcome>((resolve) => (finish = resolve));
  let worker: Worker | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let over = false;

  let startup: ReturnType<typeof setTimeout> | null = null;
  const end = (outcome: TraceOutcome, kill: boolean) => {
    if (over) return;
    over = true;
    if (timer) clearTimeout(timer);
    if (startup) clearTimeout(startup);
    worker?.removeEventListener('message', onMessage);
    if (language === 'javascript') worker?.terminate();
    else if (kill) killPython();
    finish(outcome);
  };
  const begin = () => {
    if (timer || over) return;
    if (startup) clearTimeout(startup);
    onPhase('running');
    timer = setTimeout(
      () => end({ ok: false, error: `Stopped: the program ran for more than ${TRACE_TIME_LIMIT_MS[language] / 1000} seconds without finishing.` }, true),
      TRACE_TIME_LIMIT_MS[language],
    );
  };

  function onMessage(e: MessageEvent) {
    const m = e.data as { type: string; json?: string; text?: string };
    if (m.type === 'started') begin();
    else if (m.type === 'trace') {
      let raw: RawTrace;
      try {
        raw = JSON.parse(m.json ?? '') as RawTrace;
      } catch {
        end({ ok: false, error: 'The trace could not be read.' }, true);
        return;
      }
      // Past the step limit the program may still be running: end it.
      end({ ok: true, raw }, raw.status === 'limit');
    } else if (m.type === 'trace-failed') end({ ok: false, error: m.text || 'Step-through failed.' }, false);
    else if (m.type === 'done') end({ ok: false, error: 'The program ended without a trace.' }, false);
  }

  const traceNames = ws.files.map((f) => f.name);
  if (language === 'javascript') {
    worker = new Worker('/runners/js.worker.js');
    worker.addEventListener('message', onMessage);
    worker.addEventListener('error', (e) => {
      e.preventDefault();
      end({ ok: false, error: 'Could not start JavaScript.' }, true);
    });
    onPhase('running');
    startup = setTimeout(() => end({ ok: false, error: startFailed('javascript') }, true), START_LIMIT_MS);
    worker.postMessage({ mode: 'trace', code, stdin, files: ws.files, entry: ws.entry, traceNames });
  } else {
    onPhase('loading');
    const py = pythonWorker();
    worker = py.worker;
    py.ready.then(
      () => {
        if (over) return;
        worker!.addEventListener('message', onMessage);
        worker!.postMessage({ mode: 'trace', code, stdin, files: ws.files, entry: ws.entry });
      },
      (err: Error) => end({ ok: false, error: err.message || 'Could not load Python.' }, false),
    );
  }
  return { done, stop: () => end({ ok: false, error: 'Stopped.' }, true) };
}
