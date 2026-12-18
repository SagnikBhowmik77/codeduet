import crypto from 'node:crypto';
import path from 'node:path';
import type { SupabaseClient } from '@supabase/supabase-js';
import { HttpError } from './errors.ts';
import type { CurrentUser } from './middleware.ts';
import type { ChatService } from './chat.ts';
import type { Attachment } from './messages.ts';
import type { SessionService } from './sessionService.ts';
import type { EditorHub } from './editor.ts';
import { MAX_FILES, MAX_WORKSPACE_CHARS, unbundle, validName } from './workspace.ts';
import { readTarGz, TarTooLarge } from './tarball.ts';

// Step 9I, content in and out of a session:
//   • files in chat: images, PDFs, text and code files and zips, kept in the private 'chat-files'
//     storage bucket and reached only through short-lived signed links;
//   • importing public code from GitHub (a file, a folder, a repo or a Gist) into the editor;
//   • pushing the session's code to a Gist in the person's own GitHub account (OAuth, 'gist' scope).

// ── Files in chat ───────────────────────────────────────────────────────────

export const MAX_FILE_BYTES = 5 * 1024 * 1024;
export const LINK_SECONDS = 10 * 60;

export interface FileStore {
  put(key: string, bytes: Buffer, type: string): Promise<void>;
  // A link that works for `seconds`; with downloadName the browser saves the file under it.
  link(key: string, seconds: number, downloadName?: string): Promise<string>;
  remove(key: string): Promise<void>;
}

