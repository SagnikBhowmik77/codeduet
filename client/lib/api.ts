import { createClient } from '@/lib/supabase/client';

// Where the Express API lives, and its health check (lib/api-url.ts: usable without Supabase).
import { API_URL } from './api-url';
export { API_URL, getHealth, type Health } from './api-url';

export type Role = 'mentor' | 'student';

export type Me = {
  id: string;
  email: string;
  role: Role;
  fullName: string;
  bio: string;
  skills: string[];
  avatarUrl: string | null;
  createdAt: string;
  // Joined with a name only (step 9B); can save the account with an email and password.
  isGuest: boolean;
  // Step 9J: the mentor card in discovery.
  headline: string;
  yearsExperience: number | null;
  spokenLanguages: string[];
  timezone: string;
  listed: boolean;
};

export type { Language } from './languages';
import type { Language } from './languages';
export type SessionStatus = 'scheduled' | 'live' | 'ended' | 'cancelled';
export type TemplateId = 'dsa' | 'code_review' | 'mock_interview' | 'debugging';
export type SessionTemplate = {
  id: TemplateId;
  name: string;
  blurb: string;
  title: string;
  minutes: number;
  agenda: string[];
  goals: string[];
  starter: Record<Language, string>;
};

export type Session = {
  id: string;
  title: string;
  language: Language;
  status: SessionStatus;
  scheduledAt: string;
  durationMinutes: number;
  startedAt: string | null;
  endedAt: string | null;
  endsAt: string;
  mentor: { id: string; fullName: string };
  student: { id: string; fullName: string; isGuest: boolean } | null;
  template: TemplateId | null;
  // Mentor only: the invite code and how people get in.
  joinCode?: string;
  waitingRoom?: boolean;
  hasPassword?: boolean;
  myRole: Role;
};

export type InvitePreview = {
  title: string;
  language: Language;
  status: SessionStatus;
  scheduledAt: string;
  durationMinutes: number;
  mentorName: string;
  seatTaken: boolean;
  needsPassword: boolean;
  waitingRoom: boolean;
  request: JoinRequestStatus | null;
  sessionId?: string;
};

export type JoinRequestStatus = 'pending' | 'admitted' | 'denied';
export type WaitingPerson = { userId: string; fullName: string; isGuest: boolean; since: string };
export type JoinResult = { session: Session } | { waiting: JoinRequestStatus };

export const sessionsApi = {
  list: () => api<{ sessions: Session[] }>('/api/sessions').then((r) => r.sessions),
  get: (id: string) => api<{ session: Session }>(`/api/sessions/${encodeURIComponent(id)}`).then((r) => r.session),
  templates: () => api<{ templates: SessionTemplate[] }>('/api/sessions/templates').then((r) => r.templates),
  create: (input: {
    title: string;
    language: Language;
    scheduledAt?: string;
    durationMinutes: number;
    template?: TemplateId;
    waitingRoom?: boolean;
    password?: string;
  }) =>
    api<{ session: Session }>('/api/sessions', { method: 'POST', body: JSON.stringify(input) }).then((r) => r.session),
  start: (id: string) => api<{ session: Session }>(`/api/sessions/${id}/start`, { method: 'POST' }).then((r) => r.session),
  end: (id: string) => api<{ session: Session }>(`/api/sessions/${id}/end`, { method: 'POST' }).then((r) => r.session),
  cancel: (id: string) => api<{ session: Session }>(`/api/sessions/${id}/cancel`, { method: 'POST' }).then((r) => r.session),
  preview: (code: string) =>
    api<{ invite: InvitePreview }>(`/api/sessions/invite/${encodeURIComponent(code)}`).then((r) => r.invite),
  // Joins, or knocks on a session with a waiting room ({ waiting: 'pending' }).
  join: (code: string, password?: string) =>
    api<JoinResult>(`/api/sessions/invite/${encodeURIComponent(code)}/join`, { method: 'POST', body: JSON.stringify(password ? { password } : {}) }),
  leaveWaiting: (code: string) => api<null>(`/api/sessions/invite/${encodeURIComponent(code)}/join`, { method: 'DELETE' }),
  waiting: (id: string) => api<{ waiting: WaitingPerson[] }>(`/api/sessions/${id}/waiting`).then((r) => r.waiting),
  decide: (id: string, userId: string, decision: 'admit' | 'deny') =>
    api<{ session: Session }>(`/api/sessions/${id}/waiting/${encodeURIComponent(userId)}`, { method: 'POST', body: JSON.stringify({ decision }) }).then(
      (r) => r.session,
    ),
  // password: a new one, or null to remove it.
  setAccess: (id: string, input: { waitingRoom?: boolean; password?: string | null }) =>
    api<{ session: Session }>(`/api/sessions/${id}/access`, { method: 'PATCH', body: JSON.stringify(input) }).then((r) => r.session),
};

// A guest turns their account into a normal one (same account, same sessions).
export const accountApi = {
  saveGuest: (email: string, password: string) =>
    api<{ user: Me }>('/api/me/save-account', { method: 'POST', body: JSON.stringify({ email, password }) }).then((r) => r.user),
};

export type Snapshot = {
  id: string;
  sessionId: string;
  label: string;
  // 'final' is saved automatically when the session ends.
  kind: 'manual' | 'final';
  language: Language;
  content: string;
  createdById: string | null;
  createdAt: string;
};

export const snapshotsApi = {
  list: (sessionId: string) =>
    api<{ snapshots: Snapshot[] }>(`/api/sessions/${sessionId}/snapshots`).then((r) => r.snapshots),
  save: (sessionId: string, label: string) =>
    api<{ snapshot: Snapshot }>(`/api/sessions/${sessionId}/snapshots`, { method: 'POST', body: JSON.stringify({ label }) }).then(
      (r) => r.snapshot,
    ),
};

export type ChatMessage = {
  id: string;
  sessionId: string;
  senderId: string | null; // null = system message
  kind: 'text' | 'code' | 'system' | 'file';
  body: string;
  codeLanguage: Language | 'plaintext' | null;
  attachment: ChatAttachment | null; // step 9I: set on 'file' messages
  createdAt: string;
};
export type ChatAttachment = { path: string; name: string; type: string; size: number };
export const MAX_CHAT_FILE = 5 * 1024 * 1024;

