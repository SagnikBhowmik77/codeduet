import * as Y from 'yjs';
import type { Language } from './sessions.ts';
import { LANGUAGE_INFO } from './languages.ts';

// The files of a session's workspace (step 9D).
//
// In the Yjs document, the first file is the Y.Text "code" (what every session had before 9D), and
// every other file is the Y.Text "file:<id>". The Y.Map "files" lists them: id → { name }. A
// document whose "files" map is empty has one file, "main", named main.js or main.py after the
// session's language; that is how every older session still reads. The Y.Map "meta" keeps the
// entry file (the one Run starts) under "entry".
//
// Stored copies of the code (replay frames, snapshots, the final version) are one string, a
// "bundle": for a one-file workspace just its text, exactly as before, and otherwise "\u0001"
// followed by JSON { entry, files: [{ id, name, content }] }. The replay's prefix/suffix deltas,
// the diff and the recap all work on that string.

export const MAIN = 'main';
export const MAX_FILES = 20;
// All files together, in characters (a single file had this limit before).
export const MAX_WORKSPACE_CHARS = 200_000;
// A bundle is JSON, so escapes can make it up to about twice the text.
export const MAX_BUNDLE_CHARS = 450_000;
const MARK = '\u0001';

export type WsFile = { id: string; name: string; content: string };
export type Workspace = { entry: string; files: WsFile[] };

// A path of up to 4 parts ("utils/math.py"), each a plain name.
const PART = '[A-Za-z0-9_][A-Za-z0-9_.-]{0,39}';
const NAME = new RegExp(`^(?:${PART}/){0,3}${PART}$`);
export const validName = (name: unknown): name is string => typeof name === 'string' && name.length <= 100 && NAME.test(name) && !name.split('/').some((p) => p === '.' || p === '..');
const ID = /^[a-z0-9]{1,16}$/;

export const defaultName = (language: Language) => `main.${LANGUAGE_INFO[language].ext}`;

export const filesMap = (doc: Y.Doc) => doc.getMap<unknown>('files');
export const textFor = (doc: Y.Doc, id: string) => doc.getText(id === MAIN ? 'code' : `file:${id}`);

// The files of a document, sorted by name; names that are not valid or repeat are skipped.
export function listFiles(doc: Y.Doc, language: Language): { id: string; name: string }[] {
  const index = filesMap(doc);
  if (index.size === 0) return [{ id: MAIN, name: defaultName(language) }];
  const out: { id: string; name: string }[] = [];
  const seen = new Set<string>();
  index.forEach((v, id) => {
    const name = (v as { name?: unknown } | null)?.name;
    if (!ID.test(id) || !validName(name) || seen.has(name)) return;
    seen.add(name);
    out.push({ id, name });
  });
  if (!out.some((f) => f.id === MAIN)) {
    // The first file cannot be deleted, so this only happens with a broken index.
    const name = seen.has(defaultName(language)) ? `main_${defaultName(language)}` : defaultName(language);
    out.push({ id: MAIN, name });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

export function readWorkspace(doc: Y.Doc, language: Language): Workspace {
  const files = listFiles(doc, language).map((f) => ({ ...f, content: textFor(doc, f.id).toString() }));
  const entry = doc.getMap<unknown>('meta').get('entry');
  return { entry: typeof entry === 'string' && files.some((f) => f.id === entry) ? entry : MAIN, files };
}

// Characters in all the files, and how many files: for the limits.
export function workspaceSize(doc: Y.Doc) {
  const index = filesMap(doc);
  let chars = textFor(doc, MAIN).length;
  index.forEach((_, id) => {
    if (id !== MAIN && ID.test(id)) chars += textFor(doc, id).length;
  });
  return { chars, files: Math.max(1, index.size) };
}

export const isSingle = (doc: Y.Doc) => filesMap(doc).size === 0;

export function bundleOf(doc: Y.Doc, language: Language): string {
  if (isSingle(doc)) return textFor(doc, MAIN).toString();
  return bundle(readWorkspace(doc, language));
}

export function bundle(ws: Workspace): string {
  return MARK + JSON.stringify({ entry: ws.entry, files: ws.files.map(({ id, name, content }) => ({ id, name, content })) });
}

export const isBundle = (s: string) => s.startsWith(MARK);

// The files in a stored string. Plain text is the one-file workspace it always was.
export function unbundle(s: string, language: Language): Workspace & { single: boolean } {
  if (isBundle(s)) {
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
      // not a bundle after all: fall through and show it as text
    }
  }
  return { entry: MAIN, files: [{ id: MAIN, name: defaultName(language), content: s }], single: true };
}

// A bundle as readable text with a header per file (for the AI recap).
export function describe(s: string, language: Language): string {
  const ws = unbundle(s, language);
  if (ws.single) return ws.files[0].content;
  return ws.files.map((f) => `--- ${f.name}${f.id === ws.entry ? ' (entry file)' : ''} ---\n${f.content}`).join('\n\n');
}

// Makes the document hold exactly these files (restoring a version). Only the changed middle of
// each file's text is replaced, so cursors outside it stay put. Must run inside a transaction.
export function writeWorkspace(doc: Y.Doc, target: Workspace & { single: boolean }) {
  const index = filesMap(doc);
  const wanted = new Map(target.files.map((f) => [f.id, f]));
  // Files that are not in the version go away (the first file only empties).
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
    // The version had no first file: keep it, empty, so the document stays well formed.
    const taken = new Set(target.files.map((f) => f.name));
    let name = 'main.txt';
    for (let i = 2; taken.has(name); i++) name = `main${i}.txt`;
    index.set(MAIN, { name });
  }
  const meta = doc.getMap<unknown>('meta');
  if (target.single) {
    // Back to the one implicit file, named after the language.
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
