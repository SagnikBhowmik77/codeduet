import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { HttpError } from './errors.ts';
import type { CurrentUser } from './middleware.ts';
import type { SessionService, SessionView } from './sessionService.ts';
import { STARTER, type EditorHub } from './editor.ts';
import type { ChatService } from './chat.ts';
import type { Language } from './sessions.ts';
import { getTemplate, templateStarter } from './templates.ts';
import { bundle, unbundle } from './workspace.ts';
import { LANGUAGE_INFO } from './languages.ts';

// Mock interview mode (step 9G).
//
//   Question bank   each mentor's own questions, tagged by topic and difficulty, with private
//                   interviewer notes (what a good answer looks like, follow-ups).
//   The interview   the mentor picks a question for a session (from the bank or written there and
//                   then). It is copied into the session and stays hidden from the student until
//                   the mentor reveals it; revealing starts the timer and, if the editor still holds
//                   only its first text (the editor's or the template's), puts the problem and its
//                   starter code there.
//   Rubric          four scores from 1 to 5 (problem solving, communication, code quality, edge
//                   cases), a note on each, a recommendation and written feedback. The mentor can
//                   save drafts; the student sees the report once the session has ended.
//
// Only the server reads these tables, and each person gets their own view (GET), so a change is
// announced to the room as 'interview:changed' without the data, and each browser asks again.

