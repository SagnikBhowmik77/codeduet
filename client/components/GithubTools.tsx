'use client';

import { useCallback, useEffect, useState } from 'react';
import { githubApi, type ApiError, type GithubImport, type GithubStatus, type SessionGist } from '@/lib/api';
import type { Collab } from '@/lib/collab';
import { MAX_FILES, MAX_WORKSPACE_CHARS, nameProblem } from '@/lib/workspace';
import { useT } from '@/lib/i18n';
import { Button } from './ui/Button';
import { Checkbox } from './ui/Field';

// Step 9I: code from GitHub into the shared editor, and the session's code out to a Gist.

const RETURN_NOTES: Record<string, string> = {
  linked: 'GitHub is linked. You can push to a Gist now.',
  cancelled: 'GitHub linking was cancelled.',
  failed: 'GitHub did not finish linking. Try again.',
  expired: 'That GitHub link attempt ran out of time. Try again.',
};

// The first free name: sort.py, then sort_2.py, sort_3.py …
function freeName(name: string, taken: string[]): string | null {
  if (!nameProblem(name, taken)) return name;
  const slash = name.lastIndexOf('/');
  const dot = name.lastIndexOf('.');
  const [stem, ext] = dot > slash + 1 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
  for (let i = 2; i < 100; i += 1) {
    const n = `${stem}_${i}${ext}`;
    if (!nameProblem(n, taken)) return n;
  }
  return null;
}

// Reads ?github=… once (GitHub sent the browser back here) and tidies the address.
function useReturnNote() {
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => {
    const url = new URL(window.location.href);
    const outcome = url.searchParams.get('github');
    if (!outcome) return;
    url.searchParams.delete('github');
    window.history.replaceState(null, '', url.pathname + url.search + url.hash);
    // Read after paint: a setState straight in the effect body would render twice for nothing.
    const t = setTimeout(() => setNote(RETURN_NOTES[outcome] ?? null), 0);
    return () => clearTimeout(t);
  }, []);
  return note;
}

// The editor's "GitHub" button and its panel.
export function GithubTools({ sessionId, collab, canEdit, onOpened }: { sessionId: string; collab: Collab | null; canEdit: boolean; onOpened: (fileId: string) => void }) {
  const tr = useT();
  const returned = useReturnNote();
  const [open, setOpen] = useState(false);
  const shown = open || Boolean(returned);

  if (!shown) {
    return (
      <button onClick={() => setOpen(true)} title={tr("Import code from GitHub, or push this session's code to a Gist")} className="rounded-lg border border-ink-700 px-2.5 py-1 text-xs transition hover:border-ink-500">{tr("GitHub")}</button>
    );
  }
  return (
    <div className="w-full rounded-lg border border-ink-700 bg-ink-950 p-3 text-xs">
      <div className="mb-2 flex items-center justify-between">
        <span className="font-medium text-ink-100">{tr("GitHub")}</span>
        <button onClick={() => setOpen(false)} className="text-ink-300 hover:text-ink-100" aria-label={tr("Close the GitHub panel")}>
          ✕
        </button>
      </div>
      {returned && <p className="mb-2 rounded-md bg-ink-800 px-2 py-1.5 text-ink-100">{returned}</p>}
      <div className="grid gap-4 md:grid-cols-2">
        <ImportForm collab={collab} canEdit={canEdit} onOpened={onOpened} />
        <GistPanel sessionId={sessionId} />
      </div>
    </div>
  );
}

function ImportForm({ collab, canEdit, onOpened }: { collab: Collab | null; canEdit: boolean; onOpened: (fileId: string) => void }) {
  const tr = useT();
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [found, setFound] = useState<GithubImport | null>(null);
  const [note, setNote] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  async function fetchCode(e: React.FormEvent) {
    e.preventDefault();
    if (!url.trim() || busy) return;
    setBusy(true);
    setNote(null);
    setFound(null);
    try {
      setFound(await githubApi.importFrom(url.trim()));
    } catch (err) {
      setNote({ kind: 'error', text: (err as ApiError).message });
    } finally {
      setBusy(false);
    }
  }

  // Adds the files beside what is there, renaming any that clash, within the editor's limits.
  function add() {
    if (!collab || !found) return;
    const current = collab.workspace().files;
    const taken = current.map((f) => f.name);
    let chars = current.reduce((n, f) => n + f.content.length, 0);
    let count = current.length;
    let firstId: string | null = null;
    let added = 0;
    let left = 0;
    for (const f of found.files) {
      const name = freeName(f.name, taken);
      if (!name || count >= MAX_FILES || chars + f.content.length > MAX_WORKSPACE_CHARS) {
        left += 1;
        continue;
      }
      const id = collab.addFile(name, f.content);
      firstId ??= id;
      taken.push(name);
      chars += f.content.length;
      count += 1;
      added += 1;
    }
    if (firstId) onOpened(firstId);
    setFound(null);
    setUrl('');
    setNote(
      added
        ? { kind: 'ok', text: `Added ${added} file${added === 1 ? '' : 's'}${left ? `; ${left} did not fit (up to ${MAX_FILES} files, 200,000 characters in all)` : ''}.` }
        : { kind: 'error', text: `Nothing fits: the editor holds up to ${MAX_FILES} files and 200,000 characters in all.` },
    );
  }

  return (
    <section aria-label={tr("Import from GitHub")}>
      <h3 className="mb-1 font-medium text-ink-300">{tr("Import public code")}</h3>
      <p className="mb-2 text-ink-500">{tr("A repo, folder, file or Gist address, like github.com/owner/repo or owner/repo.")}</p>
      <form onSubmit={fetchCode} className="flex gap-1.5">
        <input
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder={tr("https://github.com/owner/repo")}
          aria-label={tr("GitHub address")}
          className="min-w-0 flex-1 rounded-lg border border-ink-700 bg-ink-900 px-2 py-1 outline-none focus:border-mentor"
        />
        <button disabled={busy || !url.trim()} className="rounded-lg border border-ink-700 px-2.5 py-1 hover:border-ink-500 disabled:opacity-50">
          {busy ? tr("Fetching…") : tr("Fetch")}
        </button>
      </form>
      {found && (
        <div className="mt-2 rounded-md border border-ink-800 p-2">
          <p className="mb-1 text-ink-300">
            {found.files.length}{' '}{tr("file")}{found.files.length === 1 ? '' : 's'}{' '}{tr("from")}{' '}
            <a href={found.source} target="_blank" rel="noopener noreferrer" className="text-mentor underline">{tr("GitHub")}</a>
            {found.skipped ? tr(" ({0} left out: not code, too large, or past {1} files)", found.skipped, MAX_FILES) : ''}
          </p>
          <ul className="mb-2 max-h-28 overflow-auto font-mono text-[11px] text-ink-300">
            {found.files.map((f) => (
              <li key={f.name} className="truncate">
                {f.name}
              </li>
            ))}
          </ul>
          <div className="flex items-center gap-2">
            <button onClick={add} disabled={!canEdit || !collab} className="rounded-lg bg-mentor px-2.5 py-1 font-medium text-ink-950 disabled:opacity-50">{tr("Add to the editor")}</button>
            <button onClick={() => setFound(null)} className="text-ink-300 hover:text-ink-100">{tr("Cancel")}</button>
            {!canEdit && <span className="text-ink-500">{tr("The editor is read-only right now.")}</span>}
          </div>
        </div>
      )}
      {note && <p className={`mt-2 ${note.kind === 'error' ? 'text-red-300' : 'text-student'}`}>{tr(note.text)}</p>}
    </section>
  );
}