export const chatApi = {
  // Oldest first. Pass the createdAt of the oldest message you have to page further back.
  history: (sessionId: string, before?: string) =>
    api<{ messages: ChatMessage[] }>(
      `/api/sessions/${sessionId}/messages${before ? `?before=${encodeURIComponent(before)}` : ''}`,
    ).then((r) => r.messages),
  // Shares a file in the chat (the server checks what it really is; up to 5 MB).
  upload: (sessionId: string, file: File, caption: string) =>
    api<{ message: ChatMessage }>(`/api/sessions/${sessionId}/files`, {
      method: 'POST',
      body: file,
      headers: {
        'content-type': 'application/octet-stream',
        'x-file-name': encodeURIComponent(file.name || 'file'),
        ...(caption.trim() ? { 'x-caption': encodeURIComponent(caption.trim()) } : {}),
      },
    }).then((r) => r.message),
  // A link to a shared file that works for 10 minutes.
  fileLink: (sessionId: string, messageId: string) => api<{ url: string; expiresIn: number }>(`/api/sessions/${sessionId}/files/${messageId}`),
};

// ── GitHub (step 9I) ──
export type GithubStatus = { available: boolean; linked: boolean; login: string | null };
export type GithubImport = { source: string; files: { name: string; content: string }[]; skipped: number };
export type SessionGist = { sessionId: string; userId: string; gistId: string; url: string; public: boolean };
export const githubApi = {
  status: () => api<{ github: GithubStatus }>('/api/github').then((r) => r.github),
  // Where to send the browser to link GitHub; it comes back to `back` with ?github=linked.
  connect: (back: string) => api<{ url: string }>('/api/github/connect', { method: 'POST', body: JSON.stringify({ back }) }).then((r) => r.url),
  unlink: () => api<null>('/api/github', { method: 'DELETE' }),
  importFrom: (url: string) => api<{ import: GithubImport }>('/api/github/import', { method: 'POST', body: JSON.stringify({ url }) }).then((r) => r.import),
  gist: (sessionId: string) => api<{ gist: SessionGist | null }>(`/api/sessions/${sessionId}/gist`).then((r) => r.gist),
  pushGist: (sessionId: string, isPublic: boolean) =>
    api<{ gist: SessionGist; created: boolean }>(`/api/sessions/${sessionId}/gist`, { method: 'POST', body: JSON.stringify({ public: isPublic }) }),
};

// ── Replay (step 8) ──
// The code over time, each frame a change from the one before: keep the first p and last s
// characters of the previous text and put t between them (see lib/replay.ts).
export type FrameDelta = { at: string; language?: Language; p: number; s: number; t: string };
export type Replay = { startedAt: string | null; endedAt: string | null; frames: FrameDelta[]; messages: ChatMessage[]; bookmarks: Bookmark[] };

// ── Live room toolkit (step 9A) ──
export type Control = 'both' | 'mentor' | 'student';
export type SignalKind = 'hand' | 'stuck';
export type RoomTimer = { label: string; minutes: number; startedAt: string; endsAt: string; by: string };
export type LiveState = {
  control: Control;
  signals: Record<string, { kind: SignalKind; at: string }>;
  timer: RoomTimer | null;
  pomodoro: boolean;
  // May the student ask the AI for hints (step 9E)? Older servers do not send it.
  hints?: boolean;
};
export const REACTIONS = ['👍', '❓', '🤯', '🎉', '👀', '🙏'] as const;
export type Reaction = (typeof REACTIONS)[number];

export type AgendaItem = { id: string; sessionId: string; kind: 'agenda' | 'goal'; text: string; done: boolean; position: number; createdById: string | null; createdAt: string; updatedAt: string };
export type Bookmark = { id: string; sessionId: string; createdById: string | null; at: string; note: string; createdAt: string };

type Items<T> = { items: T[] };
const json = (body: unknown) => ({ body: JSON.stringify(body) });
export const agendaApi = {
  list: (sessionId: string) => api<Items<AgendaItem>>(`/api/sessions/${sessionId}/agenda`).then((r) => r.items),
  add: (sessionId: string, text: string) => api<Items<AgendaItem>>(`/api/sessions/${sessionId}/agenda`, { method: 'POST', ...json({ text }) }).then((r) => r.items),
  update: (sessionId: string, itemId: string, patch: { text?: string; done?: boolean }) =>
    api<Items<AgendaItem>>(`/api/sessions/${sessionId}/agenda/${itemId}`, { method: 'PATCH', ...json(patch) }).then((r) => r.items),
  remove: (sessionId: string, itemId: string) => api<Items<AgendaItem>>(`/api/sessions/${sessionId}/agenda/${itemId}`, { method: 'DELETE' }).then((r) => r.items),
};
// Goals (step 9B): the same shape as agenda items; set before the session, ticked at the end.
export const goalsApi = {
  list: (sessionId: string) => api<Items<AgendaItem>>(`/api/sessions/${sessionId}/goals`).then((r) => r.items),
  add: (sessionId: string, text: string) => api<Items<AgendaItem>>(`/api/sessions/${sessionId}/goals`, { method: 'POST', ...json({ text }) }).then((r) => r.items),
  update: (sessionId: string, itemId: string, patch: { text?: string; done?: boolean }) =>
    api<Items<AgendaItem>>(`/api/sessions/${sessionId}/goals/${itemId}`, { method: 'PATCH', ...json(patch) }).then((r) => r.items),
  remove: (sessionId: string, itemId: string) => api<Items<AgendaItem>>(`/api/sessions/${sessionId}/goals/${itemId}`, { method: 'DELETE' }).then((r) => r.items),
};
export const bookmarksApi = {
  list: (sessionId: string) => api<Items<Bookmark>>(`/api/sessions/${sessionId}/bookmarks`).then((r) => r.items),
  add: (sessionId: string, note: string) => api<Items<Bookmark>>(`/api/sessions/${sessionId}/bookmarks`, { method: 'POST', ...json({ note }) }).then((r) => r.items),
  remove: (sessionId: string, bookmarkId: string) =>
    api<Items<Bookmark>>(`/api/sessions/${sessionId}/bookmarks/${bookmarkId}`, { method: 'DELETE' }).then((r) => r.items),
};