export const CRITERIA = ['problem_solving', 'communication', 'code_quality', 'edge_cases'] as const;
export type Criterion = (typeof CRITERIA)[number];
export const RECOMMENDATIONS = ['strong_yes', 'yes', 'lean_yes', 'lean_no', 'no'] as const;
export type Recommendation = (typeof RECOMMENDATIONS)[number];
export type Difficulty = 'easy' | 'medium' | 'hard';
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
export type Interview = {
  sessionId: string;
  questionId: string | null;
  title: string;
  prompt: string;
  difficulty: Difficulty;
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
type QuestionInput = Omit<Question, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>;

export interface InterviewStore {
  listQuestions(ownerId: string): Promise<Question[]>;
  getQuestion(id: string): Promise<Question | null>;
  addQuestion(ownerId: string, q: QuestionInput): Promise<Question>;
  updateQuestion(id: string, q: Partial<QuestionInput>): Promise<Question>;
  removeQuestion(id: string): Promise<void>;
  getInterview(sessionId: string): Promise<Interview | null>;
  saveInterview(i: Omit<Interview, 'createdAt' | 'updatedAt'>): Promise<Interview>;
  removeInterview(sessionId: string): Promise<void>;
}

export const MAX_QUESTIONS = 300;
export const DEFAULT_MINUTES = 45;

// ── Requests ──
const topics = z
  .array(z.string().trim().toLowerCase().min(1).max(30))
  .max(8)
  .transform((list) => [...new Set(list)]);
const difficulty = z.enum(['easy', 'medium', 'hard']);
const questionFields = {
  title: z.string().trim().min(1).max(120),
  prompt: z.string().trim().min(1).max(8000),
  difficulty,
  topics: topics.default([]),
  starterJavascript: z.string().max(4000).default(''),
  starterPython: z.string().max(4000).default(''),
  interviewerNotes: z.string().trim().max(4000).default(''),
};
export const questionAddSchema = z.object(questionFields).strict();
export const questionPatchSchema = z
  .object({
    title: questionFields.title,
    prompt: questionFields.prompt,
    difficulty,
    topics,
    starterJavascript: z.string().max(4000),
    starterPython: z.string().max(4000),
    interviewerNotes: z.string().trim().max(4000),
  })
  .partial()
  .strict()
  .refine((p) => Object.keys(p).length > 0, 'Nothing to change');

const minutes = z.number().int().min(5).max(180);
// Pick a question from the bank, or write one just for this session.
export const chooseSchema = z.union([
  z.object({ questionId: z.string().uuid(), minutes: minutes.default(DEFAULT_MINUTES) }).strict(),
  z
    .object({
      title: questionFields.title,
      prompt: questionFields.prompt,
      difficulty,
      topics: topics.default([]),
      interviewerNotes: questionFields.interviewerNotes,
      minutes: minutes.default(DEFAULT_MINUTES),
    })
    .strict(),
]);
export const scoreSchema = z
  .object({
    scores: z
      .object(Object.fromEntries(CRITERIA.map((c) => [c, z.object({ score: z.number().int().min(1).max(5), note: z.string().trim().max(1000).default('') }).strict().optional()])))
      .strict()
      .default({}),
    recommendation: z.enum(RECOMMENDATIONS).nullable().default(null),
    feedback: z.string().trim().max(6000).default(''),
  })
  .strict();

// ── The service ──
export type InterviewDeps = {
  store: InterviewStore;
  sessions: Pick<SessionService, 'get'>;
  editor?: Pick<EditorHub, 'current' | 'restore'> | null;
  chat?: Pick<ChatService, 'system'> | null;
  now?: () => Date;
  onChange?: (sessionId: string) => void;
};

const commentFor = (language: Language) => `${LANGUAGE_INFO[language].comment} `;

// The problem as a comment above the starter code, for the editor.
export function problemCode(i: Pick<Interview, 'title' | 'prompt'>, language: Language, starter: string) {
  const c = commentFor(language);
  const lines = [i.title, '', ...i.prompt.split(/\r?\n/)].map((l) => (l ? `${c}${l}` : c.trimEnd()));
  return `${lines.join('\n')}\n\n${starter.replace(/\s+$/, '')}${starter.trim() ? '\n' : ''}`;
}

export function createInterviews(deps: InterviewDeps) {
  const now = () => (deps.now ? deps.now() : new Date());

  const mentorOnly = (s: SessionView) => {
    if (s.myRole !== 'mentor') throw new HttpError(403, 'mentor_only', 'Only the mentor can do this');
  };
  const notOver = (s: SessionView) => {
    if (s.status === 'ended' || s.status === 'cancelled') throw new HttpError(409, 'session_over', 'This session is over');
  };
  async function ownQuestion(user: CurrentUser, id: string) {
    const q = z.string().uuid().safeParse(id).success ? await deps.store.getQuestion(id) : null;
    if (!q || q.ownerId !== user.id) throw new HttpError(404, 'question_not_found', 'That question is not in your bank');
    return q;
  }
  const bankOwner = (user: CurrentUser) => {
    if (user.profile.role !== 'mentor') throw new HttpError(403, 'mentor_only', 'Only mentors have a question bank');
  };

  // What this person may see. The student sees nothing of the problem until it is revealed, never
  // the interviewer notes, and the scores only once the session has ended.
  function view(s: SessionView, i: Interview | null) {
    const mentor = s.myRole === 'mentor';
    if (!i) return { interview: null, canEdit: mentor && s.status !== 'ended' && s.status !== 'cancelled', canScore: false, reportReady: false };
    const revealed = Boolean(i.revealedAt);
    const reportReady = s.status === 'ended' && Boolean(i.scoredAt);
    const shown = mentor
      ? i
      : {
          sessionId: i.sessionId,
          questionId: null,
          title: revealed ? i.title : '',
          prompt: revealed ? i.prompt : '',
          difficulty: revealed ? i.difficulty : null,
          topics: revealed ? i.topics : [],
          interviewerNotes: '',
          minutes: i.minutes,
          revealedAt: i.revealedAt,
          finishedAt: i.finishedAt,
          scores: reportReady ? i.scores : null,
          recommendation: reportReady ? i.recommendation : null,
          feedback: reportReady ? i.feedback : '',
          scoredById: reportReady ? i.scoredById : null,
          scoredAt: reportReady ? i.scoredAt : null,
          createdAt: i.createdAt,
          updatedAt: i.updatedAt,
        };
    return {
      interview: shown,
      canEdit: mentor && !revealed && s.status !== 'ended' && s.status !== 'cancelled',
      canScore: mentor && revealed && s.status !== 'cancelled',
      reportReady,
    };
  }
  const changed = (sessionId: string) => deps.onChange?.(sessionId);

  // Puts the problem in the editor if it still holds only its first text (or nothing).
  async function writeProblem(s: SessionView, i: Interview, starter: string) {
    if (!deps.editor) return;
    const current = await deps.editor.current(s.id);
    const language = current?.language ?? s.language;
    const ws = unbundle(current?.content ?? '', language);
    const entry = ws.files.find((f) => f.id === ws.entry)!;
    const untouched = ['', STARTER[language], ...['mock_interview', 'dsa', 'code_review', 'debugging'].map((t) => (() => { const k = getTemplate(t as 'dsa'); return k ? templateStarter(k, language) : ''; })())].map((x) => x.trim());
    if (!untouched.includes(entry.content.trim())) return;
    entry.content = problemCode(i, language, starter);
    await deps.editor.restore(s.id, ws.single ? entry.content : bundle(ws), language);
  }

  return {
    // ── Question bank ──
    async questions(user: CurrentUser) {
      bankOwner(user);
      return deps.store.listQuestions(user.id);
    },
    async addQuestion(user: CurrentUser, input: z.infer<typeof questionAddSchema>) {
      bankOwner(user);
      if ((await deps.store.listQuestions(user.id)).length >= MAX_QUESTIONS) {
        throw new HttpError(429, 'bank_full', `A question bank holds at most ${MAX_QUESTIONS} questions`);
      }
      return deps.store.addQuestion(user.id, input);
    },
    async updateQuestion(user: CurrentUser, id: string, patch: z.infer<typeof questionPatchSchema>) {
      bankOwner(user);
      await ownQuestion(user, id);
      return deps.store.updateQuestion(id, patch);
    },
    async removeQuestion(user: CurrentUser, id: string) {
      bankOwner(user);
      await ownQuestion(user, id);
      await deps.store.removeQuestion(id);
    },

    // ── The interview in a session ──
    async get(user: CurrentUser, sessionId: string) {
      const s = await deps.sessions.get(user, sessionId);
      return view(s, await deps.store.getInterview(s.id));
    },

    async choose(user: CurrentUser, sessionId: string, input: z.infer<typeof chooseSchema>) {
      const s = await deps.sessions.get(user, sessionId);
      mentorOnly(s);
      notOver(s);
      const existing = await deps.store.getInterview(s.id);
      if (existing?.revealedAt) throw new HttpError(409, 'already_revealed', 'The problem has been revealed; it can no longer be changed');
      const q = 'questionId' in input ? await ownQuestion(user, input.questionId) : null;
      const picked = q ?? (input as Exclude<typeof input, { questionId: string }>);
      const saved = await deps.store.saveInterview({
        sessionId: s.id,
        questionId: q?.id ?? null,
        title: picked.title,
        prompt: picked.prompt,
        difficulty: picked.difficulty,
        topics: picked.topics,
        interviewerNotes: picked.interviewerNotes,
        minutes: input.minutes,
        revealedAt: null,
        finishedAt: null,
        scores: null,
        recommendation: null,
        feedback: '',
        scoredById: null,
        scoredAt: null,
      });
      changed(s.id);
      return view(s, saved);
    },

    async clear(user: CurrentUser, sessionId: string) {
      const s = await deps.sessions.get(user, sessionId);
      mentorOnly(s);
      const existing = await deps.store.getInterview(s.id);
      if (existing?.revealedAt) throw new HttpError(409, 'already_revealed', 'The problem has been revealed; it can no longer be removed');
      if (existing) {
        await deps.store.removeInterview(s.id);
        changed(s.id);
      }
      return view(s, null);
    },

    async reveal(user: CurrentUser, sessionId: string) {
      const s = await deps.sessions.get(user, sessionId);
      mentorOnly(s);
      if (s.status !== 'live') throw new HttpError(409, 'not_live', 'Reveal the problem once the session is live');
      const i = await deps.store.getInterview(s.id);
      if (!i) throw new HttpError(409, 'no_problem', 'Pick a problem first');
      if (i.revealedAt) return view(s, i);
      const saved = await deps.store.saveInterview({ ...i, revealedAt: now().toISOString() });
      const q = i.questionId ? await deps.store.getQuestion(i.questionId) : null;
      const starter = !q ? '' : s.language === 'python' ? q.starterPython : s.language === 'javascript' || s.language === 'typescript' ? q.starterJavascript : '';
      await writeProblem(s, saved, starter).catch(() => {});
      await deps.chat?.system(s.id, `The interview has started: ${saved.title} (${saved.minutes} min)`).catch(() => {});
      changed(s.id);
      return view(s, saved);
    },

    // Stops the clock (the student is done, or time is up).
    async finish(user: CurrentUser, sessionId: string) {
      const s = await deps.sessions.get(user, sessionId);
      mentorOnly(s);
      const i = await deps.store.getInterview(s.id);
      if (!i?.revealedAt) throw new HttpError(409, 'not_revealed', 'The interview has not started');
      if (i.finishedAt) return view(s, i);
      const saved = await deps.store.saveInterview({ ...i, finishedAt: now().toISOString() });
      await deps.chat?.system(s.id, 'The interview is over: time for feedback').catch(() => {});
      changed(s.id);
      return view(s, saved);
    },

    async score(user: CurrentUser, sessionId: string, input: z.infer<typeof scoreSchema>) {
      const s = await deps.sessions.get(user, sessionId);
      mentorOnly(s);
      if (s.status === 'cancelled') throw new HttpError(409, 'session_over', 'This session was cancelled');
      const i = await deps.store.getInterview(s.id);
      if (!i?.revealedAt) throw new HttpError(409, 'not_revealed', 'Score the interview once it has started');
      const t = now().toISOString();
      const saved = await deps.store.saveInterview({
        ...i,
        scores: input.scores as Scores,
        recommendation: input.recommendation,
        feedback: input.feedback,
        scoredById: user.id,
        scoredAt: t,
        // Scoring ends the interview if the mentor did not stop the clock.
        finishedAt: i.finishedAt ?? t,
      });
      changed(s.id);
      return view(s, saved);
    },
  };
}
export type Interviews = ReturnType<typeof createInterviews>;

// ── Storage ──
type QuestionRow = {
  id: string;
  owner_id: string;
  title: string;
  prompt: string;
  difficulty: Difficulty;
  topics: string[];
  starter_javascript: string;
  starter_python: string;
  interviewer_notes: string;
  created_at: string;
  updated_at: string;
};
const Q_COLUMNS = 'id, owner_id, title, prompt, difficulty, topics, starter_javascript, starter_python, interviewer_notes, created_at, updated_at';
const questionFromRow = (r: QuestionRow): Question => ({
  id: r.id,
  ownerId: r.owner_id,
  title: r.title,
  prompt: r.prompt,
  difficulty: r.difficulty,
  topics: r.topics ?? [],
  starterJavascript: r.starter_javascript,
  starterPython: r.starter_python,
  interviewerNotes: r.interviewer_notes,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});
const questionToRow = (q: Partial<QuestionInput>) => {
  const row: Record<string, unknown> = {};
  if (q.title !== undefined) row.title = q.title;
  if (q.prompt !== undefined) row.prompt = q.prompt;
  if (q.difficulty !== undefined) row.difficulty = q.difficulty;
  if (q.topics !== undefined) row.topics = q.topics;
  if (q.starterJavascript !== undefined) row.starter_javascript = q.starterJavascript;
  if (q.starterPython !== undefined) row.starter_python = q.starterPython;
  if (q.interviewerNotes !== undefined) row.interviewer_notes = q.interviewerNotes;
  return row;
};
type InterviewRow = {
  session_id: string;
  question_id: string | null;
  title: string;
  prompt: string;
  difficulty: Difficulty;
  topics: string[];
  interviewer_notes: string;
  minutes: number;
  revealed_at: string | null;
  finished_at: string | null;
  scores: Scores | null;
  recommendation: Recommendation | null;
  feedback: string;
  scored_by: string | null;
  scored_at: string | null;
  created_at: string;
  updated_at: string;
};
const I_COLUMNS =
  'session_id, question_id, title, prompt, difficulty, topics, interviewer_notes, minutes, revealed_at, finished_at, scores, recommendation, feedback, scored_by, scored_at, created_at, updated_at';
const interviewFromRow = (r: InterviewRow): Interview => ({
  sessionId: r.session_id,
  questionId: r.question_id,
  title: r.title,
  prompt: r.prompt,
  difficulty: r.difficulty,
  topics: r.topics ?? [],
  interviewerNotes: r.interviewer_notes,
  minutes: r.minutes,
  revealedAt: r.revealed_at,
  finishedAt: r.finished_at,
  scores: r.scores,
  recommendation: r.recommendation,
  feedback: r.feedback,
  scoredById: r.scored_by,
  scoredAt: r.scored_at,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

export function supabaseInterviewStore(db: SupabaseClient): InterviewStore {
  const fail = (what: string) => new HttpError(500, 'db_error', `Could not ${what}`);
  return {
    async listQuestions(ownerId) {
      const { data, error } = await db.from('interview_questions').select(Q_COLUMNS).eq('owner_id', ownerId).order('updated_at', { ascending: false }).limit(MAX_QUESTIONS + 10);
      if (error) throw fail('load the question bank');
      return (data as QuestionRow[]).map(questionFromRow);
    },
    async getQuestion(id) {
      const { data, error } = await db.from('interview_questions').select(Q_COLUMNS).eq('id', id).maybeSingle();
      if (error) throw fail('load the question');
      return data ? questionFromRow(data as QuestionRow) : null;
    },
    async addQuestion(ownerId, q) {
      const { data, error } = await db.from('interview_questions').insert({ owner_id: ownerId, ...questionToRow(q) }).select(Q_COLUMNS).single();
      if (error) throw fail('save the question');
      return questionFromRow(data as QuestionRow);
    },
    async updateQuestion(id, q) {
      const { data, error } = await db
        .from('interview_questions')
        .update({ ...questionToRow(q), updated_at: new Date().toISOString() })
        .eq('id', id)
        .select(Q_COLUMNS)
        .single();
      if (error) throw fail('save the question');
      return questionFromRow(data as QuestionRow);
    },
    async removeQuestion(id) {
      const { error } = await db.from('interview_questions').delete().eq('id', id);
      if (error) throw fail('delete the question');
    },
    async getInterview(sessionId) {
      const { data, error } = await db.from('session_interviews').select(I_COLUMNS).eq('session_id', sessionId).maybeSingle();
      if (error) throw fail('load the interview');
      return data ? interviewFromRow(data as InterviewRow) : null;
    },
    async saveInterview(i) {
      const { data, error } = await db
        .from('session_interviews')
        .upsert(
          {
            session_id: i.sessionId,
            question_id: i.questionId,
            title: i.title,
            prompt: i.prompt,
            difficulty: i.difficulty,
            topics: i.topics,
            interviewer_notes: i.interviewerNotes,
            minutes: i.minutes,
            revealed_at: i.revealedAt,
            finished_at: i.finishedAt,
            scores: i.scores,
            recommendation: i.recommendation,
            feedback: i.feedback,
            scored_by: i.scoredById,
            scored_at: i.scoredAt,
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'session_id' },
        )
        .select(I_COLUMNS)
        .single();
      if (error) throw fail('save the interview');
      return interviewFromRow(data as InterviewRow);
    },
    async removeInterview(sessionId) {
      const { error } = await db.from('session_interviews').delete().eq('session_id', sessionId);
      if (error) throw fail('remove the interview');
    },
  };
}

export function memoryInterviewStore() {
  const questions = new Map<string, Question>();
  const interviews = new Map<string, Interview>();
  let n = 0;
  const id = () => `10000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
  const stamp = () => new Date(Date.UTC(2026, 0, 1) + ++n * 1000).toISOString();
  const store: InterviewStore & { questions: Map<string, Question>; interviews: Map<string, Interview> } = {
    questions,
    interviews,
    async listQuestions(ownerId) {
      return structuredClone([...questions.values()].filter((q) => q.ownerId === ownerId).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)));
    },
    async getQuestion(qid) {
      const q = questions.get(qid);
      return q ? structuredClone(q) : null;
    },
    async addQuestion(ownerId, q) {
      const t = stamp();
      const saved: Question = { ...structuredClone(q), id: id(), ownerId, createdAt: t, updatedAt: t };
      questions.set(saved.id, saved);
      return structuredClone(saved);
    },
    async updateQuestion(qid, q) {
      const old = questions.get(qid);
      if (!old) throw new HttpError(404, 'question_not_found', 'That question is not in your bank');
      const saved: Question = { ...old, ...structuredClone(q), updatedAt: stamp() };
      questions.set(qid, saved);
      return structuredClone(saved);
    },
    async removeQuestion(qid) {
      questions.delete(qid);
      for (const i of interviews.values()) if (i.questionId === qid) i.questionId = null;
    },
    async getInterview(sessionId) {
      const i = interviews.get(sessionId);
      return i ? structuredClone(i) : null;
    },
    async saveInterview(i) {
      const t = stamp();
      const saved: Interview = { ...structuredClone(i), createdAt: interviews.get(i.sessionId)?.createdAt ?? t, updatedAt: t };
      interviews.set(i.sessionId, saved);
      return structuredClone(saved);
    },
    async removeInterview(sessionId) {
      interviews.delete(sessionId);
    },
  };
  return store;
}
