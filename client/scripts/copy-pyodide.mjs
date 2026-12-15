// Copies Pyodide's core files (Python 3 compiled to WebAssembly, about 13 MB) into public/pyodide,
// so the app serves Python itself instead of loading it from a CDN. Runs before dev and build;
// skips work when the copy already matches the installed version.
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = join(root, 'node_modules', 'pyodide');
const to = join(root, 'public', 'pyodide');
const stamp = join(to, 'VERSION');
// What loadPyodide() fetches. Extra packages (numpy and so on) are not included: standard library only.
const FILES = ['pyodide.mjs', 'pyodide.asm.mjs', 'pyodide.asm.wasm', 'python_stdlib.zip', 'pyodide-lock.json'];

if (!existsSync(join(pkg, 'package.json'))) {
  console.error('copy-pyodide: pyodide is not installed; run npm install');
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
console.log(`copy-pyodide: Pyodide ${version} copied to public/pyodide`);
