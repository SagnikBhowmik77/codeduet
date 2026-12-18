import { createServer, type Server } from 'node:http';
import { gzipSync } from 'node:zlib';
import type { AddressInfo } from 'node:net';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type CryptoKey } from 'jose';
import { io as connect, type Socket } from 'socket.io-client';
import { createApp } from '../src/app.ts';
import { attachRealtime } from '../src/realtime.ts';
import { config, type Config } from '../src/config.ts';
import { createTokenVerifier } from '../src/auth.ts';
import { memoryAccountAdmin, memoryProfileStore, PROFILE_DEFAULTS, type Profile } from '../src/profiles.ts';
import type { AuthDeps } from '../src/middleware.ts';
import type { AppDeps } from '../src/app.ts';
import { memoryJoinRequestStore, memorySessionStore, type JoinRequestStatus, type Session } from '../src/sessions.ts';
import { createSessionService, type SessionEvent, type WaitingPerson } from '../src/sessionService.ts';
import { memoryEditorStore } from '../src/editorStore.ts';
import { createEditorHub } from '../src/editor.ts';
import { memoryMessageStore, type Message } from '../src/messages.ts';
import { createChatService } from '../src/chat.ts';
import { createRecapService, memoryRecapStore } from '../src/recap.ts';
import { createRoomTools, memoryRoomToolsStore, type AgendaItem, type Bookmark, type RoomToolsChange } from '../src/classroom.ts';
import type { AiClient } from '../src/gemini.ts';
import { createAssist, memoryAssistStore, type AiNote } from '../src/assist.ts';
import { createInterviews, memoryInterviewStore } from '../src/interviews.ts';
import { createProgress, memoryProgressStore } from '../src/progress.ts';
import { createChatFiles, createGithub, memoryFileStore, memoryGithubStore } from '../src/content.ts';
import { randomBytes } from 'node:crypto';
import { createPlatform, memoryPlatformStore, type PlatformEvent } from '../src/platform.ts';
import { createTrust, memoryTrustStore } from '../src/trust.ts';
import { createHealth, memoryHealthStore, type LiveStats } from '../src/health.ts';
import { newCounters } from '../src/limits.ts';
import { createNotifications, memoryNotificationStore, type Notification } from '../src/notifications.ts';
import { createHomework, memoryHomeworkStore, type HomeworkEvent } from '../src/homework.ts';
import { createExporter } from '../src/exporting.ts';
import { createCodeTools, memoryCodeToolsStore, type CodeComment, type CodeToolsChange, type TestCase } from '../src/codeTools.ts';

export const ISSUER = 'https://test-project.supabase.co/auth/v1';

// A fake Supabase project: its own ES256 key pair, like a real one, and in-memory profiles.
export async function fakeSupabase(seed: Profile[] = []) {
  const { publicKey, privateKey } = await generateKeyPair('ES256');
  const jwk = { ...(await exportJWK(publicKey)), kid: 'test-key', alg: 'ES256' };
  const profiles = memoryProfileStore(seed);
  const deps: AuthDeps = {
    verifyToken: createTokenVerifier({ getKey: createLocalJWKSet({ keys: [jwk] }), issuer: ISSUER }),
    profiles,
  };
  return { deps, profiles, sign: (claims: TokenClaims = {}) => signToken(privateKey, claims) };
}

type TokenClaims = { sub?: string; email?: string; iss?: string; aud?: string; expiresIn?: string | number; aal?: 'aal1' | 'aal2' };

async function signToken(key: CryptoKey, c: TokenClaims) {
  let jwt = new SignJWT({ email: c.email ?? 'someone@example.com', role: 'authenticated', aal: c.aal ?? 'aal1' })
    .setProtectedHeader({ alg: 'ES256', kid: 'test-key' })
    .setIssuer(c.iss ?? ISSUER)
    .setAudience(c.aud ?? 'authenticated')
    .setIssuedAt()
    .setExpirationTime(c.expiresIn ?? '1h');
  if (c.sub !== '') jwt = jwt.setSubject(c.sub ?? 'user-1');
  return jwt.sign(key);
}

