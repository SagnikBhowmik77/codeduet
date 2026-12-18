// Runs one Go program away from the page, in a Web Worker. Go is interpreted by Yaegi (Traefik's Go
// interpreter, Apache-2.0), built from its official source into public/go/yaegi.wasm.gz by
// scripts/build-go.mjs; the runner's own code is tools/go-runner/main.go. It is about 8 MB to
// download the first time (from this site), then the browser caches it. The page ends the worker
// after a time limit, so an endless loop cannot freeze the tab.
//
// Page → worker: { code, stdin, files?, entry? }   stdin: the Input box (bufio, fmt.Scan);
//                files: [{ name, content }] of the workspace (other .go files of package main
//                are loaded first, as with `go run .`), entry: the name of `code`
// Worker → page: { type: 'started' } once Go is loaded (the time limit starts then),
//                { type: 'out' | 'err', text } per line, { type: 'done', status: 'ok' | 'error' },
//                or { type: 'limit' } when it printed too much, or { type: 'failed', text }

const RUNNER = '/go/yaegi.wasm.gz';
const SHIM = 'https://cdn.jsdelivr.net/npm/@bjorn3/browser_wasi_shim@0.4.2/+esm';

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

// Yaegi's messages, as the learner needs them: files by their names in the editor, a panic in
// the words Go itself uses.
function cleanLine(line) {
  return line.replaceAll('/app/', '').replace(/^reflect: slice index out of range$/, 'index out of range');
}

// The runner is stored gzipped (8 MB instead of 39 MB); unpack it as it downloads.
async function loadRunner() {
  const res = await fetch(RUNNER);
  if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
  const unpacked = new Response(res.body.pipeThrough(new DecompressionStream('gzip')), { headers: { 'Content-Type': 'application/wasm' } });
  return WebAssembly.compileStreaming(unpacked);
}

async function run({ code, stdin, files, entry }) {
  let shim, module;
  try {
    [shim, module] = await Promise.all([import(SHIM), loadRunner()]);
  } catch {
    postMessage({ type: 'failed', text: 'Could not load Go. Check your connection and press Run again.' });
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
      for (const p of parts) emit(this.type, this.type === 'err' ? cleanLine(p) : p);
      return { ret: 0, nwritten: data.byteLength };
    }
    fd_fdstat_get() {
      return { ret: 0, fdstat: new shim.wasi.Fdstat(shim.wasi.FILETYPE_CHARACTER_DEVICE, 0) };
    }
    flush() {
      if (this.partial) emit(this.type, this.type === 'err' ? cleanLine(this.partial) : this.partial);
      this.partial = '';
    }
  }

  const enc = new TextEncoder();
  const name = entry || 'main.go';
  const tree = new Map();
  for (const f of files ?? []) if (!f.name.includes('/')) tree.set(f.name, new File(enc.encode(f.content)));
  tree.set(name, new File(enc.encode(code)));
  const others = [...tree.keys()].filter((n) => n !== name && n.endsWith('.go')).map((n) => `/app/${n}`);

  const out = new Out('out');
  const err = new Out('err');
  const fds = [new OpenFile(new File(enc.encode(String(stdin ?? '')))), out, err, new PreopenDirectory('/app', tree)];
  const wasi = new WASI(['runner', `/app/${name}`, ...others], ['HOME=/app', 'GOPATH=/gopath'], fds, { debug: false });

  let instance;
  try {
    instance = await WebAssembly.instantiate(module, { wasi_snapshot_preview1: wasi.wasiImport });
  } catch (e) {
    postMessage({ type: 'failed', text: `Could not start Go: ${e && e.message ? e.message : e}` });
    return;
  }

  postMessage({ type: 'started' });
  let status = 'ok';
  try {
    const n = wasi.start(instance);
    if (n !== 0) status = 'error';
    // Exit code 1 comes with the runner's own message (a compile error or a panic); say only
    // when the program itself chose another code with os.Exit.
    if (n !== 0 && n !== 1) {
      out.flush();
      emit('err', `Exited with code ${n}.`);
    }
  } catch (e) {
    out.flush();
    const m = String(e && e.message ? e.message : e);
    emit('err', e instanceof RangeError || /call stack/i.test(m) ? 'Crashed: too much recursion (the call stack ran out).' : `Crashed: ${m}`);
    status = 'error';
  }
  out.flush();
  err.flush();
  postMessage({ type: 'done', status });
}

self.onmessage = (e) => run(e.data);
