import type { CodeFrame as StoredFrame } from './editorStore.ts';
// The replay only needs the time, language and code of each frame.
type CodeFrame = Omit<StoredFrame, 'id'>;
import type { Language } from './sessions.ts';
import { PAGE, type ChatService } from './chat.ts';
import type { CurrentUser } from './middleware.ts';
import type { Message } from './messages.ts';

// The replay of a finished session: how the code changed over time, and the chat beside it.
//
// Frames are sent as small changes from the frame before, since most saves change a few
// characters of a long file: keep the first `p` characters and the last `s` characters of the
// previous text, and put `t` between them. The first frame carries the whole text.
export type FrameDelta = { at: string; language?: Language; p: number; s: number; t: string };

export function encodeFrames(frames: CodeFrame[]): FrameDelta[] {
  const out: FrameDelta[] = [];
  let prev = '';
  let prevLanguage: Language | null = null;
  for (const f of frames) {
    const a = prev;
    const b = f.content;
    const max = Math.min(a.length, b.length);
    let p = 0;
    while (p < max && a.charCodeAt(p) === b.charCodeAt(p)) p++;
    let s = 0;
    while (s < max - p && a.charCodeAt(a.length - 1 - s) === b.charCodeAt(b.length - 1 - s)) s++;
    const delta: FrameDelta = { at: f.at, p, s, t: b.slice(p, b.length - s) };
    if (f.language !== prevLanguage) delta.language = f.language;
    out.push(delta);
    prev = b;
    prevLanguage = f.language;
  }
  return out;
}

// The browser does the same (client/lib/replay.ts); here it is for the tests.
export function decodeFrames(deltas: FrameDelta[]): CodeFrame[] {
  const out: CodeFrame[] = [];
  let prev = '';
  let language: Language = 'javascript';
  for (const d of deltas) {
    if (d.language) language = d.language;
    prev = prev.slice(0, d.p) + d.t + prev.slice(prev.length - d.s);
    out.push({ at: d.at, language, content: prev });
  }
  return out;
}

// Every message of a session, oldest first (chat history comes PAGE messages at a time).
export const MAX_REPLAY_MESSAGES = 3000;
export async function allMessages(chat: ChatService, user: CurrentUser, sessionId: string): Promise<Message[]> {
  const pages: Message[][] = [];
  let before: string | undefined;
  let total = 0;
  while (total < MAX_REPLAY_MESSAGES) {
    const page = await chat.history(user, sessionId, before);
    if (!page.length) break;
    pages.unshift(page);
    total += page.length;
    if (page.length < PAGE) break;
    before = page[0].createdAt;
  }
  return pages.flat();
}
