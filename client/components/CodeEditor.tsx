'use client';

import Editor, { DiffEditor, type OnMount } from '@monaco-editor/react';
import dynamic from 'next/dynamic';
import type * as Monaco from 'monaco-editor';
import { useEffect, useRef, useState } from 'react';
import { snapshotsApi, snippetsApi, type ApiError, type Control, type Language, type Session, type Snapshot } from '@/lib/api';
import type { LaserSpot } from '@/lib/classroom';
import { useCollab, type Collab, type CollabUser, type CursorState } from '@/lib/collab';
import { bindMonaco } from '@/lib/monacoBinding';
import { formatWhen, languageLabel } from '@/lib/format';
import { defineTheme, useMonacoTheme } from '@/lib/monaco';
import { useRun, warmUp } from '@/lib/run';
import { RunPanel } from './RunPanel';
import { LanguageOptions, SoonLanguages } from './SoonLanguages';
import { formatCode, threadsOf, useComments, useTestRuns, useTests } from '@/lib/codeTools';
import { applyText, CommentsPanel, HistoryPanel, LintBadge, TestsPanel, useCommentMarks, useLint, useModelVersion, type DiffView } from './CodeTools';
import { FileTabs, FileTree, type Presence } from './FileTree';
import { defaultName, MAIN, monacoLanguageOf, runLanguageOf, unbundle, type FileInfo } from '@/lib/workspace';
import { hasTools, LANGUAGE_INFO } from '@/lib/languages';
import type { RunFiles } from '@/lib/run';
import { useAi } from '@/lib/assist';
import { AiPanel, type CodeTarget } from './AiPanel';
import { useTrace } from '@/lib/trace';
import { StepThrough } from './StepThrough';
import { GithubTools } from './GithubTools';
import { useT } from '@/lib/i18n';
import { loadWhiteboard } from '@/lib/whiteboard';

function BoardLoading() {
  const tr = useT();
  return <p className="grid h-full place-items-center text-sm text-ink-500">{tr('Loading the whiteboard…')}</p>;
}
// Step 9N: Excalidraw is large, so it loads the first time someone opens the whiteboard.
const LiveWhiteboard = dynamic(() => loadWhiteboard().then((m) => m.LiveWhiteboard), { ssr: false, loading: () => <BoardLoading /> });

type Panel = 'snapshots' | 'tests' | 'comments' | 'history' | 'ai';
const PANELS: { id: Panel; label: string; title: string }[] = [
  {
    id: 'tests',
    label: 'Tests',
    title: 'Test cases: inputs and the output they should give',
  },
  {
    id: 'comments',
    label: 'Review',
    title: 'Review comments on lines of the code',
  },
  {
    id: 'history',
    label: 'History',
    title: 'Compare any two versions of the code, or put one back',
  },
  { id: 'snapshots', label: 'Snapshots', title: 'Named versions of the code' },
  {
    id: 'ai',
    label: '✨ AI',
    title: 'AI help: a hint, what the code does, its Big-O (step 9E)',
  },
];

// Sends a piece of code to the session chat; resolves to an error message, or null when sent.
export type ShareCode = (code: string, language: Language) => Promise<string | null>;

const ERRORS: Record<string, string> = {
  session_not_found: 'You are not part of this session.',
  not_started: 'The editor opens when the mentor starts the session.',
  session_over: 'This session was cancelled.',
  editor_not_configured: 'The code editor is not set up on the server yet.',
};

const ROLE_TEXT = { mentor: 'text-mentor', student: 'text-student' } as const;

// Live room extras (step 9A), all optional:
//   control  who may type (the mentor's "watch me" / "your turn")
//   laser    the mentor points with the mouse (while on, or while Alt is held); the student sees the spot
//   overlay  drawn over the code (floating reactions)
export type LaserProps = {
  mine: boolean;
  on: boolean;
  spot: LaserSpot;
  send: (at: LaserSpot) => void;
};