// Code tools (step 9C): test cases, review comments, versions of the code.
export type TestCase = { id: string; sessionId: string; name: string; input: string; expected: string; position: number; createdById: string | null; createdAt: string; updatedAt: string };
export type TestStatus = 'pass' | 'fail' | 'error' | 'timeout';
export type TestResult = { id: string; status: TestStatus; output: string; durationMs: number };
export type TestRun = { sessionId: string; results: TestResult[]; by: string; at: string };
export type CodeComment = {
  id: string;
  sessionId: string;
  parentId: string | null;
  authorId: string | null;
  // The file the thread is on (step 9D; 'main' is the first file).
  fileId: string;
  anchor: string | null;
  line: number | null;
  quote: string;
  body: string;
  resolved: boolean;
  createdAt: string;
  updatedAt: string;
};
export type FrameInfo = { id: string; at: string; language: Language };
export type SnapshotInfo = { id: string; at: string; label: string; kind: 'manual' | 'final'; language: Language };
export type VersionKind = 'frame' | 'snapshot';
export type CodeVersion = { kind: VersionKind; id: string; at: string; label: string; language: Language; content: string };

type TestFields = { name?: string; input?: string; expected?: string };
export const testsApi = {
  list: (sessionId: string) => api<Items<TestCase>>(`/api/sessions/${sessionId}/tests`).then((r) => r.items),
  add: (sessionId: string, t: TestFields) => api<Items<TestCase>>(`/api/sessions/${sessionId}/tests`, { method: 'POST', ...json(t) }).then((r) => r.items),
  update: (sessionId: string, testId: string, patch: TestFields) =>
    api<Items<TestCase>>(`/api/sessions/${sessionId}/tests/${testId}`, { method: 'PATCH', ...json(patch) }).then((r) => r.items),
  remove: (sessionId: string, testId: string) => api<Items<TestCase>>(`/api/sessions/${sessionId}/tests/${testId}`, { method: 'DELETE' }).then((r) => r.items),
};
export const commentsApi = {
  list: (sessionId: string) => api<Items<CodeComment>>(`/api/sessions/${sessionId}/comments`).then((r) => r.items),
  start: (sessionId: string, thread: { fileId: string; anchor: string | null; line: number; quote: string; body: string }) =>
    api<Items<CodeComment>>(`/api/sessions/${sessionId}/comments`, { method: 'POST', ...json(thread) }).then((r) => r.items),
  reply: (sessionId: string, parentId: string, body: string) =>
    api<Items<CodeComment>>(`/api/sessions/${sessionId}/comments`, { method: 'POST', ...json({ parentId, body }) }).then((r) => r.items),
  resolve: (sessionId: string, commentId: string, resolved: boolean) =>
    api<Items<CodeComment>>(`/api/sessions/${sessionId}/comments/${commentId}`, { method: 'PATCH', ...json({ resolved }) }).then((r) => r.items),
  remove: (sessionId: string, commentId: string) => api<Items<CodeComment>>(`/api/sessions/${sessionId}/comments/${commentId}`, { method: 'DELETE' }).then((r) => r.items),
};
export const versionsApi = {
  list: (sessionId: string) => api<{ frames: FrameInfo[]; snapshots: SnapshotInfo[] }>(`/api/sessions/${sessionId}/versions`),
  get: (sessionId: string, kind: VersionKind, id: string) => api<{ version: CodeVersion }>(`/api/sessions/${sessionId}/versions/${kind}/${id}`).then((r) => r.version),
  restore: (sessionId: string, kind: VersionKind, id: string) => api<{ changed: boolean }>(`/api/sessions/${sessionId}/restore`, { method: 'POST', ...json({ kind, id }) }),
};

export const replayApi = {
  get: (sessionId: string) => api<{ replay: Replay }>(`/api/sessions/${sessionId}/replay`).then((r) => r.replay),
};

// ── AI recap (step 8) ──
export type RecapContent = {
  summary: string;
  topics: string[];
  accomplished: string[];
  struggles: string[];
  nextSteps: string[];
  codeFeedback: string[];
};
export type Recap = {
  sessionId: string;
  content: RecapContent;
  model: string;
  generatedById: string | null;
  generations: number;
  createdAt: string;
  updatedAt: string;
};
export type RecapState = {
  recap: Recap | null;
  aiConfigured: boolean;
  writing: boolean;
  canGenerate: boolean;
  canRegenerate: boolean;
  generationsLeft: number;
};

export const recapApi = {
  get: (sessionId: string) => api<RecapState>(`/api/sessions/${sessionId}/recap`),
  generate: (sessionId: string, regenerate = false) =>
    api<RecapState>(`/api/sessions/${sessionId}/recap`, { method: 'POST', body: JSON.stringify({ regenerate }) }),
};

// ── AI help in the room, practice problems and the captions transcript (step 9E) ──
export type AiNoteKind = 'hint' | 'explain' | 'complexity';
export type HintAnswer = { hint: string; level: number; question: string };
export type ExplainAnswer = { summary: string; steps: string[]; watchOut: string[] };
export type ComplexityAnswer = { time: string; space: string; reasoning: string[]; bottleneck: string; better: string };
export type AiNote = {
  id: string;
  sessionId: string;
  requestedById: string | null;
  kind: AiNoteKind;
  fileName: string;
  question: string;
  code: string;
  answer: HintAnswer | ExplainAnswer | ComplexityAnswer;
  model: string;
  createdAt: string;
};
export type AiState = { items: AiNote[]; aiConfigured: boolean; hints: boolean; canHint: boolean; used: number; limit: number };
export type PracticeProblem = {
  title: string;
  difficulty: 'easy' | 'medium' | 'hard';
  topic: string;
  statement: string;
  examples: { input: string; output: string }[];
  hint: string;
};
export type Practice = { sessionId: string; problems: PracticeProblem[]; model: string; generatedById: string | null; generations: number; createdAt: string; updatedAt: string };
export type PracticeState = {
  practice: Practice | null;
  aiConfigured: boolean;
  writing: boolean;
  canGenerate: boolean;
  canRegenerate: boolean;
  generationsLeft: number;
};
export type TranscriptLine = { id: string; sessionId: string; speakerId: string | null; text: string; at: string };

