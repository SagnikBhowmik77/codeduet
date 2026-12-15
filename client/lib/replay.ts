import type { ChatMessage, FrameDelta, Language, Replay } from './api';
import { unbundle, type WsFile } from './workspace';

export type Mark = { id: string; t: number; note: string; createdById: string | null };

// A finished session laid out on one clock: milliseconds from the start of the session.

export type Frame = {
  t: number;
  language: Language;
  // The files at this moment (one file for most sessions; step 9D) and the one Run started.
  files: WsFile[];
  entry: string;
  // The file that changed from the frame before (its name), and the lines (1-based, inclusive)
  // that changed in it; null for the first frame or when only text was removed.
  changedFile: string | null;
  changed: { from: number; to: number } | null;
};
export type Timeline = {
  duration: number; // ms
  start: number; // epoch ms the clock counts from
  frames: Frame[];
  frameTimes: number[];
  messages: ChatMessage[];
  messageTimes: number[];
  marks: Mark[]; // bookmarks, oldest first
};

function lineOf(text: string, index: number) {
  let n = 1;
  for (let i = 0; i < index && i < text.length; i++) if (text.charCodeAt(i) === 10) n++;
  return n;
}

// The server sends each frame as a change from the one before (see server/src/replay.ts).
// Each frame is a bundle (lib/workspace.ts): one file's text, or all the files as JSON.
export function decodeFrames(deltas: FrameDelta[], start: number, firstLanguage: Language): Frame[] {
  const out: Frame[] = [];
  let prev = '';
  let prevFiles = new Map<string, string>();
  let language = firstLanguage;
  deltas.forEach((d, i) => {
    if (d.language) language = d.language;
    const content = prev.slice(0, d.p) + d.t + prev.slice(prev.length - d.s);
    const ws = unbundle(content, language);
    let changedFile: string | null = null;
    let changed: Frame['changed'] = null;
    if (i > 0) {
      for (const f of ws.files) {
        const before = prevFiles.get(f.name) ?? '';
        if (before === f.content) continue;
        changedFile ??= f.name;
        // The lines that gained text in the first file that changed.
        const max = Math.min(before.length, f.content.length);
        let p = 0;
        while (p < max && before.charCodeAt(p) === f.content.charCodeAt(p)) p++;
        let s = 0;
        while (s < max - p && before.charCodeAt(before.length - 1 - s) === f.content.charCodeAt(f.content.length - 1 - s)) s++;
        const added = f.content.length - s - p;
        if (added > 0) {
          changedFile = f.name;
          changed = { from: lineOf(f.content, p), to: lineOf(f.content, p + added - 1) };
          break;
        }
      }
    }
    out.push({ t: Math.max(0, Date.parse(d.at) - start), language, files: ws.files, entry: ws.entry, changedFile, changed });
    prev = content;
    prevFiles = new Map(ws.files.map((f) => [f.name, f.content]));
  });
  return out;
}

export function buildTimeline(replay: Replay, language: Language): Timeline {
  const times = [...replay.frames.map((f) => Date.parse(f.at)), ...replay.messages.map((m) => Date.parse(m.createdAt))];
  const start = replay.startedAt ? Date.parse(replay.startedAt) : times.length ? Math.min(...times) : Date.now();
  const lastEvent = times.length ? Math.max(...times) : start;
  const end = Math.max(replay.endedAt ? Date.parse(replay.endedAt) : lastEvent, lastEvent, start + 1000);
  const frames = decodeFrames(replay.frames, start, language);
  const messageTimes = replay.messages.map((m) => Math.max(0, Date.parse(m.createdAt) - start));
  const marks = (replay.bookmarks ?? []).map((b) => ({ id: b.id, t: Math.min(Math.max(0, Date.parse(b.at) - start), end - start), note: b.note, createdById: b.createdById }));
  return { duration: end - start, start, frames, frameTimes: frames.map((f) => f.t), messages: replay.messages, messageTimes, marks };
}

// How many of the sorted times are at or before t.
export function countAt(times: number[], t: number) {
  let lo = 0;
  let hi = times.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (times[mid] <= t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

// Every moment something happened, for the "previous" and "next" buttons.
export function eventTimes(tl: Timeline) {
  return [...new Set([...tl.frameTimes, ...tl.messageTimes])].sort((a, b) => a - b);
}