// Link GitHub, then push the session's code to a Gist of your own (kept up to date on each push).
export function GistPanel({ sessionId }: { sessionId: string }) {
  const tr = useT();
  const [status, setStatus] = useState<GithubStatus | null>(null);
  const [gist, setGist] = useState<SessionGist | null>(null);
  const [isPublic, setIsPublic] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  const load = useCallback(async () => {
    try {
      const st = await githubApi.status();
      setStatus(st);
      setGist(st.linked ? await githubApi.gist(sessionId) : null);
    } catch (err) {
      setNote({ kind: 'error', text: (err as ApiError).message });
    }
  }, [sessionId]);

  useEffect(() => {
    const t = setTimeout(() => void load(), 0);
    return () => clearTimeout(t);
  }, [load]);

  async function link() {
    setBusy(true);
    try {
      window.location.href = await githubApi.connect(window.location.pathname + window.location.search);
    } catch (err) {
      setNote({ kind: 'error', text: (err as ApiError).message });
      setBusy(false);
    }
  }

  async function push() {
    setBusy(true);
    setNote(null);
    try {
      const r = await githubApi.pushGist(sessionId, isPublic);
      setGist(r.gist);
      setNote({ kind: 'ok', text: r.created ? 'Gist made.' : 'Gist updated.' });
    } catch (err) {
      const e = err as ApiError;
      setNote({ kind: 'error', text: e.message });
      if (e.code === 'github_relink' || e.code === 'github_not_linked') void load();
    } finally {
      setBusy(false);
    }
  }

  async function unlink() {
    setBusy(true);
    try {
      await githubApi.unlink();
      await load();
      setNote({ kind: 'ok', text: 'GitHub unlinked.' });
    } catch (err) {
      setNote({ kind: 'error', text: (err as ApiError).message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-label={tr("Push to a Gist")} className="text-sm">
      <h2 className="mb-1 font-semibold text-ink-100">{tr("Push to a Gist")}</h2>
      {!status ? (
        <p className="text-ink-500">{note ? '' : tr("Checking GitHub…")}</p>
      ) : !status.available ? (
        <p className="text-ink-500">{tr("Pushing to a Gist needs a GitHub app on the server, which is not set up.")}</p>
      ) : !status.linked ? (
        <>
          <p className="mb-2 text-ink-500">{tr("Link your GitHub account once. CodeDuet only asks to make Gists, nothing else.")}</p>
          <Button size="sm" variant="secondary" onClick={() => void link()} loading={busy}>
            {busy ? tr("Opening GitHub…") : tr("Link GitHub")}
          </Button>
        </>
      ) : (
        <>
          <p className="mb-2 text-ink-500">{tr("Linked as")}{' '}<span className="text-ink-100">@{status.login}</span> ·{' '}
            <button onClick={() => void unlink()} disabled={busy} className="underline hover:text-ink-100">{tr("unlink")}</button>
          </p>
          {gist && (
            <p className="mb-2 text-ink-300">{gist.public ? tr("Your public Gist:") : tr("Your secret Gist:")}{' '}
              <a href={gist.url} target="_blank" rel="noopener noreferrer" className="break-all text-mentor underline">
                {gist.url.replace(/^https:\/\//, '')}
              </a>
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="secondary" onClick={() => void push()} loading={busy}>
              {busy ? tr("Pushing…") : gist ? tr("Update the Gist") : tr("Push the code")}
            </Button>
            {!gist && (
              <Checkbox checked={isPublic} onCheckedChange={(v) => setIsPublic(v === true)} label={tr("Public")} description={tr("Secret Gists are unlisted: only people with the link can see them")} />
            )}
          </div>
        </>
      )}
      {note && <p className={`mt-2 ${note.kind === 'error' ? 'text-red-300' : 'text-student'}`}>{tr(note.text)}</p>}
    </section>
  );
}
