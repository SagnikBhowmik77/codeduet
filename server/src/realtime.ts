import type { Server as HttpServer } from 'node:http';
import { Server, type Socket } from 'socket.io';
import { config as defaultConfig, type Config } from './config.ts';
import { HttpError } from './errors.ts';
import { authenticate, type CurrentUser } from './middleware.ts';
import type { AppDeps } from './app.ts';
import type { SessionEvent, WaitingPerson } from './sessionService.ts';
import type { JoinRequestStatus, Session } from './sessions.ts';
import { EditorError } from './editor.ts';
import type { ChatInput } from './chat.ts';
import type { Message } from './messages.ts';
import type { Notification } from './notifications.ts';
import { createCallHub, parseMedia, parseQuality, parseSignal, type MediaState } from './call.ts';
import { createPresence } from './presence.ts';
import { newCounters, socketLimiter } from './limits.ts';
import { createRunHub, parseResult, parseStart } from './run.ts';
import { createTraceHub, parseShare, parseStep, SHARE_GAP_MS, STEP_GAP_MS } from './trace.ts';
import { randomUUID } from 'node:crypto';
import { parseTestRun, type CodeComment, type CodeToolsChange, type TestCase, type TestRun } from './codeTools.ts';
import { parseCaption, type AiNote } from './assist.ts';
import { createLiveRooms, parseControl, parseHints, parseLaser, parsePomodoro, parseReaction, parseRoomSignal, parseTimer, type AgendaItem, type Bookmark, type RoomToolsChange } from './classroom.ts';

// Least time between two runs started from one tab.
const RUN_GAP_MS = 500;
// Least time between two reactions, and between two laser-pointer moves, from one tab.
const REACTION_GAP_MS = 300;
const LASER_GAP_MS = 30;
// Live captions (step 9E): words in progress at most this often, finished lines at most this often.
const CAPTION_GAP_MS = 150;
const CAPTION_FINAL_GAP_MS = 300;

// Binary payloads arrive as Buffer (Node) or ArrayBuffer (browser builds); anything else is refused.
function bytes(x: unknown): Uint8Array | null {
  if (x instanceof Uint8Array) return x;
  if (x instanceof ArrayBuffer) return new Uint8Array(x);
  return null;
}

