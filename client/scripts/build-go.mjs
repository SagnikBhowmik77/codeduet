// Builds the Go runner (tools/go-runner: Yaegi, Traefik's Go interpreter, from its official source
// through the Go module proxy) into WebAssembly, gzipped to public/go/yaegi.wasm.gz, which the app
// serves and public/runners/go.worker.js unpacks.
//
// Not part of `npm run build`: the build machines have no Go. Run it by hand after changing
// tools/go-runner or its Yaegi version, then commit the .wasm.gz:
//
//   node scripts/build-go.mjs        (needs Go 1.24 or newer on PATH, or in C:\Program Files\Go)
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync, constants } from 'node:zlib';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(root, 'tools', 'go-runner');
const out = join(root, 'public', 'go', 'yaegi.wasm.gz');
const tmp = join(tmpdir(), `codeduet-yaegi-${process.pid}.wasm`);

const windowsGo = 'C:\\Program Files\\Go\\bin\\go.exe';
const go = process.platform === 'win32' && existsSync(windowsGo) ? windowsGo : 'go';

execFileSync(go, ['build', '-trimpath', '-ldflags=-s -w', '-o', tmp, '.'], {
  cwd: src,
  stdio: 'inherit',
  env: { ...process.env, GOOS: 'wasip1', GOARCH: 'wasm', CGO_ENABLED: '0' },
});

const wasm = readFileSync(tmp);
rmSync(tmp);
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, gzipSync(wasm, { level: constants.Z_BEST_COMPRESSION }));
const mb = (n) => `${(n / 1024 / 1024).toFixed(1)} MB`;
console.log(`build-go: ${mb(wasm.length)} of WebAssembly → ${mb(statSync(out).size)} in public/go/yaegi.wasm.gz`);