export function CodeEditor({
  session: s,
  me,
  live,
  onShare,
  control = 'both',
  laser,
  overlay,
  watch = false,
}: {
  session: Session;
  me: CollabUser;
  live: boolean;
  onShare?: ShareCode;
  control?: Control;
  laser?: LaserProps;
  overlay?: React.ReactNode;
  // Step 9L: on a phone the editor is a read-only view that follows the other person.
  watch?: boolean;
}) {
  const tr = useT();
  const monacoTheme = useMonacoTheme();
  const { collab, status } = useCollab(s.id, me);
  const [mounted, setMounted] = useState<{
    editor: Monaco.editor.IStandaloneCodeEditor;
    monaco: typeof Monaco;
  } | null>(null);
  const language = useLanguage(collab, s.language);
  const editing = useEditingPeople(collab);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [boardOpen, setBoardOpen] = useState(false);
  // Board focus mode (phase 5): the board fills the window; the room floats the call over it.
  const [boardFocusOn, setBoardFocus] = useState(false);
  const boardFocus = boardFocusOn && boardOpen && Boolean(collab);
  useEffect(() => {
    window.dispatchEvent(new CustomEvent('codeduet:board-focus', { detail: boardFocus }));
  }, [boardFocus]);
  useEffect(() => () => void window.dispatchEvent(new CustomEvent('codeduet:board-focus', { detail: false })), []);
  const runner = useRun(s.id, me.id);
  const [stdin, setStdin] = useState('');
  // The workspace's files (step 9D): which one is open here, the open tabs, the file list.
  const files = useFiles(collab, language);
  const [active, setActive] = useState(MAIN);
  const [tabs, setTabs] = useState<string[]>([MAIN]);
  const [treeChoice, setTreeChoice] = useState<boolean | null>(null);
  const treeOpen = treeChoice ?? files.list.length > 1;
  const activeInfo = files.list.find((f) => f.id === active) ?? files.list[0];
  const entryInfo = files.list.find((f) => f.id === files.entry) ?? files.list[0];
  // What the open file is checked and tidied as, and what Run runs the entry file with.
  const codeLanguage = runLanguageOf(activeInfo.name);
  // Format, lint and Step through work on JavaScript and Python only.
  const fileLanguage = codeLanguage && hasTools(codeLanguage) ? codeLanguage : null;
  const runLanguage = runLanguageOf(entryInfo.name);
  const traceLanguage = runLanguage && hasTools(runLanguage) ? runLanguage : null;
  const presence = usePresence(collab, me.id);
  const openFile = (id: string) => {
    setActive(id);
    setTabs((t) => (t.includes(id) ? t : [...t, id]));
  };
  // A file the other person deleted (or a restore removed): back to the first file.
  const fileIds = files.list.map((f) => f.id).join(',');
  useEffect(() => {
    const ids = fileIds.split(',');
    if (!ids.includes(active)) setActive(MAIN);
    setTabs((t) => {
      const kept = t.filter((id) => ids.includes(id));
      return kept.length ? kept : [MAIN];
    });
  }, [fileIds, active]);
  // Code tools (step 9C).
  const tests = useTests(s.id);
  const testRuns = useTestRuns(s.id);
  const comments = useComments(s.id);
  const lint = useLint(mounted?.editor ?? null, mounted?.monaco ?? null, fileLanguage, active);
  const [diff, setDiff] = useState<DiffView | null>(null);
  const [focusThread, setFocusThread] = useState<string | null>(null);
  const [formatState, setFormatState] = useState<{ kind: 'busy' | 'done' } | { kind: 'error'; message: string } | null>(null);
  useCommentMarks(
    mounted?.editor ?? null,
    mounted?.monaco ?? null,
    collab,
    threadsOf(comments.items),
    (id) => {
      setPanel('comments');
      setFocusThread(id);
    },
    active,
  );

  // Every file goes to the runner, so the entry file can import the others.
  const runFiles = (): RunFiles | undefined =>
    collab
      ? {
          files: collab.workspace().files.map(({ name, content }) => ({ name, content })),
          entry: entryInfo.name,
        }
      : undefined;

  // Runs the shared code here, in this browser; both people see the output.
  const runCode = () => {
    if (!collab || runner.phase || !runLanguage) return;
    runner.run(collab.fileText(entryInfo.id).toString(), runLanguage, stdin, runFiles());
  };
  // Step-through (step 9F): the same files and input as Run, recorded step by step.
  const trace = useTrace(s.id, live);
  const traceCode = () => {
    const ws = runFiles();
    if (!ws || runner.phase || trace.phase || !traceLanguage) return;
    void trace.start(traceLanguage, ws, stdin);
  };
  const runRef = useRef(runCode);
  useEffect(() => {
    runRef.current = runCode;
  });

  // Format the whole file (Prettier for JavaScript, Ruff for Python); Shift+Alt+F in the editor.
  const formatNow = async () => {
    const editor = mounted?.editor;
    if (!editor || readOnly || !fileLanguage || formatState?.kind === 'busy') return;
    setFormatState({ kind: 'busy' });
    const r = await formatCode(editor.getModel()?.getValue() ?? '', fileLanguage);
    if (!r.ok) {
      setFormatState({ kind: 'error', message: r.message });
      setTimeout(() => setFormatState(null), 5000);
      return;
    }
    applyText(editor, r.code);
    setFormatState({ kind: 'done' });
    setTimeout(() => setFormatState(null), 1200);
  };
  const formatRef = useRef(formatNow);
  useEffect(() => {
    formatRef.current = formatNow;
  });

  // AI help (step 9E): "Explain" and "Big-O" look at the selection, or else the open file.
  const ai = useAi(s.id);
  const [, setSelectionTick] = useState(0);
  const aiTarget = (): CodeTarget | null => {
    const editor = mounted?.editor;
    const model = editor?.getModel();
    if (!editor || !model) return null;
    const sel = editor.getSelection();
    if (sel && !sel.isEmpty()) {
      return {
        code: model.getValueInRange(sel),
        fileName: activeInfo.name,
        lines: sel.endLineNumber - sel.startLineNumber + 1,
        selection: true,
      };
    }
    return {
      code: model.getValue(),
      fileName: activeInfo.name,
      lines: model.getLineCount(),
      selection: false,
    };
  };
  const aiAsk = (kind: 'explain' | 'complexity') => {
    const t = aiTarget();
    if (!t || !t.code.trim()) return;
    setPanel('ai');
    void (kind === 'explain' ? ai.explain(t.code, t.fileName) : ai.complexity(t.code, t.fileName));
  };
  const aiRef = useRef(aiAsk);
  useEffect(() => {
    aiRef.current = aiAsk;
  });
  // While the AI panel is open it says what it will look at, so it follows the selection.
  useEffect(() => {
    const editor = mounted?.editor;
    if (!editor || panel !== 'ai') return;
    const sub = editor.onDidChangeCursorSelection(() => setSelectionTick((n) => n + 1));
    return () => sub.dispose();
  }, [mounted, panel]);

  // Python and the C/C++ compiler take a while to load the first time: start as soon as they are needed.
  useEffect(() => {
    if (runLanguage) warmUp(runLanguage);
  }, [runLanguage]);

  // Connect the editor to the shared document once both exist (and again if either is replaced).
  // Each file is its own Monaco model (the Editor's path); the binding follows the open file.
  useEffect(() => {
    if (!collab || !mounted) return;
    collab.awareness.setLocalStateField('file', active);
    return bindMonaco(mounted.monaco, mounted.editor, collab.fileText(active), collab.awareness, () => watchRef.current);
  }, [collab, mounted, active]);

  // Watch mode: open whichever file the other person is in.
  const watchRef = useRef(watch);
  watchRef.current = watch;
  useEffect(() => {
    if (!watch || !collab) return;
    const follow = () => {
      let theirs: string | null = null;
      collab.awareness.getStates().forEach((st) => {
        const { user, file } = st as Partial<CursorState>;
        if (user && user.id !== me.id && file) theirs ??= file;
      });
      if (theirs && theirs !== active && files.list.some((f) => f.id === theirs)) setActive(theirs);
    };
    follow();
    collab.awareness.on('change', follow);
    return () => collab.awareness.off('change', follow);
  }, [watch, collab, me.id, active, files.list]);

  // When the mentor changes who may type, ask the server again whether we may edit.
  const lastControl = useRef(control);
  useEffect(() => {
    if (lastControl.current === control) return;
    lastControl.current = control;
    collab?.rejoin();
  }, [control, collab]);

  useLaserPointer(mounted?.editor ?? null, laser, active);
  const laserElsewhere =
    laser && !laser.mine && laser.spot && (laser.spot.file ?? MAIN) !== active ? files.list.find((f) => f.id === (laser.spot?.file ?? MAIN)) : null;

  const synced = status.kind === 'synced';
  // Offline: keep typing; the edits are sent when the connection is back.
  const offline = status.kind === 'offline';
  const readOnly = watch || !live || (!synced && !offline) || (synced && status.readOnly);
  // The whiteboard ignores watch mode: on a phone you can still draw.
  const boardReadOnly = !live || (!synced && !offline) || (synced && status.readOnly);

  const onMount: OnMount = (editor, monaco) => {
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => runRef.current());
    // Monaco's JavaScript/TypeScript checker keeps its markers on a file after it stops being
    // JavaScript (a session switched to Lua, or a model first made as JavaScript): drop them.
    const markers = monaco.editor.onDidChangeMarkers((uris: readonly { toString(): string }[]) => {
      for (const uri of uris) {
        const model = monaco.editor.getModel(uri);
        if (!model) continue;
        for (const owner of ['javascript', 'typescript']) {
          if (owner !== model.getLanguageId() && monaco.editor.getModelMarkers({ resource: uri, owner }).length) monaco.editor.setModelMarkers(model, owner, []);
        }
      }
    });
    editor.onDidDispose(() => markers.dispose());
    editor.addCommand(monaco.KeyMod.Shift | monaco.KeyMod.Alt | monaco.KeyCode.KeyF, () => void formatRef.current());
    // Right-click the code: ask the AI about it.
    editor.addAction({
      id: 'codeduet.ai.explain',
      label: 'AI: explain this code',
      contextMenuGroupId: '9_ai',
      contextMenuOrder: 1,
      run: () => aiRef.current('explain'),
    });
    editor.addAction({
      id: 'codeduet.ai.bigo',
      label: 'AI: Big-O of this code',
      contextMenuGroupId: '9_ai',
      contextMenuOrder: 2,
      run: () => aiRef.current('complexity'),
    });
    setMounted({ editor, monaco });
  };

  return (
    <div className="relative flex min-h-0 flex-1 flex-col gap-2">
      {trace.open && trace.trace && <StepThrough session={s} state={trace} onClose={trace.close} />}
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="mr-1 text-xs font-medium uppercase tracking-wider text-ink-500">{tr('Shared editor')}</h2>
        <SyncBadge status={status} live={live} />
        {editing.length > 0 && (
          <span className="text-xs text-ink-500" role="group" aria-label={tr('People with the editor open')}>
            {editing.map((u, i) => (
              <span key={u.id}>
                {i > 0 && ', '}
                <span className={ROLE_TEXT[u.role]}>{u.id === me.id ? tr('You') : u.name}</span>
              </span>
            ))}
          </span>
        )}
        <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
          {runner.phase ? (
            <button onClick={runner.stop} className="rounded-lg border border-red-400/50 px-2.5 py-1 text-xs text-red-300 transition hover:border-red-300">
              {tr('Stop')}
            </button>
          ) : (
            <button
              onClick={runCode}
              disabled={!collab || status.kind === 'error' || !runLanguage}
              title={
                runLanguage
                  ? tr('Run {0} in your browser (Ctrl+Enter). Both of you see the output.', files.list.length > 1 ? entryInfo.name : 'the code')
                  : tr('{0} is not a file Run can start: mark a code file with ▶ in the file list', entryInfo.name)
              }
              className="rounded-lg bg-student px-2.5 py-1 text-xs font-medium text-ink-950 transition hover:brightness-110 disabled:opacity-50"
            >
              {tr('▶ Run')}
            </button>
          )}
          {trace.phase ? (
            <button
              onClick={trace.stop}
              className="rounded-lg border border-amber-400/60 px-2.5 py-1 text-xs text-amber-300 transition hover:brightness-110"
              title={tr('Stop recording the trace')}
            >
              {trace.phase === 'preparing' ? tr('Preparing…') : trace.phase === 'loading' ? tr('Loading Python…') : tr('Tracing…')} {tr('Stop')}
            </button>
          ) : (
            <button
              onClick={traceCode}
              disabled={!collab || status.kind === 'error' || !traceLanguage || Boolean(runner.phase)}
              title={
                traceLanguage
                  ? tr(
                      'Run {0} one step at a time: see each line, the variables, the call stack and the objects{1}',
                      files.list.length > 1 ? entryInfo.name : 'the code',
                      live ? '. You both see it.' : '.',
                    )
                  : tr('Step-through works on JavaScript and Python')
              }
              className="rounded-lg border border-student/60 px-2.5 py-1 text-xs text-student transition hover:bg-student/10 disabled:opacity-50"
            >
              {tr('👣 Step through')}
            </button>
          )}
          {trace.trace && !trace.open && !trace.phase && (
            <button
              onClick={trace.show}
              className="rounded-lg bg-student-soft px-2 py-1 text-[11px] text-student"
              title={tr('Open the latest step-through again')}
            >
              {tr('Open trace (')}
              {trace.trace.steps.length} {tr('steps)')}
            </button>
          )}
          <label className="sr-only" htmlFor="editor-language">
            {tr('Language')}
          </label>
          <select
            id="editor-language"
            value={language}
            disabled={readOnly || !collab}
            onChange={(e) => collab?.setLanguage(e.target.value as Language)}
            className="rounded-lg border border-ink-700 bg-ink-950 px-2 py-1 text-xs disabled:opacity-60"
          >
            <LanguageOptions />
            <SoonLanguages />
          </select>
          <button
            onClick={() => void formatNow()}
            disabled={readOnly || !mounted || !fileLanguage || formatState?.kind === 'busy'}
            title={
              fileLanguage
                ? tr('Tidy the layout of the whole file with {0} (Shift+Alt+F)', fileLanguage === 'javascript' ? 'Prettier' : 'Ruff')
                : tr('Format works on JavaScript and Python files')
            }
            className="rounded-lg border border-ink-700 px-2.5 py-1 text-xs transition hover:border-ink-500 disabled:opacity-50"
          >
            {formatState?.kind === 'busy' ? tr('Formatting…') : formatState?.kind === 'done' ? tr('Formatted') : tr('Format')}
          </button>
          {live && synced && onShare && mounted && <ShareSelection editor={mounted.editor} language={codeLanguage ?? language} onShare={onShare} />}
          {live && synced && !status.readOnly && <SaveSnapshot sessionId={s.id} onSaved={() => setPanel('snapshots')} />}
          {mounted && <SaveSnippet editor={mounted.editor} sessionId={s.id} language={codeLanguage ?? 'text'} fileName={activeInfo.name} />}
          <GithubTools sessionId={s.id} collab={collab} canEdit={!readOnly && Boolean(collab)} onOpened={openFile} />
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span role="group" aria-label={tr('Code tools')} className="flex flex-wrap items-center gap-1.5">
          {PANELS.map((p) => {
            const count = p.id === 'tests' && tests.items.length ? ` (${tests.items.length})` : p.id === 'comments' ? openThreads(comments.items) : '';
            return (
              <button
                key={p.id}
                onClick={() => setPanel((v) => (v === p.id ? null : p.id))}
                aria-pressed={panel === p.id}
                title={p.title}
                className={`rounded-lg border px-2.5 py-1 text-xs transition ${panel === p.id ? 'border-mentor text-mentor' : 'border-ink-700 hover:border-ink-500'}`}
              >
                {tr(p.label)}
                {count}
              </button>
            );
          })}
        </span>
        <button
          data-room-board
          onClick={() => setBoardOpen((v) => !v)}
          aria-pressed={boardOpen}
          disabled={!collab || !(synced || offline)}
          title={tr('A whiteboard you both draw on, saved with the session')}
          className={`rounded-lg border px-2.5 py-1 text-xs transition disabled:opacity-50 ${boardOpen ? 'border-mentor bg-mentor-soft text-mentor' : 'border-ink-700 hover:border-ink-500'}`}
        >
          {boardOpen ? tr('← Back to the code') : tr('🖊 Whiteboard')}
        </button>
        <span className="ml-auto flex items-center gap-2">
          {formatState?.kind === 'error' && <span className="text-[11px] text-red-300">{tr(formatState.message)}</span>}
          {trace.error && (
            <span className="flex max-w-md items-start gap-1 text-[11px] text-red-300" role="alert">
              {tr('Step-through:')} {tr(trace.error)}
              <button onClick={trace.clearError} className="text-ink-500 hover:text-ink-300" aria-label={tr('Dismiss')}>
                ✕
              </button>
            </span>
          )}
          <LintBadge lint={lint} editor={mounted?.editor ?? null} />
        </span>
      </div>

      {status.kind === 'error' ? (
        <div className="grid flex-1 place-items-center rounded-lg border border-dashed border-ink-800 p-6 text-center text-sm text-ink-300">
          {tr(ERRORS[status.code] ?? tr('Could not open the editor ({0}).', status.code))}
        </div>
      ) : (
        <div className={`relative flex min-w-0 flex-1 flex-col gap-2 2xl:flex-row ${boardOpen && collab ? 'min-h-[420px]' : 'min-h-[280px]'}`}>
          {/* The code fits in less height than a drawing: the board, when open, keeps a taller box. */}
          {boardOpen && collab && (
            // Over the code, which stays open underneath (its cursors and bindings keep running).
            // In focus mode it fills the window, and the room floats the call over it (codeduet:board-focus).
            <section aria-label={tr('Whiteboard')} className={boardFocus ? 'fixed inset-0 z-50 overflow-hidden bg-ink-950' : 'absolute inset-0 z-30 overflow-hidden rounded-lg border border-ink-800 bg-ink-950'}>
              <LiveWhiteboard collab={collab} readOnly={boardReadOnly} focus={boardFocus} onFocus={setBoardFocus} />
            </section>
          )}
          {/* Side panels float over the code, and sit beside it only on very wide screens: the editor column is narrow. */}
          <div className="relative flex min-h-[280px] min-w-0 flex-1 overflow-hidden rounded-lg border border-ink-800">
            {treeOpen && collab && (
              <FileTree
                files={files.list}
                entry={files.entry}
                active={active}
                presence={presence}
                canEdit={!readOnly}
                onOpen={openFile}
                onAdd={(name) => openFile(collab.addFile(name))}
                onRename={(id, name) => collab.renameFile(id, name)}
                onRemove={(id) => collab.removeFile(id)}
                onSetEntry={(id) => collab.setEntry(id)}
                onClose={() => setTreeChoice(false)}
              />
            )}
            <div className="relative flex min-w-0 flex-1 flex-col">
              {(files.list.length > 1 || !treeOpen) && (
                <FileTabs
                  files={files.list}
                  tabs={tabs}
                  active={active}
                  entry={files.entry}
                  treeOpen={treeOpen}
                  onOpen={openFile}
                  onCloseTab={(id) => {
                    const rest = tabs.filter((t) => t !== id);
                    setTabs(rest);
                    if (id === active) setActive(rest[rest.length - 1] ?? MAIN);
                  }}
                  onShowTree={() => setTreeChoice(true)}
                />
              )}
              {laserElsewhere && (
                <button
                  onClick={() => openFile(laserElsewhere.id)}
                  className="absolute right-2 top-9 z-10 rounded-full bg-red-500/80 px-2.5 py-0.5 text-[11px] text-white shadow"
                >
                  {tr('Your mentor is pointing in')} {laserElsewhere.name}
                  {tr(': open it')}
                </button>
              )}
              <div className="relative min-h-0 flex-1">
                {/* Pinned to the box: a percentage height cannot resolve against a min-height in a column. */}
                {overlay}
                {diff && (
                  <div className="absolute inset-0 z-20 flex flex-col bg-ink-950" role="group" aria-label={tr('Changes between two versions')}>
                    <div className="flex items-center gap-2 border-b border-ink-800 px-3 py-1 text-[11px] text-ink-300">
                      <span className="truncate">
                        <span className="text-red-300">{diff.left}</span> → <span className="text-student">{diff.right}</span>
                      </span>
                      <button onClick={() => setPanel(null)} className="ml-auto text-ink-500 hover:text-ink-300">
                        {tr('Back to the code')}
                      </button>
                    </div>
                    <div className="min-h-0 flex-1">
                      <DiffEditor
                        height="100%"
                        theme={monacoTheme}
                        language={diff.language}
                        original={diff.original}
                        modified={diff.modified}
                        beforeMount={defineTheme}
                        options={{
                          readOnly: true,
                          originalEditable: false,
                          renderSideBySide: true,
                          minimap: { enabled: false },
                          fontSize: 13,
                          scrollBeyondLastLine: false,
                          automaticLayout: true,
                        }}
                      />
                    </div>
                  </div>
                )}
                <div className="absolute inset-0">
                  <Editor
                    height="100%"
                    theme={monacoTheme}
                    language={monacoLanguageOf(activeInfo.name)}
                    // One model per file (step 9D); the binding effect above rebinds when the file changes.
                    path={active === MAIN ? `session-${s.id}` : `session-${s.id}/${active}`}
                    defaultValue=""
                    beforeMount={defineTheme}
                    onMount={onMount}
                    loading={<p className="p-4 text-sm text-ink-500">{tr('Loading the editor…')}</p>}
                    options={{
                      readOnly,
                      readOnlyMessage: {
                        value: tr(
                          watch
                            ? 'Watching: the view follows the other person. Press “Type here” to edit.'
                            : !live
                              ? 'The session has ended; the code is read-only.'
                              : control !== 'both' && control !== me.role
                                ? control === 'mentor'
                                  ? 'Watch mode: the mentor is typing. They will hand the keyboard back.'
                                  : 'It is the student’s turn to type.'
                                : 'Connecting… edits open in a moment.',
                        ),
                      },
                      fontSize: 14,
                      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
                      minimap: { enabled: false },
                      scrollBeyondLastLine: false,
                      automaticLayout: true,
                      tabSize: language === 'python' ? 4 : 2,
                      padding: { top: 12 },
                      renderLineHighlight: 'line',
                      glyphMargin: true,
                      smoothScrolling: true,
                    }}
                  />
                </div>
                {status.kind === 'connecting' && (
                  <div className="pointer-events-none absolute inset-x-0 top-0 bg-ink-950/70 px-3 py-1 text-center text-xs text-ink-300">
                    {tr('Connecting to the shared editor…')}
                  </div>
                )}
              </div>
            </div>
          </div>
          {panel === 'snapshots' && <SnapshotList session={s} collab={collab} canRestore={live && synced && !status.readOnly} onClose={() => setPanel(null)} />}
          {panel === 'tests' && (
            <TestsPanel
              session={s}
              meId={me.id}
              tests={tests}
              runs={testRuns}
              canEdit={live}
              canRun={Boolean(collab) && !runner.phase}
              onRunAll={() => collab && runLanguage && testRuns.runAll(tests.items, collab.fileText(entryInfo.id).toString(), runLanguage, me.id, runFiles())}
              onClose={() => setPanel(null)}
            />
          )}
          {panel === 'comments' && (
            <CommentsPanel
              session={s}
              me={me}
              comments={comments}
              editor={mounted?.editor ?? null}
              collab={collab}
              focusId={focusThread}
              fileId={active}
              fileName={(id) => files.list.find((f) => f.id === id)?.name ?? null}
              onOpenFile={openFile}
              onClose={() => {
                setPanel(null);
                setFocusThread(null);
              }}
            />
          )}
          {panel === 'ai' && <AiPanel session={s} ai={ai} live={live} target={aiTarget} onClose={() => setPanel(null)} />}
          {panel === 'history' && (
            <HistoryPanel
              session={s}
              collab={collab}
              language={language}
              canRestore={live && me.role === 'mentor'}
              onDiff={setDiff}
              onClose={() => setPanel(null)}
            />
          )}
        </div>
      )}
      {/* Folded away while the whiteboard is open, so the board gets the whole height (the run state lives in runner). */}
      {status.kind !== 'error' && !(boardOpen && collab) && <RunPanel session={s} meId={me.id} state={runner} stdin={stdin} onStdin={setStdin} onClear={runner.clear} readsInput={runLanguage ? LANGUAGE_INFO[runLanguage].input : true} />}
    </div>
  );
}

