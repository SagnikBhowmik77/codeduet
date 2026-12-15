'use client';

import { useCallback, useEffect, useState } from 'react';
import type { CodeComment, Language, TestCase, TestResult, TestRun } from './api';
import { commentsApi, testsApi } from './api';
import { useSharedList } from './classroom';
import { runQuietly, type RunFiles } from './run';
import { getSocket, useSocketEvent } from './socket';

// The browser half of the code tools (step 9C): test cases and their runs, review comments,
// formatting and lint. Formatting and lint run in this browser with free, open-source tools the
// app serves itself: Prettier and ESLint for JavaScript, Ruff (WebAssembly) for Python.

// ── Test cases ──
export function useTests(sessionId: string) {
  const list = useSharedList<TestCase>(sessionId, 'tests:changed', testsApi.list);
  const { run } = list;
  return {
    ...list,
    add: (t: { name?: string; input?: string; expected?: string }) => run(testsApi.add(sessionId, t)),
    update: (id: string, patch: { name?: string; input?: string; expected?: string }) => run(testsApi.update(sessionId, id, patch)),
    remove: (id: string) => run(testsApi.remove(sessionId, id)),
  };
}

// Output is compared line by line, ignoring spaces at line ends, \r and blank lines at the end.
export function normalizeOutput(s: string) {
  return s
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((l) => l.replace(/\s+$/, ''))
    .join('\n')
    .replace(/\n+$/, '');
}

const MAX_SHARED_OUTPUT = 4000;

// Runs every test case one after another and shares the ticks and crosses with the room. The last
// run (anyone's) is kept by the server for whoever opens the room later.
export function useTestRuns(sessionId: string) {
  const [run, setRun] = useState<TestRun | null>(null);
  const [running, setRunning] = useState<{ done: number; total: number; stop: () => void } | null>(null);

  useEffect(() => {
    const socket = getSocket();
    const sync = () =>
      socket.emit('tests:state', { sessionId }, (reply: { ok?: true; run?: TestRun | null }) => {
        if (reply?.ok && reply.run) setRun((r) => (r && r.at > reply.run!.at ? r : reply.run!));
      });
    // The room is entered on connect as well; ask a moment later.
    const t = setTimeout(sync, 400);
    socket.on('connect', sync);
    return () => {
      clearTimeout(t);
      socket.off('connect', sync);
    };
  }, [sessionId]);
  useSocketEvent<{ sessionId: string; run: TestRun }>('tests:result', (m) => {
    if (m.sessionId === sessionId) setRun(m.run);
  });

  const runAll = useCallback(
    async (tests: TestCase[], code: string, language: Language, by: string, ws?: RunFiles) => {
      if (running || tests.length === 0) return;
      let stopped = false;
      let stopCurrent = () => {};
      const stop = () => {
        stopped = true;
        stopCurrent();
      };
      const results: TestResult[] = [];
      setRunning({ done: 0, total: tests.length, stop });
      for (const t of tests) {
        if (stopped) break;
        const h = runQuietly(language, code, t.input, ws);
        stopCurrent = h.stop;
        const r = await h.done;
        const printed = r.err ? `${r.out}${r.out ? '\n' : ''}${r.err}` : r.out;
        const status: TestResult['status'] =
          r.status === 'timeout' ? 'timeout' : r.status !== 'ok' ? 'error' : normalizeOutput(r.out) === normalizeOutput(t.expected) ? 'pass' : 'fail';
        results.push({ id: t.id, status, output: printed.slice(0, MAX_SHARED_OUTPUT), durationMs: r.durationMs });
        setRunning({ done: results.length, total: tests.length, stop });
      }
      setRunning(null);
      if (stopped) return;
      const mine: TestRun = { sessionId, results, by, at: new Date().toISOString() };
      setRun(mine);
      getSocket().emit('tests:result', { sessionId, results });
    },
    [sessionId, running],
  );

  return { run, running, runAll };
}

// ── Review comments ──
export function useComments(sessionId: string) {
  const list = useSharedList<CodeComment>(sessionId, 'comments:changed', commentsApi.list);
  const { run } = list;
  return {
    ...list,
    start: (thread: { fileId: string; anchor: string | null; line: number; quote: string; body: string }) => run(commentsApi.start(sessionId, thread)),
    reply: (parentId: string, body: string) => run(commentsApi.reply(sessionId, parentId, body)),
    resolve: (id: string, resolved: boolean) => run(commentsApi.resolve(sessionId, id, resolved)),
    remove: (id: string) => run(commentsApi.remove(sessionId, id)),
  };
}
export type CommentsApi = ReturnType<typeof useComments>;

// A thread: its first comment and the replies, oldest first.
export type Thread = { root: CodeComment; replies: CodeComment[] };
export function threadsOf(comments: CodeComment[]): Thread[] {
  const byRoot = new Map<string, Thread>();
  for (const c of comments) if (!c.parentId) byRoot.set(c.id, { root: c, replies: [] });
  for (const c of comments) if (c.parentId) byRoot.get(c.parentId)?.replies.push(c);
  return [...byRoot.values()];
}

