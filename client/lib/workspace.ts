import * as Y from 'yjs';
import type { Language } from './api';

// The files of a session's workspace (step 9D). The same rules as server/src/workspace.ts:
//
// - In the Yjs document the first file ("main") is the Y.Text "code"; every other file is the
//   Y.Text "file:<id>". The Y.Map "files" lists them (id → { name }). An empty list means the one
//   file every session had before 9D, named main.js / main.py after the session's language.
// - The Y.Map "meta" keeps the entry file (the one Run starts) under "entry".
// - Stored copies of the code (replay frames, snapshots, versions) are a "bundle": plain text for a
//   one-file workspace, otherwise "\u0001" + JSON { entry, files: [{ id, name, content }] }.

export const MAIN = 'main';
export const MAX_FILES = 20;
export const MAX_WORKSPACE_CHARS = 200_000;
const MARK = '\u0001';

export type FileInfo = { id: string; name: string };
export type WsFile = FileInfo & { content: string };
export type Workspace = { entry: string; files: WsFile[]; single: boolean };

const PART = '[A-Za-z0-9_][A-Za-z0-9_.-]{0,39}';
const NAME = new RegExp(`^(?:${PART}/){0,3}${PART}$`);
const ID = /^[a-z0-9]{1,16}$/;

// Why a name cannot be used, or null when it can.
export function nameProblem(name: string, taken: string[]): string | null {
  if (!name) return 'Give the file a name.';
  if (name.length > 100) return 'That name is too long.';
  if (name.split('/').some((p) => p === '.' || p === '..')) return 'Use a plain name, without . or .. folders.';
  if (!NAME.test(name)) return 'Use letters, digits, _ - and . (folders with /, up to 3 deep).';
  if (taken.includes(name)) return 'A file with that name already exists.';
  if (taken.some((t) => t.startsWith(`${name}/`))) return 'A folder with that name already exists.';
  if (taken.some((t) => name.startsWith(`${t}/`))) return `${name.split('/')[0]} is a file, so it cannot be a folder too.`;
  return null;
}
export const validName = (name: unknown): name is string => typeof name === 'string' && nameProblem(name, []) === null;

export const defaultName = (language: Language) => (language === 'python' ? 'main.py' : 'main.js');
export const newFileId = () => Math.random().toString(36).slice(2, 10).padEnd(8, '0');

const ext = (name: string) => name.slice(name.lastIndexOf('.') + 1).toLowerCase();

// The runner for a file, when it is code we can run.
export function runLanguageOf(name: string): Language | null {
  const e = ext(name);
  if (['js', 'mjs', 'cjs'].includes(e)) return 'javascript';
  if (e === 'py') return 'python';
  return null;
}

// What Monaco highlights a file as.
export function monacoLanguageOf(name: string): string {
  const run = runLanguageOf(name);
  if (run) return run;
  const e = ext(name);
  if (e === 'json') return 'json';
  if (e === 'md') return 'markdown';
  if (e === 'ts') return 'typescript';
  if (e === 'html') return 'html';
  if (e === 'css') return 'css';
  return 'plaintext';
}

export const filesMap = (doc: Y.Doc) => doc.getMap<unknown>('files');
export const textFor = (doc: Y.Doc, id: string) => doc.getText(id === MAIN ? 'code' : `file:${id}`);

