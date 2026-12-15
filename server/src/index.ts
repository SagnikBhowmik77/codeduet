import { createServer } from 'node:http';
import { config } from './config.ts';
import { createApp, type AppDeps } from './app.ts';
import { attachRealtime } from './realtime.ts';
import { createAdminClient } from './supabase.ts';
import { supabaseMfaAdmin, supabaseMfaLookup, supabaseTokenVerifier } from './auth.ts';
import { createSecurity, supabaseBackupCodeStore, supabaseSignInStore } from './security.ts';
import { supabaseAccountAdmin, supabaseProfileStore } from './profiles.ts';
import { supabaseJoinRequestStore, supabaseSessionStore, type JoinRequestStatus, type Session } from './sessions.ts';
import { createSessionService, type SessionEvent, type WaitingPerson } from './sessionService.ts';
import { supabaseEditorStore } from './editorStore.ts';
import { createEditorHub } from './editor.ts';
import { supabaseMessageStore, type Message } from './messages.ts';
import { createChatService } from './chat.ts';
import { createRecapService, supabaseRecapStore } from './recap.ts';
import { createPractice, supabasePracticeStore, supabaseSessionProblems } from './practice.ts';
import { createPush, createReminders, supabasePushStore, webPushSender } from './push.ts';
import { createSearch, geminiEmbedder, supabaseSearchStore, type Search } from './search.ts';
import { createGemini } from './gemini.ts';
import { createRoomTools, supabaseRoomToolsStore, type AgendaItem, type Bookmark, type RoomToolsChange } from './classroom.ts';
import { createAssist, supabaseAssistStore, type AiNote } from './assist.ts';
import { createInterviews, supabaseInterviewStore } from './interviews.ts';
import { createProgress, supabaseProgressStore } from './progress.ts';
import { createHomework, supabaseHomeworkStore } from './homework.ts';
import { createExporter } from './exporting.ts';
import { createChatFiles, createGithub, supabaseFileStore, supabaseGithubStore } from './content.ts';
import { createPlatform, supabasePlatformStore } from './platform.ts';
import { createTrust, supabaseTrustStore } from './trust.ts';
import { createHealth, supabaseHealthStore, type LiveStats } from './health.ts';
import { createStats, supabaseStatsStore } from './stats.ts';
import { newCounters } from './limits.ts';
import { brevoSender, createNotifications, supabaseNotificationStore, type Notification } from './notifications.ts';
import { createCodeTools, supabaseCodeToolsStore, type CodeComment, type CodeToolsChange, type TestCase } from './codeTools.ts';

const db = createAdminClient(config);

// The session service tells the realtime layer about changes; the realtime layer is created after
// the HTTP server, so events go through this small relay.
let publish: (event: SessionEvent) => void = () => {};
let publishMessage: (message: Message) => void = () => {};
let publishRecap: (sessionId: string) => void = () => {};
let publishRoomTools: (sessionId: string, what: RoomToolsChange, items: AgendaItem[] | Bookmark[]) => void = () => {};
let publishWaiting: (session: Session, waiting: WaitingPerson[]) => void = () => {};
let publishDecision: (userId: string, sessionId: string, status: JoinRequestStatus) => void = () => {};
let publishCodeTools: (sessionId: string, what: CodeToolsChange, items: TestCase[] | CodeComment[]) => void = () => {};
let publishEditorUpdate: (sessionId: string, update: Uint8Array) => void = () => {};
let publishAiNotes: (sessionId: string, items: AiNote[]) => void = () => {};
let publishPractice: (sessionId: string) => void = () => {};
let publishInterview: (sessionId: string) => void = () => {};
let liveStats: () => LiveStats = () => ({ sockets: 0, liveSessions: 0, calls: 0, peopleInCalls: 0 });
const counters = newCounters();
let publishNotification: (userId: string, n: Notification, unread: number) => void = () => {};
let hintsOn: (sessionId: string) => boolean = () => false;
// Search (step 9O) indexes a session when it ends and when its recap is written; set below.
// Step 9P: "your mentor let you in" as a push, and the reminders before a session; set below.
let onAdmitted: (userId: string, sessionId: string) => void = () => {};
let remindTick: (() => Promise<number>) | null = null;
let searchHooks: Pick<Search, 'onSessionEnded' | 'onRecap'> | null = null;

