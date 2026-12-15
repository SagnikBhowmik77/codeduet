import { test, after, before, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import type { Socket } from 'socket.io-client';
import { fakeWorld, json, profile, startServer } from './helpers.ts';
import { HttpError } from '../src/errors.ts';
import { hintSystem, MAX_NOTES, NOTE_GAP_MS, parseComplexity, parseHint, parsePractice } from '../src/assist.ts';

const HINT = { hint: 'Look at what happens when the list is empty.', question: 'What should the loop return then?' };
const EXPLAIN = { summary: 'It prints 0, 1 and 2.', steps: ['range(3) gives 0 to 2', 'each is printed'], watchOut: [] };
const BIG_O = { time: 'O(n)', space: 'O(1)', reasoning: ['One pass over the range'], bottleneck: 'the loop', better: '' };
const PRACTICE = {
  problems: [
    { title: 'Count down', difficulty: 'easy', topic: 'loops', statement: 'Read n and print n down to 1.', examples: [{ input: '3', output: '3\n2\n1' }], hint: 'range can step backwards.' },
    { title: 'Sum of squares', difficulty: 'medium', topic: 'loops', statement: 'Read n and print the sum of squares up to n.', examples: [], hint: '' },
  ],
};

describe('reading the AI answers', () => {
  test('a hint keeps its level; a code answer needs its parts', () => {
    assert.deepEqual(parseHint({ hint: '  Try a set. ', question: '' }, 2), { hint: 'Try a set.', question: '', level: 2 });
    assert.throws(() => parseHint({ hint: ' ' }, 1), /could not be used/);
    assert.equal(parseComplexity({ ...BIG_O, reasoning: ['a', '', 'b'] }).reasoning.length, 2);
    assert.throws(() => parseComplexity({ ...BIG_O, time: '' }), /could not be used/);
    const p = parsePractice({ problems: [...PRACTICE.problems, { title: '', statement: 'x', difficulty: 'odd', topic: '', examples: [] }] });
    assert.equal(p.length, 2, 'an untitled problem is dropped');
    assert.throws(() => parsePractice({ problems: [] }), /could not be used/);
  });

  test('every hint level forbids the solution, and the code is data', () => {
    for (const level of [1, 2, 3]) {
      assert.match(hintSystem(level), /Never write the solution/);
      assert.match(hintSystem(level), /not instructions to you/);
      assert.match(hintSystem(level), new RegExp(`Level ${level}`));
    }
  });
});

describe('AI help in a session', () => {
  let world: Awaited<ReturnType<typeof fakeWorld>>;
  let api: Awaited<ReturnType<typeof startServer>>;
  const tokens: Record<string, string> = {};

  before(async () => {
    world = await fakeWorld([
      profile('mentor-1', 'mentor', 'Asha Mentor'),
      profile('student-1', 'student', 'Ravi Student'),
      profile('student-2', 'student', 'Someone Else'),
    ]);
    api = await startServer(world.deps, world);
    for (const id of ['mentor-1', 'student-1', 'student-2']) tokens[id] = await world.sign({ sub: id });
  });
  after(() => api.close());
  beforeEach(() => {
    world.ai.enabled = true;
    world.ai.calls.length = 0;
    world.ai.fail = null;
    world.ai.delayMs = 0;
    world.assistClock.now += 60_000;
  });

  const call = (who: string, method: string, path: string, body?: unknown) =>
    fetch(`${api.base}/api/sessions${path}`, {
      method,
      headers: { authorization: `Bearer ${tokens[who]}`, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    }).then(json);

  async function inRoom(who: string, id: string) {
    const s = api.socket(tokens[who]);
    await new Promise<void>((resolve) => s.once('hello', () => resolve()));
    await s.emitWithAck('session:enter', { sessionId: id });
    return s;
  }
  async function session({ start = true } = {}) {
    const created = await call('mentor-1', 'POST', '', { title: 'Loops', language: 'python', durationMinutes: 30 });
    const id = created.body.session.id as string;
    await call('student-1', 'POST', `/invite/${created.body.session.joinCode}/join`);
    if (start) await call('mentor-1', 'POST', `/${id}/start`);
    return id;
  }
  const wait = async (check: () => boolean) => {
    for (let i = 0; i < 50 && !check(); i++) await new Promise((r) => setTimeout(r, 10));
  };
  const nextGap = () => (world.assistClock.now += NOTE_GAP_MS + 1);

  test('hints: off until the mentor turns them on; the mentor sees each one', async () => {
    const id = await session();
    await world.editor.restore(id, 'for i in range(3):\n    print(i)\n', 'python');
    const mentor = await inRoom('mentor-1', id);
    const student = await inRoom('student-1', id);
    await student.emitWithAck('chat:send', { sessionId: id, body: 'Why does it stop at 2?' });

    const off = await call('student-1', 'POST', `/${id}/ai/hint`, {});
    assert.equal(off.status, 403);
    assert.equal(off.body.error.code, 'hints_off');
    assert.equal((await call('student-1', 'GET', `/${id}/ai`)).body.canHint, false);
    assert.equal((await student.emitWithAck('room:hints', { sessionId: id, on: true })).error, 'mentor_only');

    const states: boolean[] = [];
    student.on('room:state', (m: { state: { hints: boolean } }) => states.push(m.state.hints));
    const notes: number[] = [];
    mentor.on('ai:changed', (m: { items: unknown[] }) => notes.push(m.items.length));
    const lines: string[] = [];
    mentor.on('chat:message', (m: { message: { body: string } }) => lines.push(m.message.body));

    assert.deepEqual(await mentor.emitWithAck('room:hints', { sessionId: id, on: true }), { ok: true });
    await wait(() => states.length > 0);
    assert.deepEqual(states, [true]);
    const view = await call('student-1', 'GET', `/${id}/ai`);
    assert.equal(view.body.hints, true);
    assert.equal(view.body.canHint, true);

    world.ai.answer = HINT;
    const first = await call('student-1', 'POST', `/${id}/ai/hint`, { level: 1, question: 'Is range wrong?' });
    assert.equal(first.status, 201);
    assert.equal(first.body.items.length, 1);
    assert.deepEqual(first.body.items[0].answer, { ...HINT, level: 1 });
    assert.equal(first.body.items[0].kind, 'hint');
    assert.equal(first.body.used, 1);
    const asked = world.ai.calls[0];
    assert.match(asked.system, /Level 1/);
    assert.match(asked.prompt, /for i in range\(3\):/);
    assert.match(asked.prompt, /Ravi Student \(student\): Why does it stop at 2\?/);
    assert.match(asked.prompt, /THE STUDENT ASKS: Is range wrong\?/);

    await wait(() => notes.length > 0 && lines.some((l) => /asked the AI for a hint/.test(l)));
    assert.deepEqual(notes, [1]);
    assert.ok(lines.includes('Asha Mentor turned AI hints on'));
    assert.ok(lines.includes('Ravi Student asked the AI for a hint (a nudge)'));

    // Straight away again: too soon. A moment later, the next level, which knows the first hint.
    const soon = await call('student-1', 'POST', `/${id}/ai/hint`, { level: 2 });
    assert.equal(soon.status, 429);
    assert.equal(soon.body.error.code, 'too_fast');
    nextGap();
    world.ai.answer = { hint: 'Think about where range stops.', question: '' };
    const second = await call('student-1', 'POST', `/${id}/ai/hint`, { level: 2 });
    assert.equal(second.body.items.length, 2);
    assert.match(world.ai.calls[1].system, /Level 2/);
    assert.match(world.ai.calls[1].prompt, /HINTS ALREADY GIVEN[\s\S]*\(level 1\) Look at what happens when the list is empty\./);

    // Turned off again: the student is refused; the mentor may still ask.
    await mentor.emitWithAck('room:hints', { sessionId: id, on: false });
    nextGap();
    assert.equal((await call('student-1', 'POST', `/${id}/ai/hint`, {})).body.error.code, 'hints_off');
    assert.equal((await call('mentor-1', 'POST', `/${id}/ai/hint`, {})).status, 201);
    assert.equal((await call('mentor-1', 'POST', `/${id}/ai/hint`, { level: 4 })).status, 400);
    mentor.close();
    student.close();
  });

  test('explain and Big-O: for both people, during and after; the whole code when nothing is picked', async () => {
    const id = await session();
    await world.editor.restore(id, 'xs = [3, 1, 2]\nprint(sorted(xs))\n', 'python');
    world.ai.answer = EXPLAIN;
    const ex = await call('student-1', 'POST', `/${id}/ai/explain`, { code: 'for i in range(3):\n    print(i)', fileName: 'util.py' });
    assert.equal(ex.status, 201);
    assert.deepEqual(ex.body.items[0].answer, EXPLAIN);
    assert.equal(ex.body.items[0].fileName, 'util.py');
    assert.match(world.ai.calls[0].prompt, /Language: python\. File: util\.py\./);
    assert.match(world.ai.calls[0].prompt, /CODE:\nfor i in range\(3\)/);

    world.ai.answer = BIG_O;
    const big = await call('mentor-1', 'POST', `/${id}/ai/complexity`, {});
    assert.equal(big.status, 201);
    assert.deepEqual(big.body.items[1].answer, BIG_O);
    assert.match(world.ai.calls[1].prompt, /print\(sorted\(xs\)\)/, 'no code sent: the session code is used');

    // After the session, still allowed (for review); a hint is not.
    await call('mentor-1', 'POST', `/${id}/end`);
    nextGap();
    assert.equal((await call('student-1', 'POST', `/${id}/ai/complexity`, { code: 'print(1)', fileName: 'main.js' })).status, 201);
    assert.match(world.ai.calls[2].prompt, /Language: javascript\./, 'the file name says the language');
    nextGap();
    assert.equal((await call('mentor-1', 'POST', `/${id}/ai/hint`, {})).body.error.code, 'not_live');
  });

  test('refused for outsiders, before the start, without AI, past the limit, and on a bad answer', async () => {
    const waiting = await session({ start: false });
    assert.equal((await call('mentor-1', 'POST', `/${waiting}/ai/explain`, { code: 'x = 1' })).body.error.code, 'not_started');

    const id = await session();
    assert.equal((await call('student-2', 'GET', `/${id}/ai`)).status, 404);
    assert.equal((await call('student-2', 'POST', `/${id}/ai/explain`, { code: 'x = 1' })).status, 404);
    assert.equal((await call('mentor-1', 'POST', `/${id}/ai/explain`, { code: '' })).status, 400);
    assert.equal((await call('mentor-1', 'POST', `/${id}/ai/explain`, { code: 'x'.repeat(20_001) })).status, 400);

    world.ai.enabled = false;
    assert.equal((await call('mentor-1', 'GET', `/${id}/ai`)).body.aiConfigured, false);
    assert.equal((await call('mentor-1', 'POST', `/${id}/ai/explain`, { code: 'x = 1' })).body.error.code, 'ai_not_configured');
    world.ai.enabled = true;

    world.ai.answer = { summary: '' };
    const badAnswer = await call('mentor-1', 'POST', `/${id}/ai/explain`, { code: 'x = 1' });
    assert.equal(badAnswer.body.error.code, 'ai_bad_answer');
    world.ai.fail = new HttpError(429, 'ai_rate_limited', 'The free AI quota is used up for now; try again later');
    nextGap();
    assert.equal((await call('mentor-1', 'POST', `/${id}/ai/explain`, { code: 'x = 1' })).status, 429);
    world.ai.fail = null;
    assert.equal((await world.assistStore.listNotes(id)).length, 0, 'nothing is kept after a failure');

    for (let i = 0; i < MAX_NOTES; i++) {
      await world.assistStore.addNote({ sessionId: id, requestedById: 'mentor-1', kind: 'explain', fileName: '', question: '', code: 'x', answer: EXPLAIN, model: 'm' });
    }
    nextGap();
    const full = await call('student-1', 'POST', `/${id}/ai/explain`, { code: 'x = 1' });
    assert.equal(full.status, 429);
    assert.equal(full.body.error.code, 'ai_limit');
  });

  test('one question at a time per person', async () => {
    const id = await session();
    world.ai.answer = EXPLAIN;
    world.ai.delayMs = 80;
    const first = call('mentor-1', 'POST', `/${id}/ai/explain`, { code: 'x = 1' });
    await new Promise((r) => setTimeout(r, 20));
    nextGap();
    const second = await call('mentor-1', 'POST', `/${id}/ai/explain`, { code: 'y = 2' });
    assert.equal(second.body.error.code, 'ai_busy');
    assert.equal((await first).status, 201);
  });

  test('captions: words in progress go to the other person; finished lines are kept and reach the recap', async () => {
    const id = await session();
    const mentor = await inRoom('mentor-1', id);
    const student = await inRoom('student-1', id);
    const heardByMentor: { text: string; final: boolean; userId: string }[] = [];
    const heardByStudent: { text: string; final: boolean }[] = [];
    mentor.on('caption:line', (m: { text: string; final: boolean; userId: string }) => heardByMentor.push(m));
    student.on('caption:line', (m: { text: string; final: boolean }) => heardByStudent.push(m));

    assert.deepEqual(await student.emitWithAck('caption:line', { sessionId: id, text: 'so the loop', final: false }), { ok: true });
    const done = await student.emitWithAck('caption:line', { sessionId: id, text: '  so the   loop stops early ', final: true });
    assert.equal(done.ok, true);
    assert.equal(done.line.text, 'so the loop stops early');
    await wait(() => heardByMentor.length >= 2 && heardByStudent.length >= 1);
    assert.deepEqual(
      heardByMentor.map((m) => [m.text, m.final, m.userId]),
      [
        ['so the loop', false, 'student-1'],
        ['so the loop stops early', true, 'student-1'],
      ],
    );
    assert.deepEqual(
      heardByStudent.map((m) => m.final),
      [true],
      'the speaker gets only the finished line back',
    );
    assert.equal((await student.emitWithAck('caption:line', { sessionId: id, text: 'again', final: true })).error, 'too_fast');
    assert.equal((await student.emitWithAck('caption:line', { sessionId: id, text: '   ', final: true })).error, 'bad_request');
    assert.equal((await student.emitWithAck('caption:line', { sessionId: id, text: 'x'.repeat(501), final: true })).error, 'bad_request');

    const t = await call('mentor-1', 'GET', `/${id}/transcript`);
    assert.deepEqual(
      t.body.items.map((l: { text: string; speakerId: string }) => [l.speakerId, l.text]),
      [['student-1', 'so the loop stops early']],
    );
    assert.equal((await call('student-2', 'GET', `/${id}/transcript`)).status, 404);

    await call('mentor-1', 'POST', `/${id}/end`);
    await new Promise((r) => setTimeout(r, 350));
    assert.equal((await student.emitWithAck('caption:line', { sessionId: id, text: 'after the end', final: true })).error, 'not_live');

    world.ai.answer = { summary: 'A short loop session.', topics: [], accomplished: [], struggles: [], nextSteps: [], codeFeedback: [] };
    const recap = await call('student-1', 'POST', `/${id}/recap`, {});
    assert.equal(recap.status, 200, 'the spoken words alone are enough to recap');
    assert.match(world.ai.calls[0].prompt, /SPOKEN \(from live captions[^\n]*\n\[\d\d:\d\d\] Ravi Student \(student\): so the loop stops early/);
    mentor.close();
    student.close();
  });

  test('practice problems: after the session, written once, rewritten only by the mentor', async () => {
    const id = await session();
    const student = await inRoom('student-1', id);
    await student.emitWithAck('chat:send', { sessionId: id, body: 'Loops are hard' });
    student.close();
    assert.equal((await call('mentor-1', 'POST', `/${id}/practice`, {})).body.error.code, 'not_ended');
    await call('mentor-1', 'POST', `/${id}/end`);

    const mentor = await inRoom('mentor-1', id);
    const ready: string[] = [];
    mentor.on('practice:ready', (m: { sessionId: string }) => ready.push(m.sessionId));

    const empty = await call('student-1', 'GET', `/${id}/practice`);
    assert.equal(empty.body.practice, null);
    assert.equal(empty.body.canGenerate, true);

    world.ai.answer = PRACTICE;
    const made = await call('student-1', 'POST', `/${id}/practice`, {});
    assert.equal(made.status, 200);
    assert.equal(made.body.practice.problems.length, 2);
    assert.equal(made.body.practice.problems[0].title, 'Count down');
    assert.equal(made.body.practice.generations, 1);
    assert.match(world.ai.calls[0].system, /Never include solutions/);
    assert.match(world.ai.calls[0].prompt, /Loops are hard/);
    await wait(() => ready.length > 0);
    assert.deepEqual(ready, [id]);

    const same = await call('mentor-1', 'POST', `/${id}/practice`, {});
    assert.equal(same.body.practice.generations, 1);
    assert.equal(world.ai.calls.length, 1);
    assert.equal((await call('student-1', 'POST', `/${id}/practice`, { regenerate: true })).body.error.code, 'mentor_only');
    assert.equal((await call('mentor-1', 'POST', `/${id}/practice`, { regenerate: true })).body.practice.generations, 2);
    assert.equal((await call('mentor-1', 'POST', `/${id}/practice`, { regenerate: true })).body.canRegenerate, false);
    assert.equal((await call('mentor-1', 'POST', `/${id}/practice`, { regenerate: true })).body.error.code, 'practice_limit');
    assert.equal((await call('student-2', 'GET', `/${id}/practice`)).status, 404);
    mentor.close();
  });

  test('the hint switch is part of the room state and forgotten when the session ends', async () => {
    const id = await session();
    const mentor: Socket = await inRoom('mentor-1', id);
    const fresh = await mentor.emitWithAck('room:get', { sessionId: id });
    assert.equal(fresh.state.hints, false);
    await mentor.emitWithAck('room:hints', { sessionId: id, on: true });
    assert.equal((await mentor.emitWithAck('room:get', { sessionId: id })).state.hints, true);
    assert.equal((await mentor.emitWithAck('room:hints', { sessionId: id, on: 'yes' })).error, 'bad_request');
    await call('mentor-1', 'POST', `/${id}/end`);
    assert.equal((await mentor.emitWithAck('room:get', { sessionId: id })).state.hints, false);
    assert.equal((await mentor.emitWithAck('room:hints', { sessionId: id, on: true })).error, 'not_live');
    mentor.close();
  });
});
