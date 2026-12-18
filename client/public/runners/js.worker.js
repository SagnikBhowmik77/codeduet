// Runs one JavaScript program away from the page, in a Web Worker: no DOM, no access to the
// page's state, and no network (fetch, XHR, WebSocket and importScripts are switched off first).
// The page ends it after a time limit, so an endless loop cannot freeze the tab.
//
// Page → worker: { code, stdin, files?, entry? }   stdin: lines that prompt() / readline() hand out
//                in order; files: [{ name, content }] of the workspace, entry: the name of `code`
// Worker → page: { type: 'out' | 'err', text } for each printed line, then
//                { type: 'done', status: 'ok' | 'error' } when the program and its timers are done,
//                or { type: 'limit' } when it printed too much.
// Step-through (step 9F): { mode: 'trace', code, stdin, files?, entry?, traceNames } where the code
//                and files were instrumented by the page (client/lib/jsTrace.ts) and traceNames are
//                the file names in trace order. The recorder (js.tracer.js) posts
//                { type: 'trace', json } once, when the program ends or reaches the step limit.
'use strict';

const MAX_LINES = 1000;
const MAX_CHARS = 100_000;
let lines = 0;
let chars = 0;
let stopped = false;
let tracer = null; // the step-through recorder, only in trace mode
let lastError = null;

function emit(type, text) {
  if (tracer) tracer.write(`${text}\n`);
  if (stopped) return;
  lines += 1;
  chars += text.length;
  if (lines > MAX_LINES || chars > MAX_CHARS) {
    stopped = true;
    postMessage({ type: 'limit' });
    return;
  }
  postMessage({ type, text });
}

// Prints values roughly the way browser and Node consoles do.
function format(value, depth = 0, seen = new WeakSet()) {
  const t = typeof value;
  if (value === null) return 'null';
  if (t === 'undefined') return 'undefined';
  if (t === 'string') return depth === 0 ? value : JSON.stringify(value);
  if (t === 'number' || t === 'boolean') return Object.is(value, -0) ? '-0' : String(value);
  if (t === 'bigint') return `${value}n`;
  if (t === 'symbol') return value.toString();
  if (t === 'function') return value.name ? `[Function: ${value.name}]` : '[Function (anonymous)]';
  if (value instanceof Error) return describeError(value);
  if (seen.has(value)) return '[Circular]';
  if (depth > 3) return Array.isArray(value) ? '[Array]' : '[Object]';
  seen.add(value);
  try {
    if (Array.isArray(value)) {
      const items = value.slice(0, 100).map((v) => format(v, depth + 1, seen));
      if (value.length > 100) items.push(`... ${value.length - 100} more items`);
      return items.length ? `[ ${items.join(', ')} ]` : '[]';
    }
    if (value instanceof Map) {
      const items = [...value].slice(0, 100).map(([k, v]) => `${format(k, depth + 1, seen)} => ${format(v, depth + 1, seen)}`);
      return `Map(${value.size}) { ${items.join(', ')} }`;
    }
    if (value instanceof Set) {
      const items = [...value].slice(0, 100).map((v) => format(v, depth + 1, seen));
      return `Set(${value.size}) { ${items.join(', ')} }`;
    }
    if (value instanceof Date) return isNaN(value) ? 'Invalid Date' : value.toISOString();
    if (value instanceof RegExp) return String(value);
    if (value instanceof Promise) return 'Promise { <pending> }';
    const name = value.constructor && value.constructor !== Object ? `${value.constructor.name} ` : '';
    const keys = Object.keys(value);
    const items = keys.slice(0, 100).map((k) => `${/^[A-Za-z_$][\w$]*$/.test(k) ? k : JSON.stringify(k)}: ${format(value[k], depth + 1, seen)}`);
    if (keys.length > 100) items.push(`... ${keys.length - 100} more`);
    return items.length ? `${name}{ ${items.join(', ')} }` : `${name}{}`;
  } finally {
    seen.delete(value);
  }
}

let indent = '';
const print = (stream) => (...args) => {
  const text = args.map((a) => format(a)).join(' ');
  for (const line of text.split('\n')) emit(stream, indent + line);
};