const deps: AppDeps = db
  ? (() => {
      const profiles = supabaseProfileStore(db);
      const sessionStore = supabaseSessionStore(db);
      const trustStore = supabaseTrustStore(db);
      const sessions = createSessionService({
        sessions: sessionStore,
        profiles,
        requests: supabaseJoinRequestStore(db),
        limits: config.sessions,
        onEvent: (e) => {
          publish(e);
          if (e.type === 'ended') searchHooks?.onSessionEnded(e.session.id);
        },
        onWaiting: (s, waiting) => publishWaiting(s, waiting),
        onDecision: (userId, id, status) => {
          publishDecision(userId, id, status);
          if (status === 'admitted') onAdmitted(userId, id);
        },
        isBlocked: (a, b) => trustStore.isBlocked(a, b),
      });
      const editor = createEditorHub({
        store: supabaseEditorStore(db),
        onLanguage: async (id, language) => {
          await sessions.setLanguage(id, language);
        },
        onServerUpdate: (id, update) => publishEditorUpdate(id, update),
      });
      const chat = createChatService({ messages: supabaseMessageStore(db), sessions, profiles, onMessage: (m) => publishMessage(m) });
      const assistStore = supabaseAssistStore(db);
      const ai = config.gemini.apiKey ? createGemini(config.gemini) : null;
      const recapStore = supabaseRecapStore(db);
      const recap = createRecapService({
        store: recapStore,
        transcript: (id) => assistStore.listTranscript(id),
        sessions,
        editor,
        chat,
        ai,
        onReady: (id) => {
          publishRecap(id);
          searchHooks?.onRecap(id);
        },
      });
      const assist = createAssist({
        store: assistStore,
        sessions,
        editor,
        chat,
        ai,
        recap,
        hintsOn: (id) => hintsOn(id),
        onNotes: (id, items) => publishAiNotes(id, items),
        onPractice: (id) => publishPractice(id),
      });
      const roomTools = createRoomTools({ store: supabaseRoomToolsStore(db), sessions, onChange: (id, what, items) => publishRoomTools(id, what, items) });
      const codeTools = createCodeTools({ store: supabaseCodeToolsStore(db), sessions, onChange: (id, what, items) => publishCodeTools(id, what, items) });
      const interviews = createInterviews({ store: supabaseInterviewStore(db), sessions, editor, chat, onChange: (id) => publishInterview(id) });
      const progress = createProgress({ store: supabaseProgressStore(db), sessions, profiles, appUrl: config.appUrl });
      const exporter = createExporter({ sessions, editor, chat, recap, roomTools, interviews });
      const files = createChatFiles({ chat, files: supabaseFileStore(db) });
      const github = createGithub({ store: supabaseGithubStore(db), sessions, editor, ...config.github, apiUrl: config.apiUrl, appUrl: config.appUrl });
      const email = config.email.brevoKey && config.email.from ? brevoSender({ apiKey: config.email.brevoKey, from: config.email.from, fromName: config.email.fromName }) : null;
      const pushStore = supabasePushStore(db);
      const push = createPush({ store: pushStore, sender: config.push.publicKey && config.push.privateKey ? webPushSender(config.push) : null, publicKey: config.push.publicKey });
      const notifications = createNotifications({ store: supabaseNotificationStore(db), profiles, email, push: push.configured() ? push : null, appUrl: config.appUrl, publish: (u, n, unread) => publishNotification(u, n, unread) });
      const hasMfa = supabaseMfaLookup(db);
      const trust = createTrust({ store: trustStore, profiles, sessions, notifications, mfa: supabaseMfaAdmin(db, hasMfa) });
      // Redesign phase 5: backup codes and recent sign-ins (db/018_security.sql).
      const security = createSecurity({ codes: supabaseBackupCodeStore(db), signIns: supabaseSignInStore(db), mfa: supabaseMfaAdmin(db, hasMfa), hasMfa, notify: (u, n) => notifications.notify(u, n) });
      const platform = createPlatform({
        store: supabasePlatformStore(db),
        profiles,
        sessions,
        sessionStore,
        onEvent: (e) => {
          notifications.onPlatformEvent(e);
          trust.onPlatformEvent(e);
        },
      });
      const homework = createHomework({ store: supabaseHomeworkStore(db), sessions, profiles, isBlocked: (a, b) => trustStore.isBlocked(a, b), onEvent: (e) => notifications.onHomeworkEvent(e) });
      const messageStore = supabaseMessageStore(db);
      const search = createSearch({
        store: supabaseSearchStore(db),
        embedder: config.gemini.apiKey ? geminiEmbedder({ apiKey: config.gemini.apiKey, baseUrl: config.gemini.baseUrl, model: config.gemini.embedModel, timeoutMs: config.gemini.timeoutMs }) : null,
        sessions: sessionStore,
        profiles,
        recap: async (id) => (await recapStore.get(id))?.content ?? null,
        transcript: (id) => assistStore.listTranscript(id),
        messages: (id) => messageStore.list(id, { limit: 3000 }),
      });
      searchHooks = search;
      const reminders = createReminders({ sessions: sessionStore, store: pushStore, notify: (u, n) => notifications.notify(u, n) });
      remindTick = () => reminders.tick();
      onAdmitted = (userId, sessionId) => {
        void (async () => {
          const s = await sessionStore.get(sessionId);
          if (!s) return;
          const mentor = (await profiles.get(s.mentorId))?.fullName || 'Your mentor';
          await notifications.pushOnly(userId, 'admitted', 'You are in', `${mentor} let you into “${s.title}”.`, `/session/${s.id}`);
        })().catch((err: unknown) => console.warn('admitted push failed:', err instanceof Error ? err.message : 'unknown error'));
      };
      // Step 9R: practice interviews with the AI interviewer.
      const practice = createPractice({ store: supabasePracticeStore(db), ai, perDay: config.practicePerDay, sessionProblems: supabaseSessionProblems(db) });
      return { security, stats: createStats({ store: supabaseStatsStore(db), live: () => liveStats().liveSessions }), practice, push, search, auth: { verifyToken: supabaseTokenVerifier(config.supabase.url), profiles, hasMfa }, homework, sessions, editor, chat, recap, roomTools, codeTools, assist, interviews, progress, exporter, files, github, platform, notifications, trust, counters, health: createHealth({ store: supabaseHealthStore(db), counters, live: () => liveStats() }), accounts: supabaseAccountAdmin(db) };
    })()
  : { auth: null, sessions: null, counters };

