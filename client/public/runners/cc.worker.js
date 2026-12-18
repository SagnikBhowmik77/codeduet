// Compiles C and C++ to WebAssembly in the browser with Clang/LLD (YoWASP, ISC licence). This worker
// only compiles: it never runs the program, so it stays loaded between runs (the compiled program
// runs in a fresh wasi.worker.js, which the page ends after a time limit). The compiler is about
// 27 MB to download the first time, from jsDelivr at a fixed version; the browser caches it after.
//
// Page → worker: { id, lang: 'c' | 'cpp', files: [{ name, content }], entry }
// Worker → page: { type: 'compiled', id, wasm, warnings }  wasm: an ArrayBuffer (transferred)
//                { type: 'errors', id, text }              the compiler's messages, file:line:col
//                { type: 'failed', id, text }              the compiler could not be loaded

const CLANG = 'https://cdn.jsdelivr.net/npm/@yowasp/clang@22.0.0-git20695-13/gen/bundle.js';

let clang = null;
function load() {
  // Running clang once makes the bundle fetch the compiler and its libraries (cached after).
  clang ??= import(CLANG).then(async (api) => {
    await api.runClang(['clang', '--version'], {}, { stdout: () => {}, stderr: () => {} });
    return api;
  }).catch((err) => {
    clang = null;
    throw err;
  });
  return clang;
}

const SOURCE = { c: /\.c$/i, cpp: /\.(cpp|cc|cxx)$/i };

// The workspace as the compiler's file tree: "lib/util.h" becomes { lib: { 'util.h': … } }.
function tree(files) {
  const root = {};
  for (const f of files) {
    const parts = f.name.split('/').filter(Boolean);
    let dir = root;
    for (const p of parts.slice(0, -1)) dir = dir[p] = typeof dir[p] === 'object' ? dir[p] : {};
    dir[parts[parts.length - 1]] = f.content;
  }
  return root;
}

async function compile({ id, lang, files, entry }) {
  let api;
  try {
    api = await load();
  } catch (err) {
    postMessage({ type: 'failed', id, text: `Could not load the ${lang === 'c' ? 'C' : 'C++'} compiler. Check your connection and press Run again.` });
    return;
  }
  // Every source file of the language is compiled and linked together; the entry file must be one.
  const sources = files.map((f) => f.name).filter((n) => SOURCE[lang].test(n));
  if (!sources.includes(entry)) sources.unshift(entry);
  let messages = '';
  const decoder = new TextDecoder();
  const stderr = (bytes) => {
    if (bytes) messages += decoder.decode(bytes, { stream: true });
  };
  const args = [
    lang === 'c' ? 'clang' : 'clang++',
    '-O1',
    // The C++ library here is built without exceptions: `throw` is a compile error, said plainly.
    ...(lang === 'cpp' ? ['-fno-exceptions'] : []),
    // 8 MB of stack, so deep recursion works as it does on a desktop.
    '-Wl,-z,stack-size=8388608',
    ...sources,
    '-o',
    'program.wasm',
  ];
  try {
    const out = await api.runClang(args, tree(files), { stdout: stderr, stderr });
    const wasm = out['program.wasm'];
    const buffer = wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength);
    postMessage({ type: 'compiled', id, wasm: buffer, warnings: messages.trim() }, [buffer]);
  } catch (err) {
    if (err && typeof err.code === 'number') {
      const text = messages.trim().replace(/^\/tmp\/[\w.-]+\.o: /gm, '') || `The compiler stopped (code ${err.code}).`;
      postMessage({ type: 'errors', id, text });
    } else {
      postMessage({ type: 'failed', id, text: `The compiler failed: ${err && err.message ? err.message : err}` });
    }
  }
}

// Start downloading the compiler as soon as the worker exists (the editor opens it early).
load().catch(() => {});

// One compile at a time, in the order asked.
let queue = Promise.resolve();
self.onmessage = (e) => {
  queue = queue.then(() => compile(e.data));
};