const counts = new Map();
const timers = new Map();
const console = {
  log: print('out'),
  info: print('out'),
  debug: print('out'),
  warn: print('err'),
  error: print('err'),
  trace: print('err'),
  dir: (v) => print('out')(v),
  table: (data) => {
    if (data && typeof data === 'object') {
      for (const [k, v] of Object.entries(data)) print('out')(`${k}:`, v);
    } else print('out')(data);
  },
  assert: (ok, ...args) => {
    if (!ok) print('err')('Assertion failed' + (args.length ? ':' : ''), ...args);
  },
  count: (label = 'default') => {
    const n = (counts.get(label) ?? 0) + 1;
    counts.set(label, n);
    print('out')(`${label}: ${n}`);
  },
  countReset: (label = 'default') => counts.delete(label),
  time: (label = 'default') => timers.set(label, performance.now()),
  timeEnd: (label = 'default') => {
    const start = timers.get(label);
    if (start === undefined) return print('err')(`Timer '${label}' does not exist`);
    timers.delete(label);
    print('out')(`${label}: ${(performance.now() - start).toFixed(3)}ms`);
  },
  timeLog: (label = 'default', ...args) => {
    const start = timers.get(label);
    if (start !== undefined) print('out')(`${label}: ${(performance.now() - start).toFixed(3)}ms`, ...args);
  },
  group: (...args) => {
    if (args.length) print('out')(...args);
    indent += '  ';
  },
  groupEnd: () => {
    indent = indent.slice(2);
  },
  clear: () => {},
};
console.groupCollapsed = console.group;

// The program runs inside a generated function: its header takes 2 lines and the 'use strict'
// line one more, so line numbers in stack traces are 3 more than in the editor.
// Each file is named in stack traces by its "//# sourceURL=" (see onmessage); the first frame in
// one of the session's files is where the error happened.
const WRAPPER_LINES = 3;
let entryFile = 'main.js';
const userFiles = new Set();
function placeOf(err) {
  for (const [, name, line] of String(err && err.stack).matchAll(/([^\s()]+):(\d+):\d+/g)) {
    if (userFiles.has(name) || name === '<anonymous>') {
      const n = Number(line) - WRAPPER_LINES;
      return n > 0 ? { name, line: n } : null;
    }
  }
  return null;
}
function describeError(err) {
  const at = placeOf(err);
  const where = !at ? '' : at.name === entryFile || at.name === '<anonymous>' ? ` (line ${at.line})` : ` (${at.name} line ${at.line})`;
  return `${err.name}: ${err.message}${where}`;
}

let failed = false;
function report(err) {
  if (tracer && tracer.isHalt(err)) return; // the step limit, not the program's own error
  if (tracer) {
    tracer.uncaught(err);
    lastError = `Uncaught ${err instanceof Error ? describeError(err) : format(err, 1)}`;
  }
  failed = true;
  emit('err', `Uncaught ${err instanceof Error ? describeError(err) : format(err, 1)}`);
}

// Timers the program sets are counted, so "done" waits for them (setInterval runs until the
// time limit unless it is cleared).
const realSetTimeout = self.setTimeout.bind(self);
const realClearTimeout = self.clearTimeout.bind(self);
const realSetInterval = self.setInterval.bind(self);
const realClearInterval = self.clearInterval.bind(self);
const live = new Set();
let bodyDone = false;

function settle() {
  if (!bodyDone || live.size > 0) return;
  // Let pending promise callbacks run first.
  realSetTimeout(() => {
    if (live.size === 0 && !stopped) {
      if (tracer) {
        if (!failed) tracer.programEnd();
        tracer.finish(failed ? 'error' : 'ok', lastError);
      }
      stopped = true;
      postMessage({ type: 'done', status: failed ? 'error' : 'ok' });
    }
  }, 0);
}

function guard(fn, args) {
  try {
    if (typeof fn === 'function') {
      const r = fn(...args);
      if (r && typeof r.then === 'function') r.then(undefined, report);
    }
  } catch (err) {
    report(err);
  }
}

const sandboxSetTimeout = (fn, ms, ...args) => {
  const id = realSetTimeout(() => {
    live.delete(id);
    guard(fn, args);
    settle();
  }, ms);
  live.add(id);
  return id;
};
const sandboxClearTimeout = (id) => {
  realClearTimeout(id);
  if (live.delete(id)) settle();
};
const sandboxSetInterval = (fn, ms, ...args) => {
  const id = realSetInterval(() => guard(fn, args), ms);
  live.add(id);
  return id;
};
const sandboxClearInterval = (id) => {
  realClearInterval(id);
  if (live.delete(id)) settle();
};

self.addEventListener('unhandledrejection', (e) => {
  e.preventDefault();
  report(e.reason);
});

