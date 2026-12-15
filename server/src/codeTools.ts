import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { HttpError } from './errors.ts';
import type { CurrentUser } from './middleware.ts';
import type { Session } from './sessions.ts';

// Code tools (step 9C), the stored parts:
//   test cases   an input (stdin) and the output it should print; both people write them before or
//                during the session, and "Run all" runs them in the browser
//   comments     the mentor's review threads on lines of the shared code; both people reply
// Each change answers with the whole list and sends it to the room (tests:changed, comments:changed).
// The results of a test run are not stored: they are shared over the socket (tests:result).

export type TestCase = {
  id: string;
  sessionId: string;
  name: string;
  input: string;
  expected: string;
  position: number;
  createdById: string | null;
  createdAt: string;
  updatedAt: string;
};

export type CodeComment = {
  id: string;
  sessionId: string;
  parentId: string | null;
  authorId: string | null;
  // The file the thread is on (step 9D; 'main' is the first file). Replies carry their thread's.
  fileId: string;
  // A Yjs relative position (base64) so the thread follows its line as the code changes.
  anchor: string | null;
  line: number | null;
  quote: string;
  body: string;
  resolved: boolean;
  createdAt: string;
  updatedAt: string;
};

export const MAX_TESTS = 30;
export const MAX_COMMENTS = 300;
export const MAX_TEST_TEXT = 10_000;

export const testAddSchema = z
  .object({
    name: z.string().trim().max(80).default(''),
    input: z.string().max(MAX_TEST_TEXT).default(''),
    expected: z.string().max(MAX_TEST_TEXT).default(''),
  })
  .strict();
export const testPatchSchema = z
  .object({ name: z.string().trim().max(80).optional(), input: z.string().max(MAX_TEST_TEXT).optional(), expected: z.string().max(MAX_TEST_TEXT).optional() })
  .strict()
  .refine((p) => p.name !== undefined || p.input !== undefined || p.expected !== undefined, 'Nothing to change');

const body = z.string().trim().min(1).max(2000);
export const commentAddSchema = z.union([
  z
    .object({
      fileId: z.string().regex(/^[a-z0-9]{1,16}$/).default('main'),
      anchor: z.string().max(400).regex(/^[A-Za-z0-9+/=]*$/).nullable().default(null),
      line: z.number().int().min(1).max(100_000),
      quote: z.string().max(300).default(''),
      body,
    })
    .strict(),
  z.object({ parentId: z.string().min(1).max(64), body }).strict(),
]);
export const commentPatchSchema = z.object({ resolved: z.boolean() }).strict();

// A test run, shared over the socket so both people see the same ticks and crosses.
export type TestStatus = 'pass' | 'fail' | 'error' | 'timeout';
const testRunSchema = z.object({
  sessionId: z.string().min(1).max(64),
  results: z
    .array(
      z.object({
        id: z.string().min(1).max(64),
        status: z.enum(['pass', 'fail', 'error', 'timeout']),
        output: z.string().max(4000),
        durationMs: z.number().int().min(0).max(600_000),
      }),
    )
    .max(MAX_TESTS),
});
export type TestRun = z.infer<typeof testRunSchema> & { by: string; at: string };
export const parseTestRun = (p: unknown) => {
  const r = testRunSchema.safeParse(p);
  return r.success ? r.data : null;
};

export interface CodeToolsStore {
  listTests(sessionId: string): Promise<TestCase[]>;
  addTest(t: { sessionId: string; name: string; input: string; expected: string; position: number; createdById: string }): Promise<TestCase>;
  updateTest(sessionId: string, id: string, patch: { name?: string; input?: string; expected?: string }): Promise<TestCase | null>;
  removeTest(sessionId: string, id: string): Promise<boolean>;
  listComments(sessionId: string): Promise<CodeComment[]>;
  addComment(c: { sessionId: string; parentId: string | null; authorId: string; fileId: string; anchor: string | null; line: number | null; quote: string; body: string }): Promise<CodeComment>;
  setResolved(sessionId: string, id: string, resolved: boolean): Promise<CodeComment | null>;
  removeComment(sessionId: string, id: string): Promise<boolean>;
}

