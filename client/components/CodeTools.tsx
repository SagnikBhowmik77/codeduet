'use client';

import type * as Monaco from 'monaco-editor';
import { useEffect, useMemo, useRef, useState } from 'react';
import * as Y from 'yjs';
import { versionsApi, type ApiError, type CodeVersion, type FrameInfo, type Language, type Session, type SnapshotInfo, type TestCase, type TestResult, type TestRun } from '@/lib/api';
import type { Collab, CollabUser } from '@/lib/collab';
import { lintCode, threadsOf, type CommentsApi, type LintProblem, type Thread, type useTestRuns, type useTests } from '@/lib/codeTools';
import { formatWhen, languageLabel } from '@/lib/format';
import { bundle, monacoLanguageOf, unbundle } from '@/lib/workspace';
import { useT } from '@/lib/i18n';

// The code tools of step 9C, beside the shared editor: test cases, review threads, the version
// history (diff and restore), plus lint markers and the helper that applies formatted code.

type Editor = Monaco.editor.IStandaloneCodeEditor;
type MonacoApi = typeof Monaco;

// Floats over the right of the code until the screen is wide enough to sit beside it (the editor column is narrow).
export const PANEL =
  'absolute inset-y-0 right-0 z-30 flex w-80 max-w-[90%] shrink-0 flex-col rounded-lg border border-ink-800 bg-ink-950 shadow-2xl 2xl:static 2xl:max-w-none 2xl:shadow-none';
export const SMALL_BUTTON = 'rounded border border-ink-700 px-2 py-0.5 text-[11px] transition hover:border-ink-500 disabled:opacity-50';

export function PanelHeader({ title, onClose, children }: { title: string; onClose: () => void; children?: React.ReactNode }) {
  const tr = useT();
  return (
    <div className="flex items-center gap-2 border-b border-ink-800 px-3 py-2">
      <h3 className="text-xs font-medium">{title}</h3>
      <div className="ml-auto flex items-center gap-2">
        {children}
        <button onClick={onClose} className="text-xs text-ink-500 hover:text-ink-300" aria-label={tr("Close {0}", title.toLowerCase())}>{tr("Close")}</button>
      </div>
    </div>
  );
}

const nameIn = (s: Session, meId: string) => (id: string | null) =>
  id === meId ? 'You' : id === s.mentor.id ? s.mentor.fullName : id && id === s.student?.id ? s.student.fullName : 'Someone';

// Puts new text in the editor as one edit covering only what changed, so it goes to the other
// person like typing does and cursors outside the change stay put.
export function applyText(editor: Editor, next: string) {
  const model = editor.getModel();
  if (!model) return false;
  const now = model.getValue();
  if (now === next) return false;
  let start = 0;
  while (start < now.length && start < next.length && now[start] === next[start]) start += 1;
  let end = 0;
  while (end < now.length - start && end < next.length - start && now[now.length - 1 - end] === next[next.length - 1 - end]) end += 1;
  const from = model.getPositionAt(start);
  const to = model.getPositionAt(now.length - end);
  editor.pushUndoStop();
  editor.executeEdits('format', [
    { range: { startLineNumber: from.lineNumber, startColumn: from.column, endLineNumber: to.lineNumber, endColumn: to.column }, text: next.slice(start, next.length - end) },
  ]);
  editor.pushUndoStop();
  return true;
}

// ── Lint ──
// Checks the code a moment after each change and shows the problems as squiggles.
// language null: a file that is not code (notes.md), so nothing to check. fileKey changes when the
// editor switches to another file (step 9D), which is another model.
// Counts the editor's model switches (step 9D: one model per file). Monaco drops an editor's
// decorations when its model changes, and the first open of a file can switch the model after
// the effects that drew them; anything drawn on the editor depends on this to draw again.
export function useModelVersion(editor: Editor | null) {
  const [version, setVersion] = useState(0);
  useEffect(() => {
    if (!editor) return;
    const sub = editor.onDidChangeModel(() => setVersion((n) => n + 1));
    return () => sub.dispose();
  }, [editor]);
  return version;
}

