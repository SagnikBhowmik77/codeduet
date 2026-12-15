'use client';

import Editor, { DiffEditor, type OnMount } from '@monaco-editor/react';
import type * as Monaco from 'monaco-editor';
import { useEffect, useRef, useState } from 'react';
import type { Language } from '@/lib/api';
import { defineTheme, useMonacoTheme } from '@/lib/monaco';
import { useT } from '@/lib/i18n';

// Step 9M: the editor on a homework page. The student writes here; the mentor reads a submission,
// with the lines that have review threads marked, and clicks a line number to start a thread.
export default function HomeworkEditor({
  path,
  value,
  language,
  readOnly,
  onChange,
  marked = [],
  picked = null,
  onPickLine,
}: {
  path: string;
  value: string;
  language: Language;
  readOnly: boolean;
  onChange?: (code: string) => void;
  marked?: number[];
  picked?: number | null;
  onPickLine?: (line: number) => void;
}) {
  const tr = useT();
  const theme = useMonacoTheme();
  const [editor, setEditor] = useState<Monaco.editor.IStandaloneCodeEditor | null>(null);
  const decorations = useRef<Monaco.editor.IEditorDecorationsCollection | null>(null);
  const pickRef = useRef(onPickLine);
  pickRef.current = onPickLine;

  const onMount: OnMount = (ed, monaco) => {
    decorations.current = ed.createDecorationsCollection();
    ed.onMouseDown((e) => {
      const t = e.target.type;
      const line = e.target.position?.lineNumber;
      if (line && (t === monaco.editor.MouseTargetType.GUTTER_LINE_NUMBERS || t === monaco.editor.MouseTargetType.GUTTER_GLYPH_MARGIN)) pickRef.current?.(line);
    });
    setEditor(ed);
  };

  useEffect(() => {
    if (!editor || !decorations.current) return;
    const lines = new Set(marked);
    decorations.current.set([
      ...[...lines].map((line) => ({ range: { startLineNumber: line, startColumn: 1, endLineNumber: line, endColumn: 1 }, options: { isWholeLine: true, className: 'comment-line', glyphMarginClassName: 'comment-glyph' } })),
      ...(picked ? [{ range: { startLineNumber: picked, startColumn: 1, endLineNumber: picked, endColumn: 1 }, options: { isWholeLine: true, className: 'hw-picked-line' } }] : []),
    ]);
    if (picked) editor.revealLineInCenterIfOutsideViewport(picked);
  }, [editor, marked, picked, value]);

  return (
    <Editor
      height="100%"
      theme={theme}
      language={language}
      path={path}
      value={value}
      onChange={(v) => onChange?.(v ?? '')}
      beforeMount={defineTheme}
      onMount={onMount}
      loading={<p className="p-4 text-sm text-ink-500">{tr('Loading the editor…')}</p>}
      options={{
        readOnly,
        readOnlyMessage: { value: tr('This is a handed-in version; it cannot be changed.') },
        fontSize: 14,
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
        minimap: { enabled: false },
        scrollBeyondLastLine: false,
        automaticLayout: true,
        tabSize: language === 'python' ? 4 : 2,
        padding: { top: 12 },
        glyphMargin: Boolean(onPickLine) || marked.length > 0,
        renderLineHighlight: readOnly ? 'none' : 'line',
      }}
    />
  );
}

// Attempt history: what changed from one hand-in to the next, side by side (inline on narrow screens).
export function HomeworkDiff({ before, after, language }: { before: string; after: string; language: Language }) {
  const tr = useT();
  const theme = useMonacoTheme();
  return (
    <DiffEditor
      height="100%"
      theme={theme}
      language={language}
      original={before}
      modified={after}
      beforeMount={defineTheme}
      // Each side gets a name for screen readers (the diff options for this are not applied by this Monaco).
      onMount={(diff) => {
        diff.getOriginalEditor().updateOptions({ ariaLabel: tr('The earlier version') });
        diff.getModifiedEditor().updateOptions({ ariaLabel: tr('This version') });
      }}
      loading={<p className="p-4 text-sm text-ink-500">{tr('Loading the editor…')}</p>}
      options={{
        readOnly: true,
        originalEditable: false,
        renderSideBySide: true,
        useInlineViewWhenSpaceIsLimited: true,
        fontSize: 13,
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
        minimap: { enabled: false },
        scrollBeyondLastLine: false,
        automaticLayout: true,
        renderOverviewRuler: false,
      }}
    />
  );
}