const post = (body: unknown) => ({ method: 'POST', body: JSON.stringify(body) });
export const aiApi = {
  get: (sessionId: string) => api<AiState>(`/api/sessions/${sessionId}/ai`),
  hint: (sessionId: string, level: number, question = '') => api<AiState>(`/api/sessions/${sessionId}/ai/hint`, post({ level, question })),
  explain: (sessionId: string, code: string, fileName: string, question = '') =>
    api<AiState>(`/api/sessions/${sessionId}/ai/explain`, post({ code, fileName, question })),
  // No code: the whole session code.
  complexity: (sessionId: string, code = '', fileName = '') => api<AiState>(`/api/sessions/${sessionId}/ai/complexity`, post({ code, fileName })),
};
export const practiceApi = {
  get: (sessionId: string) => api<PracticeState>(`/api/sessions/${sessionId}/practice`),
  generate: (sessionId: string, regenerate = false) => api<PracticeState>(`/api/sessions/${sessionId}/practice`, post({ regenerate })),
};
export const transcriptApi = {
  get: (sessionId: string) => api<{ items: TranscriptLine[] }>(`/api/sessions/${sessionId}/transcript`),
};

// ── Mock interviews (step 9G) ──
export type Difficulty = 'easy' | 'medium' | 'hard';
export const CRITERIA = [
  { id: 'problem_solving', label: 'Problem solving' },
  { id: 'communication', label: 'Communication' },
  { id: 'code_quality', label: 'Code quality' },
  { id: 'edge_cases', label: 'Edge cases' },
] as const;
export type Criterion = (typeof CRITERIA)[number]['id'];
export const RECOMMENDATIONS = [
  { id: 'strong_yes', label: 'Strong yes' },
  { id: 'yes', label: 'Yes' },
  { id: 'lean_yes', label: 'Leaning yes' },
  { id: 'lean_no', label: 'Leaning no' },
  { id: 'no', label: 'No' },
] as const;
export type Recommendation = (typeof RECOMMENDATIONS)[number]['id'];
export type Scores = Partial<Record<Criterion, { score: number; note: string }>>;
export type Question = {
  id: string;
  ownerId: string;
  title: string;
  prompt: string;
  difficulty: Difficulty;
  topics: string[];
  starterJavascript: string;
  starterPython: string;
  interviewerNotes: string;
  createdAt: string;
  updatedAt: string;
};
export type QuestionInput = Omit<Question, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>;
// The student's copy has an empty title and prompt (and no difficulty) until it is revealed, never
// the interviewer notes, and no scores until the session has ended.
export type Interview = {
  sessionId: string;
  questionId: string | null;
  title: string;
  prompt: string;
  difficulty: Difficulty | null;
  topics: string[];
  interviewerNotes: string;
  minutes: number;
  revealedAt: string | null;
  finishedAt: string | null;
  scores: Scores | null;
  recommendation: Recommendation | null;
  feedback: string;
  scoredById: string | null;
  scoredAt: string | null;
  createdAt: string;
  updatedAt: string;
};
export type InterviewState = { interview: Interview | null; canEdit: boolean; canScore: boolean; reportReady: boolean };
export type ScoreInput = { scores: Scores; recommendation: Recommendation | null; feedback: string };

const send = (method: string, body?: unknown) => ({ method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
export const questionsApi = {
  list: () => api<{ items: Question[] }>('/api/questions').then((r) => r.items),
  add: (q: QuestionInput) => api<{ question: Question }>('/api/questions', send('POST', q)).then((r) => r.question),
  update: (id: string, q: Partial<QuestionInput>) => api<{ question: Question }>(`/api/questions/${id}`, send('PATCH', q)).then((r) => r.question),
  remove: (id: string) => api<null>(`/api/questions/${id}`, send('DELETE')),
};
export const interviewApi = {
  get: (sessionId: string) => api<InterviewState>(`/api/sessions/${sessionId}/interview`),
  // From the bank, or written for this session only.
  choose: (sessionId: string, input: { questionId: string; minutes: number } | { title: string; prompt: string; difficulty: Difficulty; topics: string[]; interviewerNotes: string; minutes: number }) =>
    api<InterviewState>(`/api/sessions/${sessionId}/interview`, send('PUT', input)),
  clear: (sessionId: string) => api<InterviewState>(`/api/sessions/${sessionId}/interview`, send('DELETE')),
  reveal: (sessionId: string) => api<InterviewState>(`/api/sessions/${sessionId}/interview/reveal`, send('POST')),
  finish: (sessionId: string) => api<InterviewState>(`/api/sessions/${sessionId}/interview/finish`, send('POST')),
  score: (sessionId: string, input: ScoreInput) => api<InterviewState>(`/api/sessions/${sessionId}/interview/score`, send('PUT', input)),
};

export function inviteUrl(joinCode: string) {
  return `${window.location.origin}/s/${joinCode}`;
}

export class ApiError extends Error {
  status: number;
  code: string;
  details?: Record<string, string[]>;

  constructor(status: number, code: string, message: string, details?: Record<string, string[]>) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

// Calls the API as the signed-in person (the Supabase access token goes in the header).
export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const { data } = await createClient().auth.getSession();
  const token = data.session?.access_token;
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, {
      ...init,
      cache: 'no-store',
      headers: {
        ...(init.body ? { 'content-type': 'application/json' } : {}),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...init.headers,
      },
    });
  } catch {
    throw new ApiError(0, 'offline', 'Cannot reach the CodeDuet server. Is it running?');
  }
  const body = res.status === 204 ? null : await res.json().catch(() => null);
  if (!res.ok) {
    const e = body?.error;
    // Step 9Q: signed in with the password only, and this account has an authenticator app.
    if (res.status === 403 && e?.code === 'mfa_required' && typeof window !== 'undefined' && window.location.pathname !== '/mfa') {
      window.location.assign(`/mfa?next=${encodeURIComponent(window.location.pathname + window.location.search)}`);
    }
    throw new ApiError(res.status, e?.code ?? 'error', e?.message ?? `Request failed (${res.status})`, e?.details);
  }
  return body as T;
}

// ── Learning and progress (step 9H) ──
// The browser's time zone as minutes to add to UTC (India is +330), so days and weeks are local.
export const localTz = () => -new Date().getTimezoneOffset();