// Socket.IO carries session presence, the shared editor, chat and the video call's signalling.
// Every socket signs in with the same Supabase token the REST API uses:
// io(url, { auth: { token } }).
//
// Events (client → server, with an acknowledgement callback):
//   session:enter { sessionId }   → { ok: true, status } | { error: code }   join the session's room
//   session:leave { sessionId }   → { ok: true }
// Events (server → client):
//   hello { id, userId, role, time }
//   session:presence { sessionId, online: userId[] }       who has the room open right now
//   session:changed  { sessionId, type, status }            refetch the session (joined, started, ended…)
//
// Shared editor (Yjs over Socket.IO; updates and cursors are binary):
//   editor:join      { sessionId, stateVector? } → { ok, update, stateVector, awareness, readOnly, language } | { error }
//   editor:update    { sessionId, update }       → { ok } | { error }   an edit; passed on to the other side
//   editor:awareness { sessionId, update }       → { ok } | { error }   cursor and selection
//   editor:leave     { sessionId }
// Server → client: editor:update and editor:awareness { sessionId, update } from the other side.
//
// Chat (history comes from GET /api/sessions/:id/messages):
//   chat:send   { sessionId, kind: 'text' | 'code', body, codeLanguage? } → { ok, message } | { error }
//   chat:typing { sessionId, typing }                                    passed on to the other side
// Server → client: chat:message { sessionId, message } to the session room (the sender included),
//                  chat:typing  { sessionId, userId, typing }
//
// Video call (WebRTC signalling; audio and video go peer to peer). Only while the session is live:
//   call:join   { sessionId, media }           → { ok, polite, peer: { userId, media } | null } | { error }
//   call:signal { sessionId, description } | { sessionId, candidate }  → { ok } | { error }
//   call:media  { sessionId, media: { mic, cam, screen } }              → { ok } | { error }
//   call:leave  { sessionId }
// Server → client: call:peer-joined { sessionId, userId, media }  (start a fresh connection)
//                  call:peer-left   { sessionId, userId }
//                  call:signal      { sessionId, from, description | candidate }
//                  call:media       { sessionId, userId, media }
//                  call:replaced    { sessionId }   this person joined from another tab
//                  call:ended       { sessionId }   the session is over
//
// Running code happens in the browser; these share the output with the other person:
//   run:start  { sessionId, language }                                → { ok, runId } | { error }
//   run:result { sessionId, runId, status, output: [{ stream, text }], truncated?, durationMs } → { ok, result } | { error }
//   run:state  { sessionId }                     → { ok, running: {…} | null, last: result | null }
// Step-through (step 9F): a trace recorded in someone's browser, shared while the session is live:
//   trace:share { sessionId, data: gzipped trace JSON } → { ok, trace: meta } | { error }; the others
//               get trace:shared { sessionId, trace: meta, data }
//   trace:state { sessionId } → { ok, trace: meta | null, data | null, step }
//   trace:step  { sessionId, traceId, step }; the others get trace:step { sessionId, traceId, step, by }
//   trace:clear { sessionId } → { ok }; the room gets trace:cleared { sessionId, by }
// Live room toolkit (step 9A); room:state { sessionId, state } goes to the room after every change:
//   room:get      { sessionId }                                  → { ok, state }   (after a refresh)
//   room:control  { sessionId, control: both | mentor | student } → { ok } | { error }   mentor only
//   room:signal   { sessionId, kind: hand | stuck | null, userId? } → { ok } | { error }
//   room:timer    { sessionId, action: start, minutes, label } | { sessionId, action: stop }  mentor only
//   room:pomodoro { sessionId, on }                               mentor only
//   room:react    { sessionId, emoji } → room:reaction { sessionId, id, userId, emoji } to the room
//   room:laser    { sessionId, at: { line, column, file? } | null } → room:laser to the other side (mentor only)
//   room:hints    { sessionId, on }  mentor only: may the student ask the AI for hints (step 9E)
// Live captions (step 9E), from each person's own speech recognition, only while live:
//   caption:line { sessionId, text, final } → { ok, line? }; the room gets caption:line
//                { sessionId, userId, text, final, line? } (words in progress go to the other side only;
//                finished lines go to both and are kept in the transcript)
// Server → client: ai:changed { sessionId, items } after an AI answer; practice:ready { sessionId }.
// Server → client: agenda:changed / bookmarks:changed { sessionId, items } after a REST change.
// Code tools (step 9C):
//   tests:result { sessionId, results: [{ id, status, output, durationMs }] } → { ok }; the room gets
//                tests:result { sessionId, run: { results, by, at } } (kept for tests:state)
//   tests:state  { sessionId } → { ok, run | null }
// Server → client: tests:changed / comments:changed { sessionId, items } after a REST change, and
//                  editor:update from the server itself when the mentor restores a version.
// Server → client: recap:ready { sessionId } when the AI recap has been written (refetch it).
// Server → client (to the other person): run:started { sessionId, runId, by, language, at },
//                  run:result { sessionId, result }, run:abandoned { sessionId, runId } (runner left)
// "polite" is the side that gives way when both make an offer at once (perfect negotiation):
// the student is polite, the mentor is not.
export function attachRealtime(server: HttpServer, config: Config = defaultConfig, deps: AppDeps = { auth: null, sessions: null }) {
  const io = new Server(server, {
    cors: { origin: config.clientOrigins, credentials: true },
  });

  io.use(async (socket, next) => {
    try {
      const token = typeof socket.handshake.auth?.token === 'string' ? socket.handshake.auth.token : null;
      socket.data.user = await authenticate(deps.auth, token);
      next();
    } catch (err) {
      // The client sees err.message as the code.
      const code = err instanceof HttpError ? err.code : 'server_error';
      const e = new Error(code) as Error & { data?: unknown };
      e.data = { code };
      next(e);
    }
  });

  const calls = createCallHub();
  const runs = createRunHub({ now: deps.now });
  const traces = createTraceHub({ now: deps.now });
  // The latest test run of each session (step 9C), for whoever opens the room later.
  const testRuns = new Map<string, TestRun>();
  const TEST_RUN_GAP_MS = 1000;
  const live = createLiveRooms({ now: deps.now ? () => deps.now!().getTime() : undefined });
  const room = (sessionId: string) => `session:${sessionId}`;
  const editorRoom = (sessionId: string) => `editor:${sessionId}`;
  const logChat = (p: Promise<unknown> | undefined) =>
    p?.catch((err) => console.error(`chat: system message failed: ${(err as Error).message}`));

  // Who is really gone: a refresh or a short network drop is under the grace period and says nothing.
  const presence = createPresence({
    graceMs: config.presenceGraceMs,
    now: deps.now ? () => deps.now!().getTime() : undefined,
    onLeft: (sessionId, userId) => void logChat(deps.chat?.presence(sessionId, userId, 'left')),
    onBack: (sessionId, userId) => void logChat(deps.chat?.presence(sessionId, userId, 'back')),
  });

  async function broadcastPresence(sessionId: string) {
    const sockets = await io.in(room(sessionId)).fetchSockets();
    const online = [...new Set(sockets.map((s) => (s.data.user as CurrentUser).id))];
    presence.update(sessionId, online);
    io.to(room(sessionId)).emit('session:presence', { sessionId, online });
  }

  // Step 9K: per-person budgets for every event this server listens to.
  const limitSocket = socketLimiter(deps.counters ?? newCounters(), { scale: config.limits.socketScale });

  type Ack = (reply: unknown) => void;
  const safeAck = (ack: unknown): Ack => (typeof ack === 'function' ? (ack as Ack) : () => {});

  io.on('connection', (socket: Socket) => {
    const user = socket.data.user as CurrentUser;
    // A personal room, so the server can reach every tab a person has open.
    socket.join(`user:${user.id}`);
    limitSocket(socket, user.id);
    socket.emit('hello', { id: socket.id, userId: user.id, role: user.profile.role, time: new Date().toISOString() });

    socket.on('session:enter', async (payload: unknown, ack: unknown) => {
      const reply = safeAck(ack);
      const sessionId = typeof (payload as { sessionId?: unknown })?.sessionId === 'string' ? (payload as { sessionId: string }).sessionId : '';
      if (!deps.sessions) return reply({ error: 'sessions_not_configured' });
      try {
        const s = await deps.sessions.membership(user.id, sessionId);
        if (!s) return reply({ error: 'session_not_found' });
        await socket.join(room(sessionId));
        reply({ ok: true, status: s.status });
        await broadcastPresence(sessionId);
      } catch {
        reply({ error: 'server_error' });
      }
    });

    socket.on('session:leave', async (payload: unknown, ack: unknown) => {
      const sessionId = typeof (payload as { sessionId?: unknown })?.sessionId === 'string' ? (payload as { sessionId: string }).sessionId : '';
      await socket.leave(room(sessionId));
      safeAck(ack)({ ok: true });
      await broadcastPresence(sessionId);
    });

    // ── Shared editor ──
    const sid = (payload: unknown) =>
      typeof (payload as { sessionId?: unknown })?.sessionId === 'string' ? (payload as { sessionId: string }).sessionId : '';
    const editorFail = (reply: Ack, err: unknown) =>
      reply({ error: err instanceof EditorError || err instanceof HttpError ? err.code : 'server_error' });

    // A join waits on the database; a leave (or a newer join) arriving meanwhile wins, so a page
    // that mounts, unmounts and mounts again quickly ends up joined exactly once.
    const editorSeq = new Map<string, number>();
    const bump = (sessionId: string) => {
      const n = (editorSeq.get(sessionId) ?? 0) + 1;
      editorSeq.set(sessionId, n);
      return n;
    };

    function leaveEditor(sessionId: string) {
      const removal = deps.editor?.detach(sessionId, socket.id);
      if (removal) socket.to(editorRoom(sessionId)).emit('editor:awareness', { sessionId, update: removal });
    }

    socket.on('editor:join', async (payload: unknown, ack: unknown) => {
      const reply = safeAck(ack);
      const sessionId = sid(payload);
      if (!deps.sessions || !deps.editor) return reply({ error: 'editor_not_configured' });
      const seq = bump(sessionId);
      try {
        const s = await deps.sessions.membership(user.id, sessionId);
        if (!s) return reply({ error: 'session_not_found' });
        if (s.status === 'scheduled') return reply({ error: 'not_started' });
        if (s.status === 'cancelled') return reply({ error: 'session_over' });
        if (editorSeq.get(sessionId) !== seq) return reply({ error: 'superseded' });
        const stateVector = bytes((payload as { stateVector?: unknown }).stateVector);
        const result = await deps.editor.attach(sessionId, socket.id, { status: s.status, language: s.language, stateVector });
        if (editorSeq.get(sessionId) !== seq) {
          // Left while the document was loading.
          deps.editor.detach(sessionId, socket.id);
          return reply({ error: 'superseded' });
        }
        await socket.join(editorRoom(sessionId));
        // While the mentor has locked the editor ("watch me" / "your turn"), the other side reads only.
        reply({ ok: true, ...result, readOnly: result.readOnly || !live.canEdit(sessionId, user.profile.role) });
      } catch (err) {
        editorFail(reply, err);
      }
    });

    socket.on('editor:update', (payload: unknown, ack: unknown) => {
      const reply = safeAck(ack);
      const sessionId = sid(payload);
      const update = bytes((payload as { update?: unknown })?.update);
      if (!deps.editor || !update) return reply({ error: 'bad_update' });
      if (!live.canEdit(sessionId, user.profile.role)) return reply({ error: 'locked' });
      try {
        deps.editor.applyUpdate(sessionId, socket.id, update);
        socket.to(editorRoom(sessionId)).emit('editor:update', { sessionId, update });
        reply({ ok: true });
      } catch (err) {
        editorFail(reply, err);
      }
    });

    socket.on('editor:awareness', (payload: unknown, ack: unknown) => {
      const reply = safeAck(ack);
      const sessionId = sid(payload);
      const update = bytes((payload as { update?: unknown })?.update);
      if (!deps.editor || !update) return reply({ error: 'bad_awareness' });
      try {
        deps.editor.applyAwareness(sessionId, socket.id, user.id, update);
        socket.to(editorRoom(sessionId)).emit('editor:awareness', { sessionId, update });
        reply({ ok: true });
      } catch (err) {
        editorFail(reply, err);
      }
    });

    socket.on('editor:leave', async (payload: unknown, ack: unknown) => {
      const sessionId = sid(payload);
      bump(sessionId);
      leaveEditor(sessionId);
      await socket.leave(editorRoom(sessionId));
      safeAck(ack)({ ok: true });
    });

    // ── Chat ──
    socket.on('chat:send', async (payload: unknown, ack: unknown) => {
      const reply = safeAck(ack);
      if (!deps.chat) return reply({ error: 'chat_not_configured' });
      try {
        const message = await deps.chat.send(user, sid(payload), (payload ?? {}) as ChatInput);
        reply({ ok: true, message });
      } catch (err) {
        reply({ error: err instanceof HttpError ? err.code : 'server_error' });
      }
    });

    socket.on('chat:typing', (payload: unknown) => {
      const sessionId = sid(payload);
      // Only from inside the room (session:enter checked membership).
      if (!socket.rooms.has(room(sessionId))) return;
      const typing = Boolean((payload as { typing?: unknown }).typing);
      socket.to(room(sessionId)).emit('chat:typing', { sessionId, userId: user.id, typing });
    });

    // ── Video call signalling ──
    // As with the editor, a leave arriving while a join waits on the database wins.
    const callSeq = new Map<string, number>();
    const bumpCall = (sessionId: string) => {
      const n = (callSeq.get(sessionId) ?? 0) + 1;
      callSeq.set(sessionId, n);
      return n;
    };

    function leaveCall(sessionId: string) {
      const gone = calls.leave(sessionId, socket.id);
      if (gone?.peer) io.to(gone.peer.socketId).emit('call:peer-left', { sessionId, userId: user.id });
      if (!calls.size(sessionId)) deps.health?.callEnded(sessionId);
    }

    socket.on('call:join', async (payload: unknown, ack: unknown) => {
      const reply = safeAck(ack);
      const sessionId = sid(payload);
      if (!deps.sessions) return reply({ error: 'sessions_not_configured' });
      const seq = bumpCall(sessionId);
      try {
        const s = await deps.sessions.membership(user.id, sessionId);
        if (!s) return reply({ error: 'session_not_found' });
        if (s.status !== 'live') return reply({ error: s.status === 'scheduled' ? 'not_started' : 'session_over' });
        if (callSeq.get(sessionId) !== seq) return reply({ error: 'superseded' });
        const media: MediaState = parseMedia(payload) ?? { mic: false, cam: false, screen: false };
        const { peer, replaced } = calls.join(sessionId, user.id, socket.id, media);
        if (replaced) io.to(replaced).emit('call:replaced', { sessionId });
        // The other side starts a fresh connection to this one.
        if (peer) io.to(peer.socketId).emit('call:peer-joined', { sessionId, userId: user.id, media });
        reply({ ok: true, polite: user.profile.role === 'student', peer: peer ? { userId: peer.userId, media: peer.media } : null });
      } catch {
        reply({ error: 'server_error' });
      }
    });

    socket.on('call:signal', (payload: unknown, ack: unknown) => {
      const reply = safeAck(ack);
      const sessionId = sid(payload);
      if (!calls.find(sessionId, socket.id)) return reply({ error: 'not_in_call' });
      const signal = parseSignal(payload);
      if (!signal) return reply({ error: 'bad_signal' });
      const peer = calls.peerOf(sessionId, socket.id);
      if (!peer) return reply({ error: 'no_peer' });
      io.to(peer.socketId).emit('call:signal', { sessionId, from: user.id, ...signal });
      reply({ ok: true });
    });

    socket.on('call:media', (payload: unknown, ack: unknown) => {
      const reply = safeAck(ack);
      const sessionId = sid(payload);
      const media = parseMedia(payload);
      if (!media) return reply({ error: 'bad_media' });
      if (!calls.setMedia(sessionId, socket.id, media)) return reply({ error: 'not_in_call' });
      const peer = calls.peerOf(sessionId, socket.id);
      if (peer) io.to(peer.socketId).emit('call:media', { sessionId, userId: user.id, media });
      reply({ ok: true });
    });

    // Step 9K: what this browser measured about its call (every 30 s), for the health dashboard.
    socket.on('call:quality', (payload: unknown, ack: unknown) => {
      const reply = safeAck(ack);
      const sessionId = sid(payload);
      const quality = parseQuality(payload);
      if (!quality) return reply({ error: 'bad_quality' });
      if (!calls.inCall(sessionId, socket.id)) return reply({ error: 'not_in_call' });
      deps.health?.recordQuality(sessionId, user.id, quality).catch((err: Error) => console.error(`call quality not saved: ${err.message}`));
      reply({ ok: true });
    });

    socket.on('call:leave', (payload: unknown, ack: unknown) => {
      const sessionId = sid(payload);
      bumpCall(sessionId);
      leaveCall(sessionId);
      safeAck(ack)({ ok: true });
    });

    // ── Running code (in the browser; the server only shares the output) ──
    let lastRunStart = 0;
    const inRoom = (sessionId: string) => socket.rooms.has(room(sessionId));

    socket.on('run:start', (payload: unknown, ack: unknown) => {
      const reply = safeAck(ack);
      const start = parseStart(payload);
      if (!start) return reply({ error: 'bad_run' });
      if (!inRoom(start.sessionId)) return reply({ error: 'not_in_session' });
      const t = Date.now();
      if (t - lastRunStart < RUN_GAP_MS) return reply({ error: 'too_fast' });
      lastRunStart = t;
      const r = runs.start(start.sessionId, user.id, start.language, socket.id);
      socket.to(room(start.sessionId)).emit('run:started', { sessionId: start.sessionId, runId: r.runId, by: r.by, language: r.language, at: r.at });
      reply({ ok: true, runId: r.runId });
    });

    socket.on('run:result', (payload: unknown, ack: unknown) => {
      const reply = safeAck(ack);
      const result = parseResult(payload);
      if (!result) return reply({ error: 'bad_run' });
      if (!inRoom(result.sessionId)) return reply({ error: 'not_in_session' });
      const done = runs.finish(result.sessionId, socket.id, result);
      if (!done) return reply({ error: 'stale_run' });
      socket.to(room(result.sessionId)).emit('run:result', { sessionId: result.sessionId, result: done });
      reply({ ok: true, result: done });
    });

    // What is running now and the latest result (after a refresh or a reconnect).
    // A test run finished in someone's browser: share the ticks and crosses (not stored).
    let lastTestRun = 0;
    socket.on('tests:result', (payload: unknown, ack: unknown) => {
      const reply = safeAck(ack);
      const p = parseTestRun(payload);
      if (!p) return reply({ error: 'bad_request' });
      if (!inRoom(p.sessionId)) return reply({ error: 'not_in_session' });
      const t = Date.now();
      if (t - lastTestRun < TEST_RUN_GAP_MS) return reply({ error: 'too_fast' });
      lastTestRun = t;
      const run: TestRun = { ...p, by: user.id, at: new Date(deps.now ? deps.now().getTime() : t).toISOString() };
      testRuns.set(p.sessionId, run);
      io.to(room(p.sessionId)).emit('tests:result', { sessionId: p.sessionId, run });
      reply({ ok: true });
    });
    socket.on('tests:state', (payload: unknown, ack: unknown) => {
      const reply = safeAck(ack);
      const sessionId = sid(payload);
      if (!inRoom(sessionId)) return reply({ error: 'not_in_session' });
      reply({ ok: true, run: testRuns.get(sessionId) ?? null });
    });

    socket.on('run:state', (payload: unknown, ack: unknown) => {
      const reply = safeAck(ack);
      const sessionId = sid(payload);
      if (!inRoom(sessionId)) return reply({ error: 'not_in_session' });
      reply({ ok: true, ...runs.state(sessionId) });
    });

    // ── Live room toolkit (step 9A) ──
    const isMentor = user.profile.role === 'mentor';
    const myName = user.profile.fullName || 'Someone';
    const say = (sessionId: string, body: string) => void logChat(deps.chat?.system(sessionId, body));
    const sendState = (sessionId: string) => io.to(room(sessionId)).emit('room:state', { sessionId, state: live.state(sessionId) });
    const isLive = async (sessionId: string) => (await deps.sessions?.membership(user.id, sessionId))?.status === 'live';
    let lastReaction = 0;
    let lastLaser = 0;

    socket.on('room:get', (payload: unknown, ack: unknown) => {
      const reply = safeAck(ack);
      const sessionId = sid(payload);
      if (!inRoom(sessionId)) return reply({ error: 'not_in_session' });
      reply({ ok: true, state: live.state(sessionId) });
    });

    // Mentor: who may type. The other side's editor turns read-only, and the server refuses its edits.
    socket.on('room:control', async (payload: unknown, ack: unknown) => {
      const reply = safeAck(ack);
      const p = parseControl(payload);
      if (!p) return reply({ error: 'bad_request' });
      if (!inRoom(p.sessionId)) return reply({ error: 'not_in_session' });
      if (!isMentor) return reply({ error: 'mentor_only' });
      if (!(await isLive(p.sessionId))) return reply({ error: 'not_live' });
      const before = live.state(p.sessionId).control;
      live.setControl(p.sessionId, p.control);
      if (before !== p.control) {
        say(
          p.sessionId,
          p.control === 'mentor'
            ? `${myName} took the keyboard: watch for now`
            : p.control === 'student'
              ? `${myName} handed the keyboard to the student: your turn`
              : 'Both people can type again',
        );
      }
      sendState(p.sessionId);
      reply({ ok: true });
    });

    // A raised hand or "I'm stuck" (kind null lowers it). The mentor may also lower the student's.
    socket.on('room:signal', async (payload: unknown, ack: unknown) => {
      const reply = safeAck(ack);
      const p = parseRoomSignal(payload);
      if (!p) return reply({ error: 'bad_request' });
      if (!inRoom(p.sessionId)) return reply({ error: 'not_in_session' });
      const target = p.userId ?? user.id;
      if (target !== user.id && !(isMentor && p.kind === null)) return reply({ error: 'not_allowed' });
      if (p.kind && !(await isLive(p.sessionId))) return reply({ error: 'not_live' });
      live.setSignal(p.sessionId, target, p.kind);
      sendState(p.sessionId);
      reply({ ok: true });
    });

    // Mentor: a shared countdown ("solve this in 15 min"), or stop it.
    socket.on('room:timer', async (payload: unknown, ack: unknown) => {
      const reply = safeAck(ack);
      const p = parseTimer(payload);
      if (!p) return reply({ error: 'bad_request' });
      if (!inRoom(p.sessionId)) return reply({ error: 'not_in_session' });
      if (!isMentor) return reply({ error: 'mentor_only' });
      if (!(await isLive(p.sessionId))) return reply({ error: 'not_live' });
      if (p.action === 'start') {
        live.startTimer(p.sessionId, user.id, p.minutes, p.label);
        say(p.sessionId, `${myName} started a ${p.minutes}-minute timer${p.label ? `: “${p.label}”` : ''}`);
      } else if (live.state(p.sessionId).timer) {
        live.stopTimer(p.sessionId);
        say(p.sessionId, `${myName} stopped the timer`);
      }
      sendState(p.sessionId);
      reply({ ok: true });
    });

    // Mentor: break reminders every 25 minutes of the session, for both people.
    socket.on('room:pomodoro', async (payload: unknown, ack: unknown) => {
      const reply = safeAck(ack);
      const p = parsePomodoro(payload);
      if (!p) return reply({ error: 'bad_request' });
      if (!inRoom(p.sessionId)) return reply({ error: 'not_in_session' });
      if (!isMentor) return reply({ error: 'mentor_only' });
      if (!(await isLive(p.sessionId))) return reply({ error: 'not_live' });
      if (live.state(p.sessionId).pomodoro !== p.on) {
        live.setPomodoro(p.sessionId, p.on);
        say(p.sessionId, p.on ? 'Break reminders are on: a 5-minute break every 25 minutes' : 'Break reminders are off');
      }
      sendState(p.sessionId);
      reply({ ok: true });
    });

    // A quick reaction that floats over the editor on both screens. Not stored.
    socket.on('room:react', (payload: unknown, ack: unknown) => {
      const reply = safeAck(ack);
      const p = parseReaction(payload);
      if (!p) return reply({ error: 'bad_request' });
      if (!inRoom(p.sessionId)) return reply({ error: 'not_in_session' });
      const t = Date.now();
      if (t - lastReaction < REACTION_GAP_MS) return reply({ error: 'too_fast' });
      lastReaction = t;
      io.to(room(p.sessionId)).emit('room:reaction', { sessionId: p.sessionId, id: randomUUID(), userId: user.id, emoji: p.emoji });
      reply({ ok: true });
    });

    // Mentor's laser pointer: a spot in the code (or null to hide it), passed on to the other side only.
    // Mentor: whether the student may ask the AI for hints (step 9E).
    socket.on('room:hints', async (payload: unknown, ack: unknown) => {
      const reply = safeAck(ack);
      const p = parseHints(payload);
      if (!p) return reply({ error: 'bad_request' });
      if (!inRoom(p.sessionId)) return reply({ error: 'not_in_session' });
      if (!isMentor) return reply({ error: 'mentor_only' });
      if (!(await isLive(p.sessionId))) return reply({ error: 'not_live' });
      if (live.state(p.sessionId).hints !== p.on) {
        live.setHints(p.sessionId, p.on);
        say(p.sessionId, p.on ? `${myName} turned AI hints on` : `${myName} turned AI hints off`);
      }
      sendState(p.sessionId);
      reply({ ok: true });
    });

    // Live captions: what this person is saying, as their browser hears it.
    let lastCaption = 0;
    let lastFinal = 0;
    socket.on('caption:line', async (payload: unknown, ack: unknown) => {
      const reply = safeAck(ack);
      const p = parseCaption(payload);
      if (!p || !p.text) return reply({ error: 'bad_request' });
      if (!inRoom(p.sessionId)) return reply({ error: 'not_in_session' });
      const t = Date.now();
      if (!p.final) {
        if (t - lastCaption < CAPTION_GAP_MS) return reply({ error: 'too_fast' });
        lastCaption = t;
        socket.to(room(p.sessionId)).emit('caption:line', { sessionId: p.sessionId, userId: user.id, text: p.text, final: false });
        return reply({ ok: true });
      }
      if (t - lastFinal < CAPTION_FINAL_GAP_MS) return reply({ error: 'too_fast' });
      lastFinal = t;
      if (!(await isLive(p.sessionId))) return reply({ error: 'not_live' });
      const line = deps.assist
        ? await deps.assist.addCaption(p.sessionId, user.id, p.text).catch((err) => {
            console.error(`captions: could not keep a line: ${(err as Error).message}`);
            return null;
          })
        : null;
      io.to(room(p.sessionId)).emit('caption:line', { sessionId: p.sessionId, userId: user.id, text: p.text, final: true, line });
      reply({ ok: true, line });
    });

    socket.on('room:laser', (payload: unknown) => {
      const p = parseLaser(payload);
      if (!p || !isMentor || !inRoom(p.sessionId)) return;
      const t = Date.now();
      if (p.at && t - lastLaser < LASER_GAP_MS) return;
      lastLaser = t;
      socket.to(room(p.sessionId)).emit('room:laser', { sessionId: p.sessionId, at: p.at });
    });

    // ── Step-through (step 9F) ──
    let lastShare = 0;
    let lastStep = 0;
    socket.on('trace:share', async (payload: unknown, ack: unknown) => {
      const reply = safeAck(ack);
      const p = parseShare(payload);
      if ('error' in p) return reply({ error: p.error });
      if (!inRoom(p.sessionId)) return reply({ error: 'not_in_session' });
      const t = Date.now();
      if (t - lastShare < SHARE_GAP_MS) return reply({ error: 'too_fast' });
      lastShare = t;
      if (!(await isLive(p.sessionId))) return reply({ error: 'not_live' });
      const meta = traces.share(p.sessionId, user.id, p.data, p.trace);
      socket.to(room(p.sessionId)).emit('trace:shared', { sessionId: p.sessionId, trace: meta, data: p.data });
      reply({ ok: true, trace: meta });
    });
    socket.on('trace:state', (payload: unknown, ack: unknown) => {
      const reply = safeAck(ack);
      const sessionId = sid(payload);
      if (!inRoom(sessionId)) return reply({ error: 'not_in_session' });
      reply({ ok: true, ...traces.state(sessionId) });
    });
    socket.on('trace:step', (payload: unknown, ack: unknown) => {
      const reply = safeAck(ack);
      const p = parseStep(payload);
      if (!p) return reply({ error: 'bad_request' });
      if (!inRoom(p.sessionId)) return reply({ error: 'not_in_session' });
      const t = Date.now();
      if (t - lastStep < STEP_GAP_MS) return reply({ error: 'too_fast' });
      lastStep = t;
      if (!traces.step(p.sessionId, p.traceId, p.step)) return reply({ error: 'stale_trace' });
      socket.to(room(p.sessionId)).emit('trace:step', { sessionId: p.sessionId, traceId: p.traceId, step: p.step, by: user.id });
      reply({ ok: true });
    });
    socket.on('trace:clear', (payload: unknown, ack: unknown) => {
      const reply = safeAck(ack);
      const sessionId = sid(payload);
      if (!inRoom(sessionId)) return reply({ error: 'not_in_session' });
      if (traces.clear(sessionId)) io.to(room(sessionId)).emit('trace:cleared', { sessionId, by: user.id });
      reply({ ok: true });
    });

    // Rooms are left automatically on disconnect; tell whoever is still there.
    socket.on('disconnecting', () => {
      for (const { sessionId, running } of runs.abandon(socket.id)) {
        io.to(room(sessionId)).emit('run:abandoned', { sessionId, runId: running.runId });
      }
      calls.sessionsOf(socket.id).forEach(leaveCall);
      const rooms = [...socket.rooms];
      rooms.filter((r) => r.startsWith('editor:')).forEach((r) => leaveEditor(r.slice('editor:'.length)));
      const sessionRooms = rooms.filter((r) => r.startsWith('session:'));
      setImmediate(() => sessionRooms.forEach((r) => void broadcastPresence(r.slice('session:'.length))));
    });
  });

  // Called by the session service whenever a session changes (joined, started, ended, cancelled).
  function publish(event: SessionEvent) {
    const { session: s } = event;
    // A notice ("5 minutes left") changes nothing about the session; it is only a line in the chat.
    if (event.type === 'notice') {
      void logChat(deps.chat?.onSessionEvent(event));
      return;
    }
    if (s.status === 'ended' || s.status === 'cancelled') {
      presence.forget(s.id);
      runs.forget(s.id);
      traces.forget(s.id);
      live.forget(s.id);
      testRuns.delete(s.id);
      deps.assist?.forget(s.id);
    }
    const message = { sessionId: s.id, type: event.type, status: s.status };
    const targets = [room(s.id), `user:${s.mentorId}`, ...(s.studentId ? [`user:${s.studentId}`] : [])];
    io.to(targets).emit('session:changed', message);
    // The editor is writable only while the session is live; when it ends, keep the final code.
    if (deps.editor) {
      if (event.type === 'ended') {
        deps.editor.sessionEnded(s.id).catch((err) => console.error(`editor: final snapshot failed: ${(err as Error).message}`));
      } else {
        deps.editor.setStatus(s.id, s.status);
      }
    }
    // No call outlives its session.
    if (s.status === 'ended' || s.status === 'cancelled') {
      const sockets = calls.end(s.id);
      deps.health?.callEnded(s.id);
      if (sockets.length) io.to(sockets).emit('call:ended', { sessionId: s.id });
    }
    // A line in the chat for what happened ("Ravi joined the session").
    void logChat(deps.chat?.onSessionEvent(event));
  }

  // Called by the chat service for every new message (people's and system ones).
  function publishMessage(message: Message) {
    io.to(room(message.sessionId)).emit('chat:message', { sessionId: message.sessionId, message });
  }

  // The AI recap of a session is ready: whoever has the room open fetches it.
  function publishRecap(sessionId: string) {
    io.to(room(sessionId)).emit('recap:ready', { sessionId });
  }

  // emptySince: for the idle sweep (a live session nobody has had open for a while is ended).
  // The agenda or the bookmarks changed (over REST): send the whole list to the room.
  function publishRoomTools(sessionId: string, what: RoomToolsChange, items: AgendaItem[] | Bookmark[]) {
    io.to(room(sessionId)).emit(`${what}:changed`, { sessionId, items });
  }

  // A new AI answer (step 9E): the whole list goes to the room.
  function publishAiNotes(sessionId: string, items: AiNote[]) {
    io.to(room(sessionId)).emit('ai:changed', { sessionId, items });
  }
  // The interview changed (step 9G). Each person may see a different part of it (the problem
  // stays hidden from the student until revealed), so only the news goes out; browsers ask again.
  function publishInterview(sessionId: string) {
    io.to(room(sessionId)).emit('interview:changed', { sessionId });
  }
  function publishPractice(sessionId: string) {
    io.to(room(sessionId)).emit('practice:ready', { sessionId });
  }
  // Whether the mentor has AI hints on in this session (read by the REST side).
  const hintsOn = (sessionId: string) => live.state(sessionId).hints;

  // Test cases or review comments changed (over REST, step 9C): send the whole list to the room.
  function publishCodeTools(sessionId: string, what: CodeToolsChange, items: TestCase[] | CodeComment[]) {
    io.to(room(sessionId)).emit(`${what}:changed`, { sessionId, items });
  }
  // The server changed the code itself (a restore): everyone with the editor open applies it.
  function publishEditorUpdate(sessionId: string, update: Uint8Array) {
    io.to(editorRoom(sessionId)).emit('editor:update', { sessionId, update });
  }

  // The waiting room changed (step 9B): only the mentor sees who is waiting.
  function publishWaiting(session: Session, waiting: WaitingPerson[]) {
    io.to(`user:${session.mentorId}`).emit('waiting:changed', { sessionId: session.id, waiting });
  }
  // A waiting student was let in or turned away: tell every tab they have open.
  function publishDecision(userId: string, sessionId: string, status: JoinRequestStatus) {
    io.to(`user:${userId}`).emit('waiting:decided', { sessionId, status });
  }

  // A new notification (step 9J): every tab the person has open updates its bell.
  function publishNotification(userId: string, notification: Notification, unread: number) {
    io.to(`user:${userId}`).emit('notification', { notification, unread });
  }

  // Step 9K: live numbers for the health dashboard.
  function liveStats() {
    let liveSessions = 0;
    for (const [name, members] of io.of('/').adapter.rooms) if (name.startsWith('session:') && members.size) liveSessions += 1;
    const c = calls.stats();
    return { sockets: io.of('/').sockets.size, liveSessions, calls: c.calls, peopleInCalls: c.people };
  }
  // Round trip to every open tab; tabs that do not answer within 5 s are skipped.
  async function pingAll(record: (ms: number) => void) {
    await Promise.all(
      [...io.of('/').sockets.values()].map(async (s) => {
        const t = performance.now();
        try {
          await s.timeout(5000).emitWithAck('health:ping', {});
          record(performance.now() - t);
        } catch {
          // no answer: an old tab or a dead connection
        }
      }),
    );
  }

  return { io, liveStats, pingAll, publishNotification, publish, publishMessage, publishRecap, publishRoomTools, publishWaiting, publishDecision, publishCodeTools, publishEditorUpdate, publishAiNotes, publishPractice, publishInterview, hintsOn, calls, emptySince: presence.emptySince, closePresence: presence.close };
}
