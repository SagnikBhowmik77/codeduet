import { HttpError } from './errors.ts';
import type { CurrentUser } from './middleware.ts';
import type { ProfileStore } from './profiles.ts';
import type { SessionEvent, SessionService } from './sessionService.ts';
import type { Attachment, CodeLanguage, Message, MessageStore } from './messages.ts';

// Session chat. Only the two people in a session can read or write it. People can chat while the
// session is scheduled or live; afterwards the history stays readable. System messages record what
// happened (joined, started, ended, snapshots) in the same timeline.

export const MAX_TEXT = 4000;
export const MAX_CODE = 8000;
export const PAGE = 100;
// At most this many messages per person per session in any window of RATE_WINDOW_MS.
export const RATE_LIMIT = 20;
export const RATE_WINDOW_MS = 10_000;

const CODE_LANGUAGES: CodeLanguage[] = ['javascript', 'python', 'plaintext'];
const LANGUAGE_NAMES = { javascript: 'JavaScript', python: 'Python' } as const;

export type ChatInput = { kind?: unknown; body?: unknown; codeLanguage?: unknown };

export type ChatServiceDeps = {
  messages: MessageStore;
  sessions: SessionService;
  profiles: ProfileStore;
  // Every new message, for the realtime layer to deliver.
  onMessage?: (message: Message) => void;
  now?: () => number;
};

