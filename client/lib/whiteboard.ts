import { api } from './api';

// The shared whiteboard (step 9N): helpers used by the live board (components/Whiteboard.tsx), the
// replay and the export. The board itself is the Y.Map "board" in the session's Yjs document; the
// server keeps the same rules in server/src/board.ts.

export type BoardElement = { id: string; type: string; version: number; versionNonce?: number; isDeleted?: boolean; index?: string | null } & Record<string, unknown>;

// Kinds of shape that are shared. Pictures are not: their data would not fit in the document.
export const BOARD_TYPES = new Set(['rectangle', 'diamond', 'ellipse', 'arrow', 'line', 'freedraw', 'text', 'frame', 'selection']);
export const MAX_BOARD_ELEMENTS = 3000;
// Deleted shapes are kept (so a delete is not undone by an older copy) until the board has this many.
export const PRUNE_AT = 2500;

export const syncable = (e: unknown): e is BoardElement =>
  typeof e === 'object' && e !== null && typeof (e as BoardElement).id === 'string' && BOARD_TYPES.has((e as BoardElement).type) && typeof (e as BoardElement).version === 'number';

// In stacking order: Excalidraw's fractional index, then id.
export function sortBoard<T extends BoardElement>(els: T[]): T[] {
  const key = (e: T) => (typeof e.index === 'string' ? e.index : '');
  return [...els].sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

// Excalidraw loads its fonts from EXCALIDRAW_ASSET_PATH; this app serves them itself
// (scripts/copy-excalidraw.mjs) instead of fetching them from a CDN. Use this to import the board.
export function loadWhiteboard() {
  (window as unknown as { EXCALIDRAW_ASSET_PATH: string }).EXCALIDRAW_ASSET_PATH = '/excalidraw/';
  return import('@/components/Whiteboard');
}

export const boardApi = {
  // What is on the board now (deleted shapes left out); [] if nobody drew.
  get: (sessionId: string) => api<{ elements: BoardElement[] }>(`/api/sessions/${encodeURIComponent(sessionId)}/board`).then((r) => r.elements),
  // The board as an SVG picture, for the export (null if it is empty).
  async svg(elements: BoardElement[], theme: 'light' | 'dark' = 'light'): Promise<string | null> {
    if (!elements.length) return null;
    (window as unknown as { EXCALIDRAW_ASSET_PATH: string }).EXCALIDRAW_ASSET_PATH = '/excalidraw/';
    const { exportToSvg } = await import('@excalidraw/excalidraw');
    const svg = await exportToSvg({
      elements: sortBoard(elements) as unknown as Parameters<typeof exportToSvg>[0]['elements'],
      appState: { exportBackground: true, viewBackgroundColor: theme === 'dark' ? '#121212' : '#ffffff', exportWithDarkMode: theme === 'dark' },
      files: null,
      exportPadding: 16,
    });
    return svg.outerHTML;
  },
};
