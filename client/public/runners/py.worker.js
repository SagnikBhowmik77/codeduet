// Runs Python programs with Pyodide (CPython compiled to WebAssembly) in a Web Worker, away from
// the page. Pyodide is served by this app (public/pyodide, copied from the npm package by
// scripts/copy-pyodide.mjs), loaded once and kept for later runs; the
// page ends the worker after a time limit (Python cannot be interrupted otherwise), and the next
// run loads it again. Standard library only: the network is switched off once Pyodide is loaded.
//
// Worker → page: { type: 'loading' } then { type: 'ready' } (or { type: 'failed', text })
// Page → worker: { code, stdin, files?, entry?, echo? }   stdin: the lines input() reads in order;
//                files: [{ name, content }] of the workspace, entry: the name of `code`
// Worker → page: { type: 'started' }, { type: 'out' | 'err', text } per line,
//                { type: 'done', status: 'ok' | 'error' }, or { type: 'limit' } when it printed too much
// Step-through (step 9F): { mode: 'trace', code, stdin, files?, entry? } runs it under pytracer.py
//                instead: { type: 'started' }, then { type: 'trace', json } (or { type: 'trace-failed',
//                text }), then { type: 'done' }. The trace is sent as soon as it is complete, even if
//                the program goes on (past the step limit); the page then ends the worker.
// A module worker: new Worker(url, { type: 'module' }).
import { loadPyodide } from '/pyodide/pyodide.mjs';

const INDEX_URL = new URL('/pyodide/', self.location.href).href;
const MAX_LINES = 1000;
const MAX_CHARS = 100_000;

let pyodide = null;
let tracerSource = null; // pytracer.py, fetched before the network is switched off
let tracerNs = null;
let lines = 0;
let chars = 0;
let stopped = false;

function emit(type, text) {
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

// stdout and stderr arrive as bytes; they are split into lines here (so input() can echo the
// answer onto the prompt's line, as a terminal does).
function stream(type) {
  const decoder = new TextDecoder();
  let buffer = '';
  const push = () => {
    const parts = buffer.split('\n');
    buffer = parts.pop();
    for (const line of parts) emit(type, line);
  };
  return {
    write(bytes) {
      buffer += decoder.decode(bytes, { stream: true });
      push();
      return bytes.length;
    },
    append(text) {
      buffer += text;
      push();
    },
    flush() {
      if (buffer) emit(type, buffer);
      buffer = '';
    },
  };
}

// Pyodide's tracebacks include its own internal frames (files under /lib/); keep the program's.
function cleanTraceback(text) {
  const out = [];
  const rows = String(text).replace(/\n+$/, '').split('\n');
  for (let i = 0; i < rows.length; i++) {
    if (/^\s+File "\/lib\//.test(rows[i])) {
      // Skip the frame line and the source lines under it (indented deeper).
      while (i + 1 < rows.length && /^\s{4,}/.test(rows[i + 1])) i++;
      continue;
    }
    // The program's own files, by their names in the editor.
    out.push(rows[i].split(`${WS}/`).join(''));
  }
  return out;
}

const ready = (async () => {
  postMessage({ type: 'loading' });
  try {
    pyodide = await loadPyodide({ indexURL: INDEX_URL });
  } catch (err) {
    postMessage({ type: 'failed', text: `Could not load Python: ${err && err.message ? err.message : err}` });
    throw err;
  }
  tracerSource = await fetch(new URL('/runners/pytracer.py', self.location.href))
    .then((r) => (r.ok ? r.text() : null))
    .catch(() => null);
  // From here on the program has no network.
  for (const name of ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'importScripts', 'indexedDB', 'caches', 'BroadcastChannel']) {
    try {
      Object.defineProperty(self, name, { value: undefined, configurable: false, writable: false });
    } catch {
      // Already locked or missing in this browser.
    }
  }
  postMessage({ type: 'ready' });
})();
ready.catch(() => {});

let queue = Promise.resolve();
self.onmessage = (e) => {
  queue = queue.then(() => (e.data && e.data.mode === 'trace' ? trace(e.data) : run(e.data))).catch(() => {});
};

function flushPython() {
  try {
    pyodide.runPython('import sys\nsys.stdout.flush()\nsys.stderr.flush()');
  } catch {
    // Nothing to flush.
  }
}