self.onmessage = async (e) => {
  self.onmessage = null; // one program per worker
  // The page starts its time limit now, not when it made the worker: loading this file over a
  // slow connection is not the program's running time.
  postMessage({ type: 'started' });
  let { code } = e.data;
  const { stdin } = e.data;
  // TypeScript: Sucrase removes the types (and turns import/export into require) without moving
  // any line, so errors keep the editor's line numbers. Types are not checked here; the editor
  // underlines type errors. Loaded before the network is switched off below.
  let toJs = null;
  if (e.data.lang === 'typescript') {
    try {
      importScripts('/runtimes/ts/sucrase.js');
    } catch {
      emit('err', 'Could not start TypeScript. Check your connection and press Run again.');
      stopped = true;
      postMessage({ type: 'done', status: 'error' });
      return;
    }
    toJs = (src) => self.sucrase.transform(src, { transforms: ['typescript', 'imports'], disableESTransforms: true }).code;
    try {
      code = toJs(String(code ?? ''));
    } catch (err) {
      // "Unexpected token (3:5)" → "SyntaxError: Unexpected token (line 3)"
      emit('err', `SyntaxError: ${String(err.message).replace(/\((\d+):\d+\)$/, '(line $1)')}`);
      stopped = true;
      postMessage({ type: 'done', status: 'error' });
      return;
    }
  }
  // Loaded before the network is switched off below.
  if (e.data.mode === 'trace') {
    importScripts('/runners/js.tracer.js');
    tracer = self.createCodeduetTracer((m) => postMessage(m));
  }
  const traceNames = Array.isArray(e.data.traceNames) ? e.data.traceNames.map(String) : [];
  const traceIndex = (name) => Math.max(0, traceNames.indexOf(name));
  const input = String(stdin ?? '').split(/\r?\n/);
  if (input.length && input[input.length - 1] === '') input.pop();
  const readline = () => (input.length ? input.shift() : null);
  const prompt = (message) => {
    const answer = readline();
    if (message !== undefined) emit('out', `${message} ${answer ?? ''}`.trimEnd());
    return answer;
  };

  // No network and no loading other scripts from the program.
  for (const name of ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'importScripts', 'indexedDB', 'caches', 'BroadcastChannel']) {
    try {
      Object.defineProperty(self, name, { value: undefined, configurable: false, writable: false });
    } catch {
      // Already locked or missing in this browser.
    }
  }

  // The workspace's other files (step 9D), for require('./util'). CommonJS only: module.exports
  // in the file, require() to use it; each file runs once and is shared after that.
  const entryName = typeof e.data.entry === 'string' ? e.data.entry : 'main.js';
  const sources = new Map((Array.isArray(e.data.files) ? e.data.files : []).map((f) => [String(f.name), String(f.content)]));
  entryFile = entryName;
  userFiles.add(entryName);
  for (const name of sources.keys()) userFiles.add(name);
  const modules = new Map();
  const names = ['console', 'prompt', 'readline', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'alert', 'module', 'exports', 'require', '__t'];
  const alertFn = (m) => print('out')(m);
  const resolveFile = (from, spec) => {
    if (!spec.startsWith('./') && !spec.startsWith('../')) {
      throw new Error(`Cannot find module '${spec}': only the session's own files can be required (start the path with ./)`);
    }
    const parts = from.includes('/') ? from.slice(0, from.lastIndexOf('/')).split('/') : [];
    for (const p of spec.split('/')) {
      if (p === '.' || p === '') continue;
      if (p === '..') {
        if (!parts.length) throw new Error(`Cannot find module '${spec}': it points outside the files`);
        parts.pop();
      } else parts.push(p);
    }
    const path = parts.join('/');
    for (const c of [path, `${path}.js`, `${path}.ts`, `${path}.cjs`, `${path}.mjs`, `${path}.json`, `${path}/index.js`, `${path}/index.ts`]) if (sources.has(c)) return c;
    throw new Error(`Cannot find module '${spec}' (required from ${from})`);
  };
  const requireFrom = (from) => (spec) => {
    const name = resolveFile(from, String(spec));
    const known = modules.get(name);
    if (known) return known.exports;
    const module = { exports: {} };
    modules.set(name, module);
    let src = sources.get(name);
    if (toJs && name.endsWith('.ts')) src = toJs(src);
    if (name.endsWith('.json')) {
      module.exports = JSON.parse(src);
      return module.exports;
    }
    const fn = new Function(...names, `'use strict';\n${src}\n//# sourceURL=${name}`);
    if (tracer) tracer.enterModule(`module ${name}`, traceIndex(name));
    try {
      fn(console, prompt, readline, sandboxSetTimeout, sandboxClearTimeout, sandboxSetInterval, sandboxClearInterval, alertFn, module, module.exports, requireFrom(name), tracer);
    } finally {
      if (tracer) tracer.leaveModule();
    }
    return module.exports;
  };
  const mainModule = { exports: {} };
  modules.set(entryName, mainModule);

  const AsyncFunction = (async () => {}).constructor;
  let program;
  try {
    program = new AsyncFunction(...names, `'use strict';\n${code}\n//# sourceURL=${entryName}`);
  } catch (err) {
    // A syntax error: the program never started.
    emit('err', `${err.name}: ${err.message}`);
    if (tracer) tracer.finish('error', `${err.name}: ${err.message}`);
    stopped = true;
    postMessage({ type: 'done', status: 'error' });
    return;
  }
  if (tracer) tracer.enterModule('Global', traceIndex(entryName));
  try {
    await program(console, prompt, readline, sandboxSetTimeout, sandboxClearTimeout, sandboxSetInterval, sandboxClearInterval, alertFn, mainModule, mainModule.exports, requireFrom(entryName), tracer);
  } catch (err) {
    report(err);
  }
  bodyDone = true;
  settle();
};