type SessionLookup = { membership(userId: string, id: string): Promise<Session | null> };
export type CodeToolsChange = 'tests' | 'comments';

export function createCodeTools(deps: {
  store: CodeToolsStore;
  sessions: SessionLookup;
  onChange?: (sessionId: string, what: CodeToolsChange, items: TestCase[] | CodeComment[]) => void;
}) {
  async function member(user: CurrentUser, id: string) {
    const s = await deps.sessions.membership(user.id, id);
    if (!s) throw new HttpError(404, 'session_not_found', 'Session not found');
    return s;
  }
  // Test cases are written before or during the session; after it they are kept as they were.
  async function testsEditable(user: CurrentUser, id: string) {
    const s = await member(user, id);
    if (s.status === 'ended' || s.status === 'cancelled') throw new HttpError(409, 'session_over', 'This session is over; its test cases can no longer be changed');
    return s;
  }
  // Review comments also work after the session (reviewing the final code is the point).
  async function commentable(user: CurrentUser, id: string) {
    const s = await member(user, id);
    if (s.status === 'cancelled') throw new HttpError(409, 'session_over', 'This session was cancelled');
    return s;
  }
  async function testsChanged(id: string) {
    const items = await deps.store.listTests(id);
    deps.onChange?.(id, 'tests', items);
    return items;
  }
  async function commentsChanged(id: string) {
    const items = await deps.store.listComments(id);
    deps.onChange?.(id, 'comments', items);
    return items;
  }

  return {
    async tests(user: CurrentUser, id: string) {
      await member(user, id);
      return deps.store.listTests(id);
    },
    async addTest(user: CurrentUser, id: string, t: { name: string; input: string; expected: string }) {
      await testsEditable(user, id);
      const items = await deps.store.listTests(id);
      if (items.length >= MAX_TESTS) throw new HttpError(422, 'tests_full', `A session can have up to ${MAX_TESTS} test cases`);
      const position = items.reduce((max, i) => Math.max(max, i.position), -1) + 1;
      await deps.store.addTest({ sessionId: id, ...t, position, createdById: user.id });
      return testsChanged(id);
    },
    async updateTest(user: CurrentUser, id: string, testId: string, patch: { name?: string; input?: string; expected?: string }) {
      await testsEditable(user, id);
      if (!(await deps.store.updateTest(id, testId, patch))) throw new HttpError(404, 'test_not_found', 'That test case is gone');
      return testsChanged(id);
    },
    async removeTest(user: CurrentUser, id: string, testId: string) {
      await testsEditable(user, id);
      if (!(await deps.store.removeTest(id, testId))) throw new HttpError(404, 'test_not_found', 'That test case is gone');
      return testsChanged(id);
    },

    async comments(user: CurrentUser, id: string) {
      await member(user, id);
      return deps.store.listComments(id);
    },
    // A new thread (mentor only) on a line, or a reply to a thread (either person).
    async addComment(user: CurrentUser, id: string, input: z.infer<typeof commentAddSchema>) {
      await commentable(user, id);
      const all = await deps.store.listComments(id);
      if (all.length >= MAX_COMMENTS) throw new HttpError(422, 'comments_full', `A session can have up to ${MAX_COMMENTS} comments`);
      if ('parentId' in input) {
        const parent = all.find((c) => c.id === input.parentId && c.parentId === null);
        if (!parent) throw new HttpError(404, 'thread_not_found', 'That thread is gone');
        await deps.store.addComment({ sessionId: id, parentId: parent.id, authorId: user.id, fileId: parent.fileId, anchor: null, line: null, quote: '', body: input.body });
        // A reply reopens a resolved thread: there is something new to read.
        if (parent.resolved) await deps.store.setResolved(id, parent.id, false);
      } else {
        if (user.profile.role !== 'mentor') throw new HttpError(403, 'mentor_only', 'Only the mentor starts review threads; reply to one instead');
        await deps.store.addComment({ sessionId: id, parentId: null, authorId: user.id, fileId: input.fileId, anchor: input.anchor, line: input.line, quote: input.quote, body: input.body });
      }
      return commentsChanged(id);
    },
    // The mentor, or whoever started the thread, marks it resolved (or opens it again).
    async resolveThread(user: CurrentUser, id: string, commentId: string, resolved: boolean) {
      await commentable(user, id);
      const thread = (await deps.store.listComments(id)).find((c) => c.id === commentId && c.parentId === null);
      if (!thread) throw new HttpError(404, 'thread_not_found', 'That thread is gone');
      if (user.profile.role !== 'mentor' && thread.authorId !== user.id) throw new HttpError(403, 'not_allowed', 'Only the mentor can resolve this thread');
      await deps.store.setResolved(id, commentId, resolved);
      return commentsChanged(id);
    },
    // Your own comments only; removing a thread's first comment removes its replies too.
    async removeComment(user: CurrentUser, id: string, commentId: string) {
      await commentable(user, id);
      const c = (await deps.store.listComments(id)).find((x) => x.id === commentId);
      if (!c || c.authorId !== user.id) throw new HttpError(404, 'comment_not_found', 'That comment is gone or is not yours');
      await deps.store.removeComment(id, commentId);
      return commentsChanged(id);
    },
  };
}
export type CodeTools = ReturnType<typeof createCodeTools>;