// "Review (2)": how many review threads are still open.
function openThreads(items: { parentId: string | null; resolved: boolean }[]) {
  const n = items.filter((c) => !c.parentId && !c.resolved).length;
  return n ? ` (${n})` : '';
}

// "Share in chat": posts the selected code (or the whole file when nothing is selected) as a
// code message, so the other person can see exactly what is being talked about.
function ShareSelection({ editor, language, onShare }: { editor: Monaco.editor.IStandaloneCodeEditor; language: Language; onShare: ShareCode }) {
  const tr = useT();
  const [hasSelection, setHasSelection] = useState(false);
  const [state, setState] = useState<{ kind: 'idle' | 'busy' | 'sent' } | { kind: 'error'; message: string }>({ kind: 'idle' });

  useEffect(() => {
    const update = () => {
      const sel = editor.getSelection();
      setHasSelection(Boolean(sel && !sel.isEmpty()));
    };
    update();
    const sub = editor.onDidChangeCursorSelection(update);
    return () => {
      sub.dispose();
    };
  }, [editor]);

  async function share() {
    const model = editor.getModel();
    if (!model) return;
    const sel = editor.getSelection();
    const code = sel && !sel.isEmpty() ? model.getValueInRange(sel) : model.getValue();
    if (!code.trim()) {
      setState({ kind: 'error', message: 'Nothing to share yet.' });
      return;
    }
    setState({ kind: 'busy' });
    const error = await onShare(code, language);
    setState(error ? { kind: 'error', message: error } : { kind: 'sent' });
    setTimeout(() => setState({ kind: 'idle' }), error ? 3000 : 1500);
  }

  return (
    <span className="flex items-center gap-1.5">
      <button
        onClick={share}
        disabled={state.kind === 'busy'}
        title={hasSelection ? tr('Post the selected code in the chat') : tr('Post the whole file in the chat (select lines to share just those)')}
        className="rounded-lg border border-ink-700 px-2.5 py-1 text-xs transition hover:border-ink-500 disabled:opacity-60"
      >
        {state.kind === 'sent' ? tr('Shared') : hasSelection ? tr('Share selection') : tr('Share code')}
      </button>
      {state.kind === 'error' && <span className="text-xs text-red-300">{tr(state.message)}</span>}
    </span>
  );
}