export type Badge = { id: string; name: string; description: string; earnedAt: string; sessionId: string | null };
export type BadgeDef = { id: string; name: string; description: string; role: Role | 'any' };
export type SkillPoint = { id: string; level: number; note: string; at: string; sessionId: string | null; mentorId: string; mentorName: string };
export type Progress = {
  person: { id: string; fullName: string; role: Role };
  totals: { sessions: number; minutes: number; firstAt: string | null; lastAt: string | null; people: number };
  heatmap: { date: string; sessions: number; minutes: number }[];
  streak: { current: number; longest: number };
  topics: { topic: string; sessions: number; lastAt: string; sources: string[] }[];
  skills: { skill: string; level: number; firstLevel: number; ratedAt: string; history: SkillPoint[] }[];
  selfSkills: string[];
  badges: Badge[];
  recent: { id: string; at: string; minutes: number; title: string; otherId: string | null; otherName: string | null }[];
  newBadges: string[];
  canRate: boolean;
};
export type StudentSummary = { id: string; fullName: string; isGuest: boolean; sessions: number; lastAt: string | null; upcoming: number };
export const progressApi = {
  me: () => api<{ progress: Progress }>(`/api/progress/me?tz=${localTz()}`).then((r) => r.progress),
  badges: () => api<{ badges: BadgeDef[] }>('/api/progress/badges').then((r) => r.badges),
  students: () => api<{ students: StudentSummary[] }>('/api/progress/students').then((r) => r.students),
  student: (id: string) => api<{ progress: Progress }>(`/api/progress/students/${encodeURIComponent(id)}?tz=${localTz()}`).then((r) => r.progress),
  rate: (studentId: string, input: { skill: string; level: number; note: string; sessionId?: string | null }) =>
    api<{ rating: unknown }>(`/api/progress/students/${encodeURIComponent(studentId)}/skills`, send('POST', input)),
};

export type Snippet = {
  id: string;
  ownerId: string;
  title: string;
  description: string;
  language: string;
  code: string;
  tags: string[];
  sourceSessionId: string | null;
  createdAt: string;
  updatedAt: string;
};
export type SnippetInput = { title: string; description: string; language: string; code: string; tags: string[]; sourceSessionId?: string | null };
export const snippetsApi = {
  list: (f: { q?: string; tag?: string; language?: string } = {}) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(f)) if (v) p.set(k, v);
    return api<{ items: Snippet[] }>(`/api/snippets${p.size ? `?${p}` : ''}`).then((r) => r.items);
  },
  add: (s: SnippetInput) => api<{ snippet: Snippet }>('/api/snippets', send('POST', s)).then((r) => r.snippet),
  update: (id: string, s: Partial<SnippetInput>) => api<{ snippet: Snippet }>(`/api/snippets/${id}`, send('PATCH', s)).then((r) => r.snippet),
  remove: (id: string) => api<null>(`/api/snippets/${id}`, send('DELETE')),
};

export const RESOURCE_KINDS = [
  { id: 'article', label: 'Article' },
  { id: 'video', label: 'Video' },
  { id: 'course', label: 'Course' },
  { id: 'problem', label: 'Problem' },
  { id: 'docs', label: 'Docs' },
  { id: 'other', label: 'Other' },
] as const;
export type ResourceKind = (typeof RESOURCE_KINDS)[number]['id'];
export type Resource = {
  id: string;
  mentorId: string;
  studentId: string;
  title: string;
  url: string;
  kind: ResourceKind;
  note: string;
  done: boolean;
  doneAt: string | null;
  position: number;
  createdAt: string;
  updatedAt: string;
};
export type ResourceBoard = { items: Resource[]; mentors: { id: string; fullName: string }[] };
export const resourcesApi = {
  // A mentor passes the student; a student gets every board pinned for them.
  list: (studentId?: string) => api<ResourceBoard>(`/api/resources${studentId ? `?studentId=${encodeURIComponent(studentId)}` : ''}`),
  add: (r: { studentId: string; title: string; url: string; kind: ResourceKind; note: string }) => api<{ resource: Resource }>('/api/resources', send('POST', r)).then((x) => x.resource),
  update: (id: string, r: Partial<Pick<Resource, 'title' | 'url' | 'kind' | 'note' | 'done' | 'position'>>) =>
    api<{ resource: Resource }>(`/api/resources/${id}`, send('PATCH', r)).then((x) => x.resource),
  remove: (id: string) => api<null>(`/api/resources/${id}`, send('DELETE')),
};

// ── Homework (step 9M) ──
export type HomeworkStatus = 'assigned' | 'submitted' | 'changes_requested' | 'done';
export type HomeworkTest = { id: string; name: string; input: string; expected: string; hidden: boolean; position: number };
export type HomeworkTestDraft = { name: string; input: string; expected: string; hidden: boolean };
export type GradeStatus = 'pass' | 'fail' | 'error' | 'timeout';
export type HomeworkComment = { id: string; submissionId: string; parentId: string | null; authorId: string | null; authorName: string; line: number | null; body: string; resolved: boolean; createdAt: string };
export type HomeworkSubmission = {
  id: string;
  code: string;
  results: { testId: string; status: GradeStatus; output: string }[];
  passed: number;
  total: number;
  verifiedAt: string | null;
  verifiedPassed: number | null;
  submittedAt: string;
  comments: HomeworkComment[];
};
export type Homework = {
  id: string;
  mentorId: string;
  mentorName: string;
  studentId: string;
  studentName: string;
  sessionId: string | null;
  title: string;
  problem: string;
  language: Language;
  starterCode: string;
  dueAt: string | null;
  status: HomeworkStatus;
  draftCode: string | null;
  draftAt: string | null;
  createdAt: string;
  updatedAt: string;
  role: 'mentor' | 'student';
  // The mentor gets every test; the student only the examples, and how many are hidden.
  tests: HomeworkTest[];
  hiddenCount: number;
  submissions: HomeworkSubmission[]; // newest first
};
export type HomeworkSummary = Pick<Homework, 'id' | 'title' | 'language' | 'status' | 'dueAt' | 'createdAt' | 'updatedAt' | 'mentorId' | 'mentorName' | 'studentId' | 'studentName'> & {
  latest: { passed: number; total: number; submittedAt: string } | null;
  // How many hand-ins; and, for the student only, whether a draft is saved (null for the mentor).
  attempts: number;
  started: boolean | null;
};
export type RunOutput = { testId: string; status: 'ok' | 'error' | 'timeout'; output: string };
export type NewHomework = { studentId: string; sessionId?: string | null; title: string; problem: string; language: Language; starterCode: string; dueAt: string | null; tests: HomeworkTestDraft[] };