// Kinds recognised by their first bytes. What the browser says a file is does not count.
const MAGIC: { type: string; test: (b: Buffer) => boolean }[] = [
  { type: 'image/png', test: (b) => b.length > 8 && b[0] === 0x89 && b.toString('latin1', 1, 4) === 'PNG' },
  { type: 'image/jpeg', test: (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { type: 'image/gif', test: (b) => ['GIF87a', 'GIF89a'].includes(b.toString('latin1', 0, 6)) },
  { type: 'image/webp', test: (b) => b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP' },
  { type: 'application/pdf', test: (b) => b.toString('latin1', 0, 5) === '%PDF-' },
  { type: 'application/zip', test: (b) => b.length > 3 && b[0] === 0x50 && b[1] === 0x4b && (b[2] === 3 || b[2] === 5) },
];

// Text files by extension (only after the bytes prove to be text). Code in other languages is
// stored as text/plain. HTML and SVG are left out: opened from storage they could run scripts.
const TEXT_TYPES: Record<string, string> = {
  txt: 'text/plain', log: 'text/plain', md: 'text/markdown', markdown: 'text/markdown', csv: 'text/csv',
  json: 'application/json', py: 'text/x-python', js: 'text/javascript', mjs: 'text/javascript', cjs: 'text/javascript',
};
const CODE_EXTS = new Set(['ts', 'tsx', 'jsx', 'java', 'c', 'h', 'cpp', 'cc', 'hpp', 'cs', 'go', 'rs', 'rb', 'php', 'kt', 'swift', 'scala', 'sql', 'sh', 'yml', 'yaml', 'toml', 'ini', 'r', 'lua', 'dart', 'ipynb']);

const extOf = (name: string) => (name.includes('.') ? name.slice(name.lastIndexOf('.') + 1).toLowerCase() : '');

function isText(b: Buffer) {
  if (b.includes(0)) return false;
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(b);
    return true;
  } catch {
    return false;
  }
}

// What a file really is, or null if it is not a kind people may share.
export function fileType(name: string, bytes: Buffer): string | null {
  const magic = MAGIC.find((m) => m.test(bytes));
  if (magic) return magic.type;
  const ext = extOf(name);
  if (!(ext in TEXT_TYPES) && !CODE_EXTS.has(ext)) return null;
  return isText(bytes) ? (TEXT_TYPES[ext] ?? 'text/plain') : null;
}

// A name safe to show: the last part of any path, no control characters, at most 120 characters.
export function cleanFileName(raw: unknown): string {
  const s = typeof raw === 'string' ? raw : '';
  const base = s.split(/[\\/]/).pop() ?? '';
  // eslint-disable-next-line no-control-regex
  const clean = base.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  if (!clean || clean === '.' || clean === '..') return 'file';
  if (clean.length <= 120) return clean;
  const ext = extOf(clean);
  return ext && ext.length < 10 ? `${clean.slice(0, 119 - ext.length)}.${ext}` : clean.slice(0, 120);
}

// Storage keys stay plain ASCII.
const keyName = (name: string) => name.replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^\.+/, '').slice(-80) || 'file';

export function supabaseFileStore(db: SupabaseClient, bucket = 'chat-files'): FileStore {
  const b = () => db.storage.from(bucket);
  return {
    async put(key, bytes, type) {
      const { error } = await b().upload(key, bytes, { contentType: type, upsert: false });
      if (error) throw new HttpError(502, 'storage_error', 'Could not store the file');
    },
    async link(key, seconds, downloadName) {
      const { data, error } = await b().createSignedUrl(key, seconds, downloadName ? { download: downloadName } : undefined);
      if (error || !data?.signedUrl) throw new HttpError(502, 'storage_error', 'Could not open the file');
      return data.signedUrl;
    },
    async remove(key) {
      await b().remove([key]);
    },
  };
}

export function memoryFileStore() {
  const files = new Map<string, { bytes: Buffer; type: string }>();
  const store: FileStore & { files: typeof files } = {
    files,
    async put(key, bytes, type) {
      if (files.has(key)) throw new HttpError(409, 'exists', 'File exists');
      files.set(key, { bytes, type });
    },
    async link(key, seconds, downloadName) {
      if (!files.has(key)) throw new HttpError(404, 'not_found', 'No such file');
      return `memory://${key}?expires=${seconds}${downloadName ? `&download=${encodeURIComponent(downloadName)}` : ''}`;
    },
    async remove(key) {
      files.delete(key);
    },
  };
  return store;
}

export type ChatFilesDeps = { chat: ChatService; files: FileStore };

export function createChatFiles(deps: ChatFilesDeps) {
  return {
    // Checks, stores the file, then posts the message (and removes the file if posting fails).
    async upload(user: CurrentUser, sessionId: string, input: { name: unknown; caption?: unknown; bytes: Buffer }) {
      const s = await deps.chat.checkFile(user, sessionId);
      if (!input.bytes.length) throw new HttpError(400, 'empty', 'The file is empty');
      if (input.bytes.length > MAX_FILE_BYTES) throw new HttpError(413, 'too_large', 'Files can be up to 5 MB');
      const name = cleanFileName(input.name);
      const type = fileType(name, input.bytes);
      if (!type) throw new HttpError(415, 'unsupported_file', 'Share images, PDFs, text or code files, or zips');
      const key = `${s.id}/${crypto.randomUUID()}/${keyName(name)}`;
      await deps.files.put(key, input.bytes, type);
      const attachment: Attachment = { path: key, name, type, size: input.bytes.length };
      try {
        return await deps.chat.recordFile(user, s.id, { caption: typeof input.caption === 'string' ? input.caption : '', attachment });
      } catch (err) {
        await deps.files.remove(key).catch(() => {});
        throw err;
      }
    },

    // A short-lived link to a file shared in a session you are in. Images open in place; other
    // files download under their own name.
    async link(user: CurrentUser, sessionId: string, messageId: string) {
      const m = await deps.chat.message(user, sessionId, messageId);
      if (!m?.attachment) throw new HttpError(404, 'file_not_found', 'File not found');
      const inline = m.attachment.type.startsWith('image/') || m.attachment.type === 'application/pdf';
      const url = await deps.files.link(m.attachment.path, LINK_SECONDS, inline ? undefined : m.attachment.name);
      return { url, expiresIn: LINK_SECONDS };
    },
  };
}
export type ChatFiles = ReturnType<typeof createChatFiles>;

// ── GitHub ──────────────────────────────────────────────────────────────────

export type GithubAccount = { userId: string; githubId: number; login: string; tokenCipher: string; scope: string };
export type SessionGist = { sessionId: string; userId: string; gistId: string; url: string; public: boolean };

export interface GithubStore {
  account(userId: string): Promise<GithubAccount | null>;
  saveAccount(a: GithubAccount): Promise<void>;
  removeAccount(userId: string): Promise<void>;
  gist(sessionId: string, userId: string): Promise<SessionGist | null>;
  saveGist(g: SessionGist): Promise<void>;
  removeGist(sessionId: string, userId: string): Promise<void>;
}

export type ImportedFile = { name: string; content: string };
export type Import = { source: string; files: ImportedFile[]; skipped: number };

const OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const REPO = /^[A-Za-z0-9._-]{1,100}$/;
const REF = /^[A-Za-z0-9._-]{1,100}$/;
const GIST = /^[0-9a-f]{20,40}$/i;
const PATH_PART = /^[^\s/\\?#]{1,100}$/;
export const MAX_IMPORT_FILE = 100_000;
// Folders nobody wants in an editor.
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', 'out', '.next', 'vendor', '__pycache__', '.venv', 'venv', 'target', 'coverage']);
const IMPORT_EXTS = new Set([...Object.keys(TEXT_TYPES), ...CODE_EXTS, 'html', 'css', 'scss', 'xml', 'txt', 'gitignore', 'env.example']);
IMPORT_EXTS.delete('ipynb');

// Where to fetch from, read from a GitHub address. Only github.com, raw.githubusercontent.com and
// gist.github.com are accepted, and every part is checked, so nothing else can be reached.
export type GithubTarget =
  | { kind: 'file'; owner: string; repo: string; ref: string; path: string }
  | { kind: 'tree'; owner: string; repo: string; ref: string | null; path: string }
  | { kind: 'gist'; id: string };

export function parseGithubUrl(input: unknown): GithubTarget {
  const bad = () => new HttpError(400, 'bad_github_url', 'Paste a GitHub address: a repo, a folder, a file or a Gist');
  if (typeof input !== 'string' || !input.trim() || input.length > 500) throw bad();
  let raw = input.trim();
  // owner/repo on its own
  if (/^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/.test(raw)) raw = `https://github.com/${raw}`;
  let u: URL;
  try {
    u = new URL(raw.includes('://') ? raw : `https://${raw}`);
  } catch {
    throw bad();
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw bad();
  const parts = u.pathname.split('/').filter(Boolean).map((p) => {
    try {
      return decodeURIComponent(p);
    } catch {
      throw bad();
    }
  });
  if (parts.some((p) => p === '.' || p === '..' || !PATH_PART.test(p))) throw bad();
  const host = u.hostname.toLowerCase();
  const clean = (s: string) => s.replace(/\.git$/, '');
  if (host === 'gist.github.com' || host === 'gist.githubusercontent.com') {
    const id = parts.find((p) => GIST.test(p));
    if (!id) throw bad();
    return { kind: 'gist', id };
  }
  if (host === 'raw.githubusercontent.com') {
    const [owner, repo, ref, ...rest] = parts;
    if (!owner || !OWNER.test(owner) || !repo || !REPO.test(repo) || !ref || !REF.test(ref) || !rest.length) throw bad();
    return { kind: 'file', owner, repo, ref, path: rest.join('/') };
  }
  if (host !== 'github.com' && host !== 'www.github.com') throw bad();
  const [owner, repoRaw, mode, ref, ...rest] = parts;
  const repo = repoRaw ? clean(repoRaw) : '';
  if (!owner || !OWNER.test(owner) || !repo || !REPO.test(repo)) throw bad();
  if (!mode) return { kind: 'tree', owner, repo, ref: null, path: '' };
  if (!ref || !REF.test(ref)) throw bad();
  if (mode === 'blob' && rest.length) return { kind: 'file', owner, repo, ref, path: rest.join('/') };
  if (mode === 'tree') return { kind: 'tree', owner, repo, ref, path: rest.join('/') };
  throw bad();
}

// Token encryption at rest: AES-256-GCM, 'v1.<iv>.<tag>.<ciphertext>' in base64url.
export function sealToken(key: Buffer, token: string) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([c.update(token, 'utf8'), c.final()]);
  return ['v1', iv, c.getAuthTag(), ct].map((x) => (typeof x === 'string' ? x : x.toString('base64url'))).join('.');
}
export function openToken(key: Buffer, sealed: string): string | null {
  const [v, iv, tag, ct] = sealed.split('.');
  if (v !== 'v1' || !iv || !tag || !ct) return null;
  try {
    const d = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
    d.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([d.update(Buffer.from(ct, 'base64url')), d.final()]).toString('utf8');
  } catch {
    return null;
  }
}

// A return address inside the web app ('/session/…'), never another site.
export const safeReturn = (p: unknown) => (typeof p === 'string' && /^\/(?![/\\])[A-Za-z0-9/_\-.?=&%]{0,200}$/.test(p) ? p : '/dashboard');

// A Gist file name for a workspace path (Gists have no folders).
export const gistName = (name: string) => name.split('/').join('__');

export type GithubDeps = {
  store: GithubStore;
  sessions: SessionService;
  editor: EditorHub | null;
  clientId: string;
  clientSecret: string;
  tokenKey: string; // base64, 32 bytes
  apiUrl: string; // this server, for the OAuth callback address
  appUrl: string;
  fetch?: typeof fetch;
  now?: () => number;
};

const STATE_MS = 10 * 60_000;
const GH_API = 'https://api.github.com';
const GH_RAW = 'https://raw.githubusercontent.com';
const GH_WEB = 'https://github.com';
// Whole-repo downloads, which are not counted against the API's request limit.
const GH_CODELOAD = 'https://codeload.github.com';
const MAX_ARCHIVE_BYTES = 10 * 1024 * 1024; // as downloaded (compressed)
const MAX_UNPACKED_BYTES = 60 * 1024 * 1024;

export function createGithub(deps: GithubDeps) {
  const http = deps.fetch ?? fetch;
  const now = deps.now ?? Date.now;
  const key = deps.tokenKey ? Buffer.from(deps.tokenKey, 'base64') : Buffer.alloc(0);
  const canLink = Boolean(deps.clientId && deps.clientSecret && key.length === 32);
  const stateKey = key.length === 32 ? crypto.createHmac('sha256', key).update('codeduet-github-state').digest() : null;
  const callbackUrl = `${deps.apiUrl}/api/github/callback`;

  async function call(url: string, init: RequestInit & { token?: string | null } = {}) {
    const { token, ...rest } = init;
    const headers: Record<string, string> = {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'CodeDuet',
      ...(rest.headers as Record<string, string> | undefined),
    };
    if (token) headers.Authorization = `Bearer ${token}`;
    try {
      return await http(url, { ...rest, headers, redirect: 'error', signal: AbortSignal.timeout(15_000) });
    } catch {
      throw new HttpError(502, 'github_unreachable', 'Could not reach GitHub, try again');
    }
  }

  // Reading public code. A linked account's token only raises GitHub's request limit, so when
  // GitHub turns it away (revoked, expired, or the OAuth app changed) ask again without it.
  async function readPublic(url: string, token: string | null) {
    const res = await call(url, { token });
    if (res.status !== 401 || !token) return res;
    return call(url, { token: null });
  }

  function failed(res: Response, what: string): never {
    if (res.status === 404) throw new HttpError(404, 'github_not_found', `GitHub could not find that ${what} (it may be private)`);
    if (res.status === 403 || res.status === 429) throw new HttpError(429, 'github_rate_limited', 'GitHub is limiting requests right now; try again in a while');
    // Anything else is unexpected: keep GitHub's answer in the server log, and show its number.
    console.warn(`GitHub answered ${res.status} for the ${what} (${res.url || 'no address'}; request ${res.headers.get('x-github-request-id') ?? '-'})`);
    throw new HttpError(502, 'github_error', `GitHub could not return the ${what} (GitHub answered ${res.status})`);
  }

  async function tokenOf(userId: string) {
    const a = await deps.store.account(userId);
    if (!a || key.length !== 32) return null;
    const token = openToken(key, a.tokenCipher);
    return token ? { account: a, token } : null;
  }

  async function text(res: Response) {
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > MAX_IMPORT_FILE || !isText(buf)) return null;
    return buf.toString('utf8');
  }

  function state(userId: string, back: string) {
    const body = Buffer.from(JSON.stringify({ u: userId, e: now() + STATE_MS, b: back, n: crypto.randomBytes(8).toString('hex') })).toString('base64url');
    const sig = crypto.createHmac('sha256', stateKey!).update(body).digest('base64url');
    return `${body}.${sig}`;
  }
  function readState(s: unknown): { u: string; b: string } | null {
    if (typeof s !== 'string' || !stateKey) return null;
    const [body, sig] = s.split('.');
    if (!body || !sig) return null;
    const want = crypto.createHmac('sha256', stateKey).update(body).digest();
    const got = Buffer.from(sig, 'base64url');
    if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) return null;
    try {
      const v = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as { u?: unknown; e?: unknown; b?: unknown };
      if (typeof v.u !== 'string' || typeof v.e !== 'number' || v.e < now()) return null;
      return { u: v.u, b: safeReturn(v.b) };
    } catch {
      return null;
    }
  }

  // Which files of a repo or folder to take: code files the editor can open, outside SKIP_DIRS,
  // shallow ones first. `skipped` counts the rest (files in SKIP_DIRS are not even counted).
  function choose(entries: { path: string; size: number | null }[], folder: string) {
    const prefix = folder ? `${folder.replace(/\/+$/, '')}/` : '';
    const wanted: { path: string; name: string }[] = [];
    let skipped = 0;
    for (const e of entries) {
      if (!e.path.startsWith(prefix)) continue;
      const name = e.path.slice(prefix.length);
      const parts = name.split('/');
      if (parts.some((p) => SKIP_DIRS.has(p))) continue;
      const ext = extOf(parts[parts.length - 1]);
      const ok = IMPORT_EXTS.has(ext) && e.size !== null && e.size <= MAX_IMPORT_FILE && validName(name);
      if (!ok) {
        skipped += 1;
        continue;
      }
      wanted.push({ path: e.path, name });
    }
    if (!wanted.length) throw new HttpError(422, 'nothing_to_import', 'No code files there that the editor can open');
    wanted.sort((a, b) => a.name.split('/').length - b.name.split('/').length || a.name.localeCompare(b.name));
    return { wanted, skipped };
  }

  // Their text, up to the editor's limits (MAX_FILES files, MAX_WORKSPACE_CHARS in all).
  async function gather(wanted: { path: string; name: string }[], skippedBefore: number, read: (path: string) => Promise<string | null>) {
    const files: ImportedFile[] = [];
    let skipped = skippedBefore;
    let chars = 0;
    for (const w of wanted) {
      if (files.length >= MAX_FILES) {
        skipped += 1;
        continue;
      }
      const content = await read(w.path);
      if (content === null || chars + content.length > MAX_WORKSPACE_CHARS) {
        skipped += 1;
        continue;
      }
      chars += content.length;
      files.push({ name: w.name, content });
    }
    if (!files.length) throw new HttpError(422, 'nothing_to_import', 'Those files are too large for the editor');
    return { files, skipped };
  }

  // A repo or folder. GitHub's API gives the file list; when its request limit is used up (it is
  // shared by everyone on the server's address) the whole repo is downloaded instead, which needs
  // no key and is not limited.
  async function importTree(t: Extract<GithubTarget, { kind: 'tree' }>, token: string | null): Promise<Import> {
    try {
      return await importTreeApi(t, token);
    } catch (err) {
      if (err instanceof HttpError && err.code === 'github_rate_limited') return importTreeArchive(t);
      throw err;
    }
  }

  async function importTreeArchive(t: Extract<GithubTarget, { kind: 'tree' }>): Promise<Import> {
    const ref = t.ref ?? 'HEAD';
    const res = await call(`${GH_CODELOAD}/${t.owner}/${t.repo}/tar.gz/${encodeURIComponent(ref)}`, { token: null });
    if (!res.ok) failed(res, 'repository');
    const tooLarge = () => new HttpError(422, 'repo_too_large', 'That repository is too large to download right now; paste the address of one file in it, or try again in a while');
    const gz = await readCapped(res, MAX_ARCHIVE_BYTES);
    if (!gz) throw tooLarge();
    let entries;
    try {
      entries = await readTarGz(gz, MAX_UNPACKED_BYTES);
    } catch (err) {
      if (err instanceof TarTooLarge) throw tooLarge();
      throw new HttpError(502, 'github_error', 'GitHub sent a download that could not be read');
    }
    // Every path starts with one folder, "<repo>-<ref>/".
    const byPath = new Map<string, Buffer>();
    for (const e of entries) {
      const slash = e.path.indexOf('/');
      if (slash > 0 && slash < e.path.length - 1) byPath.set(e.path.slice(slash + 1), e.data);
    }
    const { wanted, skipped } = choose([...byPath].map(([path, data]) => ({ path, size: data.length })), t.path);
    const got = await gather(wanted, skipped, async (p) => {
      const buf = byPath.get(p)!;
      return buf.length <= MAX_IMPORT_FILE && isText(buf) ? buf.toString('utf8') : null;
    });
    return { source: `${GH_WEB}/${t.owner}/${t.repo}/tree/${ref}${t.path ? `/${t.path}` : ''}`, ...got };
  }

  async function importTreeApi(t: Extract<GithubTarget, { kind: 'tree' }>, token: string | null): Promise<Import> {
    const base = `${GH_API}/repos/${t.owner}/${t.repo}`;
    let ref = t.ref;
    if (!ref) {
      const r = await readPublic(base, token);
      if (!r.ok) failed(r, 'repository');
      ref = String(((await r.json()) as { default_branch?: unknown }).default_branch ?? 'main');
      if (!REF.test(ref)) throw new HttpError(502, 'github_error', 'GitHub returned an unexpected branch name');
    }
    const r = await readPublic(`${base}/git/trees/${encodeURIComponent(ref)}?recursive=1`, token);
    if (!r.ok) failed(r, 'repository');
    const tree = (await r.json()) as { tree?: { path?: unknown; type?: unknown; size?: unknown }[] };
    const blobs = (tree.tree ?? [])
      .filter((e): e is { path: string; type: 'blob'; size?: unknown } => e.type === 'blob' && typeof e.path === 'string')
      .map((e) => ({ path: e.path, size: typeof e.size === 'number' ? e.size : null }));
    const { wanted, skipped } = choose(blobs, t.path);
    const branch = ref;
    const got = await gather(wanted, skipped, async (p) => {
      const res = await call(`${GH_RAW}/${t.owner}/${t.repo}/${encodeURIComponent(branch)}/${p.split('/').map(encodeURIComponent).join('/')}`, { token: null });
      return res.ok ? text(res) : null;
    });
    return { source: `${GH_WEB}/${t.owner}/${t.repo}/tree/${ref}${t.path ? `/${t.path}` : ''}`, ...got };
  }

  // A response body of at most max bytes; null when it is bigger (the download is stopped).
  async function readCapped(res: Response, max: number): Promise<Buffer | null> {
    const declared = Number(res.headers.get('content-length'));
    if (declared > max) {
      await res.body?.cancel().catch(() => {});
      return null;
    }
    if (!res.body) return Buffer.alloc(0);
    const reader = res.body.getReader();
    const parts: Uint8Array[] = [];
    let total = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.length;
        if (total > max) {
          await reader.cancel().catch(() => {});
          return null;
        }
        parts.push(value);
      }
    } catch {
      throw new HttpError(502, 'github_unreachable', 'Could not reach GitHub, try again');
    }
    return Buffer.concat(parts);
  }

  return {
    // Whether people can link GitHub (an OAuth app is set up), and whether you have.
    async status(user: CurrentUser) {
      const a = await deps.store.account(user.id);
      return { available: canLink, linked: Boolean(a), login: a?.login ?? null };
    },

    // Where to send the browser to link GitHub. The signed state ties the answer to this person.
    connectUrl(user: CurrentUser, back: unknown) {
      if (!canLink) throw new HttpError(503, 'github_not_configured', 'GitHub sign-in is not set up on this server');
      const q = new URLSearchParams({ client_id: deps.clientId, redirect_uri: callbackUrl, scope: 'gist', state: state(user.id, safeReturn(back)), allow_signup: 'true' });
      return `${GH_WEB}/login/oauth/authorize?${q}`;
    },

    // GitHub sent the browser back. Returns the web-app address to go to next.
    async callback(query: { code?: unknown; state?: unknown; error?: unknown }): Promise<string> {
      const st = readState(query.state);
      const to = (back: string, outcome: string) => `${deps.appUrl}${back}${back.includes('?') ? '&' : '?'}github=${outcome}`;
      if (!st) return to('/dashboard', 'expired');
      if (query.error || typeof query.code !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(query.code)) return to(st.b, 'cancelled');
      const tr = await call(`${GH_WEB}/login/oauth/access_token`, {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ client_id: deps.clientId, client_secret: deps.clientSecret, code: query.code, redirect_uri: callbackUrl }),
      });
      const tj = (tr.ok ? await tr.json() : {}) as { access_token?: unknown; scope?: unknown };
      if (typeof tj.access_token !== 'string' || !tj.access_token) return to(st.b, 'failed');
      const token = tj.access_token;
      const ur = await call(`${GH_API}/user`, { token });
      if (!ur.ok) return to(st.b, 'failed');
      const u = (await ur.json()) as { id?: unknown; login?: unknown };
      if (typeof u.id !== 'number' || typeof u.login !== 'string') return to(st.b, 'failed');
      await deps.store.saveAccount({ userId: st.u, githubId: u.id, login: u.login.slice(0, 39), tokenCipher: sealToken(key, token), scope: typeof tj.scope === 'string' ? tj.scope : '' });
      return to(st.b, 'linked');
    },

    // Unlinks GitHub here and asks GitHub to forget the grant (best effort).
    async unlink(user: CurrentUser) {
      const t = await tokenOf(user.id);
      await deps.store.removeAccount(user.id);
      if (t && canLink) {
        const basic = Buffer.from(`${deps.clientId}:${deps.clientSecret}`).toString('base64');
        await call(`${GH_API}/applications/${encodeURIComponent(deps.clientId)}/grant`, {
          method: 'DELETE',
          headers: { Authorization: `Basic ${basic}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ access_token: t.token }),
        }).catch(() => {});
      }
    },

    // Public code from GitHub, ready to open in the editor. A linked account's token is used for
    // GitHub's higher request limit when there is one.
    async importFrom(user: CurrentUser, url: unknown): Promise<Import> {
      const target = parseGithubUrl(url);
      const token = (await tokenOf(user.id))?.token ?? null;
      if (target.kind === 'file') {
        const name = path.posix.basename(target.path);
        if (!validName(name)) throw new HttpError(422, 'bad_file_name', 'The editor cannot open a file with that name');
        const res = await call(`${GH_RAW}/${target.owner}/${target.repo}/${encodeURIComponent(target.ref)}/${target.path.split('/').map(encodeURIComponent).join('/')}`, { token: null });
        if (!res.ok) failed(res, 'file');
        const content = await text(res);
        if (content === null) throw new HttpError(422, 'not_text', 'That file is not text, or is over 100 KB');
        return { source: `${GH_WEB}/${target.owner}/${target.repo}/blob/${target.ref}/${target.path}`, files: [{ name, content }], skipped: 0 };
      }
      if (target.kind === 'gist') {
        const res = await readPublic(`${GH_API}/gists/${target.id}`, token);
        if (!res.ok) failed(res, 'Gist');
        const g = (await res.json()) as { html_url?: unknown; files?: Record<string, { content?: unknown; truncated?: unknown }> };
        const files: ImportedFile[] = [];
        let skipped = 0;
        let chars = 0;
        for (const [fname, f] of Object.entries(g.files ?? {})) {
          const ok = validName(fname) && typeof f.content === 'string' && !f.truncated && f.content.length <= MAX_IMPORT_FILE && files.length < MAX_FILES && chars + (f.content as string).length <= MAX_WORKSPACE_CHARS;
          if (!ok) {
            skipped += 1;
            continue;
          }
          chars += (f.content as string).length;
          files.push({ name: fname, content: f.content as string });
        }
        if (!files.length) throw new HttpError(422, 'nothing_to_import', 'No files in that Gist that the editor can open');
        return { source: typeof g.html_url === 'string' ? g.html_url : `https://gist.github.com/${target.id}`, files, skipped };
      }
      return importTree(target, token);
    },

    // The Gist you made from this session, if any.
    async sessionGist(user: CurrentUser, sessionId: string) {
      const s = await deps.sessions.get(user, sessionId);
      return deps.store.gist(s.id, user.id);
    },

    // Puts the session's current code in a Gist of yours: a new one the first time, the same one
    // after that (files removed from the session are removed from the Gist too).
    async pushGist(user: CurrentUser, sessionId: string, opts: { public?: unknown }) {
      const s = await deps.sessions.get(user, sessionId); // 404 unless you are in it
      const t = await tokenOf(user.id);
      if (!t) throw new HttpError(409, 'github_not_linked', 'Link your GitHub account first');
      const cur = deps.editor ? await deps.editor.current(s.id) : null;
      const ws = cur ? unbundle(cur.content, cur.language) : null;
      const files = (ws?.files ?? []).filter((f) => f.content.trim());
      if (!files.length) throw new HttpError(409, 'nothing_to_push', 'There is no code to push yet');
      const content: Record<string, { content: string } | null> = {};
      for (const f of files) content[gistName(f.name)] = { content: f.content };
      const description = `${s.title} (CodeDuet session, ${s.scheduledAt.slice(0, 10)})`.slice(0, 250);
      const unauthorised = async () => {
        await deps.store.removeAccount(user.id);
        throw new HttpError(409, 'github_relink', 'GitHub no longer accepts the link; link your account again');
      };

      const existing = await deps.store.gist(s.id, user.id);
      if (existing) {
        const g = await call(`${GH_API}/gists/${encodeURIComponent(existing.gistId)}`, { token: t.token });
        if (g.status === 401) return unauthorised();
        if (g.ok) {
          const old = Object.keys(((await g.json()) as { files?: Record<string, unknown> }).files ?? {});
          const patch = { ...content };
          for (const name of old) if (!(name in patch)) patch[name] = null;
          const r = await call(`${GH_API}/gists/${encodeURIComponent(existing.gistId)}`, { method: 'PATCH', token: t.token, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ description, files: patch }) });
          if (r.status === 401) return unauthorised();
          if (!r.ok) failed(r, 'Gist');
          return { gist: existing, created: false };
        }
        if (g.status !== 404) failed(g, 'Gist');
        await deps.store.removeGist(s.id, user.id); // deleted on GitHub: make a new one
      }
      const isPublic = opts.public === true;
      const r = await call(`${GH_API}/gists`, { method: 'POST', token: t.token, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ description, public: isPublic, files: content }) });
      if (r.status === 401) return unauthorised();
      if (!r.ok) failed(r, 'Gist');
      const made = (await r.json()) as { id?: unknown; html_url?: unknown };
      if (typeof made.id !== 'string' || typeof made.html_url !== 'string') throw new HttpError(502, 'github_error', 'GitHub returned an unexpected answer');
      const gist: SessionGist = { sessionId: s.id, userId: user.id, gistId: made.id, url: made.html_url, public: isPublic };
      await deps.store.saveGist(gist);
      return { gist, created: true };
    },
  };
}
export type Github = ReturnType<typeof createGithub>;

