// The languages a session or homework can use, and what each one can do here. Every one runs in
// this browser (public/runners/*.worker.js), never on the server. Keep the list the same as
// server/src/languages.ts and the database rule (db/019).

export const LANGUAGES = ['javascript', 'python', 'typescript', 'lua', 'sql', 'c', 'cpp', 'ruby', 'php', 'go'] as const;
export type Language = (typeof LANGUAGES)[number];

export type LanguageInfo = {
  label: string;
  ext: string; // of the first file: main.<ext>
  monaco: string; // the editor's language id
  comment: string;
  worker: string; // public/runners/…
  module?: boolean; // the worker is an ES module (it imports its runtime)
  compiled?: boolean; // compiled to WebAssembly by cc.worker.js first, then run by this worker
  startLimitMs?: number; // how long loading (and compiling) may take; 30 s when not given
  timeLimitMs: number; // counted from when the program starts, not while the runtime loads
  input: boolean; // reads the Input box (stdin)
  multiFile: boolean; // the entry file can load the session's other files
  tools: boolean; // Step through, Format and lint (JavaScript and Python only)
};

export const LANGUAGE_INFO: Record<Language, LanguageInfo> = {
  javascript: { label: 'JavaScript', ext: 'js', monaco: 'javascript', comment: '//', worker: '/runners/js.worker.js', timeLimitMs: 5_000, input: true, multiFile: true, tools: true },
  python: { label: 'Python', ext: 'py', monaco: 'python', comment: '#', worker: '/runners/py.worker.js', timeLimitMs: 10_000, input: true, multiFile: true, tools: true },
  typescript: { label: 'TypeScript', ext: 'ts', monaco: 'typescript', comment: '//', worker: '/runners/js.worker.js', timeLimitMs: 5_000, input: true, multiFile: true, tools: false },
  lua: { label: 'Lua', ext: 'lua', monaco: 'lua', comment: '--', worker: '/runners/lua.worker.js', timeLimitMs: 5_000, input: true, multiFile: true, tools: false },
  sql: { label: 'SQL', ext: 'sql', monaco: 'sql', comment: '--', worker: '/runners/sql.worker.js', timeLimitMs: 5_000, input: false, multiFile: false, tools: false },
  // Ruby: CRuby compiled to WebAssembly (about 9 MB the first time, then cached).
  ruby: { label: 'Ruby', ext: 'rb', monaco: 'ruby', comment: '#', worker: '/runners/ruby.worker.js', module: true, startLimitMs: 120_000, timeLimitMs: 5_000, input: true, multiFile: true, tools: false },
  // PHP: the PHP 8.4 interpreter compiled to WebAssembly (about 12 MB the first time, then cached).
  php: { label: 'PHP', ext: 'php', monaco: 'php', comment: '//', worker: '/runners/php.worker.js', module: true, startLimitMs: 120_000, timeLimitMs: 5_000, input: true, multiFile: true, tools: false },
  // Go: Yaegi, the Go interpreter, compiled to WebAssembly (about 8 MB the first time, then cached).
  go: { label: 'Go', ext: 'go', monaco: 'go', comment: '//', worker: '/runners/go.worker.js', module: true, startLimitMs: 120_000, timeLimitMs: 10_000, input: true, multiFile: true, tools: false },
  // C and C++: Clang compiles in the browser; the first run downloads it (about 27 MB, then cached).
  c: { label: 'C', ext: 'c', monaco: 'c', comment: '//', worker: '/runners/wasi.worker.js', compiled: true, startLimitMs: 180_000, timeLimitMs: 5_000, input: true, multiFile: true, tools: false },
  cpp: { label: 'C++', ext: 'cpp', monaco: 'cpp', comment: '//', worker: '/runners/wasi.worker.js', compiled: true, startLimitMs: 180_000, timeLimitMs: 5_000, input: true, multiFile: true, tools: false },
};

export const isLanguage = (x: unknown): x is Language => typeof x === 'string' && (LANGUAGES as readonly string[]).includes(x);
export const languageLabel = (l: Language) => LANGUAGE_INFO[l].label;
export const hasTools = (l: Language): l is 'javascript' | 'python' => LANGUAGE_INFO[l].tools;

// A file name's language, from its extension (null for other files, such as notes.md).
export function languageOfFile(name: string): Language | null {
  const ext = name.toLowerCase().split('.').pop() ?? '';
  if (ext === 'mjs' || ext === 'cjs') return 'javascript';
  if (ext === 'cc' || ext === 'cxx') return 'cpp';
  return LANGUAGES.find((l) => LANGUAGE_INFO[l].ext === ext) ?? null;
}
