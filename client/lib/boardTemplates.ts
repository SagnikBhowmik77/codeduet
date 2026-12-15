import type { ExcalidrawElementSkeleton } from '@excalidraw/excalidraw/data/transform';

// Whiteboard templates (redesign phase 5): ready-made drawings of the shapes a lesson keeps coming
// back to. Each is a list of Excalidraw element skeletons around (0, 0); the board turns them into
// elements (new ids), moves them to the middle of the view and syncs them like anything drawn by hand.

export type TemplateId = 'array' | 'list' | 'tree' | 'graph' | 'stack' | 'system';
export const TEMPLATES: { id: TemplateId; label: string; hint: string }[] = [
  { id: 'array', label: 'Array', hint: 'Six cells with their indexes' },
  { id: 'list', label: 'Linked list', hint: 'Four nodes and a null end' },
  { id: 'tree', label: 'Binary tree', hint: 'Seven nodes, three levels' },
  { id: 'graph', label: 'Graph', hint: 'Five nodes and their edges' },
  { id: 'stack', label: 'Stack and queue', hint: 'Top of the stack; front and back of the queue' },
  { id: 'system', label: 'System design', hint: 'Client, server, database and cache' },
];

type S = ExcalidrawElementSkeleton;
type Style = { stroke: string; font: number };

const box = (st: Style, id: string, x: number, y: number, w: number, h: number, text: string, shape: 'rectangle' | 'ellipse' = 'rectangle'): S => ({
  type: shape,
  id,
  x,
  y,
  width: w,
  height: h,
  strokeColor: st.stroke,
  strokeWidth: 2,
  roughness: 0,
  roundness: shape === 'rectangle' ? { type: 3 } : null,
  label: { text, fontSize: 18, fontFamily: st.font },
});
const note = (st: Style, x: number, y: number, text: string, size = 14): S => ({ type: 'text', x, y, text, fontSize: size, fontFamily: st.font, strokeColor: '#495057' });
const arrow = (st: Style, from: string, to: string, x: number, y: number, w: number, h: number, head = true): S => ({
  type: 'arrow',
  x,
  y,
  width: w,
  height: h,
  strokeColor: st.stroke,
  strokeWidth: 2,
  roughness: 0,
  endArrowhead: head ? 'arrow' : null,
  start: { id: from },
  end: { id: to },
});

export function templateSkeleton(id: TemplateId, st: Style): S[] {
  switch (id) {
    case 'array': {
      const values = ['3', '8', '1', '9', '4', '7'];
      return values.flatMap((v, i) => [box(st, `a${i}`, i * 64, 0, 64, 64, v), note(st, i * 64 + 28, 74, String(i))]);
    }
    case 'list': {
      const out: S[] = [];
      ['4', '7', '2', '9'].forEach((v, i) => {
        out.push(box(st, `n${i}`, i * 150, 0, 90, 56, v));
        if (i) out.push(arrow(st, `n${i - 1}`, `n${i}`, (i - 1) * 150 + 90, 28, 60, 0));
      });
      out.push(note(st, 4 * 150 - 10, 18, 'null', 18));
      out.push(note(st, 0, -28, 'head'));
      return out;
    }
    case 'tree': {
      const pos = [
        [240, 0],
        [120, 110],
        [360, 110],
        [60, 220],
        [180, 220],
        [300, 220],
        [420, 220],
      ];
      const values = ['8', '4', '12', '2', '6', '10', '14'];
      const out: S[] = pos.map(([x, y], i) => box(st, `t${i}`, x, y, 56, 56, values[i], 'ellipse'));
      for (let i = 1; i < 7; i++) {
        const p = Math.floor((i - 1) / 2);
        out.push(arrow(st, `t${p}`, `t${i}`, pos[p][0] + 28, pos[p][1] + 56, pos[i][0] - pos[p][0], pos[i][1] - pos[p][1] - 56, false));
      }
      return out;
    }
    case 'graph': {
      const pos = [
        [180, 0],
        [0, 120],
        [360, 120],
        [70, 290],
        [290, 290],
      ];
      const out: S[] = pos.map(([x, y], i) => box(st, `g${i}`, x, y, 56, 56, 'ABCDE'[i], 'ellipse'));
      for (const [a, b] of [
        [0, 1],
        [0, 2],
        [1, 3],
        [2, 4],
        [3, 4],
        [1, 2],
      ])
        out.push(arrow(st, `g${a}`, `g${b}`, pos[a][0] + 28, pos[a][1] + 28, pos[b][0] - pos[a][0], pos[b][1] - pos[a][1], false));
      return out;
    }
    case 'stack': {
      const out: S[] = [note(st, 0, -36, 'Stack', 18)];
      ['5', '3', '8', '1'].forEach((v, i) => out.push(box(st, `s${i}`, 0, i * 52, 110, 52, v)));
      out.push(note(st, 124, 16, '← top'));
      out.push(note(st, 260, -36, 'Queue', 18));
      ['2', '6', '4', '9'].forEach((v, i) => out.push(box(st, `q${i}`, 260 + i * 64, 0, 64, 52, v)));
      out.push(note(st, 260, 62, 'front'));
      out.push(note(st, 260 + 3 * 64 + 16, 62, 'back'));
      return out;
    }
    case 'system':
      return [
        box(st, 'client', 0, 80, 140, 64, 'Client'),
        box(st, 'server', 240, 80, 150, 64, 'Server'),
        box(st, 'db', 500, 0, 150, 64, 'Database'),
        box(st, 'cache', 500, 160, 150, 64, 'Cache'),
        arrow(st, 'client', 'server', 140, 112, 100, 0),
        arrow(st, 'server', 'db', 390, 100, 110, -68),
        arrow(st, 'server', 'cache', 390, 124, 110, 68),
      ];
  }
}