export function createChatService(deps: ChatServiceDeps) {
  const now = deps.now ?? Date.now;
  const recent = new Map<string, number[]>(); // `${userId}:${sessionId}` → send times

  async function member(user: CurrentUser, sessionId: string) {
    const s = await deps.sessions.membership(user.id, sessionId);
    if (!s) throw new HttpError(404, 'session_not_found', 'Session not found');
    return s;
  }

  function throttle(key: string) {
    const t = now();
    const times = (recent.get(key) ?? []).filter((x) => t - x < RATE_WINDOW_MS);
    if (times.length >= RATE_LIMIT) throw new HttpError(429, 'slow_down', 'You are sending messages too fast');
    times.push(t);
    recent.set(key, times);
    // Forget people who have not sent anything lately, so the map does not grow forever.
    if (recent.size > 500) {
      for (const [k, v] of recent) if (t - v[v.length - 1] >= RATE_WINDOW_MS) recent.delete(k);
    }
  }

  function clean(input: ChatInput, fallback: CodeLanguage) {
    const kind = input.kind === 'code' ? 'code' : input.kind === undefined || input.kind === 'text' ? 'text' : null;
    if (!kind) throw new HttpError(400, 'invalid', 'Unknown message kind');
    if (typeof input.body !== 'string') throw new HttpError(400, 'invalid', 'A message needs text');
    // Text is trimmed; code keeps its indentation and only loses blank lines around it.
    const body = kind === 'text' ? input.body.trim() : input.body.replace(/^\s*\n/, '').replace(/\s+$/, '');
    if (!body) throw new HttpError(400, 'empty', 'The message is empty');
    const max = kind === 'text' ? MAX_TEXT : MAX_CODE;
    if (body.length > max) throw new HttpError(400, 'too_long', `Messages can be up to ${max} characters`);
    let codeLanguage: CodeLanguage | null = null;
    if (kind === 'code') {
      if (input.codeLanguage !== undefined && !CODE_LANGUAGES.includes(input.codeLanguage as CodeLanguage)) {
        throw new HttpError(400, 'invalid', 'Unknown code language');
      }
      codeLanguage = (input.codeLanguage as CodeLanguage | undefined) ?? fallback;
    }
    return { kind, body, codeLanguage } as const;
  }

  async function system(sessionId: string, body: string) {
    const m = await deps.messages.add({ sessionId, senderId: null, kind: 'system', body, codeLanguage: null });
    deps.onMessage?.(m);
    return m;
  }

  const nameOf = async (id: string | null) => (id ? ((await deps.profiles.get(id))?.fullName || 'Someone') : 'Someone');

  return {
    async send(user: CurrentUser, sessionId: string, input: ChatInput): Promise<Message> {
      const s = await member(user, sessionId);
      if (s.status === 'ended' || s.status === 'cancelled') {
        throw new HttpError(409, 'session_over', 'This session is over; the chat is read-only now');
      }
      const msg = clean(input, s.language);
      throttle(`${user.id}:${sessionId}`);
      const m = await deps.messages.add({ sessionId, senderId: user.id, ...msg });
      deps.onMessage?.(m);
      return m;
    },

    // Files (step 9I), in two steps so nothing is uploaded that could not be posted: first the
    // checks (in the session, chat still open, not sending too fast), then the message itself once
    // the file is stored.
    async checkFile(user: CurrentUser, sessionId: string) {
      const s = await member(user, sessionId);
      if (s.status === 'ended' || s.status === 'cancelled') {
        throw new HttpError(409, 'session_over', 'This session is over; the chat is read-only now');
      }
      throttle(`${user.id}:${sessionId}`);
      return s;
    },
    async recordFile(user: CurrentUser, sessionId: string, input: { caption: string; attachment: Attachment }): Promise<Message> {
      const body = input.caption.trim().slice(0, MAX_TEXT) || input.attachment.name;
      const m = await deps.messages.add({ sessionId, senderId: user.id, kind: 'file', body, codeLanguage: null, attachment: input.attachment });
      deps.onMessage?.(m);
      return m;
    },
    // One message of a session you are in (null if there is no such message).
    async message(user: CurrentUser, sessionId: string, id: string): Promise<Message | null> {
      await member(user, sessionId);
      return deps.messages.get(sessionId, id);
    },

    async history(user: CurrentUser, sessionId: string, before?: string): Promise<Message[]> {
      await member(user, sessionId);
      return deps.messages.list(sessionId, { before, limit: PAGE });
    },

    system,

    // Turns what happened to a session into a line in its chat.
    async onSessionEvent(event: SessionEvent) {
      const s = event.session;
      let body: string;
      switch (event.reason) {
        case 'joined':
          body = `${await nameOf(s.studentId)} joined the session`;
          break;
        case 'started':
          body = `${await nameOf(s.mentorId)} started the session`;
          break;
        case 'ended':
          body = `${await nameOf(s.mentorId)} ended the session`;
          break;
        case 'expired':
          body = 'Time is up: the session has ended';
          break;
        case 'abandoned':
          body = 'The session ended because nobody was in the room';
          break;
        case 'ending_soon':
          body = 'Less than 5 minutes left in this session';
          break;
        case 'cancelled':
          body = 'The session was cancelled';
          break;
        case 'language':
          body = `Language switched to ${LANGUAGE_NAMES[s.language]}`;
          break;
      }
      return system(s.id, body);
    },

    // Someone's last tab left a live session's room and did not come back within the grace period
    // (or came back after that). Only said while the session is live.
    async presence(sessionId: string, userId: string, change: 'left' | 'back') {
      const s = await deps.sessions.membership(userId, sessionId);
      if (s?.status !== 'live') return null;
      const who = await nameOf(userId);
      return system(sessionId, change === 'left' ? `${who} left the room` : `${who} is back in the room`);
    },

    async snapshotSaved(sessionId: string, userId: string, label: string) {
      const who = await nameOf(userId);
      return system(sessionId, label ? `${who} saved a snapshot: “${label}”` : `${who} saved a snapshot`);
    },

    // Step 9C: the mentor put an earlier version of the code back (a snapshot's name, or null).
    async codeRestored(sessionId: string, userId: string, snapshot: string | null) {
      const who = await nameOf(userId);
      return system(sessionId, snapshot ? `${who} restored the code to “${snapshot}”` : `${who} restored an earlier version of the code`);
    },
  };
}

export type ChatService = ReturnType<typeof createChatService>;
