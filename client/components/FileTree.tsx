'use client';

import { useRef, useState } from 'react';
import { buildTree, MAIN, MAX_FILES, nameProblem, runLanguageOf, type FileInfo, type TreeNode } from '@/lib/workspace';
import { useT } from '@/lib/i18n';

// The workspace's files (step 9D): a tree on the left of the code, and tabs above it. Both people
// see the same files; each opens whichever they like, and a dot shows where the other person is.

export type Presence = Map<string, { name: string; role: 'mentor' | 'student' }[]>;

const DOT = { mentor: 'bg-mentor', student: 'bg-student' } as const;

// How the entry file loads another file, in the language of the session's files.
function importExample(files: FileInfo[]) {
  const langs = files.map((f) => runLanguageOf(f.name));
  if (langs.includes('python')) return 'import util';
  if (langs.includes('lua')) return 'require "util"';
  if (langs.includes('ruby')) return 'require_relative "util"';
  if (langs.includes('php')) return "require 'util.php';";
  if (langs.includes('go')) return 'package main files in the same folder need no import';
  if (langs.includes('c') || langs.includes('cpp')) return '#include "util.h"';
  return "require('./util')";
}

export function FileTree({
  files,
  entry,
  active,
  presence,
  canEdit,
  onOpen,
  onAdd,
  onRename,
  onRemove,
  onSetEntry,
  onClose,
}: {
  files: FileInfo[];
  entry: string;
  active: string;
  presence: Presence;
  canEdit: boolean;
  onOpen: (id: string) => void;
  onAdd: (name: string) => void;
  onRename: (id: string, name: string) => void;
  onRemove: (id: string) => void;
  onSetEntry: (id: string) => void;
  onClose: () => void;
}) {
  const tr = useT();
  const [adding, setAdding] = useState<string | null>(null); // the folder a new file goes in ('' = top)
  const [renaming, setRenaming] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const names = files.map((f) => f.name);
  const full = files.length >= MAX_FILES;

  const toggle = (path: string) =>
    setClosed((c) => {
      const n = new Set(c);
      if (n.has(path)) n.delete(path);
      else n.add(path);
      return n;
    });

  const rows = (nodes: TreeNode[], depth: number): React.ReactNode[] =>
    nodes.flatMap((n) => {
      const pad = { paddingLeft: `${6 + depth * 12}px` };
      if (n.kind === 'folder') {
        const open = !closed.has(n.path);
        return [
          <li key={`d:${n.path}`}>
            <button onClick={() => toggle(n.path)} style={pad} className="flex w-full items-center gap-1 py-0.5 pr-2 text-left text-ink-300 hover:bg-ink-900" aria-expanded={open}>
              <span className="w-3 text-[10px] text-ink-500">{open ? '▾' : '▸'}</span>
              <span className="truncate">{n.name}/</span>
            </button>
          </li>,
          ...(open ? rows(n.children, depth + 1) : []),
        ];
      }
      const f = n.file;
      const here = presence.get(f.id) ?? [];
      if (renaming === f.id) {
        return [
          <li key={f.id} style={pad} className="py-0.5 pr-1">
            <NameInput
              initial={f.name}
              taken={names.filter((x) => x !== f.name)}
              onDone={(name) => {
                setRenaming(null);
                if (name && name !== f.name) onRename(f.id, name);
              }}
            />
          </li>,
        ];
      }
      return [
        <li key={f.id} className={`group ${active === f.id ? 'bg-ink-800/70' : 'hover:bg-ink-900'}`}>
          <div className="flex items-center gap-1 pr-1">
            <button
              onClick={() => onOpen(f.id)}
              style={pad}
              className={`flex min-w-0 flex-1 items-center gap-1 py-0.5 text-left ${active === f.id ? 'text-ink-100' : 'text-ink-300'}`}
              aria-current={active === f.id ? 'true' : undefined}
              title={f.name}
            >
              <span className="w-3 text-[10px] text-student" title={f.id === entry ? tr("Run starts here") : undefined}>
                {f.id === entry ? '▶' : ''}
              </span>
              <span className="truncate">{n.name}</span>
              {here.map((p) => (
                <span key={p.name} className={`h-1.5 w-1.5 shrink-0 rounded-full ${DOT[p.role]}`} title={tr("{0} is in this file", p.name)} />
              ))}
            </button>
            {canEdit && deleting !== f.id && (
              <span className={`flex shrink-0 items-center gap-0.5 ${active === f.id ? '' : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100'}`}>
                {f.id !== entry && runLanguageOf(f.name) && (
                  <IconButton label={tr("Run {0} when Run is pressed", f.name)} onClick={() => onSetEntry(f.id)}>
                    ▶
                  </IconButton>
                )}
                <IconButton label={tr("Rename {0}", f.name)} onClick={() => setRenaming(f.id)}>
                  ✎
                </IconButton>
                {f.id !== MAIN && (
                  <IconButton label={tr("Delete {0}", f.name)} onClick={() => setDeleting(f.id)}>
                    ✕
                  </IconButton>
                )}
              </span>
            )}
          </div>
          {deleting === f.id && (
            <div style={pad} className="flex items-center gap-1.5 pb-1 text-[11px] text-amber-300">{tr("Delete for both of you?")}<button
                onClick={() => {
                  setDeleting(null);
                  onRemove(f.id);
                }}
                className="rounded bg-amber-300 px-1.5 text-ink-950"
              >{tr("Yes")}</button>
              <button onClick={() => setDeleting(null)} className="text-ink-500 hover:text-ink-300">{tr("No")}</button>
            </div>
          )}
        </li>,
      ];
    });

  return (
    <nav className="flex h-full w-44 shrink-0 flex-col border-r border-ink-800 bg-ink-950 text-xs" aria-label={tr("Files")}>
      <div className="flex items-center gap-1 border-b border-ink-800 px-2 py-1.5">
        <span className="text-[11px] font-medium uppercase tracking-wider text-ink-500">{tr("Files")}</span>
        {canEdit && (
          <button
            onClick={() => setAdding('')}
            disabled={full}
            title={full ? tr("Up to {0} files", MAX_FILES) : tr("New file (use / for a folder, like utils/math.py)")}
            className="ml-auto rounded px-1.5 text-ink-300 hover:bg-ink-800 disabled:opacity-40"
            aria-label={tr("New file")}
          >
            +
          </button>
        )}
        <button onClick={onClose} className={`${canEdit ? '' : 'ml-auto'} rounded px-1 text-ink-500 hover:text-ink-300`} aria-label={tr("Hide the file list")} title={tr("Hide the file list")}>
          ⟨
        </button>
      </div>
      <ul className="flex-1 overflow-y-auto py-1">
        {adding !== null && (
          <li className="px-1.5 py-0.5">
            <NameInput
              initial={adding}
              placeholder={tr("name.py or folder/name.py")}
              taken={names}
              onDone={(name) => {
                setAdding(null);
                if (name) onAdd(name);
              }}
            />
          </li>
        )}
        {rows(buildTree(files), 0)}
      </ul>
      {files.length > 1 && (
        <p className="border-t border-ink-800 px-2 py-1.5 text-[10px] leading-snug text-ink-500">{tr("▶ marks the file Run starts. Import the others (")}{tr(importExample(files))}).
        </p>
      )}
    </nav>
  );
}