function SyncBadge({ status, live }: { status: ReturnType<typeof useCollab>['status']; live: boolean }) {
  const tr = useT();
  if (status.kind === 'connecting') return <span className="rounded-full bg-amber-400/15 px-2 py-0.5 text-[11px] text-amber-300">{tr('Connecting…')}</span>;
  if (status.kind === 'error') return <span className="rounded-full bg-red-400/15 px-2 py-0.5 text-[11px] text-red-300">{tr('Unavailable')}</span>;
  if (status.kind === 'offline')
    return <span className="rounded-full bg-amber-400/15 px-2 py-0.5 text-[11px] text-amber-300">{tr('Offline · changes will sync')}</span>;
  if (!live || status.readOnly) return <span className="rounded-full bg-ink-800 px-2 py-0.5 text-[11px] text-ink-300">{tr('Read-only')}</span>;
  return <span className="rounded-full bg-student-soft px-2 py-0.5 text-[11px] text-student">{tr('Live · synced')}</span>;
}

// The language lives in the shared document, so a switch by either person reaches both.
function useLanguage(collab: Collab | null, fallback: Language): Language {
  const [language, setLanguage] = useState<Language>(fallback);
  useEffect(() => {
    if (!collab) return;
    const update = () => setLanguage(collab.meta.has('language') ? collab.language : fallback);
    update();
    collab.meta.observe(update);
    return () => collab.meta.unobserve(update);
  }, [collab, fallback]);
  return language;
}

