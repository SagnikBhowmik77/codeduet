import { test, after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { fakeWorld, json, profile, startServer } from './helpers.ts';
import { heatmap, localDay, toIcs, weeklyStreak } from '../src/progress.ts';
import { fenced, plain } from '../src/exporting.ts';

describe('progress maths', () => {
  test('days and weeks follow the person\'s time zone', () => {
    // 20:00 UTC on a Sunday is already Monday in India (+330).
    assert.equal(localDay('2026-12-06T20:00:00.000Z', 0), '2026-12-06');
    assert.equal(localDay('2026-12-06T20:00:00.000Z', 330), '2026-12-07');
    const now = new Date('2026-12-09T12:00:00.000Z'); // a Wednesday
    const weeks = [{ at: '2026-11-25T10:00:00.000Z' }, { at: '2026-12-02T10:00:00.000Z' }, { at: '2026-12-08T10:00:00.000Z' }];
    assert.deepEqual(weeklyStreak(weeks, 0, now), { current: 3, longest: 3 });
    assert.deepEqual(weeklyStreak(weeks.slice(0, 2), 0, now), { current: 2, longest: 2 }, 'nothing yet this week still counts last week');
    assert.deepEqual(weeklyStreak([{ at: '2026-10-01T10:00:00.000Z' }, ...weeks.slice(1)], 0, now), { current: 2, longest: 2 });
    assert.deepEqual(weeklyStreak([], 0, now), { current: 0, longest: 0 });
  });

  test('the heatmap adds up each day and leaves out older days', () => {
    const now = new Date('2026-12-09T12:00:00.000Z');
    const d = (at: string, minutes: number) => ({ id: at, at, minutes, title: '', otherId: null, otherName: null });
    const cells = heatmap([d('2025-01-01T10:00:00.000Z', 30), d('2026-12-08T09:00:00.000Z', 30), d('2026-12-08T15:00:00.000Z', 45)], 0, now);
    assert.deepEqual(cells, [{ date: '2026-12-08', sessions: 2, minutes: 75 }]);
  });

  test('calendar text is escaped and long lines are folded', () => {
    const ics = toIcs('Mine', [{ uid: 'a@codeduet', start: '2026-12-09T10:00:00.000Z', end: '2026-12-09T11:00:00.000Z', summary: 'Graphs; BFS, DFS', description: 'x'.repeat(200), url: 'http://app.test/session/a', cancelled: false }], new Date('2026-12-09T09:00:00.000Z'));
    assert.match(ics, /^BEGIN:VCALENDAR\r\n/);
    assert.match(ics, /SUMMARY:Graphs\\; BFS\\, DFS\r\n/);
    assert.match(ics, /DTSTART:20261209T100000Z\r\n/);
    assert.ok(ics.split('\r\n').every((l) => Buffer.byteLength(l) <= 75), 'no line over 75 bytes');
    assert.match(ics, /\r\n x/, 'a folded line starts with a space');
  });

  test('exported code and text cannot break out of their place', () => {
    assert.equal(fenced('a ``` b', 'js'), '````js\na ``` b\n````');
    assert.equal(plain('# not a heading <b>'), '\\# not a heading \\<b\\>');
    assert.equal(plain('- item'), '\\- item');
  });
});

describe('learning and progress', () => {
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

  // A session between mentor-1 and the student at that moment, run for 40 minutes.
  async function held(at: string, { end = true, student = 'student-1', title = 'Graphs' } = {}) {
    world.clock.now = new Date(at);
    const created = await call('mentor-1', 'POST', '/sessions', { title, language: 'javascript', durationMinutes: 60 });
    const id = created.body.session.id as string;
    await call(student, 'POST', `/sessions/invite/${created.body.session.joinCode}/join`);
    await call('mentor-1', 'POST', `/sessions/${id}/start`);
    world.clock.now = new Date(Date.parse(at) + 40 * 60_000);
    if (end) await call('mentor-1', 'POST', `/sessions/${id}/end`);
    return id;
  }

  const ids: string[] = [];

  test('progress: sessions, heatmap, weekly streak, topics and badges', async () => {
    ids.push(await held('2026-11-25T10:00:00.000Z'));
    ids.push(await held('2026-12-02T10:00:00.000Z'));
    // The third one has a mock interview whose problem was never revealed: its topics stay hidden.
    world.clock.now = new Date('2026-12-08T10:00:00.000Z');
    const third = await held('2026-12-08T10:00:00.000Z', { end: false });
    await call('mentor-1', 'PUT', `/sessions/${third}/interview`, { title: 'Secret', prompt: 'p', difficulty: 'easy', topics: ['secret-topic'] });
    await call('mentor-1', 'POST', `/sessions/${third}/end`);
    ids.push(third);
    await world.recapStore.save({
      sessionId: ids[0],
      content: { summary: 's', topics: ['Graphs', 'BFS'], accomplished: [], struggles: [], nextSteps: [], codeFeedback: [] },
      model: 'fake',
      generatedById: 'mentor-1',
      generations: 1,
    });
    await world.recapStore.save({
      sessionId: ids[1],
      content: { summary: 's', topics: ['graphs', 'Dijkstra'], accomplished: [], struggles: [], nextSteps: [], codeFeedback: [] },
      model: 'fake',
      generatedById: 'mentor-1',
      generations: 1,
    });

    world.clock.now = new Date('2026-12-09T12:00:00.000Z');
    const first = await call('student-1', 'GET', '/progress/me?tz=330');
    assert.equal(first.status, 200);
    const p = first.body.progress;
    assert.equal(p.totals.sessions, 3);
    assert.equal(p.totals.minutes, 120);
    assert.equal(p.totals.people, 1);
    assert.deepEqual(p.streak, { current: 3, longest: 3 });
    assert.equal(p.heatmap.length, 3);
    assert.deepEqual(p.heatmap[2], { date: '2026-12-08', sessions: 1, minutes: 40 });
    assert.deepEqual(
      p.topics.map((t: { topic: string; sessions: number }) => [t.topic, t.sessions]),
      [['graphs', 2], ['dijkstra', 1], ['bfs', 1]],
    );
    assert.doesNotMatch(JSON.stringify(p), /secret-topic/, 'an unrevealed problem says nothing');
    assert.deepEqual(p.newBadges.sort(), ['first_session', 'streak_3']);
    assert.equal(p.badges.find((b: { id: string }) => b.id === 'streak_3').earnedAt, '2026-12-08T10:00:00.000Z', 'earned when the third week happened');
    assert.equal(p.recent[0].id, ids[2]);
    assert.equal(p.recent[0].otherName, 'Asha Mentor');

    const again = await call('student-1', 'GET', '/progress/me');
    assert.deepEqual(again.body.progress.newBadges, [], 'a badge is earned once');
    assert.equal(again.body.progress.badges.length, 2);

    const mentor = await call('mentor-1', 'GET', '/progress/me');
    assert.deepEqual(mentor.body.progress.badges.map((b: { id: string }) => b.id).sort(), ['mentor_first', 'streak_3']);
  });

  test('mentors see only their own students, and rate skills over time', async () => {
    const list = await call('mentor-1', 'GET', '/progress/students');
    assert.deepEqual(list.body.students.map((s: { id: string; sessions: number }) => [s.id, s.sessions]), [['student-1', 3]]);
    assert.equal((await call('student-1', 'GET', '/progress/students')).status, 403);
    assert.equal((await call('mentor-2', 'GET', '/progress/students/student-1')).status, 404);
    assert.equal((await call('mentor-1', 'GET', '/progress/students/student-2')).status, 404);

    assert.equal((await call('mentor-2', 'POST', '/progress/students/student-1/skills', { skill: 'Recursion', level: 3 })).status, 404);
    assert.equal((await call('mentor-1', 'POST', '/progress/students/student-1/skills', { skill: 'Recursion', level: 9 })).status, 400);
    assert.equal((await call('student-1', 'POST', '/progress/students/student-1/skills', { skill: 'Recursion', level: 3 })).status, 403);
    assert.equal((await call('mentor-1', 'POST', '/progress/students/student-1/skills', { skill: ' Recursion ', level: 2, sessionId: ids[0] })).status, 201);
    world.clock.now = new Date('2026-12-09T13:00:00.000Z');
    const r = await call('mentor-1', 'POST', '/progress/students/student-1/skills', { skill: 'recursion', level: 4, note: 'Much better base cases' });
    assert.equal(r.body.rating.skill, 'recursion');

    const view = await call('mentor-1', 'GET', '/progress/students/student-1');
    assert.equal(view.body.progress.canRate, true);
    const skill = view.body.progress.skills[0];
    assert.deepEqual([skill.skill, skill.firstLevel, skill.level, skill.history.length], ['recursion', 2, 4, 2]);
    assert.equal(skill.history[1].mentorName, 'Asha Mentor');

    const mine = await call('student-1', 'GET', '/progress/me');
    assert.ok(mine.body.progress.newBadges.includes('skill_up'));
  });

  test('snippets: your own library, searched by the start of words', async () => {
    const add = (who: string, body: object) => call(who, 'POST', '/snippets', body);
    const a = await add('student-1', { title: 'Two sum with a map', language: 'javascript', code: 'function twoSum(nums, target) {}', tags: ['Arrays', 'hashing', 'arrays'], sourceSessionId: ids[0] });
    assert.equal(a.status, 201);
    assert.deepEqual(a.body.snippet.tags, ['arrays', 'hashing']);
    await add('student-1', { title: 'BFS', language: 'python', code: 'from collections import deque', tags: ['graphs'] });
    assert.equal((await add('student-1', { title: 'Empty', code: '   ' })).status, 400);
    assert.equal((await add('student-2', { title: 'x', code: 'y', sourceSessionId: ids[0] })).status, 404, 'not their session');

    const search = async (q: string) => (await call('student-1', 'GET', `/snippets?${q}`)).body.items.map((s: { title: string }) => s.title);
    assert.deepEqual(await search('q=two'), ['Two sum with a map']);
    assert.deepEqual(await search('q=deq'), ['BFS'], 'matches inside the code');
    assert.deepEqual(await search('tag=graphs'), ['BFS']);
    assert.deepEqual(await search('language=javascript'), ['Two sum with a map']);
    assert.deepEqual((await search('')).length, 2);
    assert.deepEqual((await call('student-2', 'GET', '/snippets')).body.items, []);

    const sid = a.body.snippet.id as string;
    assert.equal((await call('student-2', 'PATCH', `/snippets/${sid}`, { title: 'Mine' })).status, 404);
    assert.equal((await call('student-1', 'PATCH', `/snippets/${sid}`, {})).status, 400);
    const renamed = (await call('student-1', 'PATCH', `/snippets/${sid}`, { title: 'Two sum' })).body.snippet;
    assert.deepEqual([renamed.title, renamed.tags, renamed.language], ['Two sum', ['arrays', 'hashing'], 'javascript'], 'other fields stay as they were');
    assert.equal((await call('student-2', 'DELETE', `/snippets/${sid}`)).status, 404);
    assert.equal((await call('student-1', 'DELETE', `/snippets/${sid}`)).status, 204);
    assert.equal((await search('')).length, 1);
  });

  test('resource board: the mentor pins, the student ticks off', async () => {
    const pin = (who: string, body: object) => call(who, 'POST', '/resources', body);
    assert.equal((await pin('mentor-1', { studentId: 'student-1', title: 'Bad', url: 'javascript:alert(1)' })).status, 400);
    assert.equal((await pin('mentor-2', { studentId: 'student-1', title: 'x', url: 'https://example.com' })).status, 404, 'never met');
    assert.equal((await pin('student-1', { studentId: 'student-1', title: 'x', url: 'https://example.com' })).status, 403);
    const a = await pin('mentor-1', { studentId: 'student-1', title: 'Graph algorithms', url: 'https://example.com/graphs', kind: 'article', note: 'Read part 1' });
    assert.equal(a.status, 201);
    const b = await pin('mentor-1', { studentId: 'student-1', title: 'BFS video', url: 'https://example.com/bfs', kind: 'video' });
    assert.equal(b.body.resource.position, a.body.resource.position + 1);

    assert.equal((await call('mentor-1', 'GET', '/resources')).status, 400, 'a mentor picks a student');
    const board = await call('student-1', 'GET', '/resources');
    assert.equal(board.body.items.length, 2);
    assert.deepEqual(board.body.mentors, [{ id: 'mentor-1', fullName: 'Asha Mentor' }]);
    assert.deepEqual((await call('student-2', 'GET', '/resources')).body.items, []);

    const rid = a.body.resource.id as string;
    const done = await call('student-1', 'PATCH', `/resources/${rid}`, { done: true });
    assert.equal(done.body.resource.done, true);
    assert.ok(done.body.resource.doneAt);
    assert.equal((await call('student-1', 'PATCH', `/resources/${rid}`, { title: 'Renamed' })).status, 403);
    assert.equal((await call('student-2', 'PATCH', `/resources/${rid}`, { done: true })).status, 404);
    assert.equal((await call('mentor-1', 'PATCH', `/resources/${rid}`, { note: 'Read all of it' })).body.resource.note, 'Read all of it');
    assert.equal((await call('student-1', 'DELETE', `/resources/${rid}`)).status, 404);
    assert.equal((await call('mentor-1', 'DELETE', `/resources/${rid}`)).status, 204);
    assert.equal((await call('mentor-1', 'GET', '/resources?studentId=student-1')).body.items.length, 1);
  });

  test('calendar: a private address, turned off by making a new one', async () => {
    assert.equal((await call('student-1', 'GET', '/calendar/feed')).body.token, null);
    const made = await call('student-1', 'POST', '/calendar/feed');
    const token = made.body.token as string;
    assert.ok(token.length >= 32);
    const read = (t: string) => fetch(`${api.base}/api/calendar/feeds/${t}.ics`);
    const res = await read(token);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type') ?? '', /text\/calendar/);
    const ics = await res.text();
    assert.equal(ics.match(/BEGIN:VEVENT/g)?.length, 3);
    assert.match(ics, /SUMMARY:Graphs \(CodeDuet with Asha Mentor\)/);
    assert.match(ics, /URL:http:\/\/app\.test\/session\//);

    const fresh = (await call('student-1', 'POST', '/calendar/feed')).body.token as string;
    assert.notEqual(fresh, token);
    assert.equal((await read(token)).status, 404, 'the old address stops working');
    assert.equal((await read(fresh)).status, 200);
    assert.equal((await read('short')).status, 404);
    await call('student-1', 'DELETE', '/calendar/feed');
    assert.equal((await read(fresh)).status, 404);

    const one = await call('student-1', 'GET', `/sessions/${ids[0]}/calendar`);
    assert.equal(one.body.filename, 'graphs.ics');
    assert.equal(one.body.ics.match(/BEGIN:VEVENT/g)?.length, 1);
    assert.equal((await call('student-2', 'GET', `/sessions/${ids[0]}/calendar`)).status, 404);
  });

  test('export: Markdown of a finished session, each person their own copy', async () => {
    const id = await held('2026-12-09T14:00:00.000Z', { end: false, title: 'Mock # interview' });
    await call('mentor-1', 'PUT', `/sessions/${id}/interview`, { title: 'Reverse words', prompt: 'Reverse the words.', difficulty: 'easy', topics: ['strings'], interviewerNotes: 'SECRET-NOTE' });
    await call('mentor-1', 'POST', `/sessions/${id}/interview/reveal`);
    await call('mentor-1', 'POST', `/sessions/${id}/agenda`, { text: 'Warm up' });
    const student = { id: 'student-1', email: '', profile: profile('student-1', 'student', 'Ravi Student') };
    await world.chat.send(student, id, { kind: 'text', body: 'Hello <script>' });
    assert.equal((await call('student-1', 'GET', `/sessions/${id}/export`)).status, 409, 'not yet ended');
    await call('mentor-1', 'POST', `/sessions/${id}/end`);

    const mine = await call('mentor-1', 'GET', `/sessions/${id}/export?tz=330`);
    assert.equal(mine.status, 200);
    assert.equal(mine.body.filename, 'mock-interview-2026-12-09.md');
    const md = mine.body.markdown as string;
    assert.match(md, /^# Mock \\# interview\n/);
    assert.match(md, /- \*\*Date:\*\* 2026-12-09 19:30 UTC\+05:30/);
    assert.match(md, /- \*\*Student:\*\* Ravi Student/);
    assert.match(md, /## Agenda\n\n- \[ \] Warm up/);
    assert.match(md, /## Mock interview/);
    assert.match(md, /SECRET-NOTE/);
    assert.match(md, /## Final code/);
    // (The test chat runs on its own clock, so only the shape of the time is checked.)
    assert.match(md, /\*\*\d\d:\d\d Ravi Student:\*\* Hello \\<script\\>/);
    assert.match(md, /_\d\d:\d\d The interview has started/);

    const theirs = await call('student-1', 'GET', `/sessions/${id}/export`);
    assert.match(theirs.body.markdown, /Reverse the words/);
    assert.doesNotMatch(theirs.body.markdown, /SECRET-NOTE/, 'the student never sees the notes');
    assert.equal((await call('student-2', 'GET', `/sessions/${id}/export`)).status, 404);
  });
});