function IconButton({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button onClick={onClick} aria-label={label} title={label} className="rounded px-1 text-[11px] text-ink-500 hover:bg-ink-700 hover:text-ink-100">
      {children}
    </button>
  );
}

// A file name being typed: Enter keeps it, Escape (or leaving the box empty) cancels.
function NameInput({ initial, placeholder, taken, onDone: done }: { initial: string; placeholder?: string; taken: string[]; onDone: (name: string | null) => void }) {
  const tr = useT();
  const [value, setValue] = useState(initial);
  // Enter and then the blur that follows must not both count.
  const over = useRef(false);
  const onDone = (name: string | null) => {
    if (over.current) return;
    over.current = true;
    done(name);
  };
  const [touched, setTouched] = useState(false);
  const name = value.trim();
  const problem = name ? nameProblem(name, taken) : null;
  const finish = () => {
    if (!name || name === initial) return onDone(null);
    if (problem) return setTouched(true);
    onDone(name);
  };
  return (
    <div className="flex flex-col gap-0.5">
      <input
        autoFocus
        value={value}
        placeholder={placeholder}
        onChange={(e) => {
          setValue(e.target.value);
          setTouched(false);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') finish();
          if (e.key === 'Escape') onDone(null);
        }}
        onBlur={() => (name && !problem && name !== initial ? onDone(name) : onDone(null))}
        aria-label={tr("File name")}
        aria-invalid={Boolean(problem && touched)}
        className="w-full rounded border border-ink-700 bg-ink-900 px-1.5 py-0.5 text-xs text-ink-100 outline-none focus:border-mentor"
      />
      {problem && (touched || name.length > 2) && <span className="text-[10px] text-red-300">{tr(problem)}</span>}
    </div>
  );
}

// The open files above the code. Closing a tab only hides it here; the file stays.
export function FileTabs({
  files,
  tabs,
  active,
  entry,
  treeOpen,
  onOpen,
  onCloseTab,
  onShowTree,
}: {
  files: FileInfo[];
  tabs: string[];
  active: string;
  entry: string;
  treeOpen: boolean;
  onOpen: (id: string) => void;
  onCloseTab: (id: string) => void;
  onShowTree: () => void;
}) {
  const tr = useT();
  const byId = new Map(files.map((f) => [f.id, f]));
  const shown = tabs.filter((id) => byId.has(id));
  return (
    <div className="flex items-stretch gap-px overflow-x-auto border-b border-ink-800 bg-ink-950 text-xs" role="group" aria-label={tr("Open files")}>
      {!treeOpen && (
        <button onClick={onShowTree} className="px-2 text-ink-500 hover:text-ink-300" aria-label={tr("Show the file list")} title={tr("Show the file list")}>
          ☰
        </button>
      )}
      {shown.map((id) => {
        const f = byId.get(id)!;
        const short = f.name.split('/').pop();
        return (
          <span key={id} className={`flex shrink-0 items-center ${active === id ? 'border-b-2 border-mentor bg-ink-900 text-ink-100' : 'text-ink-500 hover:text-ink-300'}`}>
            <button aria-current={active === id ? 'true' : undefined} onClick={() => onOpen(id)} title={f.name} className="flex items-center gap-1 py-1 pl-2.5 pr-1">
              {id === entry && <span className="text-[9px] text-student">▶</span>}
              {short}
            </button>
            {shown.length > 1 && (
              <button onClick={() => onCloseTab(id)} aria-label={tr("Close the {0} tab", f.name)} className="px-1.5 text-[10px] text-ink-500 hover:text-ink-300">
                ✕
              </button>
            )}
          </span>
        );
      })}
    </div>
  );
}
