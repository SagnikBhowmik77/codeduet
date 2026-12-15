import { test, after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { fakeWorld, json, profile, startServer } from './helpers.ts';
import { grade, normalizeOutput, type HomeworkTest } from '../src/homework.ts';

describe('homework grading', () => {
  const t = (id: string, expected: string): HomeworkTest => ({ id, homeworkId: 'h', name: '', input: '', expected, hidden: true, position: 0 });

  test('outputs are compared the way the room compares them', () => {
    assert.equal(normalizeOutput('3 \r\n4\n\n'), '3\n4');
    const g = grade([t('a', '3\n'), t('b', '4'), t('c', '5'), t('d', '6')], [
      { testId: 'a', status: 'ok', output: '3  \r\n' },
      { testId: 'b', status: 'ok', output: '5' },
      { testId: 'c', status: 'error', output: '5' },
      { testId: 'd', status: 'timeout', output: '' },
    ]);
    assert.deepEqual(g.results.map((r) => r.status), ['pass', 'fail', 'error', 'timeout'], 'an error never passes, even with the right output');
    assert.equal(g.passed, 1);
    assert.equal(g.total, 4);
  });

  test('every test needs exactly one output', () => {
    const all = [t('a', '1'), t('b', '2')];
    assert.throws(() => grade(all, [{ testId: 'a', status: 'ok', output: '1' }]), /every test/);
    assert.throws(() => grade(all, [{ testId: 'a', status: 'ok', output: '1' }, { testId: 'a', status: 'ok', output: '1' }]), /every test/);
    assert.throws(() => grade(all, [{ testId: 'a', status: 'ok', output: '1' }, { testId: 'x', status: 'ok', output: '2' }]), /every test/);
  });
});

describe('homework', () => {
  let world: Awaited<ReturnType<typeof fakeWorld>>;
  let api: Awaited<ReturnType<typeof startServer>>;
  const tokens: Record<string, string> = {};
  const people = ['mentor-1', 'mentor-2', 'student-1', 'student-2'];

  before(async () => {
    world = await fakeWorld([
      profile('mentor-1', 'mentor', 'Asha Mentor'),
      profile('mentor-2', 'mentor', 'Other Mentor'),
      profile('student-1', 'student', 'Ravi Student'),
      profile('student-2', 'student', 'Mira Student'),
    ]);
    api = await startServer(world.deps, world);
    for (const id of people) tokens[id] = await world.sign({ sub: id });
  });
  after(() => api.close());

  const call = (who: string, method: string, path: string, body?: unknown) =>
    fetch(`${api.base}/api${path}`, {
      method,
      headers: { authorization: `Bearer ${tokens[who]}`, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    }).then(async (r) => (r.status === 204 ? { status: 204, body: null } : json(r)));

  const problem = (over: object = {}) => ({
    studentId: 'student-1',
    title: 'Sum two numbers',
    problem: 'Read two numbers, print their sum.',
    language: 'python',
    starterCode: 'a, b = map(int, input().split())\n',
    dueAt: '2026-12-20T18:00:00.000Z',
    tests: [
      { name: 'example', input: '1 2', expected: '3', hidden: false },
      { name: 'big', input: '100 250', expected: '350', hidden: true },
      { name: 'negative', input: '-5 2', expected: '-3', hidden: true },
    ],
    ...over,
  });

  let hwId = '';

  test('a mentor sets homework only for a student they have met', async () => {
    world.clock.now = new Date('2026-12-10T10:00:00.000Z');
    const blocked = await call('mentor-1', 'POST', '/homework', problem());
    assert.equal(blocked.status, 404, 'no session together yet');
    assert.equal(blocked.body.error.code, 'student_not_found');

    const created = await call('mentor-1', 'POST', '/sessions', { title: 'Basics', language: 'python', durationMinutes: 30 });
    await call('student-1', 'POST', `/sessions/invite/${created.body.session.joinCode}/join`);
    await call('mentor-1', 'POST', `/sessions/${created.body.session.id}/start`);

    assert.equal((await call('student-1', 'POST', '/homework', problem())).status, 403, 'students do not set homework');
    assert.equal((await call('mentor-1', 'POST', '/homework', problem({ tests: [{ input: '1 2', expected: '3', hidden: false }] }))).status, 400, 'at least one hidden test');

    const made = await call('mentor-1', 'POST', '/homework', problem({ sessionId: created.body.session.id }));
    assert.equal(made.status, 201);
    hwId = made.body.homework.id;
    assert.equal(made.body.homework.status, 'assigned');
    assert.equal(made.body.homework.tests.length, 3, 'the mentor sees every test');

    // The student is told, with the due time in their time zone.
    const note = world.pushed.find((p) => p.userId === 'student-1' && p.notification.kind === 'homework');
    assert.ok(note, 'the student got a notification');
    assert.equal(note!.notification.link, `/homework/${hwId}`);
    assert.match(note!.notification.body, /Asha Mentor set “Sum two numbers”\. Due /);
  });

  test('the student sees the examples but never a hidden expected output', async () => {
    const mine = await call('student-1', 'GET', `/homework/${hwId}`);
    assert.equal(mine.status, 200);
    assert.equal(mine.body.homework.role, 'student');
    assert.deepEqual(mine.body.homework.tests.map((t: { name: string }) => t.name), ['example']);
    assert.equal(mine.body.homework.hiddenCount, 2);
    assert.ok(!JSON.stringify(mine.body).includes('350'), 'no hidden expected output anywhere');

    const inputs = await call('student-1', 'GET', `/homework/${hwId}/inputs`);
    assert.deepEqual(inputs.body.inputs.map((i: { input: string }) => i.input), ['1 2', '100 250', '-5 2']);
    assert.ok(inputs.body.inputs.every((i: object) => !('expected' in i)));

    assert.equal((await call('student-2', 'GET', `/homework/${hwId}`)).status, 404, 'someone else sees nothing');
    assert.equal((await call('mentor-2', 'GET', `/homework/${hwId}/inputs`)).status, 404);
    const list = await call('student-1', 'GET', '/homework');
    assert.equal(list.body.homework.length, 1);
    assert.equal(list.body.homework[0].mentorName, 'Asha Mentor');
    assert.deepEqual((await call('student-2', 'GET', '/homework')).body.homework, []);
  });

  test('the draft is kept, and only for the student', async () => {
    world.clock.now = new Date('2026-12-11T09:00:00.000Z');
    const saved = await call('student-1', 'PUT', `/homework/${hwId}/draft`, { code: 'print(1)' });
    assert.equal(saved.status, 200);
    assert.equal((await call('student-1', 'GET', `/homework/${hwId}`)).body.homework.draftCode, 'print(1)');
    assert.equal((await call('mentor-1', 'GET', `/homework/${hwId}`)).body.homework.draftCode, null, 'work in progress stays private');
    assert.equal((await call('mentor-1', 'PUT', `/homework/${hwId}/draft`, { code: 'x' })).status, 403);
  });

  let firstSub = '';

  test('a submission is graded on the server from what the code printed', async () => {
    const inputs = (await call('student-1', 'GET', `/homework/${hwId}/inputs`)).body.inputs as { id: string; input: string }[];
    // Wrong for negatives: prints the absolute sum.
    const code = 'a, b = map(int, input().split())\nprint(abs(a + b))\n';
    const outputs = inputs.map((i) => ({ testId: i.id, status: 'ok', output: String(Math.abs(i.input.split(' ').map(Number).reduce((x, y) => x + y))) + '\n' }));

    assert.equal((await call('student-1', 'POST', `/homework/${hwId}/submissions`, { code, outputs: outputs.slice(1) })).status, 400, 'every test needs an output');
    assert.equal((await call('student-1', 'POST', `/homework/${hwId}/submissions`, { code: '  ', outputs })).status, 400, 'no empty code');
    assert.equal((await call('mentor-1', 'POST', `/homework/${hwId}/submissions`, { code, outputs })).status, 403);

    const sent = await call('student-1', 'POST', `/homework/${hwId}/submissions`, { code, outputs });
    assert.equal(sent.status, 201);
    const h = sent.body.homework;
    assert.equal(h.status, 'submitted');
    const sub = h.submissions[0];
    firstSub = sub.id;
    assert.equal(sub.passed, 2);
    assert.equal(sub.total, 3);
    assert.deepEqual(sub.results.map((r: { status: string }) => r.status), ['pass', 'pass', 'fail']);
    assert.equal(sub.results[2].output, '', 'what it printed for a hidden test is not shown to the student');
    assert.equal(sub.results[0].output, '3\n', 'examples show their output');

    const mentorView = (await call('mentor-1', 'GET', `/homework/${hwId}`)).body.homework;
    assert.equal(mentorView.submissions[0].results[2].output, '3\n', 'the mentor sees every output');
    const told = world.pushed.find((p) => p.userId === 'mentor-1' && p.notification.title === 'Homework handed in');
    assert.match(told!.notification.body, /Ravi Student handed in “Sum two numbers”: 2 of 3 tests passed\./);
    const listed = (await call('mentor-1', 'GET', '/homework')).body.homework[0];
    assert.equal(listed.latest.passed, 2);
    assert.equal(listed.attempts, 1, 'the review queue shows how many hand-ins');
    assert.equal(listed.started, null, 'whether a draft exists stays private to the student');
    assert.equal((await call('student-1', 'GET', '/homework')).body.homework[0].started, true);
  });

  test('tests are locked once something was submitted; the mentor verifies with their own run', async () => {
    const locked = await call('mentor-1', 'PATCH', `/homework/${hwId}`, { tests: [{ input: '1', expected: '1', hidden: true }] });
    assert.equal(locked.status, 409);
    assert.equal(locked.body.error.code, 'tests_locked');
    assert.equal((await call('mentor-1', 'PATCH', `/homework/${hwId}`, { title: 'Sum two integers' })).body.homework.title, 'Sum two integers');

    const inputs = (await call('mentor-1', 'GET', `/homework/${hwId}/inputs`)).body.inputs as { id: string }[];
    const outputs = inputs.map((i, n) => ({ testId: i.id, status: 'ok', output: ['3', '350', '3'][n] }));
    const v = await call('mentor-1', 'POST', `/homework/${hwId}/submissions/${firstSub}/verify`, { outputs });
    assert.equal(v.status, 200);
    assert.equal(v.body.verified.passed, 2);
    assert.equal(v.body.homework.submissions[0].verifiedPassed, 2);
    assert.equal((await call('student-1', 'POST', `/homework/${hwId}/submissions/${firstSub}/verify`, { outputs })).status, 403);
  });

  test('review: line threads, replies, resolving, then changes asked and done', async () => {
    assert.equal((await call('student-1', 'POST', `/homework/${hwId}/submissions/${firstSub}/comments`, { line: 2, body: 'hm' })).status, 403, 'students reply, not start threads');
    assert.equal((await call('mentor-1', 'POST', `/homework/${hwId}/submissions/${firstSub}/comments`, { line: 99, body: 'x' })).status, 400, 'the line must be in the code');
    const thread = await call('mentor-1', 'POST', `/homework/${hwId}/submissions/${firstSub}/comments`, { line: 2, body: 'abs() changes negative sums' });
    assert.equal(thread.status, 201);
    const c = thread.body.homework.submissions[0].comments[0];
    assert.equal(c.line, 2);
    assert.equal(c.authorName, 'Asha Mentor');
    const reply = await call('student-1', 'POST', `/homework/${hwId}/submissions/${firstSub}/comments`, { parentId: c.id, body: 'Oops, fixing' });
    assert.equal(reply.body.homework.submissions[0].comments.length, 2);
    assert.equal((await call('student-1', 'PATCH', `/homework/${hwId}/comments/${c.id}`, { resolved: true })).status, 403);
    assert.equal((await call('mentor-1', 'PATCH', `/homework/${hwId}/comments/${c.id}`, { resolved: true })).body.homework.submissions[0].comments[0].resolved, true);

    const changes = await call('mentor-1', 'PATCH', `/homework/${hwId}`, { status: 'changes_requested' });
    assert.equal(changes.body.homework.status, 'changes_requested');
    assert.equal((await call('mentor-1', 'PATCH', `/homework/${hwId}`, { status: 'done' })).status, 409, 'nothing new to answer');
    assert.ok(world.pushed.some((p) => p.userId === 'student-1' && p.notification.title === 'Homework: changes asked'));

    // The fixed version passes everything; the mentor marks it done and it closes.
    const inputs = (await call('student-1', 'GET', `/homework/${hwId}/inputs`)).body.inputs as { id: string; input: string }[];
    const outputs = inputs.map((i) => ({ testId: i.id, status: 'ok', output: String(i.input.split(' ').map(Number).reduce((x, y) => x + y)) }));
    const second = await call('student-1', 'POST', `/homework/${hwId}/submissions`, { code: 'a, b = map(int, input().split())\nprint(a + b)\n', outputs });
    assert.equal(second.body.homework.submissions.length, 2);
    assert.equal(second.body.homework.submissions[0].passed, 3, 'newest first');
    assert.equal((await call('mentor-1', 'PATCH', `/homework/${hwId}`, { status: 'done' })).body.homework.status, 'done');
    assert.equal((await call('student-1', 'PUT', `/homework/${hwId}/draft`, { code: 'x' })).status, 409, 'a finished homework is closed');
    assert.equal((await call('student-1', 'POST', `/homework/${hwId}/submissions`, { code: 'x', outputs })).status, 409);
    assert.ok(world.pushed.some((p) => p.userId === 'student-1' && p.notification.title === 'Homework done'));
  });

  test('only its mentor deletes it, and muting the kind stops the notifications', async () => {
    assert.equal((await call('student-1', 'DELETE', `/homework/${hwId}`)).status, 403);
    assert.equal((await call('mentor-2', 'DELETE', `/homework/${hwId}`)).status, 404);
    assert.equal((await call('mentor-1', 'DELETE', `/homework/${hwId}`)).status, 204);
    assert.equal((await call('student-1', 'GET', `/homework/${hwId}`)).status, 404);

    await call('student-1', 'PUT', '/notifications/prefs', { email: false, mutedKinds: ['homework'] });
    const before = world.pushed.length;
    assert.equal((await call('mentor-1', 'POST', '/homework', problem())).status, 201);
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(world.pushed.length, before, 'muted');
  });
});
