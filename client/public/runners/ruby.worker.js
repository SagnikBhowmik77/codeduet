// Runs one Ruby 3.4 program (the real CRuby interpreter compiled to WebAssembly, ruby.wasm, MIT
// licence) away from the page, in a Web Worker. Ruby and its standard library are about 9 MB to
// download the first time, from jsDelivr at fixed versions; the browser caches them after. The
// page ends the worker after a time limit, so an endless loop cannot freeze the tab.
//
// Page → worker: { code, stdin, files?, entry? }   stdin: the Input box, read by gets;
//                files: [{ name, content }] of the workspace (require_relative "util" loads util.rb),
//                entry: the name of `code`
// Worker → page: { type: 'started' } once Ruby is loaded (the time limit starts then),
//                { type: 'out' | 'err', text } per line, { type: 'done', status: 'ok' | 'error' },
//                or { type: 'limit' } when it printed too much, or { type: 'failed', text }

const CDN = 'https://cdn.jsdelivr.net/npm';
const RUBY_WASM = `${CDN}/@ruby/3.4-wasm-wasi@2.10.1/dist/ruby+stdlib.wasm`;
const SHIM = `${CDN}/@bjorn3/browser_wasi_shim@0.4.2/+esm`;
const VM = `${CDN}/@ruby/wasm-wasi@2.10.1/+esm`;

const MAX_LINES = 1000;
const MAX_CHARS = 100_000;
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

// Ruby's error, as the learner needs it: the files by their names in the editor, no frames of
// the runner's own (eval, load).
function cleanError(message) {
  return String(message)
    .split('\n')
    .filter((l) => !/^eval:\d+:in |in 'Kernel[#.](load|eval)'$/.test(l))
    .map((l) => l.replaceAll('/app/', '').replace(":in '<top (required)>'", ''))
    .filter((l) => l.trim());
}

async function run({ code, stdin, files, entry }) {
  let shim, RubyVM, module;
  try {
    [shim, { RubyVM }, module] = await Promise.all([import(SHIM), import(VM), WebAssembly.compileStreaming(fetch(RUBY_WASM))]);
  } catch {
    postMessage({ type: 'failed', text: 'Could not load Ruby. Check your connection and press Run again.' });
    return;
  }
  const { WASI, File, OpenFile, PreopenDirectory, Fd } = shim;

  // Standard output and error, line by line.
  class Out extends Fd {
    constructor(type) {
      super();
      this.type = type;
      this.partial = '';
      this.decoder = new TextDecoder();
    }
    fd_write(data) {
      const parts = (this.partial + this.decoder.decode(data, { stream: true })).split('\n');
      this.partial = parts.pop();
      for (const p of parts) emit(this.type, p);
      return { ret: 0, nwritten: data.byteLength };
    }
    fd_fdstat_get() {
      return { ret: 0, fdstat: new shim.wasi.Fdstat(shim.wasi.FILETYPE_CHARACTER_DEVICE, 0) };
    }
    flush() {
      if (this.partial) emit(this.type, this.partial);
      this.partial = '';
    }
  }

  const enc = new TextEncoder();
  const name = entry || 'main.rb';
  const tree = new Map();
  for (const f of files ?? []) if (!f.name.includes('/')) tree.set(f.name, new File(enc.encode(f.content)));
  tree.set(name, new File(enc.encode(code)));
  const out = new Out('out');
  const err = new Out('err');
  const fds = [new OpenFile(new File(enc.encode(String(stdin ?? '')))), out, err, new PreopenDirectory('/app', tree)];
  const wasi = new WASI(['ruby'], [], fds, { debug: false });
  const vm = new RubyVM();
  const imports = { wasi_snapshot_preview1: wasi.wasiImport };
  vm.addToImports(imports);
  try {
    const instance = await WebAssembly.instantiate(module, imports);
    await vm.setInstance(instance);
    wasi.initialize(instance);
    vm.initialize(['ruby.wasm', '-EUTF-8', '-e_=0']);
  } catch (e) {
    postMessage({ type: 'failed', text: `Could not start Ruby: ${e && e.message ? e.message : e}` });
    return;
  }

  postMessage({ type: 'started' });
  let status = 'ok';
  try {
    // Print as it happens; run the entry file from the workspace folder, by its own name. `exit`
    // ends the program normally; its code says whether it failed.
    const code = vm.eval(`
      $stdout.sync = true; $stderr.sync = true
      Dir.chdir("/app"); $0 = ${JSON.stringify(name)}
      begin
        load ${JSON.stringify(`/app/${name}`)}
        0
      rescue SystemExit => e
        e.status
      end`);
    const n = Number(code.toString());
    if (n !== 0) {
      out.flush();
      emit('err', `Exited with code ${n}.`);
      status = 'error';
    }
  } catch (e) {
    out.flush();
    for (const l of cleanError(e && e.message ? e.message : e)) emit('err', l);
    status = 'error';
  }
  out.flush();
  err.flush();
  postMessage({ type: 'done', status });
}

self.onmessage = (e) => run(e.data);
