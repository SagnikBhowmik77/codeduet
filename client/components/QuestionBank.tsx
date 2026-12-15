'use client';

import { EyeOff, Pencil, Plus, Search, Trash2, X } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { api, questionsApi, type ApiError, type Difficulty, type Me, type Question, type QuestionInput } from '@/lib/api';
import { FormError } from './AuthShell';
import { interviewErrorText } from './Interview';
import { PageShell } from './Progress';
import { useT } from '@/lib/i18n';
import { useAsk } from './ui/Ask';
import { Button } from './ui/Button';
import { Badge, Card, Skeleton, type Tone } from './ui/Data';
import { Field, Input, Select, TagInput, Textarea } from './ui/Field';
import { EmptyState, PageHeader } from './ui/States';

// The mentor's own interview questions (step 9G, redesigned in phase 6): add, edit, delete, and find
// them again by topic, difficulty or text. A question is picked for a session in the room's interview bar.

const EMPTY: QuestionInput = { title: '', prompt: '', difficulty: 'medium', topics: [], starterJavascript: '', starterPython: '', interviewerNotes: '' };
const LEVELS: { id: Difficulty; label: string; tone: Tone }[] = [
  { id: 'easy', label: 'Easy', tone: 'success' },
  { id: 'medium', label: 'Medium', tone: 'warning' },
  { id: 'hard', label: 'Hard', tone: 'danger' },
];
const levelOf = (d: Difficulty) => LEVELS.find((l) => l.id === d) ?? LEVELS[1];

