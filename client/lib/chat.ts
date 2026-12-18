'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { chatApi, MAX_CHAT_FILE, type ApiError, type ChatMessage } from './api';
import type { Language } from './languages';
import { getSocket } from './socket';

const PAGE = 100; // the server's page size: a full page means there may be older messages
const TYPING_EVERY_MS = 2000; // tell the other side "typing" at most this often
const TYPING_IDLE_MS = 3000; // stop "typing" after this long without a keystroke
const TYPING_SHOWN_MS = 4000; // hide the other side's "typing" if no update arrives

const SEND_ERRORS: Record<string, string> = {
  empty: 'Write something first.',
  too_long: 'That message is too long.',
  invalid: 'That message could not be sent.',
  slow_down: 'You are sending messages too fast. Wait a moment.',
  session_over: 'The session has ended; the chat is read-only.',
  session_not_found: 'You are not part of this session.',
  chat_not_configured: 'Chat is not set up on the server yet.',
  timeout: 'The server did not answer. Check your connection and try again.',
};

const FILE_ERRORS: Record<string, string> = {
  unsupported_file: 'That kind of file cannot be shared. Images, PDFs, text and code files and zips work.',
  too_large: 'Files can be up to 5 MB.',
  storage_error: 'The file could not be stored. Try again.',
  files_not_configured: 'File sharing is not set up on the server yet.',
};

export type ChatDraft = { kind: 'text'; body: string } | { kind: 'code'; body: string; codeLanguage: Language | 'plaintext' };

export type ChatState = {
  messages: ChatMessage[];
  loading: boolean;
  error: string | null;
  hasMore: boolean;
  loadingOlder: boolean;
  typing: string[]; // ids of other people typing right now
  send: (draft: ChatDraft) => Promise<string | null>; // resolves to an error message, or null when sent
  upload: (file: File, caption: string) => Promise<string | null>; // shares a file (step 9I), same answer
  loadOlder: () => Promise<void>;
  noteTyping: () => void; // call on every keystroke in the composer
};

function byTime(a: ChatMessage, b: ChatMessage) {
  return a.createdAt === b.createdAt ? a.id.localeCompare(b.id) : a.createdAt < b.createdAt ? -1 : 1;
}

function merge(current: ChatMessage[], incoming: ChatMessage[]) {
  const map = new Map(current.map((m) => [m.id, m]));
  incoming.forEach((m) => map.set(m.id, m));
  return [...map.values()].sort(byTime);
}

