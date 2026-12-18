// Copies the in-browser language runtimes into public/runtimes, so the app serves them itself
// instead of loading them from a CDN. Runs before dev and build; skips work when the copy already
// matches the installed versions.
//
//   public/runtimes/ts/sucrase.js   Sucrase (TypeScript → JavaScript, keeps line numbers), bundled
//                                   here from its CommonJS files into one script for a worker
//   public/runtimes/lua/            wasmoon (Lua 5.4 compiled to WebAssembly)
//   public/runtimes/sql/            sql.js (SQLite compiled to WebAssembly)
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const mods = join(root, 'node_modules');
const to = join(root, 'public', 'runtimes');
const stamp = join(to, 'VERSION');

const version = (name) => {
  const file = join(mods, name, 'package.json');
  if (!existsSync(file)) {
    console.error(`copy-runtimes: ${name} is not installed; run npm install`);
    process.exit(1);
  }
  return JSON.parse(readFileSync(file, 'utf8')).version;
};
const want = ['sucrase', 'wasmoon', 'sql.js'].map((n) => `${n}@${version(n)}`).join('\n');
const OUT = ['ts/sucrase.js', 'lua/wasmoon.js', 'lua/glue.wasm', 'sql/sql-wasm.js', 'sql/sql-wasm.wasm'];
if (existsSync(stamp) && readFileSync(stamp, 'utf8').trim() === want && OUT.every((f) => existsSync(join(to, f)))) {
  process.exit(0);
}

// ── Sucrase: a small CommonJS bundler (sucrase's files plus the two packages it needs) ──

// Source maps are not used, so their library is left out; a require of anything else unknown fails.
const STUBS = { '@jridgewell/gen-mapping': 'module.exports = {};' };
const PACKAGES = { 'ts-interface-checker': 'dist/index.js', 'lines-and-columns': 'build/index.js' };

const files = new Map(); // absolute path → { id, source, deps: { request → id } }
function add(file) {
  if (files.has(file)) return files.get(file).id;
  const entry = { id: files.size, source: readFileSync(file, 'utf8'), deps: {} };
  files.set(file, entry);
  for (const [, request] of entry.source.matchAll(/require\(['"]([^'"]+)['"]\)/g)) {
    if (request.startsWith('.')) {
      let p = resolve(dirname(file), request);
      if (!p.endsWith('.js')) p = existsSync(`${p}.js`) ? `${p}.js` : join(p, 'index.js');
      entry.deps[request] = add(p);
    } else if (PACKAGES[request]) {
      entry.deps[request] = add(join(mods, request, PACKAGES[request]));
    }
  }
  return entry.id;
}
const entryId = add(join(mods, 'sucrase', 'dist', 'index.js'));

let bundle = `// Sucrase ${version('sucrase')} (MIT), bundled by scripts/copy-runtimes.mjs. Sets self.sucrase.\n(() => {\n`;
bundle += `const stubs = {${Object.entries(STUBS).map(([k, v]) => `${JSON.stringify(k)}: (module) => { ${v} }`).join(', ')}};\n`;
bundle += 'const defs = [];\nconst cache = [];\n';
bundle += `function load(id) {\n  if (cache[id]) return cache[id].exports;\n  const module = (cache[id] = { exports: {} });\n  defs[id][0](module, module.exports, (r) => {\n    if (r in defs[id][1]) return load(defs[id][1][r]);\n    if (r in stubs) { const m = { exports: {} }; stubs[r](m); return m.exports; }\n    throw new Error('sucrase bundle: cannot load ' + r);\n  });\n  return module.exports;\n}\n`;
for (const [file, { id, source, deps }] of files) {
  bundle += `// ${relative(mods, file).replaceAll('\\', '/')}\ndefs[${id}] = [function (module, exports, require) {\n${source}\n}, ${JSON.stringify(deps)}];\n`;
}
bundle += `self.sucrase = load(${entryId});\n})();\n`;

rmSync(to, { recursive: true, force: true });
for (const d of ['ts', 'lua', 'sql']) mkdirSync(join(to, d), { recursive: true });
writeFileSync(join(to, 'ts', 'sucrase.js'), bundle);

// ── Lua and SQL: copied as they are ──
copyFileSync(join(mods, 'wasmoon', 'dist', 'index.js'), join(to, 'lua', 'wasmoon.js'));
copyFileSync(join(mods, 'wasmoon', 'dist', 'glue.wasm'), join(to, 'lua', 'glue.wasm'));
copyFileSync(join(mods, 'sql.js', 'dist', 'sql-wasm-browser.js'), join(to, 'sql', 'sql-wasm.js'));
copyFileSync(join(mods, 'sql.js', 'dist', 'sql-wasm-browser.wasm'), join(to, 'sql', 'sql-wasm.wasm'));

writeFileSync(stamp, `${want}\n`);
console.log(`copy-runtimes: ${want.replaceAll('\n', ', ')} copied to public/runtimes`);
