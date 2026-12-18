import { promisify } from 'node:util';
import zlib from 'node:zlib';

// Reads a .tar.gz, such as the repo downloads GitHub serves from codeload.github.com, which are
// not counted against GitHub's API request limit. Only regular files are returned, with their
// path as written in the archive. Understands ustar names (with the prefix field), pax 'path'
// records and GNU long names, which is what git archive and GitHub produce.

export type TarEntry = { path: string; data: Buffer };

const gunzip = promisify(zlib.gunzip);
const BLOCK = 512;

export class TarTooLarge extends Error {}

function field(b: Buffer, at: number, len: number) {
  const s = b.subarray(at, at + len);
  const end = s.indexOf(0);
  return s.subarray(0, end === -1 ? len : end).toString('utf8');
}

function octal(b: Buffer, at: number, len: number) {
  const s = field(b, at, len).trim();
  if (!/^[0-7]*$/.test(s)) throw new Error('bad tar size');
  return s ? parseInt(s, 8) : 0;
}

// The "path" record of a pax header: lines of "<length> <key>=<value>\n".
function paxPath(data: Buffer): string | null {
  let i = 0;
  while (i < data.length) {
    const sp = data.indexOf(0x20, i);
    if (sp === -1) break;
    const len = parseInt(data.subarray(i, sp).toString('ascii'), 10);
    if (!Number.isFinite(len) || len <= 0) break;
    const rec = data.subarray(sp + 1, i + len - 1).toString('utf8');
    const eq = rec.indexOf('=');
    if (eq > 0 && rec.slice(0, eq) === 'path') return rec.slice(eq + 1);
    i += len;
  }
  return null;
}

export function readTar(tar: Buffer): TarEntry[] {
  const out: TarEntry[] = [];
  let at = 0;
  let longName: string | null = null;
  while (at + BLOCK <= tar.length) {
    const h = tar.subarray(at, at + BLOCK);
    if (h.every((x) => x === 0)) break; // end of archive
    const size = octal(h, 124, 12);
    const type = String.fromCharCode(h[156] || 0x30);
    const start = at + BLOCK;
    const data = tar.subarray(start, start + size);
    at = start + Math.ceil(size / BLOCK) * BLOCK;
    if (type === 'x') {
      longName = paxPath(data) ?? longName;
      continue;
    }
    if (type === 'L') {
      longName = field(data, 0, data.length);
      continue;
    }
    if (type === 'g') continue; // global header (GitHub puts the commit id there)
    let name = field(h, 0, 100);
    const prefix = field(h, 257, 6).startsWith('ustar') ? field(h, 345, 155) : '';
    if (prefix) name = `${prefix}/${name}`;
    if (longName) name = longName;
    longName = null;
    if (type === '0' || type === '\0' || type === '7') out.push({ path: name, data });
  }
  return out;
}

// Unpacks at most maxBytes; a bigger archive throws TarTooLarge.
export async function readTarGz(gz: Buffer, maxBytes: number): Promise<TarEntry[]> {
  let tar: Buffer;
  try {
    tar = await gunzip(gz, { maxOutputLength: maxBytes });
  } catch (err) {
    if ((err as { code?: string }).code === 'ERR_BUFFER_TOO_LARGE' || err instanceof RangeError) throw new TarTooLarge('archive too large');
    throw err;
  }
  return readTar(tar);
}
