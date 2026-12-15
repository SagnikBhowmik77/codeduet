// Copies Ruff (the Python linter and formatter, compiled to WebAssembly, about 10 MB) into
// public/ruff, so the app serves it itself instead of loading it from a CDN. Runs before dev and
// build; skips work when the copy already matches the installed version.
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = join(root, 'node_modules', '@astral-sh', 'ruff-wasm-web');
const to = join(root, 'public', 'ruff');
const stamp = join(to, 'VERSION');
const FILES = ['ruff_wasm.js', 'ruff_wasm_bg.wasm'];

if (!existsSync(join(pkg, 'package.json'))) {
  console.error('copy-ruff: @astral-sh/ruff-wasm-web is not installed; run npm install');
  process.exit(1);
}
const version = JSON.parse(readFileSync(join(pkg, 'package.json'), 'utf8')).version;
if (existsSync(stamp) && readFileSync(stamp, 'utf8').trim() === version && FILES.every((f) => existsSync(join(to, f)))) {
  process.exit(0);
}
rmSync(to, { recursive: true, force: true });
mkdirSync(to, { recursive: true });
for (const f of FILES) copyFileSync(join(pkg, f), join(to, f));
writeFileSync(stamp, `${version}\n`);
console.log(`copy-ruff: Ruff ${version} copied to public/ruff`);