export function useLint(editor: Editor | null, monaco: MonacoApi | null, language: Language | null, fileKey = '') {
  const modelVersion = useModelVersion(editor);
  const [problems, setProblems] = useState<LintProblem[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  useEffect(() => {
    const model = editor?.getModel();
    if (!editor || !monaco || !model) return;
    if (!language) {
      setProblems([]);
      setFailed(null);
      return;
    }
    let timer: ReturnType<typeof setTimeout> | null = null;
    let alive = true;
    let version = 0;
    const check = () => {
      const mine = ++version;
      lintCode(model.getValue(), language)
        .then((found) => {
          if (!alive || mine !== version || model.isDisposed()) return;
          setProblems(found);
          setFailed(null);
          monaco.editor.setModelMarkers(
            model,
            'codeduet-lint',
            found.map((p) => ({
              severity: p.severity === 'error' ? monaco.MarkerSeverity.Error : monaco.MarkerSeverity.Warning,
              message: p.message,
              source: language === 'javascript' ? 'ESLint' : 'Ruff',
              code: p.rule ?? undefined,
              startLineNumber: p.line,
              startColumn: p.column,
              endLineNumber: p.endLine,
              endColumn: Math.max(p.endColumn, p.line === p.endLine ? p.column + 1 : p.endColumn),
            })),
          );
        })
        .catch((e: Error) => {
          if (alive) setFailed(`Lint could not load: ${e.message}`);
        });
    };
    const soon = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(check, 500);
    };
    check();
    const sub = model.onDidChangeContent(soon);
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
      sub.dispose();
      if (!model.isDisposed()) monaco.editor.setModelMarkers(model, 'codeduet-lint', []);
    };
  }, [editor, monaco, language, fileKey, modelVersion]);
  return { problems, failed };
}

export function LintBadge({ lint, editor }: { lint: ReturnType<typeof useLint>; editor: Editor | null }) {
  const tr = useT();
  if (lint.failed) return <span className="text-[11px] text-amber-300" title={lint.failed}>{tr("Lint unavailable")}</span>;
  if (!lint.problems) return <span className="text-[11px] text-ink-500">{tr("Checking…")}</span>;
  const errors = lint.problems.filter((p) => p.severity === 'error').length;
  const warnings = lint.problems.length - errors;
  if (!errors && !warnings) return <span className="text-[11px] text-student" role="img" aria-label={tr("Lint: no problems")}>{tr("✓ No problems")}</span>;
  const first = lint.problems[0];
  return (
    <button
      onClick={() => {
        editor?.revealLineInCenter(first.line);
        editor?.setPosition({ lineNumber: first.line, column: first.column });
        editor?.focus();
      }}
      title={tr("Go to the first problem (hover the squiggles for details)")}
      className="text-[11px] hover:underline"
      aria-label={tr("Lint: {0} errors, {1} warnings", errors, warnings)}
    >
      {errors > 0 && <span className="text-red-300">{errors}{' '}{tr("error")}{errors === 1 ? '' : 's'}</span>}
      {errors > 0 && warnings > 0 && <span className="text-ink-500"> · </span>}
      {warnings > 0 && <span className="text-amber-300">{warnings}{' '}{tr("warning")}{warnings === 1 ? '' : 's'}</span>}
    </button>
  );
}

// ── Test cases ──
const RESULT: Record<TestResult['status'], { label: string; className: string }> = {
  pass: { label: '✓ Pass', className: 'bg-student-soft text-student' },
  fail: { label: '✕ Fail', className: 'bg-red-400/15 text-red-300' },
  error: { label: 'Error', className: 'bg-red-400/15 text-red-300' },
  timeout: { label: 'Timed out', className: 'bg-amber-400/15 text-amber-300' },
};

export function TestsPanel({
  session: s,
  meId,
  tests,
  runs,
  canEdit,
  canRun,
  onRunAll,
  onClose,
}: {
  session: Session;
  meId: string;
  tests: ReturnType<typeof useTests>;
  runs: ReturnType<typeof useTestRuns>;
  canEdit: boolean;
  canRun: boolean;
  onRunAll: () => void;
  onClose: () => void;
}) {
  const tr = useT();
  const [openId, setOpenId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const run = runs.run;
  const result = (id: string) => run?.results.find((r) => r.id === id) ?? null;
  const passed = run ? run.results.filter((r) => r.status === 'pass').length : 0;
  const who = nameIn(s, meId);

  async function add() {
    setAdding(true);
    const n = tests.items.length + 1;
    const error = await tests.add({ name: `Case ${n}` });
    setAdding(false);
    if (!error) setOpenId(null);
  }

  return (
    <aside className={PANEL} aria-label={tr("Test cases")}>
      <PanelHeader title={tr("Test cases{0}", tests.items.length ? ` (${tests.items.length})` : '')} onClose={onClose}>
        {runs.running ? (
          <button onClick={runs.running.stop} className="rounded border border-red-400/50 px-2 py-0.5 text-[11px] text-red-300">{tr("Stop (")}{runs.running.done}/{runs.running.total})
          </button>
        ) : (
          <button
            onClick={onRunAll}
            disabled={!canRun || tests.items.length === 0}
            title={tr("Run the code once per case, here in your browser; both of you see the results")}
            className="rounded bg-student px-2 py-0.5 text-[11px] font-medium text-ink-950 disabled:opacity-50"
          >{tr("▶ Run all")}</button>
        )}
      </PanelHeader>
      <div className="flex-1 overflow-y-auto p-2">
        {run && run.results.length > 0 && (
          <p className="mb-2 px-1 text-[11px] text-ink-300" aria-live="polite">
            <span className={passed === run.results.length ? 'text-student' : 'text-red-300'}>
              {passed}{' '}{tr("of")}{' '}{run.results.length}{' '}{tr("passed")}</span>{' '}{tr("· run by")}{' '}{who(run.by).toLowerCase() === 'you' ? 'you' : who(run.by)} · {formatWhen(run.at)}
          </p>
        )}
        {tests.error && <p role="alert" className="p-1 text-xs text-red-300">{tr(tests.error)}</p>}
        {tests.loaded && tests.items.length === 0 && (
          <p className="p-2 text-xs text-ink-500">{tr("No test cases yet. Each one is an input (what the program reads) and the output it should print. “Run all” checks them all.")}</p>
        )}
        <ul className="flex flex-col gap-1.5">
          {tests.items.map((t) => (
            <TestRow
              key={t.id}
              test={t}
              result={result(t.id)}
              open={openId === t.id}
              onToggle={() => setOpenId(openId === t.id ? null : t.id)}
              canEdit={canEdit}
              onSave={(patch) => tests.update(t.id, patch)}
              onRemove={() => tests.remove(t.id)}
            />
          ))}
        </ul>
        {canEdit && (
          <button onClick={add} disabled={adding} className={`${SMALL_BUTTON} mt-2 w-full py-1`}>
            {adding ? tr("Adding…") : tr("+ Add a test case")}
          </button>
        )}
      </div>
    </aside>
  );
}

