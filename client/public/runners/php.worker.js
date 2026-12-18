// Runs one PHP 8.4 program (the real PHP interpreter compiled to WebAssembly: php-wasm, used under
// its Apache-2.0 licence) away from the page, in a Web Worker. PHP is about 12 MB to download the
// first time, from jsDelivr at a fixed version; the browser caches it after. The page ends the
// worker after a time limit, so an endless loop cannot freeze the tab.
//
// Page → worker: { code, stdin, files?, entry? }   stdin: the Input box (fgets(STDIN), readline);
//                files: [{ name, content }] of the workspace (require 'util.php' loads util.php),
//                entry: the name of `code`
// Worker → page: { type: 'started' } once PHP is loaded (the time limit starts then),
//                { type: 'out' | 'err', text } per line, { type: 'done', status: 'ok' | 'error' },
//                or { type: 'limit' } when it printed too much, or { type: 'failed', text }

const PHP = 'https://cdn.jsdelivr.net/npm/php-wasm@0.2.0/PhpWeb.mjs';
const DIR = '/app';

// php-wasm's browser build looks for a page (`document`, `window`) as it starts, for its canvas
// and fullscreen features, which a PHP program printing text never uses. A worker has no page:
// give it an empty stand-in.
self.window ??= self;
self.document ??= {
  addEventListener() {},
  removeEventListener() {},
  createElement: () => ({ style: {}, addEventListener() {}, getContext: () => null }),
  querySelector: () => null,
  getElementById: () => null,
  currentScript: null,
  baseURI: self.location.href,
  body: null,
};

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

// PHP prints its errors into the program's output here (this build has no separate error
// stream). They are told apart by how PHP starts them, and shown as errors: the files by their
// names in the editor, without the runner's own stack frames.
const ERROR = /^(PHP )?(Fatal error|Parse error|Recoverable fatal error|Warning|Notice|Deprecated): /;
const FATAL = /^(PHP )?(Fatal error|Parse error|Recoverable fatal error): /;
const TRACE = /^(Stack trace:|#\d+ .*|  thrown in .*)$/;
const RUNNER_FRAME = /^(Stack trace:|#\d+ php-wasm run script.*|#\d+ \{main\})$/;
const tidy = (text) => text.replaceAll(`${DIR}/`, '');

let failed = false;
let partial = '';
let blank = false; // PHP starts each error with an empty line: held back until the next line
let inError = false;

function line(text) {
  if (ERROR.test(text)) {
    blank = false;
    inError = true;
    if (FATAL.test(text)) failed = true;
    emit('err', text);
    return;
  }
  if (inError && TRACE.test(text)) {
    if (!RUNNER_FRAME.test(text)) emit('err', text);
    return;
  }
  inError = false;
  if (blank) emit('out', '');
  blank = text === '';
  if (!blank) emit('out', text);
}
function write(text) {
  const parts = (partial + tidy(text)).split('\n');
  partial = parts.pop();
  for (const p of parts) line(p);
}
function flush() {
  if (partial) line(partial);
  partial = '';
  if (blank) emit('out', '');
  blank = false;
}

async function run({ code, stdin, files, entry }) {
  let php;
  try {
    const { PhpWeb } = await import(PHP);
    php = new PhpWeb({ version: '8.4' });
    await php.binary;
  } catch {
    postMessage({ type: 'failed', text: 'Could not load PHP. Check your connection and press Run again.' });
    return;
  }
  php.addEventListener('output', (e) => write([].concat(e.detail).join('')));
  php.addEventListener('error', (e) => write([].concat(e.detail).join('')));

  const name = entry || 'main.php';
  try {
    await php.mkdir(DIR).catch(() => {});
    for (const f of files ?? []) if (!f.name.includes('/') && f.name !== name) await php.writeFile(`${DIR}/${f.name}`, f.content);
    await php.writeFile(`${DIR}/${name}`, code);
  } catch (e) {
    postMessage({ type: 'failed', text: `Could not start PHP: ${e && e.message ? e.message : e}` });
    return;
  }
  if (stdin) php.inputString(String(stdin));

  postMessage({ type: 'started' });
  let exitCode = 0;
  try {
    // STDIN and readline() as the command line has them, then the entry file from the workspace
    // folder, as `php main.php` would run it.
    exitCode = await php.run(`<?php
error_reporting(E_ALL); ini_set('html_errors', '0');
if (!defined('STDIN')) define('STDIN', fopen('php://stdin', 'r'));
if (!function_exists('readline')) { function readline($prompt = null) { if ($prompt !== null) echo $prompt; $l = fgets(STDIN); return $l === false ? false : rtrim($l, "\\r\\n"); } }
chdir(${JSON.stringify(DIR)}); require ${JSON.stringify(`${DIR}/${name}`)};`);
  } catch (e) {
    flush();
    emit('err', tidy(e && e.message ? e.message : String(e)));
    failed = true;
  }
  flush();
  // After a fatal error PHP ends with a code of its own; the message already says why.
  if (!failed && exitCode) emit('err', `Exited with code ${exitCode}.`);
  postMessage({ type: 'done', status: failed || exitCode ? 'error' : 'ok' });
}

self.onmessage = (e) => run(e.data);
