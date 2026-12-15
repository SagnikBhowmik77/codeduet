// Copies Excalidraw's fonts (about 14 MB) into public/excalidraw/fonts, so the whiteboard (step 9N)
// loads them from this app instead of a CDN (lib/whiteboard.ts sets EXCALIDRAW_ASSET_PATH). Runs
// before dev and build; skips work when the copy already matches the installed version.
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = join(root, 'node_modules', '@excalidraw', 'excalidraw');
const from = join(pkg, 'dist', 'prod', 'fonts');
const to = join(root, 'public', 'excalidraw');
const stamp = join(to, 'VERSION');

if (!existsSync(from)) {
  console.error('copy-excalidraw: @excalidraw/excalidraw is not installed; run npm install');
  process.exit(1);
}
const version = JSON.parse(readFileSync(join(pkg, 'package.json'), 'utf8')).version;
if (existsSync(stamp) && readFileSync(stamp, 'utf8').trim() === version && existsSync(join(to, 'fonts'))) process.exit(0);
rmSync(to, { recursive: true, force: true });
mkdirSync(to, { recursive: true });
cpSync(from, join(to, 'fonts'), { recursive: true });
writeFileSync(stamp, `${version}\n`);
console.log(`copy-excalidraw: Excalidraw ${version} fonts copied to public/excalidraw`);