const hw = (id: string) => `/api/homework/${encodeURIComponent(id)}`;
export const homeworkApi = {
  list: (studentId?: string) => api<{ homework: HomeworkSummary[] }>(`/api/homework${studentId ? `?studentId=${encodeURIComponent(studentId)}` : ''}`).then((r) => r.homework),
  get: (id: string) => api<{ homework: Homework }>(hw(id)).then((r) => r.homework),
  add: (h: NewHomework) => api<{ homework: Homework }>('/api/homework', send('POST', h)).then((r) => r.homework),
  update: (id: string, p: Partial<Pick<NewHomework, 'title' | 'problem' | 'starterCode' | 'dueAt' | 'tests'>> & { status?: 'changes_requested' | 'done' }) =>
    api<{ homework: Homework }>(hw(id), send('PATCH', p)).then((r) => r.homework),
  remove: (id: string) => api<null>(hw(id), send('DELETE')),
  saveDraft: (id: string, code: string) => api<{ draftAt: string }>(`${hw(id)}/draft`, send('PUT', { code })),
  inputs: (id: string) => api<{ inputs: { id: string; input: string }[] }>(`${hw(id)}/inputs`).then((r) => r.inputs),
  submit: (id: string, code: string, outputs: RunOutput[]) => api<{ homework: Homework }>(`${hw(id)}/submissions`, send('POST', { code, outputs })).then((r) => r.homework),
  verify: (id: string, submissionId: string, outputs: RunOutput[]) =>
    api<{ homework: Homework; verified: { passed: number; total: number } }>(`${hw(id)}/submissions/${submissionId}/verify`, send('POST', { outputs })),
  comment: (id: string, submissionId: string, c: { line: number; body: string } | { parentId: string; body: string }) =>
    api<{ homework: Homework }>(`${hw(id)}/submissions/${submissionId}/comments`, send('POST', c)).then((r) => r.homework),
  resolve: (id: string, commentId: string, resolved: boolean) => api<{ homework: Homework }>(`${hw(id)}/comments/${commentId}`, send('PATCH', { resolved })).then((r) => r.homework),
};

export const calendarApi = {
  feed: () => api<{ token: string | null }>('/api/calendar/feed').then((r) => r.token),
  newFeed: () => api<{ token: string }>('/api/calendar/feed', send('POST')).then((r) => r.token),
  removeFeed: () => api<{ token: null }>('/api/calendar/feed', send('DELETE')),
  feedUrl: (token: string) => `${API_URL}/api/calendar/feeds/${token}.ics`,
  session: (id: string) => api<{ ics: string; filename: string }>(`/api/sessions/${encodeURIComponent(id)}/calendar`),
};
// ── AiInterview interviews with the AI interviewer (step 9R) ──
export type AiInterviewLanguage = 'javascript' | 'python';
export type AiInterview = {
  id: string;
  language: AiInterviewLanguage;
  difficulty: Difficulty;
  topic: string;
  title: string;
  prompt: string;
  starter: string;
  minutes: number;
  hintsUsed: number;
  hints: string[];
  code: string;
  explanation: string;
  runOutput: string;
  createdAt: string;
  submittedAt: string | null;
  scores: Scores | null;
  recommendation: Recommendation | null;
  feedback: string | null;
  notes: string | null; // what a strong answer looks like: shown once it is scored
};
export type AiInterviewSummary = Pick<AiInterview, 'id' | 'title' | 'language' | 'difficulty' | 'topic' | 'createdAt' | 'submittedAt' | 'recommendation'> & { average: number | null };
// resetsAt: when today's count starts again (UTC midnight); aiReady: false when the server has no AI.
export type AiInterviewList = { left: number; perDay: number; resetsAt: string; aiReady: boolean; topics: string[]; practices: AiInterviewSummary[] };
export type LibraryProblem = {
  id: string;
  title: string;
  difficulty: Difficulty;
  topic: string;
  statement: string;
  examples: { input: string; output: string }[];
  hint: string;
  from: { sessionId: string; sessionTitle: string; at: string } | null;
};
export const aiInterviewApi = {
  list: () => api<AiInterviewList>('/api/practice-interviews'),
  // Redesign phase 5: problems with tests, for when the AI interviewer is not available.
  library: () => api<{ problems: LibraryProblem[] }>('/api/practice-interviews/library'),
  start: (b: { language: AiInterviewLanguage; difficulty: Difficulty; topic: string }) => api<{ practice: AiInterview }>('/api/practice-interviews', { method: 'POST', body: JSON.stringify(b) }).then((r) => r.practice),
  get: (id: string) => api<{ practice: AiInterview }>(`/api/practice-interviews/${id}`).then((r) => r.practice),
  hint: (id: string) => api<{ practice: AiInterview }>(`/api/practice-interviews/${id}/hint`, { method: 'POST' }).then((r) => r.practice),
  saveDraft: (id: string, b: { code: string; explanation: string }) => api<{ savedAt: string }>(`/api/practice-interviews/${id}/draft`, { method: 'PUT', body: JSON.stringify(b) }),
  submit: (id: string, b: { code: string; explanation: string; runOutput: string }) => api<{ practice: AiInterview }>(`/api/practice-interviews/${id}/submit`, { method: 'POST', body: JSON.stringify(b) }).then((r) => r.practice),
};

// ── Search past sessions (step 9O) ──
export type SearchResult = { sessionId: string; title: string; endedAt: string | null; withName: string; kind: 'recap' | 'transcript' | 'chat'; atMs: number; snippet: string; score: number };
export const searchApi = {
  // pending: how many of your older sessions are still to be added (a few are added per search).
  query: (q: string) => api<{ results: SearchResult[]; pending: number }>(`/api/search?q=${encodeURIComponent(q)}`),
};