// The workspace's files and entry file, kept current as either person changes them (step 9D).
function useFiles(collab: Collab | null, language: Language): { list: FileInfo[]; entry: string } {
  const [state, setState] = useState<{ list: FileInfo[]; entry: string }>({
    list: [{ id: MAIN, name: defaultName(language) }],
    entry: MAIN,
  });
  useEffect(() => {
    if (!collab) return;
    const update = () => {
      const next = { list: collab.fileList(), entry: collab.entry };
      setState((cur) => (JSON.stringify(cur) === JSON.stringify(next) ? cur : next));
    };
    update();
    collab.files.observe(update);
    collab.meta.observe(update);
    return () => {
      collab.files.unobserve(update);
      collab.meta.unobserve(update);
    };
  }, [collab, language]);
  return state;
}

// Which file each other person has open, from their cursor state.
function usePresence(collab: Collab | null, meId: string): Presence {
  const [presence, setPresence] = useState<Presence>(new Map());
  useEffect(() => {
    if (!collab) return;
    const update = () => {
      const map: Presence = new Map();
      collab.awareness.getStates().forEach((st) => {
        const { user, file } = st as Partial<CursorState>;
        if (!user || user.id === meId) return;
        const at = file ?? MAIN;
        const list = map.get(at) ?? [];
        if (!list.some((p) => p.name === user.name)) list.push({ name: user.name, role: user.role });
        map.set(at, list);
      });
      setPresence(map);
    };
    update();
    collab.awareness.on('change', update);
    return () => collab.awareness.off('change', update);
  }, [collab, meId]);
  return presence;
}