// ── Storage ──
type TestRow = { id: string; session_id: string; name: string; input: string; expected: string; position: number; created_by: string | null; created_at: string; updated_at: string };
type CommentRow = {
  id: string;
  session_id: string;
  parent_id: string | null;
  author_id: string | null;
  file_id: string;
  anchor: string | null;
  line: number | null;
  quote: string;
  body: string;
  resolved: boolean;
  created_at: string;
  updated_at: string;
};
const TEST_COLUMNS = 'id, session_id, name, input, expected, position, created_by, created_at, updated_at';
const COMMENT_COLUMNS = 'id, session_id, parent_id, author_id, file_id, anchor, line, quote, body, resolved, created_at, updated_at';
const testFromRow = (r: TestRow): TestCase => ({
  id: r.id,
  sessionId: r.session_id,
  name: r.name,
  input: r.input,
  expected: r.expected,
  position: r.position,
  createdById: r.created_by,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});
const commentFromRow = (r: CommentRow): CodeComment => ({
  id: r.id,
  sessionId: r.session_id,
  parentId: r.parent_id,
  authorId: r.author_id,
  fileId: r.file_id ?? 'main',
  anchor: r.anchor,
  line: r.line,
  quote: r.quote,
  body: r.body,
  resolved: r.resolved,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});
const UUID = /^[0-9a-f-]{36}$/i;

