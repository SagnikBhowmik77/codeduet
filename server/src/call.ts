// Who is in each session's video call, for WebRTC signalling. The media itself goes peer to peer;
// the server only passes offers, answers and ICE candidates between the two people.
//
// One connection per person per call: joining again from another tab replaces the old one (that tab
// is told so). Sessions have exactly two members, so a call has at most two participants.

// voiceOnly (step 9K): video is held back because the connection is weak (or the person chose it).
export type MediaState = { mic: boolean; cam: boolean; screen: boolean; voiceOnly?: boolean };
export type Participant = { userId: string; socketId: string; media: MediaState };

export type JoinResult = {
  peer: Participant | null; // the other person, if already in the call
  replaced: string | null; // the socket this one took over from (same person, another tab)
};

const OFF: MediaState = { mic: false, cam: false, screen: false };

export function createCallHub() {
  // sessionId → userId → participant
  const calls = new Map<string, Map<string, Participant>>();

  const other = (call: Map<string, Participant> | undefined, userId: string) =>
    [...(call?.values() ?? [])].find((p) => p.userId !== userId) ?? null;

  const find = (sessionId: string, socketId: string): Participant | null =>
    [...(calls.get(sessionId)?.values() ?? [])].find((p) => p.socketId === socketId) ?? null;

  return {
    join(sessionId: string, userId: string, socketId: string, media: MediaState = OFF): JoinResult {
      let call = calls.get(sessionId);
      if (!call) calls.set(sessionId, (call = new Map()));
      const old = call.get(userId);
      call.set(userId, { userId, socketId, media: { ...media } });
      return { peer: other(call, userId), replaced: old && old.socketId !== socketId ? old.socketId : null };
    },

    // The participant this socket is, if it is in the call.
    find,

    peerOf(sessionId: string, socketId: string): Participant | null {
      const me = find(sessionId, socketId);
      return me ? other(calls.get(sessionId), me.userId) : null;
    },

    setMedia(sessionId: string, socketId: string, media: MediaState): Participant | null {
      const me = find(sessionId, socketId);
      if (me) me.media = { ...media };
      return me;
    },

    // Removes this socket from the call; returns who is left to tell (null if it was not in it).
    leave(sessionId: string, socketId: string): { left: Participant; peer: Participant | null } | null {
      const call = calls.get(sessionId);
      const me = find(sessionId, socketId);
      if (!call || !me) return null;
      call.delete(me.userId);
      if (call.size === 0) calls.delete(sessionId);
      return { left: me, peer: other(call, me.userId) };
    },

    // Every call this socket is in (for a dropped connection).
    sessionsOf(socketId: string): string[] {
      return [...calls.entries()].filter(([, call]) => [...call.values()].some((p) => p.socketId === socketId)).map(([id]) => id);
    },

    // Ends a session's call; returns the sockets that were in it.
    end(sessionId: string): string[] {
      const sockets = [...(calls.get(sessionId)?.values() ?? [])].map((p) => p.socketId);
      calls.delete(sessionId);
      return sockets;
    },

    size(sessionId: string) {
      return calls.get(sessionId)?.size ?? 0;
    },

    inCall(sessionId: string, socketId: string) {
      return Boolean(find(sessionId, socketId));
    },

    // For the health dashboard: calls with anyone in them, and how many people are in calls.
    stats() {
      let open = 0;
      let people = 0;
      for (const call of calls.values()) {
        if (call.size) open += 1;
        people += call.size;
      }
      return { calls: open, people };
    },
  };
}

export type CallHub = ReturnType<typeof createCallHub>;

// Signalling payloads are checked before they are passed on: a session description is an
// offer/answer/rollback with an SDP string; a candidate is an RTCIceCandidateInit (or null at the end).
const MAX_SDP = 100_000;
const MAX_CANDIDATE = 2_000;

export type Signal =
  | { description: { type: 'offer' | 'answer' | 'rollback'; sdp: string } }
  | { candidate: { candidate: string; sdpMid: string | null; sdpMLineIndex: number | null; usernameFragment: string | null } | null };

export function parseSignal(payload: unknown): Signal | null {
  const p = payload as { description?: unknown; candidate?: unknown } | null;
  if (!p || typeof p !== 'object') return null;
  if (p.description !== undefined) {
    const d = p.description as { type?: unknown; sdp?: unknown } | null;
    if (!d || typeof d !== 'object') return null;
    if (d.type !== 'offer' && d.type !== 'answer' && d.type !== 'rollback') return null;
    const sdp = d.sdp ?? '';
    if (typeof sdp !== 'string' || sdp.length > MAX_SDP) return null;
    return { description: { type: d.type, sdp } };
  }
  if ('candidate' in p) {
    if (p.candidate === null) return { candidate: null };
    const c = p.candidate as { candidate?: unknown; sdpMid?: unknown; sdpMLineIndex?: unknown; usernameFragment?: unknown } | null;
    if (!c || typeof c !== 'object' || typeof c.candidate !== 'string' || c.candidate.length > MAX_CANDIDATE) return null;
    const str = (x: unknown) => (typeof x === 'string' && x.length <= 256 ? x : null);
    const idx =
      typeof c.sdpMLineIndex === 'number' && Number.isInteger(c.sdpMLineIndex) && c.sdpMLineIndex >= 0 && c.sdpMLineIndex < 64 ? c.sdpMLineIndex : null;
    return { candidate: { candidate: c.candidate, sdpMid: str(c.sdpMid), sdpMLineIndex: idx, usernameFragment: str(c.usernameFragment) } };
  }
  return null;
}

export function parseMedia(payload: unknown): MediaState | null {
  const m = (payload as { media?: unknown } | null)?.media as Record<string, unknown> | undefined;
  if (!m || typeof m !== 'object') return null;
  if (typeof m.mic !== 'boolean' || typeof m.cam !== 'boolean' || typeof m.screen !== 'boolean') return null;
  return { mic: m.mic, cam: m.cam, screen: m.screen, ...(m.voiceOnly === true ? { voiceOnly: true } : {}) };
}

// What a browser measured about its call (step 9K), every 30 seconds while in one.
export type CallQuality = { rttMs: number | null; lossPct: number | null; jitterMs: number | null; outKbps: number | null; inKbps: number | null; videoSending: boolean; voiceOnly: boolean };
export function parseQuality(payload: unknown): CallQuality | null {
  const q = (payload as { quality?: unknown } | null)?.quality as Record<string, unknown> | undefined;
  if (!q || typeof q !== 'object') return null;
  const num = (v: unknown, max: number) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.min(v, max) : null);
  const loss = num(q.lossPct, 100);
  return {
    rttMs: num(q.rttMs, 60_000) === null ? null : Math.round(num(q.rttMs, 60_000)!),
    lossPct: loss === null ? null : Math.round(loss * 100) / 100,
    jitterMs: num(q.jitterMs, 60_000) === null ? null : Math.round(num(q.jitterMs, 60_000)!),
    outKbps: num(q.outKbps, 1_000_000) === null ? null : Math.round(num(q.outKbps, 1_000_000)!),
    inKbps: num(q.inKbps, 1_000_000) === null ? null : Math.round(num(q.inKbps, 1_000_000)!),
    videoSending: q.videoSending === true,
    voiceOnly: q.voiceOnly === true,
  };
}