// The workspace's files (step 9D) go into a folder of Pyodide's in-memory file system, which is the
// working directory and the first place `import` looks.
const WS = '/home/pyodide/ws';
function writeFiles(list) {
  pyodide.runPython(
    [
      'import os, shutil, sys, importlib',
      `shutil.rmtree(${JSON.stringify(WS)}, ignore_errors=True)`,
      `os.makedirs(${JSON.stringify(WS)}, exist_ok=True)`,
      `os.chdir(${JSON.stringify(WS)})`,
      `sys.path = [p for p in sys.path if p not in ('', ${JSON.stringify(WS)})]`,
      `sys.path.insert(0, ${JSON.stringify(WS)})`,
      'for _k, _m in list(sys.modules.items()):',
      `    if (getattr(_m, '__file__', None) or '').startswith(${JSON.stringify(`${WS}/`)}): del sys.modules[_k]`,
      'importlib.invalidate_caches()',
    ].join('\n'),
  );
  for (const f of list) {
    const name = String(f.name);
    if (name.includes('/')) pyodide.FS.mkdirTree(`${WS}/${name.slice(0, name.lastIndexOf('/'))}`);
    pyodide.FS.writeFile(`${WS}/${name}`, String(f.content));
  }
}

async function run({ code, stdin, files, entry, echo = true }) {
  try {
    await ready;
  } catch {
    return;
  }
  lines = 0;
  chars = 0;
  stopped = false;
  const out = stream('out');
  const err = stream('err');
  const input = String(stdin ?? '').split(/\r?\n/);
  if (input.length && input[input.length - 1] === '') input.pop();

  pyodide.setStdout({ write: (bytes) => out.write(bytes) });
  pyodide.setStderr({ write: (bytes) => err.write(bytes) });
  pyodide.setStdin({
    stdin: () => {
      if (!input.length) return undefined; // EOF: input() raises EOFError
      const answer = input.shift();
      if (echo) out.append(`${answer}\n`);
      return `${answer}\n`;
    },
    autoEOF: true,
  });

  postMessage({ type: 'started' });
  let status = 'ok';
  // A fresh namespace for every run; imported modules stay loaded (faster), except the program's
  // own files, which writeFiles forgets so an edit to util.py shows on the next run.
  const globals = pyodide.globals.get('dict')();
  const entryName = typeof entry === 'string' ? entry : 'main.py';
  try {
    writeFiles(Array.isArray(files) && files.length ? files : [{ name: entryName, content: code }]);
    globals.set('__name__', '__main__');
    globals.set('__file__', `${WS}/${entryName}`);
    await pyodide.runPythonAsync(code, { globals, filename: `${WS}/${entryName}` });
  } catch (e) {
    status = 'error';
    flushPython();
    out.flush();
    err.flush();
    for (const line of cleanTraceback(e && e.message ? e.message : e)) emit('err', line);
  } finally {
    globals.destroy();
  }
  flushPython();
  out.flush();
  err.flush();
  if (!stopped) {
    stopped = true;
    postMessage({ type: 'done', status });
  }
}

// Step-through: the same files and stdin as a run, recorded step by step by pytracer.py.
async function trace({ code, stdin, files, entry }) {
  try {
    await ready;
  } catch {
    return;
  }
  postMessage({ type: 'started' });
  const entryName = typeof entry === 'string' ? entry : 'main.py';
  const list = Array.isArray(files) && files.length ? files : [{ name: entryName, content: code }];
  const names = list.map((f) => String(f.name));
  const input = String(stdin ?? '').split(/\r?\n/);
  if (input.length && input[input.length - 1] === '') input.pop();
  let runFn = null;
  try {
    if (!tracerSource) throw new Error('Step-through could not be loaded. Reload the page and try again.');
    writeFiles(list);
    if (!tracerNs) {
      tracerNs = pyodide.globals.get('dict')();
      pyodide.runPython(tracerSource, { globals: tracerNs, filename: '<codeduet-tracer>' });
    }
    runFn = tracerNs.get('run');
    runFn(code, entryName, names, Math.max(0, names.indexOf(entryName)), input, (json) => postMessage({ type: 'trace', json }));
  } catch (e) {
    postMessage({ type: 'trace-failed', text: e && e.message ? String(e.message) : String(e) });
  } finally {
    if (runFn) runFn.destroy();
  }
  postMessage({ type: 'done', status: 'ok' });
}