function TestRow({
  test: t,
  result,
  open,
  onToggle,
  canEdit,
  onSave,
  onRemove,
}: {
  test: TestCase;
  result: TestResult | null;
  open: boolean;
  onToggle: () => void;
  canEdit: boolean;
  onSave: (patch: { name?: string; input?: string; expected?: string }) => Promise<string | null>;
  onRemove: () => void;
}) {
  const tr = useT();
  // Local copies while typing; saved when the field loses focus. A change from the other person
  // replaces a field only while you are not typing in it.
  const [draft, setDraft] = useState({ name: t.name, input: t.input, expected: t.expected });
  const editing = useRef<keyof typeof draft | null>(null);
  useEffect(() => {
    setDraft((d) => ({
      name: editing.current === 'name' ? d.name : t.name,
      input: editing.current === 'input' ? d.input : t.input,
      expected: editing.current === 'expected' ? d.expected : t.expected,
    }));
  }, [t.name, t.input, t.expected]);

  const save = (field: keyof typeof draft) => {
    editing.current = null;
    if (draft[field] !== t[field]) void onSave({ [field]: draft[field] });
  };
  const field = (key: keyof typeof draft) => ({
    value: draft[key],
    readOnly: !canEdit,
    onFocus: () => (editing.current = key),
    onBlur: () => save(key),
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setDraft((d) => ({ ...d, [key]: e.target.value })),
  });
  const st = result ? RESULT[result.status] : null;

  return (
    <li className="rounded-md border border-ink-800 bg-ink-900">
      <button onClick={onToggle} aria-expanded={open} className="flex w-full items-center gap-2 px-2.5 py-2 text-left text-xs">
        <span className="truncate font-medium">{t.name || tr("Untitled case")}</span>
        {st && <span className={`ml-auto shrink-0 rounded-full px-1.5 py-0.5 text-[10px] ${st.className}`}>{tr(st.label)}</span>}
      </button>
      {open && (
        <div className="flex flex-col gap-2 border-t border-ink-800 p-2 text-[11px] text-ink-500">
          <label className="flex flex-col gap-1">{tr("Name")}<input {...field('name')} maxLength={80} aria-label={tr("Test name")} className="rounded border border-ink-700 bg-ink-950 px-2 py-1 text-xs text-ink-100 outline-none focus:border-mentor" />
          </label>
          <label className="flex flex-col gap-1">{tr("Input (one line per read)")}<textarea {...field('input')} spellCheck={false} aria-label={tr("Test input")} className="h-16 resize-y rounded border border-ink-700 bg-ink-950 p-1.5 font-mono text-xs text-ink-100 outline-none focus:border-mentor" />
          </label>
          <label className="flex flex-col gap-1">{tr("Expected output")}<textarea {...field('expected')} spellCheck={false} aria-label={tr("Expected output")} className="h-16 resize-y rounded border border-ink-700 bg-ink-950 p-1.5 font-mono text-xs text-ink-100 outline-none focus:border-mentor" />
          </label>
          {result && result.status !== 'pass' && (
            <div className="flex flex-col gap-1">
              <span>{tr("Got")}{result.status === 'timeout' ? tr(" (stopped)") : ''}</span>
              <pre className="max-h-28 overflow-auto rounded bg-ink-950 p-1.5 font-mono text-xs text-red-200">{result.output || '(nothing)'}</pre>
            </div>
          )}
          {result && <span>{tr("Took")}{' '}{result.durationMs < 1000 ? tr("{0} ms", result.durationMs) : `${(result.durationMs / 1000).toFixed(1)} s`}</span>}
          {canEdit && (
            <button onClick={onRemove} className="self-start text-red-300 hover:underline">{tr("Remove this case")}</button>
          )}
        </div>
      )}
    </li>
  );
}