export function profile(id: string, role: Profile['role'], fullName = 'Test Person', isGuest = false): Profile {
  return { id, role, fullName, bio: '', skills: [], avatarUrl: null, createdAt: '2026-12-08T00:00:00.000Z', isGuest, ...PROFILE_DEFAULTS };
}

// A whole fake world: auth + in-memory sessions with a clock the test controls.
export async function fakeWorld(seed: Profile[] = []) {
  const supa = await fakeSupabase(seed);
  const sessions = memorySessionStore();
  const clock = { now: new Date('2026-12-08T10:00:00.000Z') };
  const events: SessionEvent[] = [];
  let publish: (e: SessionEvent) => void = () => {};
  let publishMessage: (m: Message) => void = () => {};
  const requests = memoryJoinRequestStore();
  // What the waiting room told the mentor and the students (also sent over sockets when a server runs).
  const waitingEvents: { sessionId: string; waiting: WaitingPerson[] }[] = [];
  const decisions: { userId: string; sessionId: string; status: JoinRequestStatus }[] = [];
  let publishWaiting: (s: Session, w: WaitingPerson[]) => void = () => {};
  let publishDecision: (u: string, id: string, st: JoinRequestStatus) => void = () => {};
  const service = createSessionService({
    sessions,
    profiles: supa.profiles,
    requests,
    // trustStore is made further down; this only runs once a test joins a session.
    isBlocked: (a, b) => trustStore.isBlocked(a, b),
    now: () => new Date(clock.now),
    onEvent: (e) => {
      events.push(e);
      publish(e);
    },
    onWaiting: (s, waiting) => {
      waitingEvents.push({ sessionId: s.id, waiting });
      publishWaiting(s, waiting);
    },
    onDecision: (userId, sessionId, status) => {
      decisions.push({ userId, sessionId, status });
      publishDecision(userId, sessionId, status);
    },
  });
  // The editor saves and unloads quickly here so tests do not wait long.
  const editorStore = memoryEditorStore();
  let publishEditorUpdate: (sessionId: string, update: Uint8Array) => void = () => {};
  const editor = createEditorHub({
    store: editorStore,
    saveDelayMs: 20,
    maxSaveWaitMs: 100,
    unloadDelayMs: 50,
    onLanguage: async (id, language) => {
      await service.setLanguage(id, language);
    },
    onServerUpdate: (id, update) => publishEditorUpdate(id, update),
    log: () => {},
  });
  const messageStore = memoryMessageStore();
  const chatClock = { now: 1_000_000 };
  const chat = createChatService({
    messages: messageStore,
    sessions: service,
    profiles: supa.profiles,
    now: () => chatClock.now,
    onMessage: (m) => publishMessage(m),
  });
  // A fake AI for the recap: records what it was asked and answers with ai.answer (or throws ai.fail).
  const ai = {
    enabled: true,
    calls: [] as { system: string; prompt: string }[],
    answer: {} as unknown,
    fail: null as Error | null,
    delayMs: 0,
  };
  const aiClient: AiClient = {
    configured: () => ai.enabled,
    async generateJson(input) {
      ai.calls.push({ system: input.system, prompt: input.prompt });
      if (ai.delayMs) await new Promise((r) => setTimeout(r, ai.delayMs));
      if (ai.fail) throw ai.fail;
      return { data: structuredClone(ai.answer), model: 'fake-model' };
    },
  };
  const recapStore = memoryRecapStore();
  let publishRecap: (sessionId: string) => void = () => {};
  const assistStore = memoryAssistStore();
  const recap = createRecapService({
    store: recapStore,
    sessions: service,
    editor,
    chat,
    ai: aiClient,
    transcript: (id) => assistStore.listTranscript(id),
    onReady: (id) => publishRecap(id),
  });
  // AI help in the room (step 9E); the hint switch and the publishers come from the socket layer.
  const assistClock = { now: 5_000_000 };
  let publishAiNotes: (sessionId: string, items: AiNote[]) => void = () => {};
  let publishPractice: (sessionId: string) => void = () => {};
  let hintsOn: (sessionId: string) => boolean = () => false;
  const assist = createAssist({
    store: assistStore,
    sessions: service,
    editor,
    chat,
    ai: aiClient,
    recap,
    hintsOn: (id) => hintsOn(id),
    now: () => assistClock.now,
    onNotes: (id, items) => publishAiNotes(id, items),
    onPractice: (id) => publishPractice(id),
  });
  const roomToolsStore = memoryRoomToolsStore();
  let publishRoomTools: (sessionId: string, what: RoomToolsChange, items: AgendaItem[] | Bookmark[]) => void = () => {};
  const roomTools = createRoomTools({ store: roomToolsStore, sessions: service, now: () => new Date(clock.now), onChange: (id, what, items) => publishRoomTools(id, what, items) });
  const codeToolsStore = memoryCodeToolsStore();
  let publishCodeTools: (sessionId: string, what: CodeToolsChange, items: TestCase[] | CodeComment[]) => void = () => {};
  const codeTools = createCodeTools({ store: codeToolsStore, sessions: service, onChange: (id, what, items) => publishCodeTools(id, what, items) });
  const interviewStore = memoryInterviewStore();
  const interviewEvents: string[] = [];
  let publishInterview: (sessionId: string) => void = () => {};
  const interviews = createInterviews({
    store: interviewStore,
    sessions: service,
    editor,
    chat,
    now: () => new Date(clock.now),
    onChange: (id) => {
      interviewEvents.push(id);
      publishInterview(id);
    },
  });
  // Learning and progress (step 9H): what a session covered comes from the stores above.
  const progressStore = memoryProgressStore(
    {
      recap: (id) => recapStore.get(id),
      interview: (id) => interviewStore.getInterview(id),
      practice: (id) => assistStore.getPractice(id),
    },
    () => new Date(clock.now),
  );
  const progress = createProgress({ store: progressStore, sessions: service, profiles: supa.profiles, appUrl: 'http://app.test', now: () => new Date(clock.now) });
  const exporter = createExporter({ sessions: service, editor, chat, recap, roomTools, interviews });
  const accounts = memoryAccountAdmin();
  // Step 9I: files in memory, and GitHub answered by whatever the test sets with setGithub.
  const fileStore = memoryFileStore();
  const files = createChatFiles({ chat, files: fileStore });
  const githubStore = memoryGithubStore();
  let githubFetch: typeof fetch = async () => new Response('{}', { status: 404 });
  const github = createGithub({ store: githubStore, sessions: service, editor, clientId: 'client-id', clientSecret: 'client-secret', tokenKey: randomBytes(32).toString('base64'), apiUrl: 'http://api.test', appUrl: 'http://app.test', fetch: (u, i) => githubFetch(u, i), now: () => clock.now.getTime() });
  // Step 9J: mentors, booking, ratings.
  const platformStore = memoryPlatformStore({ profiles: supa.profiles.rows, sessions, clock: () => new Date(clock.now) });
  const platformEvents: PlatformEvent[] = [];
  // Notifications: emails go to an outbox the tests read; pushes are recorded per person.
  const notificationStore = memoryNotificationStore(() => new Date(clock.now));
  const outbox: { to: string; subject: string; text: string; html: string }[] = [];
  const email = { failNext: false, async send(to: string, subject: string, text: string, html: string) { if (email.failNext) { email.failNext = false; throw new Error('Brevo answered 401'); } outbox.push({ to, subject, text, html }); } };
  const pushed: { userId: string; notification: Notification; unread: number }[] = [];
  const notifications = createNotifications({ store: notificationStore, profiles: supa.profiles, email, appUrl: 'http://app.test', publish: (userId, notification, unread) => pushed.push({ userId, notification, unread }), log: () => {}, now: () => new Date(clock.now) });
  // Step 9K: health; live numbers come from the socket server once startServer runs.
  const counters = newCounters();
  const healthStore = memoryHealthStore();
  const live = { fn: (): LiveStats => ({ sockets: 0, liveSessions: 0, calls: 0, peopleInCalls: 0 }) };
  const health = createHealth({ store: healthStore, counters, live: () => live.fn(), log: () => {}, now: () => new Date(clock.now) });
  const trustStore = memoryTrustStore({ profiles: supa.profiles.rows, blocks: platformStore.blocks, clock: () => new Date(clock.now) });
  // Step 9Q: who has an authenticator app (verified factors), for the admin reset.
  const mfaFactors = new Map<string, number>();
  const mfa = { async reset(id: string) { const n = mfaFactors.get(id) ?? 0; mfaFactors.delete(id); return n; } };
  const trust = createTrust({ store: trustStore, profiles: supa.profiles, sessions: service, notifications, mfa, log: () => {}, now: () => new Date(clock.now) });
  const platform = createPlatform({ store: platformStore, profiles: supa.profiles, sessions: service, sessionStore: sessions, onEvent: (e) => { platformEvents.push(e); notifications.onPlatformEvent(e); trust.onPlatformEvent(e); }, now: () => new Date(clock.now) });
  // Step 9M: homework; events are recorded and turned into notifications as on the real server.
  const homeworkStore = memoryHomeworkStore(() => new Date(clock.now));
  const homeworkEvents: HomeworkEvent[] = [];
  const homework = createHomework({ store: homeworkStore, sessions: service, profiles: supa.profiles, isBlocked: (a, b) => trustStore.isBlocked(a, b), onEvent: (e) => { homeworkEvents.push(e); notifications.onHomeworkEvent(e); }, now: () => new Date(clock.now) });
  const deps: AppDeps = { auth: supa.deps, homework, sessions: service, editor, chat, recap, roomTools, codeTools, assist, interviews, progress, exporter, files, github, platform, notifications, trust, counters, health, accounts, now: () => new Date(clock.now) };
  return {
    ...supa,
    sessions,
    service,
    editorStore,
    editor,
    messageStore,
    chat,
    chatClock,
    ai,
    recapStore,
    assistStore,
    assistClock,
    interviewStore,
    interviewEvents,
    progressStore,
    fileStore,
    platformStore,
    notificationStore,
    healthStore,
    live,
    trustStore,
    mfaFactors,
    outbox,
    email,
    pushed,
    platformEvents,
    homeworkStore,
    homeworkEvents,
    githubStore,
    setGithub(fn: typeof fetch) {
      githubFetch = fn;
    },
    setInterviewPublisher(fn: (sessionId: string) => void) {
      publishInterview = fn;
    },
    roomToolsStore,
    codeToolsStore,
    requests,
    waitingEvents,
    decisions,
    accounts,
    clock,
    events,
    deps,
    setAssist(notes: typeof publishAiNotes, practice: typeof publishPractice, hints: typeof hintsOn) {
      publishAiNotes = notes;
      publishPractice = practice;
      hintsOn = hints;
    },
    advance(minutes: number) {
      clock.now = new Date(clock.now.getTime() + minutes * 60_000);
    },
    setPublisher(
      fn: (e: SessionEvent) => void,
      messages?: (m: Message) => void,
      recaps?: (sessionId: string) => void,
      tools?: typeof publishRoomTools,
      waiting?: typeof publishWaiting,
      decided?: typeof publishDecision,
      code?: typeof publishCodeTools,
      editorUpdate?: typeof publishEditorUpdate,
    ) {
      publish = fn;
      if (code) publishCodeTools = code;
      if (editorUpdate) publishEditorUpdate = editorUpdate;
      if (waiting) publishWaiting = waiting;
      if (decided) publishDecision = decided;
      if (messages) publishMessage = messages;
      if (recaps) publishRecap = recaps;
      if (tools) publishRoomTools = tools;
    },
  };
}