export const exportApi = {
  markdown: (id: string) => api<{ markdown: string; filename: string; title: string }>(`/api/sessions/${encodeURIComponent(id)}/export?tz=${localTz()}`),
};

// Saves text as a file the browser downloads.
export function downloadText(filename: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ── Mentors, booking and ratings (step 9J) ──
export type AvailabilityWindow = { weekday: number; startMinute: number; endMinute: number }; // weekday 0 = Monday
export type MentorCard = {
  id: string;
  fullName: string;
  avatarUrl: string | null;
  headline: string;
  bio: string;
  skills: string[];
  spokenLanguages: string[];
  yearsExperience: number | null;
  timezone: string;
  ratingAvg: number | null;
  ratingCount: number;
  sessions: number;
  availableDays: number[];
};
export type MentorProfile = MentorCard & { listed: boolean; availability: AvailabilityWindow[]; reviews: { stars: number; comment: string; at: string; by: string }[] };
export type BookingStatus = 'pending' | 'accepted' | 'declined' | 'cancelled';
export type Booking = {
  id: string;
  mentorId: string;
  studentId: string;
  mentor: { id: string; fullName: string };
  student: { id: string; fullName: string };
  startsAt: string;
  durationMinutes: number;
  topic: string;
  note: string;
  status: BookingStatus;
  expired: boolean;
  sessionId: string | null;
  declineReason: string | null;
  cancelledBy: string | null;
  createdAt: string;
};
export type Leader = { rank: number; id: string; fullName: string; avatarUrl: string | null; headline: string; ratingAvg: number | null; ratingCount: number; score: number; sessions: number; sessions30: number };
export type SessionRating = { sessionId: string; mentorId: string; studentId: string; stars: number; comment: string; createdAt: string; updatedAt: string };
export const DURATIONS = [30, 45, 60, 90, 120] as const;

export const platformApi = {
  discover: (q: { q?: string; skill?: string; language?: string; minRating?: number; day?: number }) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== '') p.set(k, String(v));
    return api<{ mentors: MentorCard[]; facets: { skills: string[]; languages: string[] } }>(`/api/mentors?${p}`);
  },
  mentor: (id: string) => api<{ mentor: MentorProfile }>(`/api/mentors/${id}`).then((r) => r.mentor),
  slots: (id: string, duration: number) => api<{ timezone: string; durationMinutes: number; starts: string[] }>(`/api/mentors/${id}/slots?duration=${duration}`),
  leaderboard: (by: 'rating' | 'sessions') => api<{ leaders: Leader[] }>(`/api/mentors/leaderboard?by=${by}`).then((r) => r.leaders),
  myAvailability: () => api<{ timezone: string; windows: AvailabilityWindow[] }>('/api/mentors/me/availability'),
  setAvailability: (windows: AvailabilityWindow[]) =>
    api<{ timezone: string; windows: AvailabilityWindow[] }>('/api/mentors/me/availability', { method: 'PUT', body: JSON.stringify({ windows }) }),
  bookings: () => api<{ incoming: Booking[]; outgoing: Booking[] }>('/api/bookings'),
  book: (input: { mentorId: string; startsAt: string; durationMinutes: number; topic: string; note: string }) =>
    api<{ booking: Booking }>('/api/bookings', { method: 'POST', body: JSON.stringify(input) }).then((r) => r.booking),
  accept: (id: string, language: Language) => api<{ booking: Booking }>(`/api/bookings/${id}/accept`, { method: 'POST', body: JSON.stringify({ language }) }).then((r) => r.booking),
  decline: (id: string, reason: string) => api<{ booking: Booking }>(`/api/bookings/${id}/decline`, { method: 'POST', body: JSON.stringify({ reason }) }).then((r) => r.booking),
  cancel: (id: string) => api<{ booking: Booking }>(`/api/bookings/${id}/cancel`, { method: 'POST' }).then((r) => r.booking),
  rating: (sessionId: string) => api<{ canRate: boolean; rating: SessionRating | null }>(`/api/sessions/${sessionId}/rating`),
  rate: (sessionId: string, stars: number, comment: string) =>
    api<{ rating: SessionRating }>(`/api/sessions/${sessionId}/rating`, { method: 'PUT', body: JSON.stringify({ stars, comment }) }).then((r) => r.rating),
  saveProfile: (patch: Partial<Pick<Me, 'headline' | 'yearsExperience' | 'spokenLanguages' | 'timezone' | 'listed' | 'skills' | 'bio'>>) =>
    api<{ user: Me }>('/api/me', { method: 'PATCH', body: JSON.stringify(patch) }).then((r) => r.user),
};

// ── Notifications (step 9J) ──
export const NOTIFICATION_KINDS = [
  { id: 'booking_requested', label: 'New booking requests (mentors)' },
  { id: 'booking_answered', label: 'Your requests accepted or declined' },
  { id: 'booking_cancelled', label: 'Bookings cancelled by the other person' },
  { id: 'rating_received', label: 'New ratings (mentors)' },
  { id: 'report_update', label: 'Updates on reports you made' },
  { id: 'account', label: 'Account notices' },
  { id: 'homework', label: 'Homework set, handed in and answered' },
  { id: 'session_soon', label: 'Reminders 10 minutes before a session' },
  { id: 'admitted', label: 'Your mentor let you in (push only)' },
] as const;
// Redesign phase 5: the Security page (server/src/security.ts). null: this server cannot tell.
export type SignIn = { signedInAt: string; lastActiveAt: string; userAgent: string | null; twoStep: boolean };
export type SecurityStatus = { backupCodesLeft: number | null; signIns: SignIn[] | null };
export const securityApi = {
  status: () => api<SecurityStatus>('/api/security/status'),
  newCodes: () => api<{ codes: string[] }>('/api/security/backup-codes', { method: 'POST' }),
  clearCodes: () => api<{ ok: true }>('/api/security/backup-codes', { method: 'DELETE' }),
  recover: (code: string) => api<{ ok: true }>('/api/security/recover', { method: 'POST', body: JSON.stringify({ code }) }),
};
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number]['id'];
export type AppNotification = { id: string; kind: NotificationKind; title: string; body: string; link: string | null; readAt: string | null; emailedAt: string | null; createdAt: string };
export type NotificationPrefs = { email: boolean; push: boolean; mutedKinds: NotificationKind[]; emailAvailable: boolean; pushAvailable: boolean };
export type PushSubscriptionBody = { endpoint: string; keys: { p256dh: string; auth: string } };
export const notificationsApi = {
  list: () => api<{ notifications: AppNotification[]; unread: number }>('/api/notifications'),
  read: (ids?: string[]) => api<{ unread: number }>('/api/notifications/read', { method: 'POST', body: JSON.stringify(ids ? { ids } : {}) }),
  prefs: () => api<NotificationPrefs>('/api/notifications/prefs'),
  setPrefs: (p: { email: boolean; push?: boolean; mutedKinds: NotificationKind[] }) => api<NotificationPrefs>('/api/notifications/prefs', { method: 'PUT', body: JSON.stringify(p) }),
  // Step 9P: Web Push on this device.
  pushKey: () => api<{ publicKey: string | null }>('/api/notifications/push/key'),
  subscribe: (s: PushSubscriptionBody) => api<{ ok: true }>('/api/notifications/push/subscriptions', { method: 'POST', body: JSON.stringify(s) }),
  unsubscribe: (endpoint: string) => api<{ ok: true }>('/api/notifications/push/subscriptions', { method: 'DELETE', body: JSON.stringify({ endpoint }) }),
  testPush: () => api<{ sent: number }>('/api/notifications/push/test', { method: 'POST' }),
};

