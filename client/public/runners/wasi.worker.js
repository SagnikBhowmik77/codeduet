// Runs one compiled C or C++ program (WebAssembly, from cc.worker.js) away from the page, in a Web
// Worker. The program reaches the outside only through the few WASI calls below: it prints, reads
// the Input box, and reads the clock; no files, no network. The page ends the worker after a time
// limit, so an endless loop cannot freeze the tab.
//
// Page → worker: { wasm, stdin }   wasm: an ArrayBuffer; stdin: the Input box, read as one stream
// Worker → page: { type: 'started' } just before main() runs (the time limit starts then),
//                { type: 'out' | 'err', text } per line, { type: 'done', status: 'ok' | 'error' },
//                or { type: 'limit' } when it printed too much
'use strict';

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

// Output that has not ended its line yet, per stream (1: out, 2: err).
const streams = {
  1: { type: 'out', partial: '', decoder: new TextDecoder() },
  2: { type: 'err', partial: '', decoder: new TextDecoder() },
};
function write(fd, bytes) {
  const s = streams[fd];
  const parts = (s.partial + s.decoder.decode(bytes, { stream: true })).split('\n');
  s.partial = parts.pop();
  for (const p of parts) emit(s.type, p);
}
function flush() {
  for (const s of Object.values(streams)) {
    s.partial += s.decoder.decode();
    if (s.partial) emit(s.type, s.partial);
    s.partial = '';
  }
}

class Exit {
  constructor(code) {
    this.code = code;
  }
}

// What a crash looks like from inside WebAssembly, in words a learner can act on.
function crash(err) {
  const m = String(err && err.message ? err.message : err);
  if (err instanceof RangeError || /call stack/i.test(m)) return 'Crashed: too much recursion (the call stack ran out).';
  if (/out of bounds/i.test(m)) return 'Crashed: the program used memory it does not own (a bad pointer, or an index past the end of an array).';
  if (/unreachable/i.test(m)) return 'Crashed: the program stopped itself (abort, a failed assert, or undefined behaviour).';
  if (/divide by zero/i.test(m)) return 'Crashed: division by zero.';
  if (/integer overflow/i.test(m)) return 'Crashed: integer overflow in a division.';
  return `Crashed: ${m}`;
}

const ESUCCESS = 0;
const EBADF = 8;
const ENOSYS = 52;
const ESPIPE = 70;

function run({ wasm, stdin }) {
  const input = new TextEncoder().encode(String(stdin ?? ''));
  let inputAt = 0;
  let memory = null;
  const view = () => new DataView(memory.buffer);
  const bytes = () => new Uint8Array(memory.buffer);
  const args = ['main'].map((a) => new TextEncoder().encode(`${a}\0`));

  const wasi = {
    args_sizes_get(argc, size) {
      view().setUint32(argc, args.length, true);
      view().setUint32(size, args.reduce((n, a) => n + a.length, 0), true);
      return ESUCCESS;
    },
    args_get(argv, buf) {
      let at = buf;
      args.forEach((a, i) => {
        view().setUint32(argv + i * 4, at, true);
        bytes().set(a, at);
        at += a.length;
      });
      return ESUCCESS;
    },
    environ_sizes_get(count, size) {
      view().setUint32(count, 0, true);
      view().setUint32(size, 0, true);
      return ESUCCESS;
    },
    environ_get: () => ESUCCESS,
    fd_write(fd, iovs, len, written) {
      if (fd !== 1 && fd !== 2) return EBADF;
      let n = 0;
      for (let i = 0; i < len; i++) {
        const ptr = view().getUint32(iovs + i * 8, true);
        const size = view().getUint32(iovs + i * 8 + 4, true);
        write(fd, bytes().slice(ptr, ptr + size));
        n += size;
      }
      view().setUint32(written, n, true);
      return ESUCCESS;
    },
    fd_read(fd, iovs, len, read) {
      if (fd !== 0) return EBADF;
      let n = 0;
      for (let i = 0; i < len && inputAt < input.length; i++) {
        const ptr = view().getUint32(iovs + i * 8, true);
        const size = view().getUint32(iovs + i * 8 + 4, true);
        const chunk = input.subarray(inputAt, inputAt + size);
        bytes().set(chunk, ptr);
        inputAt += chunk.length;
        n += chunk.length;
      }
      view().setUint32(read, n, true);
      return ESUCCESS;
    },
    fd_fdstat_get(fd, stat) {
      if (fd > 2) return EBADF;
      const v = view();
      v.setUint8(stat, 2); // a character device, as a terminal is
      v.setUint16(stat + 2, 0, true);
      v.setBigUint64(stat + 8, 0xffffffffffffffffn, true);
      v.setBigUint64(stat + 16, 0xffffffffffffffffn, true);
      return ESUCCESS;
    },
    fd_seek: (fd) => (fd <= 2 ? ESPIPE : EBADF),
    fd_close: () => ESUCCESS,
    fd_prestat_get: () => EBADF, // no folders: the program sees no files
    fd_prestat_dir_name: () => EBADF,
    proc_exit(code) {
      throw new Exit(code);
    },
    clock_time_get(id, precision, time) {
      const ns = id === 0 ? BigInt(Date.now()) * 1_000_000n : BigInt(Math.round(performance.now() * 1e6));
      view().setBigUint64(time, ns, true);
      return ESUCCESS;
    },
    clock_res_get(id, res) {
      view().setBigUint64(res, 1000n, true);
      return ESUCCESS;
    },
    random_get(buf, len) {
      for (let at = 0; at < len; at += 65536) crypto.getRandomValues(bytes().subarray(buf + at, buf + Math.min(len, at + 65536)));
      return ESUCCESS;
    },
    sched_yield: () => ESUCCESS,
  };
  // Anything else the program asks for (files, sockets, …) is not there.
  const imports = { wasi_snapshot_preview1: new Proxy(wasi, { get: (t, name) => t[name] ?? (() => ENOSYS) }) };

  let instance;
  try {
    instance = new WebAssembly.Instance(new WebAssembly.Module(wasm), imports);
  } catch (err) {
    emit('err', `Could not start the program: ${err && err.message ? err.message : err}`);
    postMessage({ type: 'done', status: 'error' });
    return;
  }
  memory = instance.exports.memory;
  postMessage({ type: 'started' });
  let status = 'ok';
  try {
    instance.exports._start();
  } catch (err) {
    flush();
    if (err instanceof Exit) {
      if (err.code !== 0) {
        emit('err', `Exited with code ${err.code}.`);
        status = 'error';
      }
    } else {
      emit('err', crash(err));
      status = 'error';
    }
  }
  flush();
  postMessage({ type: 'done', status });
}

self.onmessage = (e) => run(e.data);
