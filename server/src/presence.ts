// Who is in each session's room, over time. Two uses:
//  - "Ravi left the room" / "Ravi is back" in the chat. A person counts as gone only after
//    graceMs without any tab in the room, so a page refresh or a short network drop says nothing.
//  - Abandoned sessions: how long a room has been empty, so the sweeper can end a live session
//    nobody is in any more.

export type PresenceDeps = {
  graceMs: number;
  now?: () => number;
  onLeft?: (sessionId: string, userId: string) => void;
  onBack?: (sessionId: string, userId: string) => void;
};

type Room = {
  online: Set<string>;
  emptySince: number | null; // null while someone is in the room
  pending: Map<string, ReturnType<typeof setTimeout>>; // gone, but still within the grace period
  announcedLeft: Set<string>; // "left the room" was said; say "is back" when they return
};

export function createPresence(deps: PresenceDeps) {
  const now = deps.now ?? (() => Date.now());
  const startedAt = now();
  const rooms = new Map<string, Room>();

  function room(sessionId: string): Room {
    let r = rooms.get(sessionId);
    if (!r) rooms.set(sessionId, (r = { online: new Set(), emptySince: null, pending: new Map(), announcedLeft: new Set() }));
    return r;
  }

  function forget(sessionId: string) {
    const r = rooms.get(sessionId);
    if (!r) return;
    r.pending.forEach((t) => clearTimeout(t));
    rooms.delete(sessionId);
  }

  return {
    // The people in the room right now (called whenever it may have changed).
    update(sessionId: string, online: string[]) {
      const r = room(sessionId);
      const next = new Set(online);
      for (const userId of next) {
        if (r.online.has(userId)) continue;
        const timer = r.pending.get(userId);
        if (timer) {
          // Back within the grace period (a refresh): nothing to say.
          clearTimeout(timer);
          r.pending.delete(userId);
        } else if (r.announcedLeft.delete(userId)) {
          deps.onBack?.(sessionId, userId);
        }
      }
      for (const userId of r.online) {
        if (next.has(userId) || r.pending.has(userId)) continue;
        const timer = setTimeout(() => {
          r.pending.delete(userId);
          if (r.online.has(userId) || rooms.get(sessionId) !== r) return;
          r.announcedLeft.add(userId);
          deps.onLeft?.(sessionId, userId);
        }, deps.graceMs);
        timer.unref?.();
        r.pending.set(userId, timer);
      }
      if (next.size === 0 && r.online.size > 0) r.emptySince = now();
      if (next.size > 0) r.emptySince = null;
      r.online = next;
    },

    // Since when the room has had nobody in it (ms), or null if someone is there. A session this
    // server has not seen anyone in counts as empty since the server started.
    emptySince(sessionId: string): number | null {
      const r = rooms.get(sessionId);
      if (!r) return startedAt;
      if (r.online.size > 0) return null;
      return r.emptySince ?? startedAt;
    },

    // The session is over: stop tracking it.
    forget,

    close() {
      [...rooms.keys()].forEach(forget);
    },
  };
}

export type Presence = ReturnType<typeof createPresence>;