export function supabaseCodeToolsStore(db: SupabaseClient): CodeToolsStore {
  const fail = (what: string): never => {
    throw new HttpError(500, 'db_error', `Could not ${what}`);
  };
  return {
    async listTests(sessionId) {
      const { data, error } = await db.from('session_test_cases').select(TEST_COLUMNS).eq('session_id', sessionId).order('position').order('created_at');
      if (error) fail('load the test cases');
      return (data as TestRow[]).map(testFromRow);
    },
    async addTest(t) {
      const { data, error } = await db
        .from('session_test_cases')
        .insert({ session_id: t.sessionId, name: t.name, input: t.input, expected: t.expected, position: t.position, created_by: t.createdById })
        .select(TEST_COLUMNS)
        .single();
      if (error) fail('save the test case');
      return testFromRow(data as TestRow);
    },
    async updateTest(sessionId, id, patch) {
      if (!UUID.test(id)) return null;
      const { data, error } = await db
        .from('session_test_cases')
        .update({ ...patch, updated_at: new Date().toISOString() })
        .eq('session_id', sessionId)
        .eq('id', id)
        .select(TEST_COLUMNS)
        .maybeSingle();
      if (error) fail('change the test case');
      return data ? testFromRow(data as TestRow) : null;
    },
    async removeTest(sessionId, id) {
      if (!UUID.test(id)) return false;
      const { data, error } = await db.from('session_test_cases').delete().eq('session_id', sessionId).eq('id', id).select('id');
      if (error) fail('remove the test case');
      return (data ?? []).length > 0;
    },
    async listComments(sessionId) {
      const { data, error } = await db.from('session_code_comments').select(COMMENT_COLUMNS).eq('session_id', sessionId).order('created_at').limit(MAX_COMMENTS + 10);
      if (error) fail('load the comments');
      return (data as CommentRow[]).map(commentFromRow);
    },
    async addComment(c) {
      const { data, error } = await db
        .from('session_code_comments')
        .insert({ session_id: c.sessionId, parent_id: c.parentId, author_id: c.authorId, file_id: c.fileId, anchor: c.anchor, line: c.line, quote: c.quote, body: c.body })
        .select(COMMENT_COLUMNS)
        .single();
      if (error) fail('save the comment');
      return commentFromRow(data as CommentRow);
    },
    async setResolved(sessionId, id, resolved) {
      if (!UUID.test(id)) return null;
      const { data, error } = await db
        .from('session_code_comments')
        .update({ resolved, updated_at: new Date().toISOString() })
        .eq('session_id', sessionId)
        .eq('id', id)
        .select(COMMENT_COLUMNS)
        .maybeSingle();
      if (error) fail('change the thread');
      return data ? commentFromRow(data as CommentRow) : null;
    },
    async removeComment(sessionId, id) {
      if (!UUID.test(id)) return false;
      const { data, error } = await db.from('session_code_comments').delete().eq('session_id', sessionId).eq('id', id).select('id');
      if (error) fail('remove the comment');
      return (data ?? []).length > 0;
    },
  };
}

export function memoryCodeToolsStore() {
  const tests: TestCase[] = [];
  const comments: CodeComment[] = [];
  let n = 0;
  let tick = 0;
  const id = () => `00000000-0000-4000-9000-${String(++n).padStart(12, '0')}`;
  // Strictly increasing times so "oldest first" is stable in tests.
  const at = () => new Date(Date.UTC(2026, 11, 9, 10, 0, 0, ++tick)).toISOString();
  const store: CodeToolsStore & { tests: TestCase[]; comments: CodeComment[] } = {
    tests,
    comments,
    async listTests(sessionId) {
      return structuredClone(tests.filter((t) => t.sessionId === sessionId).sort((a, b) => a.position - b.position || a.createdAt.localeCompare(b.createdAt)));
    },
    async addTest(t) {
      const now = at();
      const saved: TestCase = { id: id(), ...t, createdAt: now, updatedAt: now };
      tests.push(saved);
      return structuredClone(saved);
    },
    async updateTest(sessionId, testId, patch) {
      const t = tests.find((x) => x.sessionId === sessionId && x.id === testId);
      if (!t) return null;
      Object.assign(t, patch, { updatedAt: at() });
      return structuredClone(t);
    },
    async removeTest(sessionId, testId) {
      const i = tests.findIndex((x) => x.sessionId === sessionId && x.id === testId);
      if (i < 0) return false;
      tests.splice(i, 1);
      return true;
    },
    async listComments(sessionId) {
      return structuredClone(comments.filter((c) => c.sessionId === sessionId).sort((a, b) => a.createdAt.localeCompare(b.createdAt)));
    },
    async addComment(c) {
      const now = at();
      const saved: CodeComment = { id: id(), ...c, resolved: false, createdAt: now, updatedAt: now };
      comments.push(saved);
      return structuredClone(saved);
    },
    async setResolved(sessionId, commentId, resolved) {
      const c = comments.find((x) => x.sessionId === sessionId && x.id === commentId);
      if (!c) return null;
      c.resolved = resolved;
      c.updatedAt = at();
      return structuredClone(c);
    },
    async removeComment(sessionId, commentId) {
      const i = comments.findIndex((x) => x.sessionId === sessionId && x.id === commentId);
      if (i < 0) return false;
      const [gone] = comments.splice(i, 1);
      // Like "on delete cascade": a thread's replies go with it.
      for (let j = comments.length - 1; j >= 0; j -= 1) if (comments[j].parentId === gone.id) comments.splice(j, 1);
      return true;
    },
  };
  return store;
}