const app = createApp(config, deps);
const server = createServer(app);
const realtime = attachRealtime(server, config, deps);
publish = realtime.publish;
publishMessage = realtime.publishMessage;
publishRecap = realtime.publishRecap;
publishRoomTools = realtime.publishRoomTools;
publishWaiting = realtime.publishWaiting;
publishDecision = realtime.publishDecision;
publishNotification = realtime.publishNotification;
publishCodeTools = realtime.publishCodeTools;
publishEditorUpdate = realtime.publishEditorUpdate;
publishAiNotes = realtime.publishAiNotes;
publishPractice = realtime.publishPractice;
publishInterview = realtime.publishInterview;
hintsOn = realtime.hintsOn;
liveStats = realtime.liveStats;

// Step 9K: socket latency every 30 s, a saved health sample every minute.
const pinger = deps.health ? setInterval(() => void realtime.pingAll((ms) => deps.health!.addLatency(ms)), 30_000) : null;
const stopHealth = deps.health ? deps.health.start(60_000) : () => {};

// Ends live sessions whose time is up (and drops scheduled ones that were never started),
// even when nobody has the page open. Also warns 5 minutes before the end, and ends a live
// session that nobody has had open for SESSION_IDLE_MINUTES.
const SWEEP_MS = 30_000;
const sweeper = deps.sessions
  ? setInterval(() => {
      deps.sessions!.sweep().catch((err) => console.error('session sweep failed:', err.message));
      deps.sessions!
        .endIdle(realtime.emptySince, config.sessions.idleMinutes)
        .catch((err) => console.error('idle sweep failed:', err.message));
    }, SWEEP_MS)
  : null;

// Step 9P: "your session starts in 10 minutes", checked every minute.
const reminder = remindTick ? setInterval(() => void remindTick!().catch((err) => console.error('reminders failed:', err.message)), 60_000) : null;

server.listen(config.port, () => {
  console.log(`CodeDuet API on http://localhost:${config.port}`);
  if (!deps.auth) console.log('Supabase is not configured yet (SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY).');
});

async function shutdown() {
  if (sweeper) clearInterval(sweeper);
  if (reminder) clearInterval(reminder);
  if (pinger) clearInterval(pinger);
  stopHealth();
  realtime.closePresence();
  realtime.io.close();
  setTimeout(() => process.exit(0), 5000).unref();
  // Write any unsaved code before going away.
  await deps.editor?.close().catch((err) => console.error('editor: final save failed:', err.message));
  server.close(() => process.exit(0));
}
process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());