// ── Review threads ──
const toBase64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));
const fromBase64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

// The line a thread is on now: its anchor follows the code as lines are added above it. Counted in
// the file's shared text, so it works for files that are not open in the editor (step 9D).
function lineOf(thread: Thread, collab: Collab | null) {
  const fileId = thread.root.fileId ?? 'main';
  const text = collab?.fileText(fileId).toString() ?? null;
  const lines = text === null ? null : text.split('\n').length;
  if (collab && text !== null && thread.root.anchor) {
    try {
      const abs = Y.createAbsolutePositionFromRelativePosition(Y.decodeRelativePosition(fromBase64(thread.root.anchor)), collab.doc);
      if (abs && abs.type === collab.fileText(fileId)) return text.slice(0, abs.index).split('\n').length;
    } catch {
      // fall back to the line it was written on
    }
  }
  return Math.min(thread.root.line ?? 1, lines ?? thread.root.line ?? 1);
}

// Marks lines that have open threads in the file being shown; a click on the mark opens the thread.
export function useCommentMarks(
  editor: Editor | null,
  monaco: MonacoApi | null,
  collab: Collab | null,
  allThreads: Thread[],
  onOpen: (id: string) => void,
  fileId = 'main',
) {
  const threads = allThreads.filter((th) => (th.root.fileId ?? 'main') === fileId);
  const modelVersion = useModelVersion(editor);
  const [, setTick] = useState(0);
  const openRef = useRef(onOpen);
  useEffect(() => {
    openRef.current = onOpen;
  });
  // Recompute line numbers as the code changes.
  useEffect(() => {
    if (!collab) return;
    let t: ReturnType<typeof setTimeout> | null = null;
    const bump = () => {
      if (t) clearTimeout(t);
      t = setTimeout(() => setTick((n) => n + 1), 200);
    };
    const text = collab.fileText(fileId);
    text.observe(bump);
    return () => {
      if (t) clearTimeout(t);
      text.unobserve(bump);
    };
  }, [collab, fileId]);

  const open = threads.filter((th) => !th.root.resolved);
  const lines = open.map((th) => ({ id: th.root.id, line: lineOf(th, collab) }));
  const key = `${fileId}|${modelVersion}|${lines.map((l) => `${l.id}:${l.line}`).join(',')}`;

  useEffect(() => {
    if (!editor || !monaco) return;
    const deco = editor.createDecorationsCollection(
      lines.map((l) => ({
        range: { startLineNumber: l.line, startColumn: 1, endLineNumber: l.line, endColumn: 1 },
        options: { isWholeLine: true, className: 'comment-line', glyphMarginClassName: 'comment-glyph', glyphMarginHoverMessage: { value: 'Review comment: click to open' } },
      })),
    );
    const click = editor.onMouseDown((e) => {
      if (e.target.type !== monaco.editor.MouseTargetType.GUTTER_GLYPH_MARGIN) return;
      const hit = lines.find((l) => l.line === e.target.position?.lineNumber);
      if (hit) openRef.current(hit.id);
    });
    return () => {
      click.dispose();
      deco.clear();
    };
    // `key` stands for `lines`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor, monaco, key]);
}

export function CommentsPanel({
  session: s,
  me,
  comments,
  editor,
  collab,
  focusId,
  onClose,
  fileId = 'main',
  fileName = (id: string) => id,
  onOpenFile,
}: {
  session: Session;
  me: CollabUser;
  comments: CommentsApi;
  editor: Editor | null;
  collab: Collab | null;
  focusId: string | null;
  onClose: () => void;
  // Step 9D: the file shown in the editor, file names for the list, and switching to a thread's file.
  fileId?: string;
  fileName?: (id: string) => string | null;
  onOpenFile?: (id: string) => void;
}) {
  const tr = useT();
  const threads = useMemo(() => threadsOf(comments.items), [comments.items]);
  const [showResolved, setShowResolved] = useState(false);
  const [cursorLine, setCursorLine] = useState(1);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const who = nameIn(s, me.id);
  const isMentor = me.role === 'mentor';
  const canComment = s.status !== 'cancelled';

  useEffect(() => {
    if (!editor) return;
    setCursorLine(editor.getPosition()?.lineNumber ?? 1);
    const sub = editor.onDidChangeCursorPosition((e) => setCursorLine(e.position.lineNumber));
    return () => sub.dispose();
  }, [editor]);

  // A thread opened from the editor's margin: show it, even if resolved.
  useEffect(() => {
    if (!focusId) return;
    if (threads.find((t) => t.root.id === focusId)?.root.resolved) setShowResolved(true);
    document.getElementById(`thread-${focusId}`)?.scrollIntoView({ block: 'nearest' });
  }, [focusId, threads]);

  async function startThread(e: React.FormEvent) {
    e.preventDefault();
    const model = editor?.getModel();
    const body = draft.trim();
    if (!model || !body) return;
    const line = Math.min(cursorLine, model.getLineCount());
    let anchor: string | null = null;
    if (collab) {
      const index = model.getOffsetAt({ lineNumber: line, column: 1 });
      anchor = toBase64(Y.encodeRelativePosition(Y.createRelativePositionFromTypeIndex(collab.fileText(fileId), index)));
    }
    setBusy(true);
    const error = await comments.start({ fileId, anchor, line, quote: model.getLineContent(line).trim().slice(0, 300), body });
    setBusy(false);
    if (!error) setDraft('');
  }

  // Several files: the name of each thread's file, and threads grouped by file.
  const many = (collab?.fileList().length ?? 1) > 1;
  const shown = threads
    .map((th) => ({ th, line: lineOf(th, collab), file: fileName(th.root.fileId ?? 'main') ?? 'a deleted file' }))
    .filter(({ th }) => showResolved || !th.root.resolved || th.root.id === focusId)
    .sort((a, b) => (a.file ?? '').localeCompare(b.file ?? '') || a.line - b.line);
  const resolvedCount = threads.filter((t) => t.root.resolved).length;

  return (
    <aside className={PANEL} aria-label={tr("Review comments")}>
      <PanelHeader title={tr("Review{0}", threads.length ? ` (${threads.length - resolvedCount} open)` : '')} onClose={onClose}>
        {resolvedCount > 0 && (
          <label className="flex items-center gap-1 text-[11px] text-ink-500">
            <input type="checkbox" checked={showResolved} onChange={(e) => setShowResolved(e.target.checked)} className="accent-mentor" />{tr("Resolved (")}{resolvedCount})
          </label>
        )}
      </PanelHeader>
      <div className="flex-1 overflow-y-auto p-2">
        {isMentor && canComment && (
          <form onSubmit={startThread} className="mb-2 flex flex-col gap-1.5 rounded-md border border-ink-800 bg-ink-900 p-2">
            <label htmlFor="new-thread" className="text-[11px] text-ink-500">{tr("Comment on line")}{' '}{cursorLine}
              {many && <>{' '}{tr("of")}{' '}{fileName(fileId)}</>} <span className="text-ink-500">{tr("(click a line in the code to pick it)")}</span>
            </label>
            <textarea
              id="new-thread"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              maxLength={2000}
              placeholder={tr("What should the student look at here?")}
              className="h-16 resize-y rounded border border-ink-700 bg-ink-950 p-1.5 text-xs text-ink-100 outline-none focus:border-mentor"
            />
            <button disabled={busy || !draft.trim()} className="self-end rounded bg-mentor px-2 py-0.5 text-[11px] font-medium text-ink-950 disabled:opacity-50">
              {busy ? tr("Posting…") : tr("Comment")}
            </button>
          </form>
        )}
        {comments.error && <p role="alert" className="p-1 text-xs text-red-300">{tr(comments.error)}</p>}
        {comments.loaded && threads.length === 0 && (
          <p className="p-2 text-xs text-ink-500">
            {isMentor ? tr("No review comments yet. Put the cursor on a line and write one above.") : tr("No review comments yet. When your mentor comments on a line, it shows here and in the margin of the code.")}
          </p>
        )}
        <ul className="flex flex-col gap-1.5">
          {shown.map(({ th, line, file }) => (
            <ThreadItem
              key={th.root.id}
              thread={th}
              line={line}
              file={many ? file : null}
              focused={th.root.id === focusId}
              who={who}
              meId={me.id}
              canResolve={isMentor || th.root.authorId === me.id}
              canReply={canComment}
              comments={comments}
              onGo={() => {
                const id = th.root.fileId ?? 'main';
                const go = () => {
                  editor?.revealLineInCenter(line);
                  editor?.setPosition({ lineNumber: line, column: 1 });
                };
                if (id !== fileId && onOpenFile) {
                  onOpenFile(id);
                  setTimeout(go, 50); // after the editor switched files
                } else go();
              }}
            />
          ))}
        </ul>
      </div>
    </aside>
  );
}

function ThreadItem({
  thread: { root, replies },
  line,
  file,
  focused,
  who,
  meId,
  canResolve,
  canReply,
  comments,
  onGo,
}: {
  thread: Thread;
  line: number;
  file?: string | null;
  focused: boolean;
  who: (id: string | null) => string;
  meId: string;
  canResolve: boolean;
  canReply: boolean;
  comments: CommentsApi;
  onGo: () => void;
}) {
  const tr = useT();
  const [reply, setReply] = useState('');
  const [busy, setBusy] = useState(false);
  async function send(e: React.FormEvent) {
    e.preventDefault();
    if (!reply.trim()) return;
    setBusy(true);
    const error = await comments.reply(root.id, reply.trim());
    setBusy(false);
    if (!error) setReply('');
  }
  return (
    <li id={`thread-${root.id}`} className={`rounded-md border bg-ink-900 ${focused ? 'border-mentor' : 'border-ink-800'} ${root.resolved ? 'opacity-70' : ''}`} aria-label={tr("Thread on line {0}", line)}>
      <button onClick={onGo} className="flex w-full flex-col items-start gap-0.5 border-b border-ink-800 px-2.5 py-1.5 text-left" title={tr("Show this line in the code")}>
        <span className="flex w-full items-center gap-1.5 text-[11px] text-mentor">
          {file ? tr("{0} · line {1}", file, line) : tr("Line {0}", line)}
          {root.resolved && <span className="rounded bg-student-soft px-1 text-[10px] text-student">{tr("Resolved")}</span>}
        </span>
        {root.quote && <code className="w-full truncate font-mono text-[11px] text-ink-500">{root.quote}</code>}
      </button>
      <ol className="flex flex-col gap-1.5 px-2.5 py-2">
        {[root, ...replies].map((c) => (
          <li key={c.id} className="text-xs">
            <span className="font-medium">{who(c.authorId)}</span> <span className="text-[10px] text-ink-500">{formatWhen(c.createdAt)}</span>
            {c.authorId === meId && (
              <button onClick={() => comments.remove(c.id)} className="ml-1 text-[10px] text-ink-500 hover:text-red-300" aria-label={c.id === root.id ? tr("Delete this thread") : tr("Delete this reply")}>{tr("Delete")}</button>
            )}
            <p className="whitespace-pre-wrap break-words text-ink-300">{c.body}</p>
          </li>
        ))}
      </ol>
      <div className="flex flex-col gap-1.5 border-t border-ink-800 p-2">
        {canReply && (
          <form onSubmit={send} className="flex gap-1.5">
            <input
              value={reply}
              onChange={(e) => setReply(e.target.value)}
              maxLength={2000}
              placeholder={tr("Reply…")}
              aria-label={tr("Reply")}
              className="min-w-0 flex-1 rounded border border-ink-700 bg-ink-950 px-2 py-0.5 text-xs outline-none focus:border-mentor"
            />
            <button disabled={busy || !reply.trim()} className={SMALL_BUTTON}>{tr("Send")}</button>
          </form>
        )}
        {canResolve && (
          <button onClick={() => comments.resolve(root.id, !root.resolved)} className={`${SMALL_BUTTON} self-start`}>
            {root.resolved ? tr("Reopen") : tr("Resolve")}
          </button>
        )}
      </div>
    </li>
  );
}

// ── Version history: compare any two versions, put one back ──
// language: Monaco's language for the file shown (step 9D: any file of the workspace).
export type DiffView = { original: string; modified: string; language: string; left: string; right: string };
type Side = { pick: 'now' | 'first' | 'moment' | `snap:${string}`; moment: number };
type Resolved = { label: string; source: { kind: 'frame' | 'snapshot'; id: string } | null };

export function HistoryPanel({
  session: s,
  collab,
  language,
  canRestore,
  onDiff,
  onClose,
}: {
  session: Session;
  collab: Collab | null;
  language: Language;
  canRestore: boolean;
  onDiff: (d: DiffView | null) => void;
  onClose: () => void;
}) {
  const tr = useT();
  const [index, setIndex] = useState<{ frames: FrameInfo[]; snapshots: SnapshotInfo[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [left, setLeft] = useState<Side>({ pick: 'first', moment: 0 });
  const [right, setRight] = useState<Side>({ pick: 'now', moment: 0 });
  // The live code as a bundle (all files), kept current while the panel is open.
  const [nowText, setNowText] = useState(() => (collab ? bundle(collab.workspace()) : ''));
  const [pickedFile, setPickedFile] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [restore, setRestore] = useState<{ kind: 'busy' | 'done' } | { kind: 'error'; message: string } | null>(null);
  const cache = useRef(new Map<string, CodeVersion>());
  const [, setLoaded] = useState(0);

  const loadIndex = () =>
    versionsApi
      .list(s.id)
      .then((x) => {
        setIndex(x);
        setError(null);
      })
      .catch((e: ApiError) => setError(e.message));
  useEffect(() => {
    void loadIndex();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s.id]);

  useEffect(() => {
    if (!collab) return;
    let t: ReturnType<typeof setTimeout> | null = null;
    const update = () => {
      if (t) clearTimeout(t);
      t = setTimeout(() => setNowText(bundle(collab.workspace())), 150);
    };
    setNowText(bundle(collab.workspace()));
    collab.doc.on('update', update);
    return () => {
      if (t) clearTimeout(t);
      collab.doc.off('update', update);
    };
  }, [collab]);

  const frames = index?.frames ?? [];
  const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const resolve = (side: Side): Resolved => {
    if (side.pick === 'now') return { label: s.status === 'live' ? 'Now' : 'Final code', source: null };
    if (side.pick === 'first') return frames[0] ? { label: `First version (${time(frames[0].at)})`, source: { kind: 'frame', id: frames[0].id } } : { label: 'First version', source: null };
    if (side.pick === 'moment') {
      const f = frames[Math.min(side.moment, frames.length - 1)];
      return f ? { label: `At ${time(f.at)}`, source: { kind: 'frame', id: f.id } } : { label: 'A moment', source: null };
    }
    const snap = index?.snapshots.find((x) => `snap:${x.id}` === side.pick);
    return snap ? { label: snap.label || (snap.kind === 'final' ? 'End of session' : 'Snapshot'), source: { kind: 'snapshot', id: snap.id } } : { label: 'Snapshot', source: null };
  };
  const a = resolve(left);
  const b = resolve(right);

  // Fetch the code of each side (once per version).
  useEffect(() => {
    for (const r of [a, b]) {
      if (!r.source) continue;
      const key = `${r.source.kind}:${r.source.id}`;
      if (cache.current.has(key)) continue;
      versionsApi
        .get(s.id, r.source.kind, r.source.id)
        .then((v) => {
          cache.current.set(key, v);
          setLoaded((n) => n + 1);
        })
        .catch((e: ApiError) => setError(e.message));
    }
  });

  const textOf = (r: Resolved) => (r.source ? cache.current.get(`${r.source.kind}:${r.source.id}`) : { content: nowText, language });
  const ta = textOf(a);
  const tb = textOf(b);
  // Several files (step 9D): compare one file at a time; a file missing on one side is empty there.
  const wa = ta ? unbundle(ta.content, ta.language) : null;
  const wb = tb ? unbundle(tb.content, tb.language) : null;
  const names = [...new Set([...(wa?.files ?? []), ...(wb?.files ?? [])].map((x) => x.name))].sort();
  const entryName = wb?.files.find((x) => x.id === wb.entry)?.name ?? names[0];
  const changedFiles = names.filter((n) => (wa?.files.find((x) => x.name === n)?.content ?? null) !== (wb?.files.find((x) => x.name === n)?.content ?? null));
  // Until a file is picked: the entry file if it changed, else the first file that did.
  const file =
    pickedFile && names.includes(pickedFile) ? pickedFile : changedFiles.includes(entryName) || !changedFiles.length ? entryName : changedFiles[0];
  const fa = wa?.files.find((x) => x.name === file)?.content ?? '';
  const fb = wb?.files.find((x) => x.name === file)?.content ?? '';
  const diffKey = ta && tb ? `${a.label}|${b.label}|${file}|${fa.length}|${fb.length}|${fa === fb}` : null;
  useEffect(() => {
    if (!ta || !tb) return;
    const where = names.length > 1 ? ` · ${file}` : '';
    onDiff({ original: fa, modified: fb, language: file ? monacoLanguageOf(file) : tb.language, left: a.label + where, right: b.label });
    // diffKey stands for the two texts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [diffKey, nowText]);
  useEffect(() => () => onDiff(null), [onDiff]);

  async function doRestore() {
    if (!a.source) return;
    setConfirm(false);
    setRestore({ kind: 'busy' });
    try {
      await versionsApi.restore(s.id, a.source.kind, a.source.id);
      setRestore({ kind: 'done' });
      setTimeout(() => setRestore(null), 2500);
      void loadIndex();
    } catch (e) {
      setRestore({ kind: 'error', message: (e as ApiError).message });
    }
  }

  return (
    <aside className={PANEL} aria-label={tr("Version history")}>
      <PanelHeader title={tr("History")} onClose={onClose}>
        <button onClick={() => void loadIndex()} className="text-[11px] text-ink-500 hover:text-ink-300">{tr("Refresh")}</button>
      </PanelHeader>
      <div className="flex flex-1 flex-col gap-3 overflow-y-auto p-3 text-xs">
        {error && <p role="alert" className="text-red-300">{tr(error)}</p>}
        {!index && !error && <p className="text-ink-500">{tr("Loading…")}</p>}
        {index && frames.length === 0 && <p className="text-ink-500">{tr("No versions yet: they are recorded a few seconds after each change to the code.")}</p>}
        {index && frames.length > 0 && (
          <>
            <p className="text-ink-500">
              {frames.length}{' '}{tr("version")}{frames.length === 1 ? '' : 's'}{' '}{tr("recorded · the code editor shows the changes from left to right while this is open.")}</p>
            <SidePicker title={tr("Left (older)")} side={left} onChange={setLeft} frames={frames} snapshots={index.snapshots} time={time} label={tr(a.label)} />
            <SidePicker title={tr("Right (newer)")} side={right} onChange={setRight} frames={frames} snapshots={index.snapshots} time={time} label={tr(b.label)} />
            {names.length > 1 && (
              <div className="flex flex-col gap-1.5">
                <label htmlFor="history-file" className="text-[11px] uppercase tracking-wider text-ink-500">{tr("File")}</label>
                <select id="history-file" value={file} onChange={(e) => setPickedFile(e.target.value)} className="rounded border border-ink-700 bg-ink-950 px-2 py-1 text-xs">
                  {names.map((n) => (
                    <option key={n} value={n}>
                      {n}
                      {changedFiles.includes(n) ? tr(" · changed") : ''}
                    </option>
                  ))}
                </select>
              </div>
            )}
            {canRestore && a.source && (
              <div className="flex flex-col gap-1.5 rounded-md border border-ink-800 bg-ink-900 p-2">
                {!confirm ? (
                  <button onClick={() => setConfirm(true)} disabled={restore?.kind === 'busy'} className={`${SMALL_BUTTON} self-start`}>{tr("Put the left version back")}</button>
                ) : (
                  <span className="flex flex-wrap items-center gap-1.5 text-amber-300">{tr("Replace")}{' '}{names.length > 1 ? tr("all the files") : tr("the code")}{' '}{tr("for both of you with “")}{tr(a.label)}”?
                    <button onClick={doRestore} className="rounded bg-amber-300 px-1.5 text-ink-950">{tr("Yes")}</button>
                    <button onClick={() => setConfirm(false)} className="text-ink-500 hover:text-ink-300">{tr("No")}</button>
                  </span>
                )}
                <span className="text-[11px] text-ink-500">{tr("The current code stays in the history, so this can be undone the same way.")}</span>
                {restore?.kind === 'done' && <span className="text-student" role="status">{tr("Restored.")}</span>}
                {restore?.kind === 'error' && <span className="text-red-300">{tr(restore.message)}</span>}
              </div>
            )}
            {ta && tb && ta.content === tb.content && <p className="text-ink-500">{tr("These two versions are the same.")}</p>}
          </>
        )}
      </div>
    </aside>
  );
}

function SidePicker({
  title,
  side,
  onChange,
  frames,
  snapshots,
  time,
  label,
}: {
  title: string;
  side: Side;
  onChange: (s: Side) => void;
  frames: FrameInfo[];
  snapshots: SnapshotInfo[];
  time: (iso: string) => string;
  label: string;
}) {
  const tr = useT();
  const id = title.replace(/\W+/g, '-').toLowerCase();
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-[11px] uppercase tracking-wider text-ink-500">
        {title}
      </label>
      <select
        id={id}
        value={side.pick}
        onChange={(e) => onChange({ pick: e.target.value as Side['pick'], moment: side.pick === 'moment' ? side.moment : frames.length - 1 })}
        className="rounded border border-ink-700 bg-ink-950 px-2 py-1 text-xs"
      >
        <option value="first">{tr("First version")}</option>
        <option value="moment">{tr("A moment in time…")}</option>
        {snapshots.map((x) => (
          <option key={x.id} value={`snap:${x.id}`}>{tr("Snapshot:")}{' '}{x.label || (x.kind === 'final' ? tr("End of session") : 'untitled')} ({time(x.at)})
          </option>
        ))}
        <option value="now">{tr("The code now")}</option>
      </select>
      {side.pick === 'moment' && frames.length > 1 && (
        <input
          type="range"
          min={0}
          max={frames.length - 1}
          value={Math.min(side.moment, frames.length - 1)}
          onChange={(e) => onChange({ ...side, moment: Number(e.target.value) })}
          aria-label={tr("{0}: moment", title)}
          aria-valuetext={label}
          className="accent-mentor"
        />
      )}
      {side.pick === 'moment' && <span className="text-[11px] text-ink-300">{label} · {languageLabel[frames[Math.min(side.moment, frames.length - 1)]?.language ?? 'javascript']}</span>}
    </div>
  );
}