// The chat of one session: history over REST, new messages over the socket. The latest page is
// reloaded after every reconnect, so nothing sent while this tab was offline is missed.
// With live = false (an ended session) it only loads the history.
export function useChat(sessionId: string, live = true): ChatState {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [typing, setTyping] = useState<string[]>([]);
  const typingTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const typingState = useRef({ sentAt: 0, active: false, idle: null as ReturnType<typeof setTimeout> | null });
  const firstLoad = useRef(true);

  useEffect(() => {
    let alive = true;
    const socket = getSocket();
    firstLoad.current = true;
    setMessages([]);
    setLoading(true);

    const loadLatest = () => {
      chatApi
        .history(sessionId)
        .then((page) => {
          if (!alive) return;
          // The first load decides whether older pages exist; later reloads only fill gaps.
          if (firstLoad.current) {
            firstLoad.current = false;
            setHasMore(page.length === PAGE);
          }
          setMessages((cur) => merge(cur, page));
          setError(null);
        })
        .catch((err: ApiError) => {
          if (alive) setError(err.message);
        })
        .finally(() => {
          if (alive) setLoading(false);
        });
    };

    const clearTyping = (userId: string) => {
      const t = typingTimers.current.get(userId);
      if (t) clearTimeout(t);
      typingTimers.current.delete(userId);
      setTyping((cur) => cur.filter((id) => id !== userId));
    };

    const onMessage = (p: { sessionId: string; message: ChatMessage }) => {
      if (p.sessionId !== sessionId) return;
      setMessages((cur) => merge(cur, [p.message]));
      // A message from someone ends their "typing".
      if (p.message.senderId) clearTyping(p.message.senderId);
    };

    const onTyping = (p: { sessionId: string; userId: string; typing: boolean }) => {
      if (p.sessionId !== sessionId) return;
      if (!p.typing) {
        clearTyping(p.userId);
        return;
      }
      const old = typingTimers.current.get(p.userId);
      if (old) clearTimeout(old);
      typingTimers.current.set(
        p.userId,
        setTimeout(() => clearTyping(p.userId), TYPING_SHOWN_MS),
      );
      setTyping((cur) => (cur.includes(p.userId) ? cur : [...cur, p.userId]));
    };

    loadLatest();
    if (live) {
      socket.on('connect', loadLatest);
      socket.on('chat:message', onMessage);
      socket.on('chat:typing', onTyping);
    }

    const timers = typingTimers.current;
    return () => {
      alive = false;
      socket.off('connect', loadLatest);
      socket.off('chat:message', onMessage);
      socket.off('chat:typing', onTyping);
      timers.forEach((t) => clearTimeout(t));
      timers.clear();
      setTyping([]);
    };
  }, [sessionId, live]);

  const stopTyping = useCallback(() => {
    const t = typingState.current;
    if (t.idle) clearTimeout(t.idle);
    t.idle = null;
    if (t.active) {
      t.active = false;
      t.sentAt = 0;
      getSocket().emit('chat:typing', { sessionId, typing: false });
    }
  }, [sessionId]);

  const noteTyping = useCallback(() => {
    const t = typingState.current;
    const now = Date.now();
    if (!t.active || now - t.sentAt > TYPING_EVERY_MS) {
      t.active = true;
      t.sentAt = now;
      getSocket().emit('chat:typing', { sessionId, typing: true });
    }
    if (t.idle) clearTimeout(t.idle);
    t.idle = setTimeout(stopTyping, TYPING_IDLE_MS);
  }, [sessionId, stopTyping]);

  // Stop announcing "typing" when the chat goes away.
  useEffect(() => {
    return () => {
      stopTyping();
    };
  }, [stopTyping]);

  const send = useCallback(
    async (draft: ChatDraft): Promise<string | null> => {
      stopTyping();
      const socket = getSocket();
      if (!socket.connected) return 'You are offline. Reconnect and try again.';
      try {
        const reply = (await socket.timeout(5000).emitWithAck('chat:send', { sessionId, ...draft })) as
          | { ok: true; message: ChatMessage }
          | { error: string };
        if ('error' in reply) return SEND_ERRORS[reply.error] ?? `Could not send (${reply.error}).`;
        setMessages((cur) => merge(cur, [reply.message]));
        return null;
      } catch {
        return SEND_ERRORS.timeout;
      }
    },
    [sessionId, stopTyping],
  );

  const upload = useCallback(
    async (file: File, caption: string): Promise<string | null> => {
      stopTyping();
      if (file.size > MAX_CHAT_FILE) return 'Files can be up to 5 MB.';
      if (!file.size) return 'That file is empty.';
      try {
        const message = await chatApi.upload(sessionId, file, caption);
        setMessages((cur) => merge(cur, [message]));
        return null;
      } catch (err) {
        const e = err as ApiError;
        return FILE_ERRORS[e.code] ?? SEND_ERRORS[e.code] ?? e.message;
      }
    },
    [sessionId, stopTyping],
  );

  const loadOlder = useCallback(async () => {
    const oldest = messages[0];
    if (!oldest || loadingOlder) return;
    setLoadingOlder(true);
    try {
      const page = await chatApi.history(sessionId, oldest.createdAt);
      setMessages((cur) => merge(cur, page));
      setHasMore(page.length === PAGE);
    } catch (err) {
      setError((err as ApiError).message);
    } finally {
      setLoadingOlder(false);
    }
  }, [messages, loadingOlder, sessionId]);

  return { messages, loading, error, hasMore, loadingOlder, typing, send, upload, loadOlder, noteTyping };
}
