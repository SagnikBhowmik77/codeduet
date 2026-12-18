// Runs one Lua 5.4 program with wasmoon (the real Lua interpreter compiled to WebAssembly), away
// from the page, in a Web Worker. The runtime is served by this app (public/runtimes/lua, copied by
// scripts/copy-runtimes.mjs). The page ends the worker after a time limit, so an endless loop
// cannot freeze the tab.
//
// Page → worker: { code, stdin, files?, entry? }   stdin: the lines io.read() hands out in order;
//                files: [{ name, content }] of the workspace (require "util" loads util.lua),
//                entry: the name of `code`
// Worker → page: { type: 'started' } once Lua is loaded (the time limit starts then),
//                { type: 'out' | 'err', text } per line, { type: 'done', status: 'ok' | 'error' },
//                or { type: 'limit' } when it printed too much, or { type: 'failed', text }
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

// io.write output that has not ended its line yet.
let partial = '';
function write(text) {
  const parts = (partial + text).split('\n');
  partial = parts.pop();
  for (const p of parts) emit('out', p);
}
function flush() {
  if (partial) emit('out', partial);
  partial = '';
}

// print, io.read, io.write and require, written in Lua so values print exactly as Lua prints them.
const PRELUDE = `
print = function(...)
  local t = {}
  for i = 1, select('#', ...) do t[i] = tostring((select(i, ...))) end
  __cd_print(table.concat(t, '\\t'))
end
io.write = function(...)
  for i = 1, select('#', ...) do __cd_write(tostring((select(i, ...)))) end
  return io
end
io.read = function(fmt)
  local l = __cd_readline()
  if l == nil then return nil end
  if fmt == 'n' or fmt == '*n' then return tonumber(l) end
  return l
end
table.insert(package.searchers, 2, function(name)
  local file = string.gsub(name, '%.', '/') .. '.lua'
  local src = __cd_source(file)
  if src == nil then return '\\n\\tno file ' .. file .. ' in this session' end
  local f, e = load(src, '=' .. file)
  if not f then error(e, 0) end
  return f
end)
os.exit = function() error('os.exit is not available here', 2) end
`;

// "main.lua:3: attempt to …\nstack traceback: …" → the first part, which names the line.
const message = (err) => String((err && err.message) || err).split('\nstack traceback:')[0];

self.onmessage = async (e) => {
  self.onmessage = null; // one program per worker
  const { code, stdin } = e.data;
  const entry = typeof e.data.entry === 'string' ? e.data.entry : 'main.lua';
  const sources = new Map((Array.isArray(e.data.files) ? e.data.files : []).map((f) => [String(f.name), String(f.content)]));
  const input = String(stdin ?? '').split(/\r?\n/);
  if (input.length && input[input.length - 1] === '') input.pop();

  let lua;
  try {
    importScripts('/runtimes/lua/wasmoon.js');
    lua = await new self.wasmoon.LuaFactory(new URL('/runtimes/lua/glue.wasm', self.location.href).href).createEngine();
  } catch (err) {
    postMessage({ type: 'failed', text: `Could not start Lua: ${message(err)}` });
    return;
  }
  // No network from the program (Lua has none of its own; this closes the worker's).
  for (const name of ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'importScripts', 'indexedDB', 'caches', 'BroadcastChannel']) {
    try {
      Object.defineProperty(self, name, { value: undefined, configurable: false, writable: false });
    } catch {
      // Already locked or missing in this browser.
    }
  }

  lua.global.set('__cd_print', (text) => write(`${text}\n`));
  lua.global.set('__cd_write', (text) => write(String(text)));
  lua.global.set('__cd_readline', () => (input.length ? input.shift() : null));
  lua.global.set('__cd_source', (file) => (sources.has(String(file)) ? sources.get(String(file)) : null));
  lua.global.set('__cd_code', String(code ?? ''));
  lua.global.set('__cd_entry', `=${entry}`);

  postMessage({ type: 'started' });
  let status = 'ok';
  try {
    await lua.doString(PRELUDE);
    await lua.doString('local f, e = load(__cd_code, __cd_entry) if not f then error(e, 0) end return f()');
  } catch (err) {
    flush();
    emit('err', message(err));
    status = 'error';
  }
  flush();
  if (!stopped) {
    stopped = true;
    postMessage({ type: 'done', status });
  }
};
