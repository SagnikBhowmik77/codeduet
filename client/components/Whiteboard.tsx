'use client';

import { CaptureUpdateAction, convertToExcalidrawElements, Excalidraw, FONT_FAMILY, reconcileElements } from '@excalidraw/excalidraw';
import '@excalidraw/excalidraw/index.css';
import type { OrderedExcalidrawElement } from '@excalidraw/excalidraw/element/types';
import type { AppState, Collaborator, ExcalidrawImperativeAPI, SocketId } from '@excalidraw/excalidraw/types';
import { LayoutTemplate, Maximize2, Minimize2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type * as Y from 'yjs';
import { TEMPLATES, templateSkeleton, type TemplateId } from '@/lib/boardTemplates';
import type { Collab, CursorState } from '@/lib/collab';
import { useLang, useT } from '@/lib/i18n';
import { onThemeChange, resolvedTheme } from '@/lib/prefs';
import { PRUNE_AT, sortBoard, syncable, type BoardElement } from '@/lib/whiteboard';

// The shared whiteboard (step 9N; restyled in redesign phase 5): Excalidraw, synced through the
// session's Yjs document (the Y.Map "board", element id → element). Load it with loadWhiteboard() from
// lib/whiteboard.ts, which points Excalidraw at the fonts this app serves.
//
// Sync: each Excalidraw element carries a version that goes up with every change. What this
// browser changes (a higher version than the board has) goes into the map; what arrives from the
// other side is merged with Excalidraw's own reconcileElements, which keeps the newer copy and
// leaves alone an element you are in the middle of editing. Deletes are tombstones (isDeleted),
// cleared out once the board is nearly full. Each person's pointer travels in their cursor state.
//
// The look: the canvas is see-through, so the app's own surface (and, on an empty board, a faint
// dotted grid) shows behind the drawing; new shapes start in the accent, with the clean font and
// smooth lines. Excalidraw's dark mode inverts the canvas, which turns the accent into its light tint.

const LOCAL = 'whiteboard';
const ACCENT = '#5b45e0';
const COLORS = { mentor: { background: '#c4bbff', stroke: ACCENT }, student: { background: '#a5f0fa', stroke: '#09647a' } } as const;
type BoardCursor = CursorState & { board?: { x: number; y: number; down: boolean } | null };
const STYLE: Partial<AppState> = {
  viewBackgroundColor: 'transparent',
  currentItemStrokeColor: ACCENT,
  currentItemFontFamily: FONT_FAMILY.Nunito,
  currentItemRoughness: 0,
};

function useExcalidrawTheme() {
  const [theme, setTheme] = useState<'light' | 'dark'>(() => (resolvedTheme() === 'light' ? 'light' : 'dark'));
  useEffect(() => onThemeChange(() => setTheme(resolvedTheme() === 'light' ? 'light' : 'dark')), []);
  return theme;
}

// Two of Excalidraw's own controls fail the accessibility check: the menu button has no name, and
// the zoom button's name ("Reset zoom") leaves out the zoom it shows ("100%"). Excalidraw redraws
// them, so a small observer names them again whenever they change.
function useNamedControls(ref: React.RefObject<HTMLDivElement | null>) {
  const tr = useT();
  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    const set = (el: Element | null, label: string) => el && el.getAttribute('aria-label') !== label && el.setAttribute('aria-label', label);
    const fix = () => {
      set(root.querySelector('.main-menu-trigger'), tr('Whiteboard menu'));
      const zoom = root.querySelector('.reset-zoom-button');
      if (zoom) set(zoom, `${tr('Reset zoom')} ${zoom.textContent?.trim() ?? ''}`.trim());
      // The font picker puts its popup state on a plain div around its button; it belongs on the button.
      for (const div of root.querySelectorAll('.FontPicker__container > div[aria-controls], .FontPicker__container > div[aria-expanded]')) {
        const button = div.querySelector('button');
        for (const a of ['aria-haspopup', 'aria-expanded', 'aria-controls']) {
          const v = div.getAttribute(a);
          if (v === null) continue;
          if (button && button.getAttribute(a) !== v) button.setAttribute(a, v);
          div.removeAttribute(a);
        }
      }
    };
    fix();
    const watch = new MutationObserver(fix);
    watch.observe(root, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['aria-expanded', 'aria-controls', 'aria-label'] });
    return () => watch.disconnect();
  }, [ref, tr]);
}

// A plain copy for the Y.Map: no undefined values, nothing frozen.
const plain = (e: OrderedExcalidrawElement) => JSON.parse(JSON.stringify(e)) as BoardElement;
const visible = (els: readonly { isDeleted?: boolean }[]) => els.some((e) => !e.isDeleted);

