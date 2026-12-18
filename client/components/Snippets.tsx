'use client';

import { Check, Code2, Copy as CopyIcon, Pencil, Plus, Search, Trash2, Video, X } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { snippetsApi, type ApiError, type Snippet, type SnippetInput } from '@/lib/api';
import { FormError } from './AuthShell';
import { errorText, PageShell } from './Progress';
import { useT } from '@/lib/i18n';
import { useAsk } from './ui/Ask';
import { Button, cn } from './ui/Button';
import { Badge, Card, Skeleton } from './ui/Data';
import { Field, Input, Select, TagInput, Textarea } from './ui/Field';
import { EmptyState, PageHeader } from './ui/States';

// Your snippet library (step 9H, redesigned in phase 6): code worth keeping, from sessions or written
// here, found again by words in the title, tags, description or the code itself.

const LANGUAGES = ['javascript', 'python', 'typescript', 'lua', 'sql', 'c', 'cpp', 'ruby', 'php', 'go', 'text'];
const LANG_NAME: Record<string, string> = { javascript: 'JavaScript', python: 'Python', typescript: 'TypeScript', lua: 'Lua', sql: 'SQL', text: 'Text' };
const langName = (l: string) => LANG_NAME[l] ?? l;
const EMPTY: SnippetInput = { title: '', description: '', language: 'javascript', code: '', tags: [] };
const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

export function SnippetForm({ initial, onSave, onCancel, saveLabel = 'Save' }: { initial: SnippetInput; onSave: (s: SnippetInput) => Promise<void>; onCancel: () => void; saveLabel?: string }) {
  const tr = useT();
  const [s, setS] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await onSave({ ...s, title: s.title.trim(), description: s.description.trim(), tags: s.tags.map((t) => t.toLowerCase()).slice(0, 10) });
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  }
  return (
    <form onSubmit={save} className="flex flex-col gap-4">
      <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_11rem]">
        <Field label={tr('Title')}>
          <Input autoFocus value={s.title} onChange={(e) => setS({ ...s, title: e.target.value })} maxLength={120} placeholder={tr('Title, e.g. BFS on a grid')} required />
        </Field>
        <Field label={tr('Language')}>
          <Select value={s.language} onChange={(e) => setS({ ...s, language: e.target.value })}>
            {[...new Set([...LANGUAGES, s.language])].map((l) => (
              <option key={l} value={l}>
                {langName(l)}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      <Field label={tr('Description')} optional>
        <Input value={s.description} onChange={(e) => setS({ ...s, description: e.target.value })} maxLength={1000} placeholder={tr('What it is for (optional)')} />
      </Field>
      <Field label={tr('Tags')} optional hint={tr('Press Enter or comma after each one.')}>
        <TagInput value={s.tags} onChange={(tags) => setS({ ...s, tags })} max={10} maxLength={30} placeholder={tr('graphs, bfs')} />
      </Field>
      <Field label={tr('Code')}>
        <Textarea
          value={s.code}
          onChange={(e) => setS({ ...s, code: e.target.value })}
          maxLength={20000}
          rows={Math.min(18, Math.max(6, s.code.split('\n').length + 1))}
          spellCheck={false}
          placeholder={tr('The code')}
          className="font-mono text-xs"
          required
        />
      </Field>
      <FormError message={tr(error)} />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onCancel}>
          {tr('Cancel')}
        </Button>
        <Button type="submit" loading={busy} disabled={!s.title.trim() || !s.code.trim()}>
          {busy ? tr('Saving…') : tr(saveLabel)}
        </Button>
      </div>
    </form>
  );
}

function Copy({ text, title }: { text: string; title: string }) {
  const tr = useT();
  const [done, setDone] = useState(false);
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      aria-label={done ? tr('Copied') : tr('Copy “{0}”', title)}
      onClick={() =>
        navigator.clipboard.writeText(text).then(() => {
          setDone(true);
          setTimeout(() => setDone(false), 1200);
        })
      }
    >
      {done ? <Check className="text-success" aria-hidden="true" /> : <CopyIcon aria-hidden="true" />}
    </Button>
  );
}

