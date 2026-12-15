'use client';

import type * as Monaco from 'monaco-editor';
import * as Y from 'yjs';
import type { Awareness } from 'y-protocols/awareness';
import type { CursorState } from './collab';

// Keeps a Monaco editor and a Y.Text in step, both ways, and draws the other person's cursor and
// selection with their name. (The same idea as the y-monaco package, written against the Monaco
// instance the page actually loaded, so there is only one copy of Monaco.)

type MonacoApi = typeof Monaco;

const COLORS = { mentor: '--mentor', student: '--student' } as const; // theme variables (step 9L)

// follow (step 9L, watch mode on a phone): keep the other person's cursor in view as it moves.
export function bindMonaco(
  monaco: MonacoApi,
  editor: Monaco.editor.IStandaloneCodeEditor,
  ytext: Y.Text,
  awareness: Awareness,
  follow: () => boolean = () => false,
) {
  const model = editor.getModel();
  if (!model) throw new Error('The editor has no model');
  const doc = ytext.doc!;
  // While we copy a change from one side to the other, ignore the echo from the side we write to.
  let mutex = false;
  const guard = (fn: () => void) => {
    if (mutex) return;
    mutex = true;
    try {
      fn();
    } finally {
      mutex = false;
    }
  };

  model.setEOL(monaco.editor.EndOfLineSequence.LF);
  if (model.getValue() !== ytext.toString()) guard(() => model.setValue(ytext.toString()));

  // ── Yjs → Monaco ──
  // Remember where our own selection was (as positions that move with the text) before a remote
  // change lands, and put it back after, so the other person typing never moves our cursor.
  let saved: {
    start: Y.RelativePosition;
    end: Y.RelativePosition;
    direction: Monaco.SelectionDirection;
  } | null = null;
  const beforeTransactions = () => {
    if (mutex) return;
    const sel = editor.getSelection();
    if (!sel) return;
    saved = {
      start: Y.createRelativePositionFromTypeIndex(ytext, model.getOffsetAt(sel.getStartPosition())),
      end: Y.createRelativePositionFromTypeIndex(ytext, model.getOffsetAt(sel.getEndPosition())),
      direction: sel.getDirection(),
    };
  };
  doc.on('beforeAllTransactions', beforeTransactions);

  const onText = (event: Y.YTextEvent) =>
    guard(() => {
      let index = 0;
      for (const op of event.delta) {
        if (op.retain !== undefined) {
          index += op.retain;
        } else if (op.insert !== undefined) {
          const text = op.insert as string;
          const pos = model.getPositionAt(index);
          model.applyEdits([
            {
              range: new monaco.Range(pos.lineNumber, pos.column, pos.lineNumber, pos.column),
              text,
            },
          ]);
          index += text.length;
        } else if (op.delete !== undefined) {
          const from = model.getPositionAt(index);
          const to = model.getPositionAt(index + op.delete);
          model.applyEdits([
            {
              range: new monaco.Range(from.lineNumber, from.column, to.lineNumber, to.column),
              text: '',
            },
          ]);
        }
      }
      if (saved && editor.hasTextFocus()) {
        const start = Y.createAbsolutePositionFromRelativePosition(saved.start, doc);
        const end = Y.createAbsolutePositionFromRelativePosition(saved.end, doc);
        if (start && end) {
          const a = model.getPositionAt(start.index);
          const b = model.getPositionAt(end.index);
          const sel =
            saved.direction === monaco.SelectionDirection.RTL
              ? new monaco.Selection(b.lineNumber, b.column, a.lineNumber, a.column)
              : new monaco.Selection(a.lineNumber, a.column, b.lineNumber, b.column);
          editor.setSelection(sel);
        }
      }
      saved = null;
      renderCursors();
    });
  ytext.observe(onText);

  // ── Monaco → Yjs ──
  const contentSub = model.onDidChangeContent((e) =>
    guard(() => {
      doc.transact(() => {
        // Apply from the end of the file backwards so earlier offsets stay valid.
        [...e.changes]
          .sort((a, b) => b.rangeOffset - a.rangeOffset)
          .forEach((c) => {
            if (c.rangeLength > 0) ytext.delete(c.rangeOffset, c.rangeLength);
            if (c.text) ytext.insert(c.rangeOffset, c.text);
          });
      });
    }),
  );

  // ── Our cursor → awareness ──
  const publishCursor = () => {
    const sel = editor.getSelection();
    if (!sel) return;
    const anchor = Y.createRelativePositionFromTypeIndex(ytext, model.getOffsetAt(sel.getSelectionStart()));
    const head = Y.createRelativePositionFromTypeIndex(ytext, model.getOffsetAt(sel.getPosition()));
    awareness.setLocalStateField('cursor', {
      anchor: Y.relativePositionToJSON(anchor),
      head: Y.relativePositionToJSON(head),
    });
  };
  const cursorSub = editor.onDidChangeCursorSelection(publishCursor);

  // ── Their cursors → decorations ──
  const style = document.createElement('style');
  document.head.appendChild(style);
  const decorations = editor.createDecorationsCollection();
  const css = (s: string) => s.replace(/["\\\n\r]/g, ' ');

  function renderCursors() {
    const rules: string[] = [];
    const items: Monaco.editor.IModelDeltaDecoration[] = [];
    let followLine = 0;
    awareness.getStates().forEach((raw, clientId) => {
      const state = raw as Partial<CursorState>;
      if (clientId === doc.clientID || !state.user || !state.cursor) return;
      const anchor = Y.createAbsolutePositionFromRelativePosition(Y.createRelativePositionFromJSON(state.cursor.anchor), doc);
      const head = Y.createAbsolutePositionFromRelativePosition(Y.createRelativePositionFromJSON(state.cursor.head), doc);
      if (!anchor || !head || anchor.type !== ytext || head.type !== ytext) return;
      const v = COLORS[state.user.role] ?? COLORS.student;
      const color = `rgb(var(${v}))`;
      const a = model!.getPositionAt(anchor.index);
      const h = model!.getPositionAt(head.index);
      const [from, to] = anchor.index <= head.index ? [a, h] : [h, a];
      followLine ||= h.lineNumber;
      const below = h.lineNumber === 1; // no room for the name above the first line
      rules.push(
        `.cd-sel-${clientId}{background:rgb(var(${v}) / 0.2)}`,
        `.cd-caret-${clientId}{border-left:2px solid ${color};margin-left:-1px;position:relative}`,
        `.cd-caret-${clientId}::after{content:"${css(state.user.name)}";position:absolute;left:-2px;${below ? 'top:1.3em' : 'top:-1.3em'};` +
          `background:${color};color:rgb(var(--ink-950));font:600 10px/1.4 var(--font-geist-sans),system-ui,sans-serif;padding:0 4px;` +
          `border-radius:3px;white-space:nowrap;pointer-events:none;z-index:10}`,
      );
      if (anchor.index !== head.index) {
        items.push({
          range: new monaco.Range(from.lineNumber, from.column, to.lineNumber, to.column),
          options: {
            className: `cd-sel-${clientId}`,
            stickiness: monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges,
          },
        });
      }
      items.push({
        range: new monaco.Range(h.lineNumber, h.column, h.lineNumber, h.column),
        options: {
          beforeContentClassName: `cd-caret-${clientId}`,
          stickiness: monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges,
        },
      });
    });
    style.textContent = rules.join('\n');
    decorations.set(items);
    if (followLine && follow()) editor.revealLineInCenterIfOutsideViewport(followLine);
  }
  awareness.on('change', renderCursors);
  renderCursors();

  return () => {
    doc.off('beforeAllTransactions', beforeTransactions);
    ytext.unobserve(onText);
    contentSub.dispose();
    cursorSub.dispose();
    awareness.off('change', renderCursors);
    awareness.setLocalStateField('cursor', null);
    decorations.clear();
    style.remove();
  };
}