// A stored version as text to read or copy: its files one after another when there are several.
function versionText(content: string, language: Language) {
  const ws = unbundle(content, language);
  if (ws.single) return ws.files[0].content;
  return ws.files.map((f) => `// ── ${f.name}${f.id === ws.entry ? ' (▶ entry)' : ''} ──\n${f.content}`).join('\n\n');
}

// Who has the editor open right now (from the shared cursor states).
function useEditingPeople(collab: Collab | null) {
  const [people, setPeople] = useState<CollabUser[]>([]);
  useEffect(() => {
    if (!collab) return;
    const update = () => {
      const byId = new Map<string, CollabUser>();
      collab.awareness.getStates().forEach((st) => {
        const u = (st as Partial<CursorState>).user;
        if (u?.id) byId.set(u.id, u);
      });
      setPeople([...byId.values()].sort((a, b) => a.role.localeCompare(b.role)));
    };
    update();
    collab.awareness.on('change', update);
    return () => collab.awareness.off('change', update);
  }, [collab]);
  return people;
}

// Saves the selection (or the whole open file) to your own snippet library (step 9H).
function SaveSnippet({
  editor,
  sessionId,
  language,
  fileName,
}: {
  editor: Monaco.editor.IStandaloneCodeEditor;
  sessionId: string;
  language: string;
  fileName: string;
}) {
  const tr = useT();
  const [open, setOpen] = useState<{ code: string; part: boolean } | null>(null);
  const [title, setTitle] = useState('');
  const [tags, setTags] = useState('');
  const [state, setState] = useState<{ kind: 'idle' | 'busy' | 'saved' } | { kind: 'error'; message: string }>({ kind: 'idle' });

  function start() {
    const model = editor.getModel();
    if (!model) return;
    const sel = editor.getSelection();
    const part = Boolean(sel && !sel.isEmpty());
    const code = part ? model.getValueInRange(sel!) : model.getValue();
    if (!code.trim()) {
      setState({ kind: 'error', message: 'Nothing to save yet.' });
      setTimeout(() => setState({ kind: 'idle' }), 2500);
      return;
    }
    setTitle(part ? '' : fileName);
    setOpen({ code, part });
  }
  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!open || !title.trim()) return;
    setState({ kind: 'busy' });
    try {
      const list = tags
        .split(',')
        .map((t) => t.trim().toLowerCase())
        .filter(Boolean)
        .slice(0, 10);
      await snippetsApi.add({
        title: title.trim(),
        description: '',
        language,
        code: open.code,
        tags: list,
        sourceSessionId: sessionId,
      });
      setOpen(null);
      setTags('');
      setState({ kind: 'saved' });
      setTimeout(() => setState({ kind: 'idle' }), 1500);
    } catch (err) {
      setState({ kind: 'error', message: (err as ApiError).message });
    }
  }

  if (!open) {
    return (
      <button
        onClick={start}
        title={tr('Save the selection, or the whole file, to your snippet library')}
        className="rounded-lg border border-ink-700 px-2.5 py-1 text-xs transition hover:border-ink-500"
      >
        {state.kind === 'saved' ? tr('Saved to snippets') : state.kind === 'error' ? tr(state.message) : tr('Save snippet')}
      </button>
    );
  }
  return (
    <form onSubmit={save} className="flex w-full flex-wrap items-center justify-end gap-1.5">
      <input
        autoFocus
        value={title}
        maxLength={120}
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => e.key === 'Escape' && setOpen(null)}
        placeholder={open.part ? tr('Name the selection') : tr('Name the snippet')}
        aria-label={tr('Snippet title')}
        className="min-w-0 flex-1 basis-32 rounded-lg border border-ink-700 bg-ink-950 px-2 py-1 text-xs outline-none focus:border-mentor"
      />
      <input
        value={tags}
        onChange={(e) => setTags(e.target.value)}
        onKeyDown={(e) => e.key === 'Escape' && setOpen(null)}
        placeholder={tr('tags, comma separated')}
        aria-label={tr('Snippet tags')}
        className="min-w-0 flex-1 basis-28 rounded-lg border border-ink-700 bg-ink-950 px-2 py-1 text-xs outline-none focus:border-mentor"
      />
      <button
        disabled={state.kind === 'busy' || !title.trim()}
        className="rounded-lg bg-mentor px-2.5 py-1 text-xs font-medium text-ink-950 disabled:opacity-60"
      >
        {state.kind === 'busy' ? tr('Saving…') : tr('Save')}
      </button>
      <button type="button" onClick={() => setOpen(null)} className="text-xs text-ink-300 hover:text-ink-100">
        {tr('Cancel')}
      </button>
      {state.kind === 'error' && <span className="text-xs text-red-300">{tr(state.message)}</span>}
    </form>
  );
}