// The faint dotted grid behind an empty board, and what to do first.
function EmptyBoard({ readOnly }: { readOnly: boolean }) {
  const tr = useT();
  return (
    <>
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 text-ink-500 opacity-30" style={{ backgroundImage: 'radial-gradient(currentColor 1px, transparent 1px)', backgroundSize: '22px 22px' }} />
      <p className="pointer-events-none absolute inset-x-0 top-1/2 mx-auto w-fit max-w-[80%] -translate-y-1/2 rounded-full border border-line bg-ink-900/90 px-4 py-2 text-center text-sm text-ink-300 shadow-float backdrop-blur">
        {readOnly ? tr('Nothing on the board yet.') : tr('Press D to draw, or pick a template')}
      </p>
    </>
  );
}

function TemplateMenu({ onPick }: { onPick: (id: TemplateId) => void }) {
  const tr = useT();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLUListElement>(null);
  // Where the menu goes: under the button, in a layer above the board (Excalidraw's own bars would cover it).
  const [at, setAt] = useState<{ top: number; right: number; max: number } | null>(null);
  useEffect(() => {
    if (!open) return;
    const r = box.current!.getBoundingClientRect();
    setAt({ top: r.bottom + 8, right: window.innerWidth - r.right, max: window.innerHeight - r.bottom - 24 });
    const away = (e: PointerEvent) => !box.current?.contains(e.target as Node) && !menu.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);
  return (
    <div ref={box} className="relative">
      <button type="button" className="board-btn" aria-expanded={open} aria-haspopup="true" onClick={() => setOpen((v) => !v)}>
        <LayoutTemplate aria-hidden="true" className="size-4" />
        <span className="hidden lg:inline">{tr('Templates')}</span>
        <span className="sr-only lg:hidden">{tr('Templates')}</span>
      </button>
      {open &&
        at &&
        createPortal(
        <ul ref={menu} style={{ top: at.top, right: at.right, maxHeight: Math.max(160, at.max) }} className="fixed z-[70] flex w-64 flex-col gap-0.5 overflow-y-auto rounded-xl border border-line bg-ink-900 p-1.5 shadow-float" aria-label={tr('Templates')}>
          {TEMPLATES.map((t) => (
            <li key={t.id}>
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onPick(t.id);
                }}
                className="flex w-full flex-col rounded-lg px-3 py-2 text-left hover:bg-ink-800 focus-visible:bg-ink-800 focus-visible:outline-none"
              >
                <span className="text-sm font-medium text-ink-100">{tr(t.label)}</span>
                <span className="text-xs text-ink-500">{tr(t.hint)}</span>
              </button>
            </li>
          ))}
        </ul>,
          document.body,
        )}
    </div>
  );
}

