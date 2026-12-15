// Copies Monaco's ready-made browser build into public/monaco/vs, so the app serves the editor
// itself instead of loading it from a CDN. Runs before dev and build; skips work when the copy
// already matches the installed version.
import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = join(root, 'node_modules', 'monaco-editor');
const from = join(pkg, 'min', 'vs');
const to = join(root, 'public', 'monaco', 'vs');
const stamp = join(root, 'public', 'monaco', 'VERSION');

if (!existsSync(from)) {
  console.error('copy-monaco: monaco-editor is not installed; run npm install');
  process.exit(1);
}
const version = JSON.parse(readFileSync(join(pkg, 'package.json'), 'utf8')).version;
if (existsSync(stamp) && readFileSync(stamp, 'utf8').trim() === version && existsSync(join(to, 'loader.js'))) {
  process.exit(0);
}
rmSync(join(root, 'public', 'monaco'), { recursive: true, force: true });
cpSync(from, to, { recursive: true });
writeFileSync(stamp, `${version}\n`);
console.log(`copy-monaco: Monaco ${version} copied to public/monaco/vs`);