function SaveSnapshot({ sessionId, onSaved }: { sessionId: string; onSaved: () => void }) {
  const tr = useT();
  const [open, setOpen] = useState(false);
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await snapshotsApi.save(sessionId, label.trim());
      setLabel('');
      setOpen(false);
      onSaved();
    } catch (err) {
      setError((err as ApiError).message);
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <button onClick={() => setOpen(true)} className="rounded-lg border border-ink-700 px-2.5 py-1 text-xs transition hover:border-ink-500">
        {tr('Save snapshot')}
      </button>
    );
  }
  return (
    <form onSubmit={save} className="flex items-center gap-1.5">
      <input
        autoFocus
        value={label}
        maxLength={60}
        onChange={(e) => setLabel(e.target.value)}
        onKeyDown={(e) => e.key === 'Escape' && setOpen(false)}
        placeholder={tr('Name it (optional)')}
        aria-label={tr('Snapshot name')}
        className="w-40 rounded-lg border border-ink-700 bg-ink-950 px-2 py-1 text-xs outline-none focus:border-mentor"
      />
      <button disabled={busy} className="rounded-lg bg-mentor px-2.5 py-1 text-xs font-medium text-ink-950 disabled:opacity-60">
        {busy ? tr('Saving…') : tr('Save')}
      </button>
      <button type="button" onClick={() => setOpen(false)} className="px-1 text-xs text-ink-500 hover:text-ink-300">
        {tr('Cancel')}
      </button>
      {error && <span className="text-xs text-red-300">{tr(error)}</span>}
    </form>
  );
}

