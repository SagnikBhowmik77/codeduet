import { z } from 'zod';
import { LANGUAGES, type Language } from './languages.ts';

// Running code happens in each person's browser (JavaScript in a Web Worker, Python in Pyodide);
// nothing is executed on the server. The server only shares what a run printed, so both people see
// the same output, and keeps each session's latest run in memory so a page refresh still shows it.

export const MAX_OUTPUT_LINES = 500;
export const MAX_LINE_CHARS = 2_000;
export const MAX_OUTPUT_CHARS = 20_000;

export type RunLanguage = Language;
export type RunStatus = 'ok' | 'error' | 'timeout' | 'stopped';
export type OutputLine = { stream: 'out' | 'err'; text: string };

export type Running = { runId: string; by: string; language: RunLanguage; at: string; socketId: string };
export type RunResult = {
  runId: string;
  by: string;
  language: RunLanguage;
  status: RunStatus;
  output: OutputLine[];
  truncated: boolean;
  durationMs: number;
  at: string;
};

const language = z.enum(LANGUAGES);

const startSchema = z.object({ sessionId: z.string(), language }).strip();

const resultSchema = z
  .object({
    sessionId: z.string(),
    runId: z.string().max(64),
    status: z.enum(['ok', 'error', 'timeout', 'stopped']),
    output: z.array(z.object({ stream: z.enum(['out', 'err']), text: z.string() }).strip()).max(5_000),
    truncated: z.boolean().optional(),
    durationMs: z.number().finite().min(0).max(600_000),
  })
  .strip();

export function parseStart(payload: unknown) {
  const r = startSchema.safeParse(payload);
  return r.success ? r.data : null;
}

// Keeps what is shared small: at most MAX_OUTPUT_LINES lines and MAX_OUTPUT_CHARS characters,
// each line cut at MAX_LINE_CHARS. Anything cut off sets `truncated`.
export function parseResult(payload: unknown) {
  const r = resultSchema.safeParse(payload);
  if (!r.success) return null;
  let truncated = Boolean(r.data.truncated);
  let total = 0;
  const output: OutputLine[] = [];
  for (const line of r.data.output) {
    if (output.length >= MAX_OUTPUT_LINES || total >= MAX_OUTPUT_CHARS) {
      truncated = true;
      break;
    }
    let text = line.text.length > MAX_LINE_CHARS ? line.text.slice(0, MAX_LINE_CHARS) : line.text;
    if (text.length < line.text.length) truncated = true;
    if (total + text.length > MAX_OUTPUT_CHARS) {
      text = text.slice(0, MAX_OUTPUT_CHARS - total);
      truncated = true;
    }
    total += text.length;
    output.push({ stream: line.stream, text });
  }
  return { ...r.data, output, truncated, durationMs: Math.round(r.data.durationMs) };
}

// One run at a time per session: starting a new one replaces whatever was running.
export function createRunHub(deps: { now?: () => Date; newId?: () => string } = {}) {
  const now = deps.now ?? (() => new Date());
  const newId = deps.newId ?? (() => crypto.randomUUID());
  const running = new Map<string, Running>();
  const last = new Map<string, RunResult>();

  return {
    start(sessionId: string, by: string, lang: RunLanguage, socketId: string): Running {
      const r = { runId: newId(), by, language: lang, at: now().toISOString(), socketId };
      running.set(sessionId, r);
      return r;
    },

    // Only the run that is going on now, from the socket that started it, can be finished.
    finish(sessionId: string, socketId: string, result: NonNullable<ReturnType<typeof parseResult>>): RunResult | null {
      const r = running.get(sessionId);
      if (!r || r.runId !== result.runId || r.socketId !== socketId) return null;
      running.delete(sessionId);
      const done: RunResult = {
        runId: r.runId,
        by: r.by,
        language: r.language,
        status: result.status,
        output: result.output,
        truncated: result.truncated,
        durationMs: result.durationMs,
        at: now().toISOString(),
      };
      last.set(sessionId, done);
      return done;
    },

    // The socket that started runs went away: those runs will never report back.
    abandon(socketId: string): { sessionId: string; running: Running }[] {
      const gone: { sessionId: string; running: Running }[] = [];
      for (const [sessionId, r] of running) {
        if (r.socketId !== socketId) continue;
        running.delete(sessionId);
        gone.push({ sessionId, running: r });
      }
      return gone;
    },

    state(sessionId: string) {
      const r = running.get(sessionId);
      return {
        running: r ? { runId: r.runId, by: r.by, language: r.language, at: r.at } : null,
        last: last.get(sessionId) ?? null,
      };
    },

    forget(sessionId: string) {
      running.delete(sessionId);
      last.delete(sessionId);
    },
  };
}

export type RunHub = ReturnType<typeof createRunHub>;
