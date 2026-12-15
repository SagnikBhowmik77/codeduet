import * as Y from 'yjs';

// The shared whiteboard (step 9N). It lives in the session's Yjs document beside the code, as the
// Y.Map "board": Excalidraw element id → the element (plain JSON). So it syncs over the editor's
// connection, is saved with the code (session_docs.yjs_state) and is frozen when the session ends.
//
// Excalidraw keeps deleted elements as tombstones (isDeleted: true, a higher version), so a delete
// on one side is not undone by an older copy from the other side; the browsers clear tombstones
// out when the board gets full. Pictures are not allowed: their data would not fit in the document.

export const MAX_BOARD_ELEMENTS = 3000;
export const BOARD_TYPES = new Set(['rectangle', 'diamond', 'ellipse', 'arrow', 'line', 'freedraw', 'text', 'frame', 'selection']);

export type BoardElement = { id: string; type: string; version: number; isDeleted?: boolean } & Record<string, unknown>;

export const boardMap = (doc: Y.Doc) => doc.getMap<unknown>('board');

export const boardSize = (doc: Y.Doc) => boardMap(doc).size;

const isElement = (x: unknown): x is BoardElement =>
  typeof x === 'object' && x !== null && typeof (x as BoardElement).id === 'string' && BOARD_TYPES.has((x as BoardElement).type) && typeof (x as BoardElement).version === 'number';

// What is on the board: the elements that are not deleted, in the order they are stacked (Excalidraw's
// fractional "index", then id), each one checked to be an element of a kind the board allows.
export function readBoard(doc: Y.Doc): BoardElement[] {
  const out: BoardElement[] = [];
  boardMap(doc).forEach((value, key) => {
    if (isElement(value) && value.id === key && !value.isDeleted) out.push(value);
  });
  const order = (e: BoardElement) => (typeof e.index === 'string' ? e.index : '');
  return out.sort((a, b) => (order(a) < order(b) ? -1 : order(a) > order(b) ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}