function SnapshotList({ session: s, collab, canRestore, onClose }: { session: Session; collab: Collab | null; canRestore: boolean; onClose: () => void }) {
  const tr = useT();
  const [list, setList] = useState<Snapshot[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    snapshotsApi
      .list(s.id)
      .then((l) => {
        if (alive) setList(l);
      })
      .catch((err: ApiError) => {
        if (alive) setError(err.message);
      });
    return () => {
      alive = false;
    };
  }, [s.id]);

  const author = (snap: Snapshot) => {
    if (snap.kind === 'final' || !snap.createdById) return tr('Saved automatically');
    if (snap.createdById === s.mentor.id) return s.mentor.fullName;
    if (snap.createdById === s.student?.id) return s.student.fullName;
    return 'Someone';
  };

  return (
    <aside
      className="flex absolute inset-y-0 right-0 z-30 w-80 max-w-[90%] shrink-0 flex-col rounded-lg shadow-2xl 2xl:static 2xl:max-w-none 2xl:shadow-none border border-ink-800 bg-ink-950"
      aria-label={tr('Snapshots')}
    >
      <div className="flex items-center justify-between border-b border-ink-800 px-3 py-2">
        <h3 className="text-xs font-medium">
          {tr('Snapshots')}
          {list ? ` (${list.length})` : ''}
        </h3>
        <button onClick={onClose} className="text-xs text-ink-500 hover:text-ink-300" aria-label={tr('Close snapshots')}>
          {tr('Close')}
        </button>
      </div>
      <div className="flex-1 overflow-y-auto p-2">
        {error && <p role="alert" className="p-2 text-xs text-red-300">{tr(error)}</p>}
        {!list && !error && <p className="p-2 text-xs text-ink-500">{tr('Loading…')}</p>}
        {list?.length === 0 && <p className="p-2 text-xs text-ink-500">{tr('No snapshots yet. Save one to keep a version you can come back to.')}</p>}
        <ul className="flex flex-col gap-1.5">
          {list?.map((snap) => (
            <li key={snap.id} className="rounded-md border border-ink-800 bg-ink-900">
              <button
                onClick={() => setOpenId(openId === snap.id ? null : snap.id)}
                className="flex w-full flex-col items-start gap-0.5 px-2.5 py-2 text-left"
                aria-expanded={openId === snap.id}
              >
                <span className="flex w-full items-center gap-1.5 text-xs font-medium">
                  <span className="truncate">{snap.label || (snap.kind === 'final' ? tr('End of session') : tr('Untitled snapshot'))}</span>
                  {snap.kind === 'final' && <span className="rounded bg-mentor-soft px-1 text-[10px] text-mentor">{tr('Final')}</span>}
                </span>
                <span className="text-[11px] text-ink-500">
                  {author(snap)} · {formatWhen(snap.createdAt)} · {languageLabel[snap.language]}
                </span>
              </button>
              {openId === snap.id && (
                <div className="flex flex-col gap-2 border-t border-ink-800 p-2">
                  <pre className="max-h-48 overflow-auto rounded bg-ink-950 p-2 font-mono text-[11px] leading-relaxed text-ink-300">
                    {versionText(snap.content, snap.language) || '(empty)'}
                  </pre>
                  <div className="flex items-center gap-2">
                    <button
                      onClick={async () => {
                        await navigator.clipboard.writeText(versionText(snap.content, snap.language));
                        setCopied(snap.id);
                        setTimeout(() => setCopied(null), 1500);
                      }}
                      className="rounded border border-ink-700 px-2 py-0.5 text-[11px] hover:border-ink-500"
                    >
                      {copied === snap.id ? tr('Copied') : tr('Copy')}
                    </button>
                    {canRestore && collab && confirmId !== snap.id && (
                      <button onClick={() => setConfirmId(snap.id)} className="rounded border border-ink-700 px-2 py-0.5 text-[11px] hover:border-ink-500">
                        {tr('Restore')}
                      </button>
                    )}
                    {canRestore && collab && confirmId === snap.id && (
                      <span className="flex items-center gap-1.5 text-[11px] text-amber-300">
                        {tr('Replace the code for both of you?')}
                        <button
                          onClick={() => {
                            collab.replaceAll(snap.content, snap.language);
                            setConfirmId(null);
                          }}
                          className="rounded bg-amber-300 px-1.5 text-ink-950"
                        >
                          {tr('Yes')}
                        </button>
                        <button onClick={() => setConfirmId(null)} className="text-ink-500 hover:text-ink-300">
                          {tr('No')}
                        </button>
                      </span>
                    )}
                  </div>
                </div>
              )}
            </li>
          ))}
        </ul>
      </div>
    </aside>
  );
}

// The laser pointer. Mentor: mouse moves over the code are sent while the laser is on or Alt is held.
// Student: the spot is drawn as a glowing dot on that line.
function useLaserPointer(editor: Monaco.editor.IStandaloneCodeEditor | null, laser: LaserProps | undefined, file: string) {
  const decorations = useRef<Monaco.editor.IEditorDecorationsCollection | null>(null);
  const mine = laser?.mine ?? false;
  const on = laser?.on ?? false;
  const send = laser?.send;
  // Only drawn in the file it points in (step 9D); the room says where it is otherwise.
  const raw = laser?.spot ?? null;
  const spot = raw && (raw.file ?? MAIN) === file ? raw : null;
  const modelVersion = useModelVersion(editor);

  useEffect(() => {
    if (!editor || !mine || !send) return;
    let showing = false;
    const move = editor.onMouseMove((e) => {
      const pos = e.target.position;
      if ((on || e.event.altKey) && pos) {
        showing = true;
        send({ line: pos.lineNumber, column: pos.column, file });
      } else if (showing) {
        showing = false;
        send(null);
      }
    });
    const leave = editor.onMouseLeave(() => {
      if (showing) send(null);
      showing = false;
    });
    return () => {
      move.dispose();
      leave.dispose();
      if (showing) send(null);
    };
  }, [editor, mine, on, send, file]);

  useEffect(() => {
    if (!editor || mine) return;
    if (!decorations.current) decorations.current = editor.createDecorationsCollection();
    const d = decorations.current;
    if (!spot) {
      d.clear();
      return;
    }
    const line = Math.min(spot.line, editor.getModel()?.getLineCount() ?? spot.line);
    d.set([
      {
        range: {
          startLineNumber: line,
          startColumn: 1,
          endLineNumber: line,
          endColumn: 1,
        },
        options: { isWholeLine: true, className: 'laser-line' },
      },
      {
        range: {
          startLineNumber: line,
          startColumn: spot.column,
          endLineNumber: line,
          endColumn: spot.column,
        },
        options: { beforeContentClassName: 'laser-dot' },
      },
    ]);
    editor.revealLineInCenterIfOutsideViewport(line);
  }, [editor, mine, spot, modelVersion]);
}