export function supabaseGithubStore(db: SupabaseClient): GithubStore {
  const fail = (what: string) => new HttpError(500, 'db_error', `Could not ${what}`);
  return {
    async account(userId) {
      const { data, error } = await db.from('github_accounts').select('user_id, github_id, login, token_cipher, scope').eq('user_id', userId).maybeSingle();
      if (error) throw fail('load the GitHub link');
      if (!data) return null;
      return { userId: data.user_id, githubId: Number(data.github_id), login: data.login, tokenCipher: data.token_cipher, scope: data.scope };
    },
    async saveAccount(a) {
      const { error } = await db.from('github_accounts').upsert({ user_id: a.userId, github_id: a.githubId, login: a.login, token_cipher: a.tokenCipher, scope: a.scope, updated_at: new Date().toISOString() });
      if (error) throw fail('save the GitHub link');
    },
    async removeAccount(userId) {
      const { error } = await db.from('github_accounts').delete().eq('user_id', userId);
      if (error) throw fail('remove the GitHub link');
    },
    async gist(sessionId, userId) {
      const { data, error } = await db.from('session_gists').select('gist_id, url, public').eq('session_id', sessionId).eq('user_id', userId).maybeSingle();
      if (error) throw fail('load the Gist');
      return data ? { sessionId, userId, gistId: data.gist_id, url: data.url, public: data.public } : null;
    },
    async saveGist(g) {
      const { error } = await db.from('session_gists').upsert({ session_id: g.sessionId, user_id: g.userId, gist_id: g.gistId, url: g.url, public: g.public, updated_at: new Date().toISOString() });
      if (error) throw fail('save the Gist');
    },
    async removeGist(sessionId, userId) {
      const { error } = await db.from('session_gists').delete().eq('session_id', sessionId).eq('user_id', userId);
      if (error) throw fail('forget the Gist');
    },
  };
}

export function memoryGithubStore() {
  const accounts = new Map<string, GithubAccount>();
  const gists = new Map<string, SessionGist>();
  const store: GithubStore & { accounts: typeof accounts; gists: typeof gists } = {
    accounts,
    gists,
    async account(userId) {
      return accounts.get(userId) ?? null;
    },
    async saveAccount(a) {
      accounts.set(a.userId, { ...a });
    },
    async removeAccount(userId) {
      accounts.delete(userId);
    },
    async gist(sessionId, userId) {
      return gists.get(`${sessionId}:${userId}`) ?? null;
    },
    async saveGist(g) {
      gists.set(`${g.sessionId}:${g.userId}`, { ...g });
    },
    async removeGist(sessionId, userId) {
      gists.delete(`${sessionId}:${userId}`);
    },
  };
  return store;
}
