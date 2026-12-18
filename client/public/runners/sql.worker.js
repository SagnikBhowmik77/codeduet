// Runs SQL with sql.js (SQLite compiled to WebAssembly), away from the page, in a Web Worker. Each
// run starts from an empty database in memory: the program creates its own tables. Every
// statement runs in order; each one that returns rows prints them as a table. The runtime is
// served by this app (public/runtimes/sql, copied by scripts/copy-runtimes.mjs).
//
// Page → worker: { code }   (stdin and other files are not used)
// Worker → page: { type: 'started' } once SQLite is loaded (the time limit starts then),
//                { type: 'out' | 'err', text } per line, { type: 'done', status: 'ok' | 'error' },
//                or { type: 'limit' } when it printed too much, or { type: 'failed', text }
'use strict';

const MAX_LINES = 1000;
const MAX_CHARS = 100_000;
const MAX_ROWS = 200; // per query; the rest are counted, not printed
const MAX_CELL = 60;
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

function cell(v) {
  if (v === null || v === undefined) return 'NULL';
  if (v instanceof Uint8Array) return `<blob ${v.length} bytes>`;
  const s = String(v).replace(/\s+/g, ' ');
  return s.length > MAX_CELL ? `${s.slice(0, MAX_CELL - 1)}…` : s;
}

// id | name
// ---+-----
// 1  | Ann
function printTable(columns, rows, total) {
  const cells = rows.map((r) => r.map(cell));
  const width = columns.map((c, i) => Math.max(c.length, ...cells.map((r) => r[i].length)));
  const line = (r) => r.map((v, i) => (i === r.length - 1 ? v : v.padEnd(width[i]))).join(' | ');
  emit('out', line(columns));
  emit('out', width.map((w) => '-'.repeat(w)).join('-+-'));
  for (const r of cells) emit('out', line(r));
  const more = total > rows.length ? `, ${rows.length} shown` : '';
  emit('out', `(${total} ${total === 1 ? 'row' : 'rows'}${more})`);
}

// The line where the statement starting at `offset` begins (skipping the blank lines before it).
function lineAt(sql, offset) {
  const rest = sql.slice(offset);
  const skipped = rest.length - rest.trimStart().length;
  return sql.slice(0, offset + skipped).split('\n').length;
}

self.onmessage = async (e) => {
  self.onmessage = null; // one program per worker
  const sql = String(e.data.code ?? '');

  let db;
  try {
    importScripts('/runtimes/sql/sql-wasm.js');
    const wasm = new URL('/runtimes/sql/sql-wasm.wasm', self.location.href).href;
    const SQL = await self.initSqlJs({ locateFile: () => wasm });
    db = new SQL.Database();
  } catch (err) {
    postMessage({ type: 'failed', text: `Could not start SQL: ${(err && err.message) || err}` });
    return;
  }
  for (const name of ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'importScripts', 'indexedDB', 'caches', 'BroadcastChannel']) {
    try {
      Object.defineProperty(self, name, { value: undefined, configurable: false, writable: false });
    } catch {
      // Already locked or missing in this browser.
    }
  }

  postMessage({ type: 'started' });
  let status = 'ok';
  let done = 0; // characters of `sql` already run, to find the line of a failing statement
  let printed = false;
  let ran = 0;
  try {
    for (const st of db.iterateStatements(sql)) {
      const columns = st.getColumnNames();
      const rows = [];
      let total = 0;
      while (st.step()) {
        total += 1;
        if (rows.length < MAX_ROWS) rows.push(st.get());
      }
      done += st.getSQL().length;
      ran += 1;
      if (columns.length) {
        if (printed) emit('out', '');
        printTable(columns, rows, total);
        printed = true;
      }
    }
  } catch (err) {
    if (printed) emit('err', '');
    emit('err', `Error: ${(err && err.message) || err} (line ${lineAt(sql, done)})`);
    status = 'error';
  }
  if (status === 'ok' && !printed) emit('out', ran ? `Done: ${ran} ${ran === 1 ? 'statement' : 'statements'} ran. Add a SELECT to see rows.` : 'Nothing to run.');
  db.close();
  if (!stopped) {
    stopped = true;
    postMessage({ type: 'done', status });
  }
};