// ── Formatting ──
export type FormatResult = { ok: true; code: string } | { ok: false; message: string };

export async function formatCode(code: string, language: Language): Promise<FormatResult> {
  try {
    if (language === 'javascript') {
      const [prettier, babel, estree] = await Promise.all([import('prettier/standalone'), import('prettier/plugins/babel'), import('prettier/plugins/estree')]);
      const out = await prettier.format(code, { parser: 'babel', plugins: [babel, estree], printWidth: 100, singleQuote: true });
      return { ok: true, code: out };
    }
    const ws = await ruff();
    return { ok: true, code: ws.format(code) };
  } catch (e) {
    // A syntax error: say where, without the long code frame.
    const message = String((e as Error)?.message ?? e).split('\n')[0];
    return { ok: false, message: `Could not format: ${message}` };
  }
}

// ── Lint ──
export type LintProblem = {
  severity: 'error' | 'warning';
  message: string;
  rule: string | null;
  line: number;
  column: number;
  endLine: number;
  endColumn: number;
};

// What a JavaScript program here can use besides the language itself (see public/runners/js.worker.js).
const JS_GLOBALS = Object.fromEntries(
  // The runner's globals, and CommonJS for the workspace's files (step 9D).
  ['console', 'prompt', 'readline', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'alert', 'require', 'module', 'exports'].map((g) => [g, 'readonly' as const]),
);
// Common mistakes, not style: style is the formatter's job.
const JS_RULES = {
  'no-undef': 'error',
  'no-const-assign': 'error',
  'no-dupe-keys': 'error',
  'no-dupe-else-if': 'error',
  'no-duplicate-case': 'error',
  'no-func-assign': 'error',
  'no-self-assign': 'error',
  'no-unreachable': 'error',
  'no-unsafe-negation': 'error',
  'use-isnan': 'error',
  'valid-typeof': 'error',
  'no-cond-assign': 'error',
  'no-self-compare': 'warn',
  'no-unused-vars': 'warn',
  'no-constant-condition': 'warn',
  'no-empty': 'warn',
  'no-fallthrough': 'warn',
  'no-loss-of-precision': 'warn',
  'no-sparse-arrays': 'warn',
  'eqeqeq': ['warn', 'smart'],
  'prefer-const': 'warn',
} as const;

type EslintMessage = { severity: number; fatal?: boolean; message: string; ruleId: string | null; line: number; column: number; endLine?: number; endColumn?: number };
let eslint: Promise<{ verify: (code: string) => LintProblem[] }> | null = null;
function javascriptLinter() {
  eslint ??= import('eslint-linter-browserify').then(({ Linter }) => {
    const linter = new Linter({ configType: 'flat' });
    const config = [{ languageOptions: { ecmaVersion: 'latest' as const, sourceType: 'module' as const, globals: JS_GLOBALS }, rules: JS_RULES }];
    return {
      verify: (code: string) =>
        (linter.verify(code, config as never) as EslintMessage[]).map((m) => ({
          severity: m.severity === 2 || m.fatal ? ('error' as const) : ('warning' as const),
          message: m.message,
          rule: m.ruleId ?? null,
          line: m.line,
          column: m.column,
          endLine: m.endLine ?? m.line,
          endColumn: m.endColumn ?? m.column + 1,
        })),
    };
  });
  eslint.catch(() => (eslint = null));
  return eslint;
}

// Ruff, loaded once (10 MB of WebAssembly from /ruff, then cached by the browser).
type RuffWorkspace = { format(code: string): string; check(code: string): RuffDiagnostic[] };
type RuffDiagnostic = { code: string | null; message: string; start_location: { row: number; column: number }; end_location: { row: number; column: number } };
let ruffWorkspace: Promise<RuffWorkspace> | null = null;
function ruff() {
  ruffWorkspace ??= import('@astral-sh/ruff-wasm-web').then(async (m) => {
    await m.default({ module_or_path: '/ruff/ruff_wasm_bg.wasm' });
    // Pyflakes (F), pycodestyle errors (E) and warnings (W), and bugbear (B): likely bugs first.
    return new m.Workspace({ 'line-length': 100, 'indent-width': 4, lint: { select: ['F', 'E4', 'E7', 'E9', 'W6', 'B'] } }, m.PositionEncoding.Utf16) as unknown as RuffWorkspace;
  });
  ruffWorkspace.catch(() => (ruffWorkspace = null));
  return ruffWorkspace;
}

export async function lintCode(code: string, language: Language): Promise<LintProblem[]> {
  if (language === 'javascript') return (await javascriptLinter()).verify(code);
  const ws = await ruff();
  return ws.check(code).map((d) => ({
    // Syntax errors have no rule code.
    severity: d.code === null || d.code.startsWith('E9') || d.code.startsWith('F8') ? 'error' : 'warning',
    message: d.message,
    rule: d.code,
    line: d.start_location.row,
    column: d.start_location.column,
    endLine: d.end_location.row,
    endColumn: d.end_location.column,
  }));
}
