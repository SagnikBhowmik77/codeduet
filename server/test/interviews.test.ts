import { test, after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { fakeWorld, json, profile, startServer } from './helpers.ts';
import { problemCode } from '../src/interviews.ts';

const TWO_SUM = {
  title: 'Two Sum',
  prompt: 'Given nums and target, return the indexes of the two numbers that add up to target.',
  difficulty: 'easy',
  topics: ['Arrays', 'hashing', 'arrays'],
  starterPython: 'def two_sum(nums, target):\n    pass\n',
  starterJavascript: 'function twoSum(nums, target) {\n}\n',
  interviewerNotes: 'Expect the hash map answer in O(n).',
};
const SCORES = {
  problem_solving: { score: 4, note: 'Found the hash map idea quickly' },
  communication: { score: 5, note: '' },
  code_quality: { score: 3, note: 'Names could be clearer' },
  edge_cases: { score: 2, note: 'Missed the empty list' },
};

describe('the problem as code', () => {
  test('a comment above the starter, in the language', () => {
    assert.equal(problemCode({ title: 'T', prompt: 'a\n\nb' }, 'python', 'x = 1\n\n'), '# T\n#\n# a\n#\n# b\n\nx = 1\n');
    assert.equal(problemCode({ title: 'T', prompt: 'a' }, 'javascript', ''), '// T\n//\n// a\n\n');
  });
});

describe('mock interviews', () => {
  let world: Awaited<ReturnType<typeof fakeWorld>>;
  let api: Awaited<ReturnType<typeof startServer>>;
  const tokens: Record<string, string> = {};

  before(async () => {
    world = await fakeWorld([
      profile('mentor-1', 'mentor', 'Asha Mentor'),
      profile('mentor-2', 'mentor', 'Other Mentor'),
      profile('student-1', 'student', 'Ravi Student'),
    ]);
    api = await startServer(world.deps, world);
    for (const id of ['mentor-1', 'mentor-2', 'student-1']) tokens[id] = await world.sign({ sub: id });
  });
  after(() => api.close());

  const call = (who: string, method: string, path: string, body?: unknown) =>
    fetch(`${api.base}/api${path}`, {
      method,
      headers: { authorization: `Bearer ${tokens[who]}`, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    }).then(async (r) => (r.status === 204 ? { status: 204, body: null } : json(r)));

  async function session({ start = false, template = 'mock_interview' as string | undefined } = {}) {
    const created = await call('mentor-1', 'POST', '/sessions', { title: 'Interview', language: 'python', durationMinutes: 60, ...(template ? { template } : {}) });
    const id = created.body.session.id as string;
    await call('student-1', 'POST', `/sessions/invite/${created.body.session.joinCode}/join`);
    if (start) await call('mentor-1', 'POST', `/sessions/${id}/start`);
    return id;
  }
  const wait = async (check: () => boolean) => {
    for (let i = 0; i < 50 && !check(); i++) await new Promise((r) => setTimeout(r, 10));
  };

  test('question bank: each mentor has their own; students have none', async () => {
    const added = await call('mentor-1', 'POST', '/questions', TWO_SUM);
    assert.equal(added.status, 201);
    assert.deepEqual(added.body.question.topics, ['arrays', 'hashing'], 'topics are lower case and kept once');
    const qid = added.body.question.id as string;

    assert.equal((await call('mentor-1', 'GET', '/questions')).body.items.length, 1);
    assert.equal((await call('mentor-2', 'GET', '/questions')).body.items.length, 0);
    assert.equal((await call('student-1', 'GET', '/questions')).status, 403);
    assert.equal((await call('mentor-2', 'PATCH', `/questions/${qid}`, { title: 'Mine now' })).status, 404);
    assert.equal((await call('mentor-1', 'POST', '/questions', { ...TWO_SUM, difficulty: 'impossible' })).status, 400);
    assert.equal((await call('mentor-1', 'PATCH', `/questions/${qid}`, {})).status, 400);

    const patched = await call('mentor-1', 'PATCH', `/questions/${qid}`, { difficulty: 'medium' });
    assert.equal(patched.body.question.difficulty, 'medium');
    assert.equal(patched.body.question.title, 'Two Sum');

    const extra = await call('mentor-1', 'POST', '/questions', { title: 'Throwaway', prompt: 'x', difficulty: 'hard' });
    assert.equal((await call('mentor-2', 'DELETE', `/questions/${extra.body.question.id}`)).status, 404);
    assert.equal((await call('mentor-1', 'DELETE', `/questions/${extra.body.question.id}`)).status, 204);
    assert.equal((await call('mentor-1', 'GET', '/questions')).body.items.length, 1);
  });

  test('the problem stays hidden until revealed, then goes into the editor', async () => {
    const qid = (await call('mentor-1', 'GET', '/questions')).body.items[0].id as string;
    const id = await session();
    const s = api.socket(tokens['student-1']);
    await new Promise<void>((resolve) => s.once('hello', () => resolve()));

    assert.equal((await call('student-1', 'PUT', `/sessions/${id}/interview`, { questionId: qid })).status, 403);
    assert.equal((await call('mentor-2', 'PUT', `/sessions/${id}/interview`, { questionId: qid })).status, 404, 'not their session');
    const chosen = await call('mentor-1', 'PUT', `/sessions/${id}/interview`, { questionId: qid, minutes: 30 });
    assert.equal(chosen.status, 200);
    assert.equal(chosen.body.interview.title, 'Two Sum');
    assert.equal(chosen.body.interview.interviewerNotes, TWO_SUM.interviewerNotes);
    assert.equal(chosen.body.canEdit, true);

    const hidden = await call('student-1', 'GET', `/sessions/${id}/interview`);
    assert.equal(hidden.body.interview.title, '');
    assert.equal(hidden.body.interview.prompt, '');
    assert.equal(hidden.body.interview.difficulty, null);
    assert.equal(hidden.body.interview.interviewerNotes, '');
    assert.equal(hidden.body.interview.questionId, null);
    assert.equal(hidden.body.interview.minutes, 30);
    assert.doesNotMatch(JSON.stringify(hidden.body), /Two Sum|hash map/);

    const early = await call('mentor-1', 'POST', `/sessions/${id}/interview/reveal`);
    assert.equal(early.status, 409);
    assert.equal(early.body.error.code, 'not_live');

    await call('mentor-1', 'POST', `/sessions/${id}/start`);
    await s.emitWithAck('session:enter', { sessionId: id });
    const news: string[] = [];
    s.on('interview:changed', (m: { sessionId: string }) => news.push(m.sessionId));
    const lines: string[] = [];
    s.on('chat:message', (m: { message: { body: string } }) => lines.push(m.message.body));

    assert.equal((await call('student-1', 'POST', `/sessions/${id}/interview/reveal`)).status, 403);
    const revealed = await call('mentor-1', 'POST', `/sessions/${id}/interview/reveal`);
    assert.equal(revealed.status, 200);
    assert.ok(revealed.body.interview.revealedAt);
    assert.equal(revealed.body.canEdit, false);
    assert.equal(revealed.body.canScore, true);
    await wait(() => news.length > 0 && lines.length > 0);
    assert.deepEqual(news, [id]);
    assert.ok(lines.includes('The interview has started: Two Sum (30 min)'));

    const seen = await call('student-1', 'GET', `/sessions/${id}/interview`);
    assert.equal(seen.body.interview.title, 'Two Sum');
    assert.match(seen.body.interview.prompt, /indexes of the two numbers/);
    assert.deepEqual(seen.body.interview.topics, ['arrays', 'hashing']);
    assert.equal(seen.body.interview.interviewerNotes, '', 'the notes are never shown to the student');

    const code = await world.editor.current(id);
    assert.match(code!.content, /^# Two Sum\n#\n# Given nums and target/);
    assert.match(code!.content, /def two_sum\(nums, target\):/);

    const again = await call('mentor-1', 'PUT', `/sessions/${id}/interview`, { questionId: qid });
    assert.equal(again.status, 409);
    assert.equal(again.body.error.code, 'already_revealed');
    assert.equal((await call('mentor-1', 'DELETE', `/sessions/${id}/interview`)).status, 409);
  });

  test('scores: drafts stay with the mentor; the student sees the report after the session', async () => {
    const id = await session({ start: true });
    const notYet = await call('mentor-1', 'PUT', `/sessions/${id}/interview/score`, { scores: SCORES });
    assert.equal(notYet.status, 409, 'nothing to score before an interview');
    await call('mentor-1', 'PUT', `/sessions/${id}/interview`, { title: 'FizzBuzz', prompt: 'Print 1 to n, Fizz for 3s, Buzz for 5s.', difficulty: 'easy' });
    await call('mentor-1', 'POST', `/sessions/${id}/interview/reveal`);

    const finished = await call('mentor-1', 'POST', `/sessions/${id}/interview/finish`);
    assert.ok(finished.body.interview.finishedAt);
    assert.equal((await call('student-1', 'PUT', `/sessions/${id}/interview/score`, { scores: SCORES })).status, 403);
    assert.equal((await call('mentor-1', 'PUT', `/sessions/${id}/interview/score`, { scores: { communication: { score: 9 } } })).status, 400);
    assert.equal((await call('mentor-1', 'PUT', `/sessions/${id}/interview/score`, { scores: { charm: { score: 3 } } })).status, 400);

    const draft = await call('mentor-1', 'PUT', `/sessions/${id}/interview/score`, { scores: { communication: { score: 4 } } });
    assert.equal(draft.status, 200);
    assert.deepEqual(draft.body.interview.scores, { communication: { score: 4, note: '' } });

    const saved = await call('mentor-1', 'PUT', `/sessions/${id}/interview/score`, { scores: SCORES, recommendation: 'lean_yes', feedback: 'Good start. Practise edge cases.' });
    assert.deepEqual(saved.body.interview.scores, SCORES);
    assert.equal(saved.body.interview.recommendation, 'lean_yes');

    const during = await call('student-1', 'GET', `/sessions/${id}/interview`);
    assert.equal(during.body.interview.scores, null);
    assert.equal(during.body.interview.feedback, '');
    assert.equal(during.body.reportReady, false);

    await call('mentor-1', 'POST', `/sessions/${id}/end`);
    const report = await call('student-1', 'GET', `/sessions/${id}/interview`);
    assert.equal(report.body.reportReady, true);
    assert.deepEqual(report.body.interview.scores, SCORES);
    assert.equal(report.body.interview.recommendation, 'lean_yes');
    assert.equal(report.body.interview.feedback, 'Good start. Practise edge cases.');
    assert.equal(report.body.interview.title, 'FizzBuzz');

    // The mentor can still improve the scores after the session.
    const later = await call('mentor-1', 'PUT', `/sessions/${id}/interview/score`, { scores: { ...SCORES, edge_cases: { score: 3, note: '' } }, recommendation: 'yes' });
    assert.equal(later.status, 200);
    assert.equal((await call('mentor-1', 'PUT', `/sessions/${id}/interview`, { title: 'X', prompt: 'y', difficulty: 'easy' })).status, 409);
  });

  test('scoring stops the clock; code already written is left alone; a pick can be removed', async () => {
    const id = await session({ start: true, template: undefined });
    await world.editor.restore(id, 'print("my own work")\n', 'python');
    await call('mentor-1', 'PUT', `/sessions/${id}/interview`, { title: 'Reverse', prompt: 'Reverse a string.', difficulty: 'easy' });
    await call('mentor-1', 'POST', `/sessions/${id}/interview/reveal`);
    assert.equal((await world.editor.current(id))!.content, 'print("my own work")\n');
    const scored = await call('mentor-1', 'PUT', `/sessions/${id}/interview/score`, { scores: SCORES });
    assert.ok(scored.body.interview.finishedAt, 'scoring ends the interview');

    const other = await session({ start: true });
    await call('mentor-1', 'PUT', `/sessions/${other}/interview`, { title: 'Reverse', prompt: 'Reverse a string.', difficulty: 'easy' });
    const cleared = await call('mentor-1', 'DELETE', `/sessions/${other}/interview`);
    assert.equal(cleared.body.interview, null);
    assert.equal((await call('mentor-1', 'POST', `/sessions/${other}/interview/reveal`)).body.error.code, 'no_problem');
    assert.ok(world.interviewEvents.includes(other));
  });

  test('without a template, the editor’s first text is replaced too', async () => {
    const id = await session({ start: true, template: undefined });
    await world.editor.restore(id, '# Shared editor: you both see every keystroke, live.\n# Write Python here.\n\n', 'python');
    await call('mentor-1', 'PUT', `/sessions/${id}/interview`, { title: 'Reverse', prompt: 'Reverse a string.', difficulty: 'easy' });
    await call('mentor-1', 'POST', `/sessions/${id}/interview/reveal`);
    assert.equal((await world.editor.current(id))!.content, '# Reverse\n#\n# Reverse a string.\n\n');
  });

  test('a deleted bank question leaves the interview as it was', async () => {
    const q = await call('mentor-1', 'POST', '/questions', { title: 'Gone soon', prompt: 'p', difficulty: 'hard' });
    const id = await session();
    await call('mentor-1', 'PUT', `/sessions/${id}/interview`, { questionId: q.body.question.id });
    await call('mentor-1', 'DELETE', `/questions/${q.body.question.id}`);
    const view = await call('mentor-1', 'GET', `/sessions/${id}/interview`);
    assert.equal(view.body.interview.title, 'Gone soon');
    assert.equal(view.body.interview.questionId, null);
  });
});