// A running API (HTTP + sockets) on a random port. Pass auth deps alone, or full app deps.
export async function startServer(
  input: AuthDeps | AppDeps,
  world?: {
    setPublisher(
      fn: (e: SessionEvent) => void,
      messages?: (m: Message) => void,
      recaps?: (sessionId: string) => void,
      tools?: (sessionId: string, what: RoomToolsChange, items: AgendaItem[] | Bookmark[]) => void,
      waiting?: (s: Session, w: WaitingPerson[]) => void,
      decided?: (u: string, id: string, st: JoinRequestStatus) => void,
      code?: (sessionId: string, what: CodeToolsChange, items: TestCase[] | CodeComment[]) => void,
      editorUpdate?: (sessionId: string, update: Uint8Array) => void,
    ): void;
    setInterviewPublisher?(fn: (sessionId: string) => void): void;
    setAssist?(notes: (sessionId: string, items: AiNote[]) => void, practice: (sessionId: string) => void, hints: (sessionId: string) => boolean): void;
  },
  // Tests send hundreds of requests a second from one address: limits are tested on their own.
  cfg: Config = { ...config, limits: { apiPerMinute: 1_000_000, apiWritesPerMinute: 1_000_000, socketScale: 1000 } },
) {
  const deps: AppDeps = input && 'sessions' in input ? input : { auth: input as AuthDeps, sessions: null };
  const server: Server = createServer(createApp(cfg, deps));
  const { io, liveStats, pingAll, publish, publishMessage, publishRecap, publishRoomTools, publishWaiting, publishDecision, publishCodeTools, publishEditorUpdate, publishAiNotes, publishPractice, publishInterview, hintsOn, emptySince, closePresence } = attachRealtime(server, cfg, deps);
  world?.setInterviewPublisher?.(publishInterview);
  world?.setAssist?.(publishAiNotes, publishPractice, hintsOn);
  world?.setPublisher(publish, publishMessage, publishRecap, publishRoomTools, publishWaiting, publishDecision, publishCodeTools, publishEditorUpdate);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const base = `http://localhost:${(server.address() as AddressInfo).port}`;
  (world as { live?: { fn: () => unknown } } | undefined)?.live && ((world as unknown as { live: { fn: () => unknown } }).live.fn = liveStats);
  const sockets: Socket[] = [];
  return {
    base,
    pingAll,
    emptySince,
    socket(token?: string) {
      const s = connect(base, { transports: ['websocket'], auth: token ? { token } : {}, reconnection: false });
      sockets.push(s);
      return s;
    },
    async close() {
      sockets.forEach((s) => s.close());
      closePresence();
      io.close();
      await deps.editor?.close();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

export async function json(res: Response) {
  return { status: res.status, body: await res.json() };
}

// A .tar.gz the way GitHub's repo downloads are made: a pax global header with the commit, one
// top folder, and a pax 'path' record for names longer than 100 characters.
export function makeTarGz(top: string, files: Record<string, string | Buffer>): Buffer {
  const blocks: Buffer[] = [];
  const pad = (b: Buffer) => Buffer.concat([b, Buffer.alloc((512 - (b.length % 512)) % 512)]);
  const header = (name: string, size: number, type: string) => {
    const h = Buffer.alloc(512);
    h.write(name.slice(0, 100), 0, 'utf8');
    h.write('0000644\0', 100);
    h.write(`${size.toString(8).padStart(11, '0')}\0`, 124);
    h.write('00000000000\0', 136);
    h.write(type, 156);
    h.write('ustar\0', 257);
    h.write('00', 263);
    h.fill(0x20, 148, 156);
    let sum = 0;
    for (const x of h) sum += x;
    h.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148);
    return h;
  };
  const pax = (key: string, value: string) => {
    const body = ` ${key}=${value}\n`;
    let len = body.length + 1;
    while (`${len}${body}`.length !== len) len += 1;
    return Buffer.from(`${len}${body}`);
  };
  const g = pax('comment', 'abc123');
  blocks.push(header('pax_global_header', g.length, 'g'), pad(g));
  blocks.push(header(`${top}/`, 0, '5'));
  for (const [name, content] of Object.entries(files)) {
    const full = `${top}/${name}`;
    const data = Buffer.isBuffer(content) ? content : Buffer.from(content);
    if (full.length > 100) {
      const p = pax('path', full);
      blocks.push(header('pax_header', p.length, 'x'), pad(p));
    }
    blocks.push(header(full, data.length, '0'), pad(data));
  }
  blocks.push(Buffer.alloc(1024));
  return gzipSync(Buffer.concat(blocks));
}
