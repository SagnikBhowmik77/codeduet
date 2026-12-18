import type { SupabaseClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { HttpError } from './errors.ts';
import type { CurrentUser } from './middleware.ts';
import type { SessionService } from './sessionService.ts';
import type { ProfileStore } from './profiles.ts';

// Step 9M: homework between sessions.
//
// A mentor sets a problem for a student they have had a session with: a statement, starter code,
// example tests (shown in full) and hidden tests. The student writes the code in the browser (the
// draft is saved as they go) and submits it. Code only runs in browsers, so grading is split:
//   1. the student's browser asks for the tests' inputs (never the hidden expected outputs),
//   2. runs the code once per input and sends back what each run printed,
//   3. the server compares with the expected outputs and keeps the result.
// The mentor sees every output and can run the same code again in their own browser ("verify"),
// which is stored next to the student's grade. The mentor then reviews with comments on lines
// and either asks for changes (the student submits again) or marks it done.

import { LANGUAGES } from './languages.ts';
export { LANGUAGES };
export const STATUSES = ['assigned', 'submitted', 'changes_requested', 'done'] as const;
export type HomeworkStatus = (typeof STATUSES)[number];
export type TestStatus = 'pass' | 'fail' | 'error' | 'timeout';

export type Homework = {
  id: string;
  mentorId: string;
  studentId: string;
  sessionId: string | null;
  title: string;
  problem: string;
  language: (typeof LANGUAGES)[number];
  starterCode: string;
  dueAt: string | null;
  status: HomeworkStatus;
  draftCode: string | null;
  draftAt: string | null;
  createdAt: string;
  updatedAt: string;
};
export type HomeworkTest = { id: string; homeworkId: string; name: string; input: string; expected: string; hidden: boolean; position: number };
export type TestResult = { testId: string; status: TestStatus; output: string };
export type Submission = {
  id: string;
  homeworkId: string;
  code: string;
  results: TestResult[];
  passed: number;
  total: number;
  verifiedAt: string | null;
  verifiedPassed: number | null;
  submittedAt: string;
};
export type HomeworkComment = { id: string; submissionId: string; parentId: string | null; authorId: string | null; line: number | null; body: string; resolved: boolean; createdAt: string };

export const MAX_TESTS = 30;
export const MAX_TEXT = 10_000;
export const MAX_CODE = 50_000;
export const MAX_SUBMISSIONS = 50;
export const MAX_COMMENTS = 300;
export const MAX_PER_PAIR = 200;
export const MAX_OUTPUT = 20_000;

export interface HomeworkStore {
  list(filter: { mentorId?: string; studentId?: string }): Promise<Homework[]>;
  get(id: string): Promise<Homework | null>;
  add(h: Omit<Homework, 'id' | 'status' | 'draftCode' | 'draftAt' | 'createdAt' | 'updatedAt'>, tests: Omit<HomeworkTest, 'id' | 'homeworkId'>[]): Promise<Homework>;
  update(id: string, patch: Partial<Pick<Homework, 'title' | 'problem' | 'starterCode' | 'dueAt' | 'status' | 'draftCode' | 'draftAt'>>): Promise<Homework>;
  remove(id: string): Promise<void>;
  tests(homeworkId: string): Promise<HomeworkTest[]>;
  replaceTests(homeworkId: string, tests: Omit<HomeworkTest, 'id' | 'homeworkId'>[]): Promise<HomeworkTest[]>;
  submissions(homeworkId: string): Promise<Submission[]>; // newest first
  getSubmission(id: string): Promise<Submission | null>;
  addSubmission(s: Omit<Submission, 'id' | 'submittedAt' | 'verifiedAt' | 'verifiedPassed'>): Promise<Submission>;
  verify(id: string, passed: number, at: string): Promise<Submission>;
  comments(submissionIds: string[]): Promise<HomeworkComment[]>;
  getComment(id: string): Promise<HomeworkComment | null>;
  addComment(c: Omit<HomeworkComment, 'id' | 'createdAt' | 'resolved'>): Promise<HomeworkComment>;
  resolve(id: string, resolved: boolean): Promise<HomeworkComment>;
}

const text = (min: number, max: number) => z.string().trim().min(min).max(max);
const testInput = z
  .object({ name: z.string().trim().max(80).default(''), input: z.string().max(MAX_TEXT).default(''), expected: z.string().max(MAX_TEXT), hidden: z.boolean().default(true) })
  .strict();
const tests = z
  .array(testInput)
  .min(1)
  .max(MAX_TESTS)
  .refine((t) => t.some((x) => x.hidden), { message: 'Add at least one hidden test' });

export const homeworkAddSchema = z
  .object({
    studentId: z.string().min(1).max(64),
    sessionId: z.string().min(1).max(64).nullable().default(null),
    title: text(1, 160),
    problem: text(1, 20_000),
    language: z.enum(LANGUAGES),
    starterCode: z.string().max(MAX_CODE).default(''),
    dueAt: z.iso.datetime({ offset: true }).nullable().default(null),
    tests,
  })
  .strict();
export const homeworkPatchSchema = z
  .object({
    title: text(1, 160),
    problem: text(1, 20_000),
    starterCode: z.string().max(MAX_CODE),
    dueAt: z.iso.datetime({ offset: true }).nullable(),
    tests,
    // Review: the mentor answers a submission.
    status: z.enum(['changes_requested', 'done']),
  })
  .partial()
  .strict()
  .refine((p) => Object.keys(p).length > 0, { message: 'Nothing to change' });
export const draftSchema = z.object({ code: z.string().max(MAX_CODE) }).strict();
const output = z.object({ testId: z.string().min(1).max(64), status: z.enum(['ok', 'error', 'timeout']), output: z.string().max(MAX_OUTPUT) }).strict();
export const submitSchema = z.object({ code: z.string().max(MAX_CODE), outputs: z.array(output).max(MAX_TESTS) }).strict();
export const verifySchema = z.object({ outputs: z.array(output).max(MAX_TESTS) }).strict();
export const commentSchema = z.union([
  z.object({ line: z.number().int().min(1).max(100_000), body: text(1, 2000) }).strict(),
  z.object({ parentId: z.string().min(1).max(64), body: text(1, 2000) }).strict(),
]);
export const resolveSchema = z.object({ resolved: z.boolean() }).strict();

// The same rule the room's test panel uses: line by line, ignoring spaces at line ends, \r and
// blank lines at the end.
export function normalizeOutput(s: string) {
  return s
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((l) => l.replace(/\s+$/, ''))
    .join('\n')
    .replace(/\n+$/, '');
}

// Grades the outputs a browser sent for these tests. Every test must have exactly one output.
export function grade(all: HomeworkTest[], outputs: z.infer<typeof output>[]) {
  const byId = new Map(outputs.map((o) => [o.testId, o]));
  if (byId.size !== outputs.length || all.length !== outputs.length || all.some((t) => !byId.has(t.id))) {
    throw new HttpError(400, 'outputs_mismatch', 'Send one output for every test');
  }
  const results: TestResult[] = all.map((t) => {
    const o = byId.get(t.id)!;
    const status: TestStatus = o.status === 'timeout' ? 'timeout' : o.status === 'error' ? 'error' : normalizeOutput(o.output) === normalizeOutput(t.expected) ? 'pass' : 'fail';
    return { testId: t.id, status, output: o.output };
  });
  return { results, passed: results.filter((r) => r.status === 'pass').length, total: results.length };
}

export type HomeworkEvent =
  | { type: 'assigned'; homework: Homework }
  | { type: 'submitted'; homework: Homework; submission: Submission }
  | { type: 'reviewed'; homework: Homework };

export type HomeworkDeps = {
  store: HomeworkStore;
  sessions: SessionService;
  profiles: ProfileStore;
  isBlocked?: (a: string, b: string) => Promise<boolean>;
  onEvent?: (e: HomeworkEvent) => void;
  now?: () => Date;
};

const notFound = () => new HttpError(404, 'homework_not_found', 'That homework was not found');

export function createHomework(deps: HomeworkDeps) {
  const iso = () => (deps.now ? deps.now() : new Date()).toISOString();
  const emit = (e: HomeworkEvent) => {
    try {
      deps.onEvent?.(e);
    } catch {
      // a failed notification is not the caller's problem
    }
  };

  // Mentors set homework only for students they have had a (not cancelled) session with.
  async function checkPair(mentor: CurrentUser, studentId: string, sessionId: string | null) {
    if (mentor.profile.role !== 'mentor') throw new HttpError(403, 'mentor_only', 'Only mentors can set homework');
    const mine = (await deps.sessions.list(mentor)).filter((s) => s.student?.id === studentId && s.status !== 'cancelled');
    if (!mine.length) throw new HttpError(404, 'student_not_found', 'That student was not found');
    if (sessionId && !mine.some((s) => s.id === sessionId)) throw new HttpError(404, 'session_not_found', 'Session not found');
    if (deps.isBlocked && (await deps.isBlocked(mentor.id, studentId))) throw new HttpError(403, 'blocked', 'You have blocked this person');
  }

  async function load(user: CurrentUser, id: string) {
    const h = await deps.store.get(id);
    if (!h || (h.mentorId !== user.id && h.studentId !== user.id)) throw notFound();
    return { h, mentor: h.mentorId === user.id };
  }

  const names = async (ids: string[]) => {
    const out: Record<string, string> = {};
    for (const id of new Set(ids)) out[id] = (await deps.profiles.get(id))?.fullName ?? 'Someone';
    return out;
  };

  const ordered = (t: z.infer<typeof tests>) => t.map((x, position) => ({ ...x, position }));

  // What one person may see of a homework: the student never gets hidden expected outputs or
  // what their code printed for hidden tests (that would give the expected output away on a fail).
  function view(h: Homework, all: HomeworkTest[], subs: Submission[], comments: HomeworkComment[], who: Record<string, string>, mentor: boolean) {
    const hidden = new Set(all.filter((t) => t.hidden).map((t) => t.id));
    return {
      ...h,
      draftCode: mentor ? null : h.draftCode,
      mentorName: who[h.mentorId] ?? 'Someone',
      studentName: who[h.studentId] ?? 'Someone',
      role: mentor ? ('mentor' as const) : ('student' as const),
      tests: mentor ? all : all.filter((t) => !t.hidden),
      hiddenCount: hidden.size,
      submissions: subs.map((s) => ({
        ...s,
        results: mentor ? s.results : s.results.map((r) => (hidden.has(r.testId) ? { testId: r.testId, status: r.status, output: '' } : r)),
        comments: comments
          .filter((c) => c.submissionId === s.id)
          .map((c) => ({ ...c, authorName: c.authorId ? (who[c.authorId] ?? 'Someone') : 'Someone' })),
      })),
    };
  }

  async function full(user: CurrentUser, h: Homework, mentor: boolean) {
    const [all, subs] = await Promise.all([deps.store.tests(h.id), deps.store.submissions(h.id)]);
    const comments = subs.length ? await deps.store.comments(subs.map((s) => s.id)) : [];
    const who = await names([h.mentorId, h.studentId, ...comments.flatMap((c) => (c.authorId ? [c.authorId] : []))]);
    return view(h, all, subs, comments, who, mentor);
  }

  return {
    // Mentor: what they set (one student, or all). Student: what was set for them.
    async list(user: CurrentUser, studentId?: string) {
      const mentor = user.profile.role === 'mentor';
      const items = await deps.store.list(mentor ? { mentorId: user.id, ...(studentId ? { studentId } : {}) } : { studentId: user.id });
      const who = await names(items.flatMap((h) => [h.mentorId, h.studentId]));
      const subs = await Promise.all(items.map((h) => deps.store.submissions(h.id)));
      const latest = subs.map((s) => s[0] ?? null);
      return items.map((h, i) => ({
        id: h.id,
        title: h.title,
        language: h.language,
        status: h.status,
        dueAt: h.dueAt,
        createdAt: h.createdAt,
        updatedAt: h.updatedAt,
        mentorId: h.mentorId,
        mentorName: who[h.mentorId] ?? 'Someone',
        studentId: h.studentId,
        studentName: who[h.studentId] ?? 'Someone',
        latest: latest[i] ? { passed: latest[i]!.passed, total: latest[i]!.total, submittedAt: latest[i]!.submittedAt } : null,
        // How many times it was handed in (the mentor's review queue).
        attempts: subs[i].length,
        // Whether the student has a saved draft ("In progress"). Only for the student: drafts are private.
        started: mentor ? null : h.draftAt !== null,
      }));
    },

    async get(user: CurrentUser, id: string) {
      const { h, mentor } = await load(user, id);
      return full(user, h, mentor);
    },

    async add(mentor: CurrentUser, input: z.infer<typeof homeworkAddSchema>) {
      await checkPair(mentor, input.studentId, input.sessionId);
      const pair = await deps.store.list({ mentorId: mentor.id, studentId: input.studentId });
      if (pair.length >= MAX_PER_PAIR) throw new HttpError(409, 'homework_full', `Up to ${MAX_PER_PAIR} homework for one student`);
      const h = await deps.store.add(
        { mentorId: mentor.id, studentId: input.studentId, sessionId: input.sessionId, title: input.title, problem: input.problem, language: input.language, starterCode: input.starterCode, dueAt: input.dueAt },
        ordered(input.tests),
      );
      emit({ type: 'assigned', homework: h });
      return full(mentor, h, true);
    },

    // The mentor edits the homework (tests only until the first submission, so every grade was
    // made against the same tests) or answers a submission.
    async update(user: CurrentUser, id: string, patch: z.infer<typeof homeworkPatchSchema>) {
      const { h, mentor } = await load(user, id);
      if (!mentor) throw new HttpError(403, 'mentor_only', 'Only the mentor who set it can change it');
      const { tests: newTests, status, ...fields } = patch;
      if (newTests) {
        if ((await deps.store.submissions(id)).length) throw new HttpError(409, 'tests_locked', 'The tests cannot change once something has been submitted');
        await deps.store.replaceTests(id, ordered(newTests));
      }
      if (status && h.status !== 'submitted') throw new HttpError(409, 'not_submitted', 'There is no new submission to answer');
      const next = await deps.store.update(id, { ...fields, ...(status ? { status } : {}) });
      if (status) emit({ type: 'reviewed', homework: next });
      return full(user, next, true);
    },

    async remove(user: CurrentUser, id: string) {
      const { mentor } = await load(user, id);
      if (!mentor) throw new HttpError(403, 'mentor_only', 'Only the mentor who set it can delete it');
      await deps.store.remove(id);
    },

    async saveDraft(user: CurrentUser, id: string, code: string) {
      const { h, mentor } = await load(user, id);
      if (mentor) throw new HttpError(403, 'student_only', 'Only the student works on the homework');
      if (h.status === 'done') throw new HttpError(409, 'homework_done', 'This homework is finished');
      const next = await deps.store.update(id, { draftCode: code, draftAt: iso() });
      return { draftAt: next.draftAt };
    },

    // Step 1 of grading: every test's input, so the browser can run the code on it.
    async inputs(user: CurrentUser, id: string) {
      const { h } = await load(user, id);
      return (await deps.store.tests(h.id)).map((t) => ({ id: t.id, input: t.input }));
    },

    // Step 3: the student hands in the code with what it printed for every test.
    async submit(user: CurrentUser, id: string, input: z.infer<typeof submitSchema>) {
      const { h, mentor } = await load(user, id);
      if (mentor) throw new HttpError(403, 'student_only', 'Only the student submits the homework');
      if (h.status === 'done') throw new HttpError(409, 'homework_done', 'This homework is finished');
      if (!input.code.trim()) throw new HttpError(400, 'empty_code', 'Write some code first');
      const subs = await deps.store.submissions(id);
      if (subs.length >= MAX_SUBMISSIONS) throw new HttpError(409, 'submissions_full', `Up to ${MAX_SUBMISSIONS} submissions`);
      const g = grade(await deps.store.tests(id), input.outputs);
      const submission = await deps.store.addSubmission({ homeworkId: id, code: input.code, ...g });
      const next = await deps.store.update(id, { status: 'submitted', draftCode: input.code, draftAt: iso() });
      emit({ type: 'submitted', homework: next, submission });
      return full(user, next, false);
    },

    // The mentor ran the submitted code in their own browser.
    async verify(user: CurrentUser, id: string, submissionId: string, input: z.infer<typeof verifySchema>) {
      const { h, mentor } = await load(user, id);
      if (!mentor) throw new HttpError(403, 'mentor_only', 'Only the mentor verifies a submission');
      const s = await deps.store.getSubmission(submissionId);
      if (!s || s.homeworkId !== h.id) throw new HttpError(404, 'submission_not_found', 'That submission was not found');
      const g = grade(await deps.store.tests(id), input.outputs);
      await deps.store.verify(submissionId, g.passed, iso());
      return { ...(await full(user, h, true)), verified: g };
    },

    async comment(user: CurrentUser, id: string, submissionId: string, input: z.infer<typeof commentSchema>) {
      const { h, mentor } = await load(user, id);
      const s = await deps.store.getSubmission(submissionId);
      if (!s || s.homeworkId !== h.id) throw new HttpError(404, 'submission_not_found', 'That submission was not found');
      const existing = await deps.store.comments([submissionId]);
      if (existing.length >= MAX_COMMENTS) throw new HttpError(409, 'comments_full', `Up to ${MAX_COMMENTS} comments`);
      if ('line' in input) {
        if (!mentor) throw new HttpError(403, 'mentor_only', 'Only the mentor starts review threads; reply to one instead');
        if (input.line > s.code.split('\n').length) throw new HttpError(400, 'invalid', 'That line is not in the code');
        await deps.store.addComment({ submissionId, parentId: null, authorId: user.id, line: input.line, body: input.body });
      } else {
        const parent = existing.find((c) => c.id === input.parentId && c.parentId === null);
        if (!parent) throw new HttpError(404, 'thread_not_found', 'That thread is gone');
        await deps.store.addComment({ submissionId, parentId: parent.id, authorId: user.id, line: null, body: input.body });
      }
      return full(user, h, mentor);
    },

    async resolve(user: CurrentUser, id: string, commentId: string, resolved: boolean) {
      const { h, mentor } = await load(user, id);
      if (!mentor) throw new HttpError(403, 'mentor_only', 'Only the mentor can resolve this thread');
      const c = await deps.store.getComment(commentId);
      const s = c ? await deps.store.getSubmission(c.submissionId) : null;
      if (!c || c.parentId || !s || s.homeworkId !== h.id) throw new HttpError(404, 'thread_not_found', 'That thread is gone');
      await deps.store.resolve(commentId, resolved);
      return full(user, h, true);
    },
  };
}

export type HomeworkService = ReturnType<typeof createHomework>;

// ── Supabase ────────────────────────────────────────────────────────────────

const HW_COLUMNS = 'id, mentor_id, student_id, session_id, title, problem, language, starter_code, due_at, status, draft_code, draft_at, created_at, updated_at';
type HwRow = { id: string; mentor_id: string; student_id: string; session_id: string | null; title: string; problem: string; language: Homework['language']; starter_code: string; due_at: string | null; status: HomeworkStatus; draft_code: string | null; draft_at: string | null; created_at: string; updated_at: string };
const hwFromRow = (r: HwRow): Homework => ({
  id: r.id,
  mentorId: r.mentor_id,
  studentId: r.student_id,
  sessionId: r.session_id,
  title: r.title,
  problem: r.problem,
  language: r.language,
  starterCode: r.starter_code,
  dueAt: r.due_at,
  status: r.status,
  draftCode: r.draft_code,
  draftAt: r.draft_at,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});
const TEST_COLUMNS = 'id, homework_id, name, input, expected, hidden, position';
type TestRow = { id: string; homework_id: string; name: string; input: string; expected: string; hidden: boolean; position: number };
const testFromRow = (r: TestRow): HomeworkTest => ({ id: r.id, homeworkId: r.homework_id, name: r.name, input: r.input, expected: r.expected, hidden: r.hidden, position: r.position });
const SUB_COLUMNS = 'id, homework_id, code, results, passed, total, verified_at, verified_passed, submitted_at';
type SubRow = { id: string; homework_id: string; code: string; results: TestResult[]; passed: number; total: number; verified_at: string | null; verified_passed: number | null; submitted_at: string };
const subFromRow = (r: SubRow): Submission => ({ id: r.id, homeworkId: r.homework_id, code: r.code, results: r.results ?? [], passed: r.passed, total: r.total, verifiedAt: r.verified_at, verifiedPassed: r.verified_passed, submittedAt: r.submitted_at });
const COMMENT_COLUMNS = 'id, submission_id, parent_id, author_id, line, body, resolved, created_at';
type CommentRow = { id: string; submission_id: string; parent_id: string | null; author_id: string | null; line: number | null; body: string; resolved: boolean; created_at: string };
const commentFromRow = (r: CommentRow): HomeworkComment => ({ id: r.id, submissionId: r.submission_id, parentId: r.parent_id, authorId: r.author_id, line: r.line, body: r.body, resolved: r.resolved, createdAt: r.created_at });

const testRows = (homeworkId: string, t: Omit<HomeworkTest, 'id' | 'homeworkId'>[]) => t.map((x) => ({ homework_id: homeworkId, name: x.name, input: x.input, expected: x.expected, hidden: x.hidden, position: x.position }));

export function supabaseHomeworkStore(db: SupabaseClient, clock: () => Date = () => new Date()): HomeworkStore {
  const fail = (what: string) => new HttpError(500, 'db_error', `Could not ${what}`);
  return {
    async list(f) {
      let q = db.from('homework').select(HW_COLUMNS);
      if (f.mentorId) q = q.eq('mentor_id', f.mentorId);
      if (f.studentId) q = q.eq('student_id', f.studentId);
      const { data, error } = await q.order('created_at', { ascending: false }).limit(500);
      if (error) throw fail('load the homework');
      return (data as HwRow[]).map(hwFromRow);
    },
    async get(id) {
      const { data, error } = await db.from('homework').select(HW_COLUMNS).eq('id', id).maybeSingle();
      if (error) throw fail('load the homework');
      return data ? hwFromRow(data as HwRow) : null;
    },
    async add(h, t) {
      const { data, error } = await db
        .from('homework')
        .insert({ mentor_id: h.mentorId, student_id: h.studentId, session_id: h.sessionId, title: h.title, problem: h.problem, language: h.language, starter_code: h.starterCode, due_at: h.dueAt })
        .select(HW_COLUMNS)
        .single();
      if (error) throw fail('save the homework');
      const row = hwFromRow(data as HwRow);
      const { error: e2 } = await db.from('homework_tests').insert(testRows(row.id, t));
      if (e2) {
        await db.from('homework').delete().eq('id', row.id);
        throw fail('save the tests');
      }
      return row;
    },
    async update(id, p) {
      const row: Record<string, unknown> = { updated_at: clock().toISOString() };
      if (p.title !== undefined) row.title = p.title;
      if (p.problem !== undefined) row.problem = p.problem;
      if (p.starterCode !== undefined) row.starter_code = p.starterCode;
      if (p.dueAt !== undefined) row.due_at = p.dueAt;
      if (p.status !== undefined) row.status = p.status;
      if (p.draftCode !== undefined) row.draft_code = p.draftCode;
      if (p.draftAt !== undefined) row.draft_at = p.draftAt;
      const { data, error } = await db.from('homework').update(row).eq('id', id).select(HW_COLUMNS).single();
      if (error) throw fail('save the homework');
      return hwFromRow(data as HwRow);
    },
    async remove(id) {
      const { error } = await db.from('homework').delete().eq('id', id);
      if (error) throw fail('delete the homework');
    },
    async tests(homeworkId) {
      const { data, error } = await db.from('homework_tests').select(TEST_COLUMNS).eq('homework_id', homeworkId).order('position');
      if (error) throw fail('load the tests');
      return (data as TestRow[]).map(testFromRow);
    },
    async replaceTests(homeworkId, t) {
      const { error } = await db.from('homework_tests').delete().eq('homework_id', homeworkId);
      if (error) throw fail('save the tests');
      const { data, error: e2 } = await db.from('homework_tests').insert(testRows(homeworkId, t)).select(TEST_COLUMNS);
      if (e2) throw fail('save the tests');
      return (data as TestRow[]).map(testFromRow).sort((a, b) => a.position - b.position);
    },
    async submissions(homeworkId) {
      const { data, error } = await db.from('homework_submissions').select(SUB_COLUMNS).eq('homework_id', homeworkId).order('submitted_at', { ascending: false }).limit(MAX_SUBMISSIONS + 5);
      if (error) throw fail('load the submissions');
      return (data as SubRow[]).map(subFromRow);
    },
    async getSubmission(id) {
      const { data, error } = await db.from('homework_submissions').select(SUB_COLUMNS).eq('id', id).maybeSingle();
      if (error) throw fail('load the submission');
      return data ? subFromRow(data as SubRow) : null;
    },
    async addSubmission(s) {
      const { data, error } = await db
        .from('homework_submissions')
        .insert({ homework_id: s.homeworkId, code: s.code, results: s.results, passed: s.passed, total: s.total })
        .select(SUB_COLUMNS)
        .single();
      if (error) throw fail('save the submission');
      return subFromRow(data as SubRow);
    },
    async verify(id, passed, at) {
      const { data, error } = await db.from('homework_submissions').update({ verified_passed: passed, verified_at: at }).eq('id', id).select(SUB_COLUMNS).single();
      if (error) throw fail('save the check');
      return subFromRow(data as SubRow);
    },
    async comments(ids) {
      if (!ids.length) return [];
      const { data, error } = await db.from('homework_comments').select(COMMENT_COLUMNS).in('submission_id', ids).order('created_at').limit(MAX_COMMENTS * 4);
      if (error) throw fail('load the comments');
      return (data as CommentRow[]).map(commentFromRow);
    },
    async getComment(id) {
      const { data, error } = await db.from('homework_comments').select(COMMENT_COLUMNS).eq('id', id).maybeSingle();
      if (error) throw fail('load the comment');
      return data ? commentFromRow(data as CommentRow) : null;
    },
    async addComment(c) {
      const { data, error } = await db
        .from('homework_comments')
        .insert({ submission_id: c.submissionId, parent_id: c.parentId, author_id: c.authorId, line: c.line, body: c.body })
        .select(COMMENT_COLUMNS)
        .single();
      if (error) throw fail('save the comment');
      return commentFromRow(data as CommentRow);
    },
    async resolve(id, resolved) {
      const { data, error } = await db.from('homework_comments').update({ resolved }).eq('id', id).select(COMMENT_COLUMNS).single();
      if (error) throw fail('save the comment');
      return commentFromRow(data as CommentRow);
    },
  };
}

// ── In memory (tests) ───────────────────────────────────────────────────────

export function memoryHomeworkStore(clock: () => Date = () => new Date()) {
  const homework = new Map<string, Homework>();
  const testsBy = new Map<string, HomeworkTest[]>();
  const subs = new Map<string, Submission>();
  const comments = new Map<string, HomeworkComment>();
  let tick = 0;
  // Distinct, increasing times so "newest first" is well defined within one fake clock tick.
  const stamp = () => new Date(clock().getTime() + tick++).toISOString();
  const store: HomeworkStore = {
    async list(f) {
      return [...homework.values()]
        .filter((h) => (!f.mentorId || h.mentorId === f.mentorId) && (!f.studentId || h.studentId === f.studentId))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map((h) => ({ ...h }));
    },
    async get(id) {
      const h = homework.get(id);
      return h ? { ...h } : null;
    },
    async add(h, t) {
      const at = stamp();
      const row: Homework = { ...h, id: randomUUID(), status: 'assigned', draftCode: null, draftAt: null, createdAt: at, updatedAt: at };
      homework.set(row.id, row);
      await store.replaceTests(row.id, t);
      return { ...row };
    },
    async update(id, p) {
      const h = homework.get(id);
      if (!h) throw new HttpError(500, 'db_error', 'Could not save the homework');
      const defined = Object.fromEntries(Object.entries(p).filter(([, v]) => v !== undefined));
      Object.assign(h, defined, { updatedAt: stamp() });
      return { ...h };
    },
    async remove(id) {
      homework.delete(id);
      testsBy.delete(id);
      for (const s of [...subs.values()].filter((x) => x.homeworkId === id)) {
        subs.delete(s.id);
        for (const c of [...comments.values()].filter((x) => x.submissionId === s.id)) comments.delete(c.id);
      }
    },
    async tests(homeworkId) {
      return (testsBy.get(homeworkId) ?? []).map((t) => ({ ...t }));
    },
    async replaceTests(homeworkId, t) {
      const rows = t.map((x) => ({ ...x, id: randomUUID(), homeworkId }));
      testsBy.set(homeworkId, rows);
      return rows.map((r) => ({ ...r }));
    },
    async submissions(homeworkId) {
      return [...subs.values()]
        .filter((s) => s.homeworkId === homeworkId)
        .sort((a, b) => b.submittedAt.localeCompare(a.submittedAt))
        .map((s) => structuredClone(s));
    },
    async getSubmission(id) {
      const s = subs.get(id);
      return s ? structuredClone(s) : null;
    },
    async addSubmission(s) {
      const row: Submission = { ...structuredClone(s), id: randomUUID(), verifiedAt: null, verifiedPassed: null, submittedAt: stamp() };
      subs.set(row.id, row);
      return structuredClone(row);
    },
    async verify(id, passed, at) {
      const s = subs.get(id)!;
      s.verifiedPassed = passed;
      s.verifiedAt = at;
      return structuredClone(s);
    },
    async comments(ids) {
      return [...comments.values()].filter((c) => ids.includes(c.submissionId)).map((c) => ({ ...c }));
    },
    async getComment(id) {
      const c = comments.get(id);
      return c ? { ...c } : null;
    },
    async addComment(c) {
      const row: HomeworkComment = { ...c, id: randomUUID(), resolved: false, createdAt: stamp() };
      comments.set(row.id, row);
      return { ...row };
    },
    async resolve(id, resolved) {
      const c = comments.get(id)!;
      c.resolved = resolved;
      return { ...c };
    },
  };
  return Object.assign(store, { homework, subs });
}