export function listFiles(doc: Y.Doc, language: Language): FileInfo[] {
  const index = filesMap(doc);
  if (index.size === 0) return [{ id: MAIN, name: defaultName(language) }];
  const out: FileInfo[] = [];
  const seen = new Set<string>();
  index.forEach((v, id) => {
    const name = (v as { name?: unknown } | null)?.name;
    if (!ID.test(id) || !validName(name) || seen.has(name)) return;
    seen.add(name);
    out.push({ id, name });
  });
  if (!out.some((f) => f.id === MAIN)) {
    const name = seen.has(defaultName(language)) ? `main_${defaultName(language)}` : defaultName(language);
    out.push({ id: MAIN, name });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

export function entryOf(doc: Y.Doc, files: FileInfo[]): string {
  const e = doc.getMap<unknown>('meta').get('entry');
  return typeof e === 'string' && files.some((f) => f.id === e) ? e : MAIN;
}

export function readWorkspace(doc: Y.Doc, language: Language): Workspace {
  const files = listFiles(doc, language).map((f) => ({ ...f, content: textFor(doc, f.id).toString() }));
  return { entry: entryOf(doc, files), files, single: filesMap(doc).size === 0 };
}

export function bundle(ws: Workspace): string {
  if (ws.single && ws.files.length === 1) return ws.files[0].content;
  return MARK + JSON.stringify({ entry: ws.entry, files: ws.files.map(({ id, name, content }) => ({ id, name, content })) });
}

export function unbundle(s: string, language: Language): Workspace {
  if (s.startsWith(MARK)) {
    try {
      const raw = JSON.parse(s.slice(1)) as { entry?: unknown; files?: unknown };
      if (Array.isArray(raw.files)) {
        const files: WsFile[] = [];
        for (const f of raw.files as { id?: unknown; name?: unknown; content?: unknown }[]) {
          if (typeof f.id === 'string' && ID.test(f.id) && validName(f.name) && typeof f.content === 'string' && !files.some((x) => x.id === f.id || x.name === f.name)) {
            files.push({ id: f.id, name: f.name, content: f.content });
          }
        }
        if (files.length) {
          const entry = typeof raw.entry === 'string' && files.some((f) => f.id === raw.entry) ? raw.entry : files[0].id;
          return { entry, files, single: false };
        }
      }
    } catch {
      // shown as plain text below
    }
  }
  return { entry: MAIN, files: [{ id: MAIN, name: defaultName(language), content: s }], single: true };
}

// Makes the document hold exactly these files (restoring a snapshot). Must run in a transaction.
export function writeWorkspace(doc: Y.Doc, target: Workspace) {
  const index = filesMap(doc);
  const wanted = new Map(target.files.map((f) => [f.id, f]));
  const present = new Set<string>([MAIN]);
  index.forEach((_, id) => present.add(id));
  for (const id of present) {
    if (wanted.has(id)) continue;
    const t = textFor(doc, id);
    if (t.length) t.delete(0, t.length);
    if (index.has(id)) index.delete(id);
  }
  for (const f of target.files) {
    replaceText(textFor(doc, f.id), f.content);
    if (target.single) continue;
    const cur = index.get(f.id) as { name?: unknown } | undefined;
    if (cur?.name !== f.name) index.set(f.id, { name: f.name });
  }
  if (!target.single && !index.has(MAIN)) {
    const taken = new Set(target.files.map((f) => f.name));
    let name = 'main.txt';
    for (let i = 2; taken.has(name); i++) name = `main${i}.txt`;
    index.set(MAIN, { name });
  }
  const meta = doc.getMap<unknown>('meta');
  if (target.single) {
    if (index.has(MAIN)) index.delete(MAIN);
    if (meta.has('entry')) meta.delete('entry');
  } else if (meta.get('entry') !== target.entry) {
    meta.set('entry', target.entry);
  }
}

export function replaceText(text: Y.Text, next: string) {
  const now = text.toString();
  if (now === next) return;
  let start = 0;
  while (start < now.length && start < next.length && now[start] === next[start]) start += 1;
  let end = 0;
  while (end < now.length - start && end < next.length - start && now[now.length - 1 - end] === next[next.length - 1 - end]) end += 1;
  if (now.length - start - end > 0) text.delete(start, now.length - start - end);
  if (next.length - start - end > 0) text.insert(start, next.slice(start, next.length - end));
}

// ── The file tree ──
export type TreeNode = { kind: 'folder'; name: string; path: string; children: TreeNode[] } | { kind: 'file'; name: string; path: string; file: FileInfo };

// Folders first, then files, each sorted by name.
export function buildTree(files: FileInfo[]): TreeNode[] {
  const root: TreeNode[] = [];
  for (const f of files) {
    const parts = f.name.split('/');
    let level = root;
    let path = '';
    for (const part of parts.slice(0, -1)) {
      path = path ? `${path}/${part}` : part;
      let folder = level.find((n): n is Extract<TreeNode, { kind: 'folder' }> => n.kind === 'folder' && n.name === part);
      if (!folder) {
        folder = { kind: 'folder', name: part, path, children: [] };
        level.push(folder);
      }
      level = folder.children;
    }
    level.push({ kind: 'file', name: parts[parts.length - 1], path: f.name, file: f });
  }
  const sort = (nodes: TreeNode[]) => {
    nodes.sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === 'folder' ? -1 : 1));
    nodes.forEach((n) => n.kind === 'folder' && sort(n.children));
  };
  sort(root);
  return root;
}