export function LiveWhiteboard({ collab, readOnly, focus = false, onFocus }: { collab: Collab; readOnly: boolean; focus?: boolean; onFocus?: (on: boolean) => void }) {
  const tr = useT();
  const lang = useLang();
  const theme = useExcalidrawTheme();
  const [api, setApi] = useState<ExcalidrawImperativeAPI | null>(null);
  const [full, setFull] = useState(false);
  const board = collab.board as Y.Map<BoardElement>;
  // The version of each element the board holds, so onChange sends only what really changed.
  const known = useRef(new Map<string, number>());
  const initial = useMemo(() => {
    const els = [...board.values()].filter(syncable);
    for (const e of els) known.current.set(e.id, e.version);
    return sortBoard(els);
    // Only the first render's board: later changes arrive through observe.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [empty, setEmpty] = useState(() => !visible(initial));

  // "Mentor is drawing…": shown while the other person's pointer is down or their shapes keep arriving.
  const [drawer, setDrawer] = useState<'mentor' | 'student' | null>(null);
  const drawTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const other = () => {
    let role: 'mentor' | 'student' | null = null;
    collab.awareness.getStates().forEach((st, id) => {
      const s = st as BoardCursor;
      if (id !== collab.doc.clientID && s.user) role = s.user.role as 'mentor' | 'student';
    });
    return role;
  };
  const pulse = (role: 'mentor' | 'student' | null) => {
    if (!role) return;
    setDrawer(role);
    if (drawTimer.current) clearTimeout(drawTimer.current);
    drawTimer.current = setTimeout(() => setDrawer(null), 1500);
  };
  useEffect(() => () => void (drawTimer.current && clearTimeout(drawTimer.current)), []);

  // What the other person draws.
  useEffect(() => {
    if (!api) return;
    const onRemote = (event: Y.YMapEvent<BoardElement>, tx: Y.Transaction) => {
      if (tx.origin === LOCAL) return;
      const remote: BoardElement[] = [];
      const removed = new Set<string>();
      event.changes.keys.forEach((change, key) => {
        if (change.action === 'delete') {
          removed.add(key);
          known.current.delete(key);
          return;
        }
        const v = board.get(key);
        if (v && syncable(v)) {
          remote.push(v);
          known.current.set(key, Math.max(known.current.get(key) ?? -1, v.version));
        }
      });
      let local = api.getSceneElementsIncludingDeleted();
      if (removed.size) local = local.filter((e) => !(removed.has(e.id) && e.isDeleted));
      const merged = reconcileElements(local, sortBoard(remote) as unknown as Parameters<typeof reconcileElements>[1], api.getAppState());
      api.updateScene({ elements: merged, captureUpdate: CaptureUpdateAction.NEVER });
      if (remote.length) pulse(other());
    };
    board.observe(onRemote);
    return () => board.unobserve(onRemote);
    // pulse and other read only refs and the collab.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, board]);

  // The other person's pointer.
  useEffect(() => {
    if (!api) return;
    const update = () => {
      const collaborators = new Map<SocketId, Collaborator>();
      collab.awareness.getStates().forEach((state, clientId) => {
        const s = state as BoardCursor;
        if (clientId === collab.doc.clientID || !s.board || !s.user) return;
        if (s.board.down) pulse(s.user.role as 'mentor' | 'student');
        collaborators.set(String(clientId) as SocketId, {
          id: s.user.id,
          username: s.user.name,
          pointer: { x: s.board.x, y: s.board.y, tool: 'pointer' },
          button: s.board.down ? 'down' : 'up',
          color: COLORS[s.user.role] ?? COLORS.mentor,
        });
      });
      api.updateScene({ collaborators });
    };
    update();
    collab.awareness.on('change', update);
    return () => collab.awareness.off('change', update);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, collab]);

  // Hide this pointer when the board closes.
  useEffect(() => () => collab.awareness.setLocalStateField('board', null), [collab]);
  useEffect(() => collab.onRefused((code) => code === 'too_large' && setFull(true)), [collab]);

  const box = useRef<HTMLDivElement>(null);
  // D picks the pen (Excalidraw's own key for it is P; its diamond stays on 3 and in the toolbar).
  useEffect(() => {
    if (!api || readOnly) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== 'd' || e.ctrlKey || e.metaKey || e.altKey) return;
      const el = document.activeElement;
      if (!box.current?.contains(el) || (el && (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT' || (el as HTMLElement).isContentEditable))) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      api.setActiveTool({ type: 'freedraw' });
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [api, readOnly]);

  function addTemplate(id: TemplateId) {
    if (!api) return;
    const made = convertToExcalidrawElements(templateSkeleton(id, { stroke: ACCENT, font: FONT_FAMILY.Nunito }));
    if (!made.length) return;
    const s = api.getAppState();
    const minX = Math.min(...made.map((e) => e.x));
    const maxX = Math.max(...made.map((e) => e.x + e.width));
    const minY = Math.min(...made.map((e) => e.y));
    const maxY = Math.max(...made.map((e) => e.y + e.height));
    // The middle of what is on screen, in scene coordinates; or, when the board already has a drawing,
    // just right of it, so the new shapes do not land on top of the old ones.
    const shown = api.getSceneElements();
    let dx: number;
    let dy: number;
    if (shown.length) {
      const right = Math.max(...shown.map((e) => e.x + e.width));
      const top = Math.min(...shown.map((e) => e.y));
      dx = Math.round(right + 120 - minX);
      dy = Math.round(top - minY);
    } else {
      dx = Math.round(-s.scrollX + s.width / 2 / s.zoom.value - (minX + maxX) / 2);
      dy = Math.round(-s.scrollY + s.height / 2 / s.zoom.value - (minY + maxY) / 2);
    }
    const moved = made.map((e) => ({ ...e, x: e.x + dx, y: e.y + dy }));
    api.updateScene({
      elements: [...api.getSceneElementsIncludingDeleted(), ...moved],
      appState: { selectedElementIds: Object.fromEntries(moved.filter((e) => e.type !== 'text' || !('containerId' in e && e.containerId)).map((e) => [e.id, true])) as AppState['selectedElementIds'] },
      captureUpdate: CaptureUpdateAction.IMMEDIATELY,
    });
    if (shown.length) api.scrollToContent(moved, { fitToViewport: true, viewportZoomFactor: 0.8, animate: !window.matchMedia('(prefers-reduced-motion: reduce)').matches });
  }

  const lastPointer = useRef(0);
  useNamedControls(box);
  return (
    <div ref={box} className="cd-board relative h-full w-full">
      {empty && <EmptyBoard readOnly={readOnly} />}
      <Excalidraw
        excalidrawAPI={setApi}
        initialData={{ elements: initial as unknown as OrderedExcalidrawElement[], appState: STYLE, scrollToContent: true }}
        theme={theme}
        langCode={lang === 'hi' ? 'hi-IN' : 'en'}
        viewModeEnabled={readOnly}
        isCollaborating
        UIOptions={{ tools: { image: false }, canvasActions: { loadScene: false, saveToActiveFile: false, toggleTheme: false, clearCanvas: !readOnly, changeViewBackgroundColor: false } }}
        renderTopRightUI={() => (
          <div className="flex items-center gap-2">
            {!readOnly && <TemplateMenu onPick={addTemplate} />}
            {onFocus && (
              <button type="button" className="board-btn" onClick={() => onFocus(!focus)} aria-pressed={focus} aria-label={focus ? tr('Leave focus mode') : tr('Focus on the board')} title={focus ? tr('Leave focus mode') : tr('Focus on the board')}>
                {focus ? <Minimize2 aria-hidden="true" className="size-4" /> : <Maximize2 aria-hidden="true" className="size-4" />}
              </button>
            )}
          </div>
        )}
        onChange={(elements) => {
          const isEmpty = !visible(elements);
          if (isEmpty !== empty) setEmpty(isEmpty);
          if (readOnly) return;
          const changed = elements.filter((e) => syncable(e) && (known.current.get(e.id) ?? -1) < e.version);
          if (!changed.length) return;
          collab.doc.transact(() => {
            for (const e of changed) {
              board.set(e.id, plain(e));
              known.current.set(e.id, e.version);
            }
            if (board.size > PRUNE_AT) {
              for (const [k, v] of board.entries()) {
                if (v?.isDeleted) {
                  board.delete(k);
                  known.current.delete(k);
                }
              }
            }
          }, LOCAL);
        }}
        onPointerUpdate={({ pointer, button }) => {
          const now = Date.now();
          if (now - lastPointer.current < 80) return;
          lastPointer.current = now;
          collab.awareness.setLocalStateField('board', { x: Math.round(pointer.x), y: Math.round(pointer.y), down: button === 'down' });
        }}
      />
      <div role="status" aria-live="polite" className="pointer-events-none absolute inset-x-0 top-[4.5rem] flex justify-center">
        {drawer && (
          <span className="flex items-center gap-2 rounded-full border border-line bg-ink-900/90 px-3 py-1 text-xs text-ink-100 shadow-float backdrop-blur">
            <span aria-hidden="true" className={`size-2 animate-pulse rounded-full motion-reduce:animate-none ${drawer === 'mentor' ? 'bg-accent' : 'bg-student'}`} />
            {drawer === 'mentor' ? tr('Mentor is drawing…') : tr('Student is drawing…')}
          </span>
        )}
      </div>
      {full && (
        <p role="alert" className="absolute inset-x-0 bottom-14 mx-auto w-fit rounded-lg bg-red-500/90 px-3 py-1.5 text-xs text-white">
          {tr('The whiteboard is full: delete some shapes to keep drawing together.')}
        </p>
      )}
    </div>
  );
}

// A board that is only looked at (the replay and the export).
export function BoardView({ elements }: { elements: BoardElement[] }) {
  const lang = useLang();
  const theme = useExcalidrawTheme();
  const box = useRef<HTMLDivElement>(null);
  useNamedControls(box);
  const api = useRef<ExcalidrawImperativeAPI | null>(null);
  // The replay changes the shapes as the playhead moves (the board as it was at that moment).
  useEffect(() => {
    api.current?.updateScene({ elements: sortBoard(elements) as unknown as OrderedExcalidrawElement[], captureUpdate: CaptureUpdateAction.NEVER });
  }, [elements]);
  return (
    <div ref={box} className="cd-board h-full w-full">
      <Excalidraw
        excalidrawAPI={(a) => (api.current = a)}
        initialData={{ elements: sortBoard(elements) as unknown as OrderedExcalidrawElement[], appState: STYLE, scrollToContent: true }}
        theme={theme}
        langCode={lang === 'hi' ? 'hi-IN' : 'en'}
        viewModeEnabled
        UIOptions={{ tools: { image: false }, canvasActions: { loadScene: false, saveToActiveFile: false, toggleTheme: false, clearCanvas: false, changeViewBackgroundColor: false } }}
      />
    </div>
  );
}