function QuestionCard({ q, onEdit, onRemove, onTopic }: { q: Question; onEdit: () => void; onRemove: () => void; onTopic: (t: string) => void }) {
  const tr = useT();
  const level = levelOf(q.difficulty);
  return (
    <Card className="flex h-full min-w-0 flex-col gap-3 p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="font-semibold text-ink-100">{q.title}</h2>
          <Badge tone={level.tone} className="mt-2">
            {tr(level.label)}
          </Badge>
        </div>
        <div className="flex shrink-0 gap-0.5">
          <Button variant="ghost" size="icon-sm" onClick={onEdit} aria-label={tr('Edit “{0}”', q.title)}>
            <Pencil aria-hidden="true" />
          </Button>
          <Button variant="ghost" size="icon-sm" onClick={onRemove} aria-label={tr('Delete “{0}”', q.title)} className="hover:text-red-300">
            <Trash2 aria-hidden="true" />
          </Button>
        </div>
      </div>
      <p className="line-clamp-4 whitespace-pre-wrap text-sm text-ink-300">{q.prompt}</p>
      {q.topics.length > 0 && (
        <ul className="flex flex-wrap gap-1.5" aria-label={tr('Topics')}>
          {q.topics.map((t) => (
            <li key={t}>
              <button
                type="button"
                onClick={() => onTopic(t)}
                aria-label={tr('Show questions about {0}', t)}
                className="rounded-md border border-line bg-ink-800/50 px-2 py-0.5 text-xs text-ink-300 transition-colors duration-fast hover:border-line-strong hover:text-ink-100"
              >
                {t}
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-auto flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line pt-3 text-xs text-ink-500">
        {q.starterJavascript.trim() && <span>{tr('JavaScript starter')}</span>}
        {q.starterPython.trim() && <span>{tr('Python starter')}</span>}
        {q.interviewerNotes && (
          <span className="inline-flex items-center gap-1">
            <EyeOff className="size-3" aria-hidden="true" />
            {tr('Private notes')}
          </span>
        )}
        {!q.starterJavascript.trim() && !q.starterPython.trim() && !q.interviewerNotes && tr('No starter code or notes')}
      </p>
    </Card>
  );
}

export function QuestionBank() {
  const tr = useT();
  const router = useRouter();
  const { confirm, dialog } = useAsk();
  const [me, setMe] = useState<Me | null>(null);
  const [items, setItems] = useState<Question[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [difficulty, setDifficulty] = useState<Difficulty | ''>('');
  const [topic, setTopic] = useState('');
  // null: no form; 'new': adding; an id: editing that question.
  const [editing, setEditing] = useState<string | null>(null);

  useEffect(() => {
    api<{ user: Me }>('/api/me')
      .then(({ user }) => {
        setMe(user);
        if (user.role !== 'mentor') return;
        return questionsApi.list().then(setItems);
      })
      .catch((e: ApiError) => {
        if (e.status === 401) router.replace('/login?next=/questions');
        else setError(interviewErrorText(e));
      });
  }, [router]);

  const topics = useMemo(() => [...new Set((items ?? []).flatMap((q) => q.topics))].sort(), [items]);
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (items ?? []).filter(
      (x) => (!difficulty || x.difficulty === difficulty) && (!topic || x.topics.includes(topic)) && (!q || x.title.toLowerCase().includes(q) || x.prompt.toLowerCase().includes(q)),
    );
  }, [items, search, difficulty, topic]);
  const counts = useMemo(() => {
    const c = { easy: 0, medium: 0, hard: 0 };
    for (const q of items ?? []) c[q.difficulty]++;
    return c;
  }, [items]);

  async function remove(q: Question) {
    if (!(await confirm({ title: tr('Delete “{0}”?', q.title), description: tr('Interviews that used it keep their copy.'), action: tr('Delete'), danger: true }))) return;
    try {
      await questionsApi.remove(q.id);
      setItems((list) => (list ?? []).filter((x) => x.id !== q.id));
    } catch (e) {
      setError(interviewErrorText(e));
    }
  }
  function clear() {
    setSearch('');
    setDifficulty('');
    setTopic('');
  }

  const filtered = Boolean(search.trim() || difficulty || topic);
  return (
    <PageShell>
      <PageHeader
        eyebrow={tr('Learn')}
        title={tr('Question bank')}
        description={tr('Your mock interview questions. Pick one in a session’s interview bar: the student sees it only when you reveal it.')}
        actions={
          me?.role === 'mentor' && items && editing !== 'new' ? (
            <Button onClick={() => setEditing('new')}>
              <Plus aria-hidden="true" />
              {tr('Add a question')}
            </Button>
          ) : undefined
        }
      />
      {dialog}
      <FormError message={tr(error)} />
      {me && me.role !== 'mentor' && <EmptyState kind="book" title={tr('The question bank is for mentors.')} />}
      {!error && (!me || (me.role === 'mentor' && !items)) && (
        <div className="grid-fill gap-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-48 rounded-2xl" />
          ))}
        </div>
      )}

      {editing === 'new' && (
        <QuestionForm
          initial={EMPTY}
          onCancel={() => setEditing(null)}
          onSave={async (input) => {
            const q = await questionsApi.add(input);
            setItems((list) => [q, ...(list ?? [])]);
            setEditing(null);
          }}
        />
      )}

      {items && items.length > 0 && (
        <>
          <Card className="flex flex-wrap items-center gap-2 p-3">
            <div className="relative min-w-0 flex-1 basis-60">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-ink-500" aria-hidden="true" />
              <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={tr('Search titles and problems')} aria-label={tr('Search')} className="pl-10" type="search" />
            </div>
            <Select value={difficulty} onChange={(e) => setDifficulty(e.target.value as Difficulty | '')} aria-label={tr('Difficulty')} className="min-w-0 flex-1 basis-36 sm:w-44 sm:flex-none">
              <option value="">{`${tr('Any difficulty')} (${items.length})`}</option>
              {LEVELS.map((l) => (
                <option key={l.id} value={l.id}>
                  {`${tr(l.label)} (${counts[l.id]})`}
                </option>
              ))}
            </Select>
            {topics.length > 0 && (
              <Select value={topic} onChange={(e) => setTopic(e.target.value)} aria-label={tr('Topic')} className="min-w-0 flex-1 basis-36 sm:w-44 sm:flex-none">
                <option value="">{tr('Any topic')}</option>
                {topics.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </Select>
            )}
            {filtered && (
              <Button variant="ghost" size="sm" onClick={clear}>
                <X aria-hidden="true" />
                {tr('Clear filters')}
              </Button>
            )}
          </Card>
          {shown.length === 0 && <EmptyState kind="search" title={tr('No question matches.')} body={tr('Try fewer words, or clear the filters.')} />}
          {shown.length > 0 && (
            <ul className="grid-fill gap-4">
              {shown.map((q) =>
                editing === q.id ? (
                  <li key={q.id} className="col-span-full min-w-0">
                    <QuestionForm
                      initial={q}
                      onCancel={() => setEditing(null)}
                      onSave={async (input) => {
                        const saved = await questionsApi.update(q.id, input);
                        setItems((list) => [saved, ...(list ?? []).filter((x) => x.id !== q.id)]);
                        setEditing(null);
                      }}
                    />
                  </li>
                ) : (
                  <li key={q.id} className="min-w-0">
                    <QuestionCard q={q} onEdit={() => setEditing(q.id)} onRemove={() => void remove(q)} onTopic={setTopic} />
                  </li>
                ),
              )}
            </ul>
          )}
          {shown.length > 0 && shown.length <= 6 && !editing && !filtered && (
            <EmptyState
              kind="book"
              title={tr('What else do you like to ask?')}
              body={tr('Tag it by topic and difficulty, and it is ready to pick in your next mock interview.')}
              action={
                <Button variant="secondary" onClick={() => setEditing('new')}>
                  <Plus aria-hidden="true" />
                  {tr('Add another question')}
                </Button>
              }
            />
          )}
        </>
      )}
      {items && items.length === 0 && editing !== 'new' && (
        <EmptyState
          kind="book"
          title={tr('No questions yet')}
          body={tr('Add the ones you like to ask, tagged by topic and difficulty.')}
          action={
            <Button onClick={() => setEditing('new')}>
              <Plus aria-hidden="true" />
              {tr('Add your first question')}
            </Button>
          }
        />
      )}
    </PageShell>
  );
}

function QuestionForm({ initial, onSave, onCancel }: { initial: QuestionInput; onSave: (q: QuestionInput) => Promise<void>; onCancel: () => void }) {
  const tr = useT();
  const [q, setQ] = useState<QuestionInput>({ ...initial });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await onSave({
        ...q,
        title: q.title.trim(),
        prompt: q.prompt.trim(),
        interviewerNotes: q.interviewerNotes.trim(),
        topics: q.topics.map((t) => t.toLowerCase()).slice(0, 8),
      });
    } catch (err) {
      setError(interviewErrorText(err));
      setBusy(false);
    }
  }

  return (
    <Card className="p-6">
      <form onSubmit={submit} className="flex flex-col gap-4" aria-label={tr('Question')}>
        <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_11rem]">
          <Field label={tr('Title')}>
            <Input autoFocus required maxLength={120} value={q.title} onChange={(e) => setQ({ ...q, title: e.target.value })} placeholder={tr('Two Sum')} />
          </Field>
          <Field label={tr('Difficulty')}>
            <Select value={q.difficulty} onChange={(e) => setQ({ ...q, difficulty: e.target.value as Difficulty })}>
              {LEVELS.map((l) => (
                <option key={l.id} value={l.id}>
                  {tr(l.label)}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <Field label={tr('The problem, as the student will see it')}>
          <Textarea required maxLength={8000} rows={6} value={q.prompt} onChange={(e) => setQ({ ...q, prompt: e.target.value })} />
        </Field>
        <Field label={tr('Topics')} optional hint={tr('Up to 8. Press Enter or comma after each one.')}>
          <TagInput value={q.topics} onChange={(topics) => setQ({ ...q, topics })} max={8} maxLength={30} placeholder={tr('arrays, hashing')} />
        </Field>
        <div className="grid gap-4 md:grid-cols-2">
          <Field label={tr('JavaScript starter code')} optional>
            <Textarea maxLength={4000} rows={5} value={q.starterJavascript} onChange={(e) => setQ({ ...q, starterJavascript: e.target.value })} className="font-mono text-xs" spellCheck={false} />
          </Field>
          <Field label={tr('Python starter code')} optional>
            <Textarea maxLength={4000} rows={5} value={q.starterPython} onChange={(e) => setQ({ ...q, starterPython: e.target.value })} className="font-mono text-xs" spellCheck={false} />
          </Field>
        </div>
        <Field label={tr('Your notes')} optional hint={tr('What a good answer looks like, follow-up questions. Only you see these.')}>
          <Textarea maxLength={4000} rows={3} value={q.interviewerNotes} onChange={(e) => setQ({ ...q, interviewerNotes: e.target.value })} />
        </Field>
        <FormError message={tr(error)} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onCancel}>
            {tr('Cancel')}
          </Button>
          <Button type="submit" loading={busy} disabled={!q.title.trim() || !q.prompt.trim()}>
            {busy ? tr('Saving…') : tr('Save question')}
          </Button>
        </div>
      </form>
    </Card>
  );
}