// ── Reports, blocks, admin (step 9J) ──
export const REPORT_REASONS = [
  { id: 'harassment', label: 'Harassment' },
  { id: 'spam', label: 'Spam' },
  { id: 'inappropriate', label: 'Inappropriate content' },
  { id: 'no_show', label: 'Did not show up' },
  { id: 'cheating', label: 'Cheating' },
  { id: 'other', label: 'Something else' },
] as const;
export type ReportReason = (typeof REPORT_REASONS)[number]['id'];
type Who = { id: string; fullName: string; role: Role | null; suspended: boolean };
export type AdminReport = {
  id: string;
  reason: ReportReason;
  details: string;
  status: 'open' | 'resolved' | 'dismissed';
  sessionId: string | null;
  resolutionNote: string | null;
  resolvedAt: string | null;
  createdAt: string;
  reporter: Who | null;
  reported: Who;
  resolver: Who | null;
};
export type AdminUser = Me & { suspendedAt: string | null; suspendedReason: string | null };
export type AuditEntry = { id: number; actor: string; action: string; targetType: string | null; targetId: string | null; details: Record<string, unknown>; createdAt: string };
export const trustApi = {
  report: (input: { reportedId: string; sessionId?: string | null; reason: ReportReason; details: string }) =>
    api<{ report: { id: string } }>('/api/reports', { method: 'POST', body: JSON.stringify(input) }),
  blocks: () => api<{ blocked: { userId: string; fullName: string; createdAt: string }[] }>('/api/blocks'),
  block: (userId: string) => api<{ blocked: { userId: string; fullName: string; createdAt: string }[] }>('/api/blocks', { method: 'POST', body: JSON.stringify({ userId }) }),
  unblock: (userId: string) => api<{ blocked: { userId: string; fullName: string; createdAt: string }[] }>(`/api/blocks/${userId}`, { method: 'DELETE' }),
  adminStatus: () => api<{ admin: boolean }>('/api/admin/status').then((r) => r.admin),
  // Step 9Q: admins must have signed in with an authenticator code (twoStep) to act.
  adminState: () => api<{ admin: boolean; twoStep: boolean }>('/api/admin/status'),
  reports: (status: 'open' | 'resolved' | 'dismissed' | 'all') => api<{ reports: AdminReport[] }>(`/api/admin/reports?status=${status}`).then((r) => r.reports),
  closeReport: (id: string, status: 'resolved' | 'dismissed', note: string) =>
    api<{ report: AdminReport }>(`/api/admin/reports/${id}/close`, { method: 'POST', body: JSON.stringify({ status, note }) }).then((r) => r.report),
  users: (q: string, suspended: boolean) => api<{ users: AdminUser[] }>(`/api/admin/users?q=${encodeURIComponent(q)}${suspended ? '&suspended=1' : ''}`).then((r) => r.users),
  suspend: (id: string, reason: string) => api<{ ok: true }>(`/api/admin/users/${id}/suspend`, { method: 'POST', body: JSON.stringify({ reason }) }),
  unsuspend: (id: string) => api<{ ok: true }>(`/api/admin/users/${id}/unsuspend`, { method: 'POST' }),
  resetTwoStep: (id: string, reason: string) => api<{ ok: true }>(`/api/admin/users/${id}/two-step/reset`, { method: 'POST', body: JSON.stringify({ reason }) }),
  audit: (before?: number) => api<{ entries: AuditEntry[] }>(`/api/admin/audit${before ? `?before=${before}` : ''}`).then((r) => r.entries),
};

// ── Health dashboard (step 9K) ──
export type HealthSample = { takenAt: string; sockets: number; liveSessions: number; calls: number; latencyP50Ms: number | null; latencyP95Ms: number | null; apiRequests: number; apiErrors: number; rateLimited: number };
export type HealthDashboard = {
  stored: boolean;
  hours: number;
  now: {
    sockets: number;
    liveSessions: number;
    calls: number;
    peopleInCalls: number;
    latencyP50Ms: number | null;
    latencyP95Ms: number | null;
    latencySamples: number;
    uptimeSec: number;
    memoryMb: number;
    apiRequests: number;
    apiErrors: number;
    rateLimited: number;
    callsNow: { sessionId: string; people: number; worstRttMs: number; worstLossPct: number; voiceOnly: boolean }[];
  };
  samples: HealthSample[];
  quality: {
    reports: number;
    calls: number;
    callsWithVoiceOnly: number;
    avgRttMs: number | null;
    p95RttMs: number | null;
    avgLossPct: number | null;
    avgJitterMs: number | null;
    voiceOnlyShare: number | null;
    byHour: { hour: string; reports: number; avgRttMs: number | null; avgLossPct: number | null; voiceOnly: number }[];
  };
};
export const healthApi = { dashboard: (hours: number) => api<HealthDashboard>(`/api/admin/health?hours=${hours}`) };
