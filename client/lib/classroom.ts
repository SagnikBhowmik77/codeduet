'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  agendaApi,
  bookmarksApi,
  goalsApi,
  sessionsApi,
  type AgendaItem,
  type ApiError,
  type Bookmark,
  type Control,
  type LiveState,
  type Reaction,
  type SignalKind,
  type WaitingPerson,
} from './api';
import { getSocket, useSocketEvent } from './socket';

// The browser half of the live room toolkit (see server/src/classroom.ts and realtime.ts).

const EMPTY: LiveState = { control: 'both', signals: {}, timer: null, pomodoro: false, hints: false };
const REACTION_MS = 2600; // how long a reaction floats

export type FloatingReaction = { id: string; userId: string; emoji: Reaction; left: number };
type Reply = { ok?: true; error?: string; state?: LiveState };

const ERRORS: Record<string, string> = {
  mentor_only: 'Only the mentor can do that.',
  not_live: 'This works while the session is live.',
  too_fast: 'Slow down a little.',
  not_in_session: 'Reconnecting… try again in a moment.',
  not_allowed: 'You cannot change that.',
};

function emit(event: string, payload: object) {
  return new Promise<string | null>((resolve) => {
    getSocket()
      .timeout(5000)
      .emit(event, payload, (err: Error | null, reply: Reply) => {
        if (err) return resolve('No answer from the server. Check your connection.');
        resolve(reply?.error ? (ERRORS[reply.error] ?? 'Something went wrong.') : null);
      });
  });
}

// connected: the room has been entered (useSessionRoom), so the server will answer.
export function useClassroom(sessionId: string, connected: boolean) {
  const [state, setState] = useState<LiveState>(EMPTY);
  const [reactions, setReactions] = useState<FloatingReaction[]>([]);

  useEffect(() => {
    if (!connected) return;
    getSocket().emit('room:get', { sessionId }, (reply: Reply) => {
      if (reply?.state) setState(reply.state);
    });
  }, [sessionId, connected]);

  useSocketEvent<{ sessionId: string; state: LiveState }>('room:state', (m) => {
    if (m.sessionId === sessionId) setState(m.state);
  });
  useSocketEvent<{ sessionId: string; id: string; userId: string; emoji: Reaction }>('room:reaction', (m) => {
    if (m.sessionId !== sessionId) return;
    const r = { id: m.id, userId: m.userId, emoji: m.emoji, left: 10 + Math.random() * 75 };
    setReactions((all) => [...all.slice(-11), r]);
    setTimeout(() => setReactions((all) => all.filter((x) => x.id !== r.id)), REACTION_MS);
  });

  return {
    state,
    reactions,
    setControl: (control: Control) => emit('room:control', { sessionId, control }),
    signal: (kind: SignalKind | null, userId?: string) => emit('room:signal', { sessionId, kind, ...(userId ? { userId } : {}) }),
    startTimer: (minutes: number, label: string) => emit('room:timer', { sessionId, action: 'start', minutes, label }),
    stopTimer: () => emit('room:timer', { sessionId, action: 'stop' }),
    setPomodoro: (on: boolean) => emit('room:pomodoro', { sessionId, on }),
    setHints: (on: boolean) => emit('room:hints', { sessionId, on }),
    react: (emoji: Reaction) => emit('room:react', { sessionId, emoji }),
  };
}
export type Classroom = ReturnType<typeof useClassroom>;

// The mentor's laser pointer: where it points on the other screen (null when hidden).
// file: the workspace file it points in (step 9D); none means the first file.
export type LaserSpot = { line: number; column: number; file?: string } | null;
export function useLaser(sessionId: string) {
  const [spot, setSpot] = useState<LaserSpot>(null);
  useSocketEvent<{ sessionId: string; at: LaserSpot }>('room:laser', (m) => {
    if (m.sessionId === sessionId) setSpot(m.at);
  });
  // A pointer that stops moving fades after a while, in case the "hide" never arrives.
  useEffect(() => {
    if (!spot) return;
    const t = setTimeout(() => setSpot(null), 4000);
    return () => clearTimeout(t);
  }, [spot]);
  const send = useCallback((at: LaserSpot) => getSocket().emit('room:laser', { sessionId, at }), [sessionId]);
  return { spot, send };
}