function SnippetCard({ s, onEdit, onRemove, onTag }: { s: Snippet; onEdit: () => void; onRemove: () => void; onTag: (t: string) => void }) {
  const tr = useT();
  const lines = s.code.split('\n').length;
  return (
    <Card className="flex h-full min-w-0 flex-col overflow-hidden p-0">
      <div className="flex items-start justify-between gap-3 p-5 pb-3">
        <div className="min-w-0">
          <h2 className="truncate font-semibold text-ink-100">{s.title}</h2>
          <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-500">
            <Badge tone="accent" className="h-5 px-1.5 text-[11px]">
              {langName(s.language)}
            </Badge>
            <span>{tr('Updated {0}', day(s.updatedAt))}</span>
            {s.sourceSessionId && (
              <Link href={`/session/${s.sourceSessionId}`} className="inline-flex items-center gap-1 text-accent underline-offset-4 hover:underline">
                <Video className="size-3" aria-hidden="true" />
                {tr('from a session')}
              </Link>
            )}
          </p>
        </div>
        <div className="flex shrink-0 gap-0.5">
          <Copy text={s.code} title={s.title} />
          <Button variant="ghost" size="icon-sm" onClick={onEdit} aria-label={tr('Edit “{0}”', s.title)}>
            <Pencil aria-hidden="true" />
          </Button>
          <Button variant="ghost" size="icon-sm" onClick={onRemove} aria-label={tr('Delete “{0}”', s.title)} className="hover:text-red-300">
            <Trash2 aria-hidden="true" />
          </Button>
        </div>
      </div>
      {s.description && <p className="px-5 pb-3 text-sm text-ink-300">{s.description}</p>}
      {s.tags.length > 0 && (
        <ul className="flex flex-wrap gap-1.5 px-5 pb-3" aria-label={tr('Tags')}>
          {s.tags.map((t) => (
            <li key={t}>
              <button
                type="button"
                onClick={() => onTag(t)}
                aria-label={tr('Show snippets tagged {0}', t)}
                className="rounded-md border border-line bg-ink-800/50 px-2 py-0.5 text-xs text-ink-300 transition-colors duration-fast hover:border-line-strong hover:text-ink-100"
              >
                #{t}
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-auto flex flex-1 flex-col border-t border-line bg-ink-950/70">
        <div className="flex items-center justify-between border-b border-line px-4 py-1.5 text-[11px] text-ink-500">
          <span className="flex gap-1.5" aria-hidden="true">
            <span className="size-2 rounded-full bg-ink-700" />
            <span className="size-2 rounded-full bg-ink-700" />
            <span className="size-2 rounded-full bg-ink-700" />
          </span>
          <span className="tabular-nums">{lines === 1 ? tr('1 line') : tr('{0} lines', lines)}</span>
        </div>
        <pre className="max-h-72 flex-1 overflow-auto p-4 font-mono text-xs leading-relaxed text-ink-100" tabIndex={0} aria-label={tr('Code of “{0}”', s.title)}>
          <code>{s.code}</code>
        </pre>
      </div>
    </Card>
  );
}

export function SnippetLibrary() {
  const tr = useT();
  const router = useRouter();
  const { confirm, dialog } = useAsk();
  const [items, setItems] = useState<Snippet[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [tag, setTag] = useState('');
  const [language, setLanguage] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [allTags, setAllTags] = useState<string[]>([]);

  // Searches on the server (a moment after typing stops).
  useEffect(() => {
    const t = setTimeout(
      () =>
        snippetsApi
          .list({ q: q.trim(), tag, language })
          .then((list) => {
            setItems(list);
            if (!q.trim() && !tag && !language) setAllTags([...new Set(list.flatMap((s) => s.tags))].sort());
          })
          .catch((e: ApiError) => {
            if (e.status === 401) router.replace('/login?next=/snippets');
            else setError(errorText(e));
          }),
      q ? 250 : 0,
    );
    return () => clearTimeout(t);
  }, [q, tag, language, router]);

  async function add(s: SnippetInput) {
    const made = await snippetsApi.add(s);
    setItems((l) => [made, ...(l ?? [])]);
    setAllTags((t) => [...new Set([...t, ...made.tags])].sort());
    setEditing(null);
  }
  async function update(id: string, s: SnippetInput) {
    const saved = await snippetsApi.update(id, { title: s.title, description: s.description, language: s.language, code: s.code, tags: s.tags });
    setItems((l) => (l ?? []).map((x) => (x.id === id ? saved : x)));
    setAllTags((t) => [...new Set([...t, ...saved.tags])].sort());
    setEditing(null);
  }
  async function remove(s: Snippet) {
    if (!(await confirm({ title: tr('Delete “{0}”?', s.title), description: tr('This cannot be undone.'), action: tr('Delete'), danger: true }))) return;
    try {
      await snippetsApi.remove(s.id);
      setItems((l) => (l ?? []).filter((x) => x.id !== s.id));
    } catch (e) {
      setError(errorText(e));
    }
  }

  const filtered = Boolean(q || tag || language);
  return (
    <PageShell>
      <PageHeader
        eyebrow={tr('Learn')}
        title={tr('Snippets')}
        description={tr('Your own code library. Save from the room’s editor with “Save snippet”, or add one here.')}
        actions={
          editing !== 'new' ? (
            <Button onClick={() => setEditing('new')}>
              <Plus aria-hidden="true" />
              {tr('New snippet')}
            </Button>
          ) : undefined
        }
      />
      {editing === 'new' && (
        <Card className="p-6">
          <h2 className="mb-4 font-semibold text-ink-100">{tr('New snippet')}</h2>
          <SnippetForm initial={EMPTY} onSave={add} onCancel={() => setEditing(null)} />
        </Card>
      )}
      <Card className="flex flex-wrap items-center gap-2 p-3">
        <div className="relative min-w-0 flex-1 basis-60">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-ink-500" aria-hidden="true" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr('Search titles, tags and code')} aria-label={tr('Search')} className="pl-10" type="search" />
        </div>
        <Select value={language} onChange={(e) => setLanguage(e.target.value)} aria-label={tr('Language')} className="min-w-0 flex-1 basis-36 sm:w-44 sm:flex-none">
          <option value="">{tr('Any language')}</option>
          {LANGUAGES.map((l) => (
            <option key={l} value={l}>
              {langName(l)}
            </option>
          ))}
        </Select>
        {allTags.length > 0 && (
          <Select value={tag} onChange={(e) => setTag(e.target.value)} aria-label={tr('Tag')} className="min-w-0 flex-1 basis-36 sm:w-44 sm:flex-none">
            <option value="">{tr('Any tag')}</option>
            {allTags.map((t) => (
              <option key={t} value={t}>
                #{t}
              </option>
            ))}
          </Select>
        )}
        {filtered && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setQ('');
              setTag('');
              setLanguage('');
            }}
          >
            <X aria-hidden="true" />
            {tr('Clear filters')}
          </Button>
        )}
      </Card>
      {dialog}
      <FormError message={tr(error)} />
      {!items && !error && (
        <div className="grid-fill gap-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-56 rounded-2xl" />
          ))}
        </div>
      )}
      {items && !items.length &&
        (filtered ? (
          <EmptyState kind="search" title={tr('Nothing matches.')} body={tr('Try fewer words, or clear the filters.')} />
        ) : (
          <EmptyState
            kind="code"
            title={tr('No snippets yet.')}
            body={tr('Keep code worth reusing: a template, a trick, a solution you liked.')}
            action={
              <Button onClick={() => setEditing('new')}>
                <Code2 aria-hidden="true" />
                {tr('Add your first snippet')}
              </Button>
            }
          />
        ))}
      {items && items.length > 0 && (
        <ul className="grid-fill gap-4">
          {items.map((s) => (
            <li key={s.id} className={cn('min-w-0', editing === s.id && 'col-span-full')}>
              {editing === s.id ? (
                <Card className="p-6">
                  <SnippetForm initial={{ title: s.title, description: s.description, language: s.language, code: s.code, tags: s.tags }} onSave={(x) => update(s.id, x)} onCancel={() => setEditing(null)} />
                </Card>
              ) : (
                <SnippetCard s={s} onEdit={() => setEditing(s.id)} onRemove={() => remove(s)} onTag={setTag} />
              )}
            </li>
          ))}
        </ul>
      )}
      {items && items.length > 0 && items.length <= 6 && !editing && !filtered && (
        <EmptyState
          kind="code"
          title={tr('Room for more')}
          body={tr('Templates, tricks and solutions you liked. In a session, “Save snippet” adds one straight from the editor.')}
          action={
            <Button variant="secondary" onClick={() => setEditing('new')}>
              <Plus aria-hidden="true" />
              {tr('Add another snippet')}
            </Button>
          }
        />
      )}
    </PageShell>
  );
}