// A list kept in step with the room: loaded over REST, replaced by every "<what>:changed" event.
export function useSharedList<T>(sessionId: string, event: string, load: (id: string) => Promise<T[]>) {
  const [items, setItems] = useState<T[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);

  const reload = useCallback(() => {
    load(sessionId)
      .then((x) => {
        setItems(x);
        setError(null);
      })
      .catch((e: ApiError) => setError(e.message))
      .finally(() => setLoaded(true));
  }, [sessionId, load]);
  useEffect(reload, [reload]);
  // Changes made while this tab was disconnected arrive on the next connect.
  useSocketEvent('connect', reload);
  useSocketEvent<{ sessionId: string; items: T[] }>(event, (m) => {
    if (m.sessionId === sessionId) setItems(m.items);
  });

  // Runs a change; its answer (the whole list) replaces ours. Resolves to an error message or null.
  const run = useCallback(async (change: Promise<T[]>) => {
    try {
      setItems(await change);
      setError(null);
      return null;
    } catch (e) {
      const message = (e as ApiError).message;
      setError(message);
      return message;
    }
  }, []);
  return { items, error, loaded, run };
}

export function useAgenda(sessionId: string) {
  const list = useSharedList<AgendaItem>(sessionId, 'agenda:changed', agendaApi.list);
  const { run } = list;
  return {
    ...list,
    add: (text: string) => run(agendaApi.add(sessionId, text)),
    toggle: (item: AgendaItem) => run(agendaApi.update(sessionId, item.id, { done: !item.done })),
    rename: (item: AgendaItem, text: string) => run(agendaApi.update(sessionId, item.id, { text })),
    remove: (item: AgendaItem) => run(agendaApi.remove(sessionId, item.id)),
  };
}

// Goals (step 9B): same list mechanics as the agenda.
export function useGoals(sessionId: string) {
  const list = useSharedList<AgendaItem>(sessionId, 'goals:changed', goalsApi.list);
  const { run } = list;
  return {
    ...list,
    add: (text: string) => run(goalsApi.add(sessionId, text)),
    toggle: (item: AgendaItem) => run(goalsApi.update(sessionId, item.id, { done: !item.done })),
    rename: (item: AgendaItem, text: string) => run(goalsApi.update(sessionId, item.id, { text })),
    remove: (item: AgendaItem) => run(goalsApi.remove(sessionId, item.id)),
  };
}
export type ListApi = ReturnType<typeof useGoals>;

// The mentor's waiting room (step 9B): who is knocking, kept live by "waiting:changed".
export function useWaitingRoom(sessionId: string, enabled: boolean) {
  const [waiting, setWaiting] = useState<WaitingPerson[]>([]);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(() => {
    if (!enabled) return;
    sessionsApi
      .waiting(sessionId)
      .then((w) => {
        setWaiting(w);
        setError(null);
      })
      .catch((e: ApiError) => setError(e.message));
  }, [sessionId, enabled]);
  useEffect(reload, [reload]);
  useSocketEvent('connect', reload);
  useSocketEvent<{ sessionId: string; waiting: WaitingPerson[] }>('waiting:changed', (m) => {
    if (m.sessionId === sessionId) setWaiting(m.waiting);
  });
  const decide = useCallback(
    async (userId: string, decision: 'admit' | 'deny') => {
      try {
        await sessionsApi.decide(sessionId, userId, decision);
        setError(null);
      } catch (e) {
        setError((e as ApiError).message);
      }
      reload();
    },
    [sessionId, reload],
  );
  return { waiting: enabled ? waiting : [], error, decide };
}

export function useBookmarks(sessionId: string) {
  const list = useSharedList<Bookmark>(sessionId, 'bookmarks:changed', bookmarksApi.list);
  const { run } = list;
  return {
    ...list,
    add: (note: string) => run(bookmarksApi.add(sessionId, note)),
    remove: (b: Bookmark) => run(bookmarksApi.remove(sessionId, b.id)),
  };
}

// A short beep (no audio file needed). Used when the timer runs out and for break reminders.
export function beep() {
  try {
    const ctx = new AudioContext();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = 880;
    gain.gain.setValueAtTime(0.15, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.6);
    osc.connect(gain).connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.6);
    osc.onended = () => void ctx.close();
  } catch {
    // No sound available; the on-screen alert is enough.
  }
}

// Shortcuts the room listens for (also listed in the "Keyboard shortcuts" panel).
export const SHORTCUTS: { keys: string; what: string }[] = [
  { keys: 'Ctrl + Enter', what: 'Run the code' },
  { keys: 'Alt + M', what: 'Mute or unmute the microphone' },
  { keys: 'Alt + V', what: 'Turn the camera on or off' },
  { keys: 'Alt + H', what: 'Raise or lower your hand' },
  { keys: 'Alt + B', what: 'Bookmark this moment' },
  { keys: 'Alt + F', what: 'Focus mode: hide the video and chat' },
  { keys: 'Alt + 1 / 2 / 3', what: 'Jump to the editor / the chat box / the call' },
  { keys: 'Alt + W', what: 'Open or close the whiteboard' },
  { keys: 'Alt + L', what: 'Laser pointer on or off (mentor)' },
  { keys: '?', what: 'Show this list' },
];
