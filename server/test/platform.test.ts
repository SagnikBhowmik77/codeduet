import { test, after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { fakeWorld, json, profile, startServer } from './helpers.ts';
import { wallClock, zonedInstant } from '../src/platform.ts';

describe('time zones', () => {
  test('a wall-clock time in a zone becomes the right instant', () => {
    assert.equal(new Date(zonedInstant(2026, 12, 9, 18 * 60, 'Asia/Kolkata')).toISOString(), '2026-12-09T12:30:00.000Z');
    assert.equal(new Date(zonedInstant(2026, 7, 1, 10 * 60, 'America/New_York')).toISOString(), '2026-07-01T14:00:00.000Z', 'summer time');
    assert.equal(new Date(zonedInstant(2026, 1, 15, 10 * 60, 'America/New_York')).toISOString(), '2026-01-15T15:00:00.000Z', 'winter time');
    const w = wallClock(Date.parse('2026-12-08T20:00:00.000Z'), 'Asia/Kolkata');
    assert.deepEqual([w.y, w.m, w.d, w.minute, w.weekday], [2026, 12, 9, 90, 2], '01:30 on Wednesday in India');
  });
});

describe('mentors, booking and ratings', () => {
  let world: Awaited<ReturnType<typeof fakeWorld>>;
  let api: Awaited<ReturnType<typeof startServer>>;
  const tokens: Record<string, string> = {};

  before(async () => {
    world = await fakeWorld([
      profile('mentor-1', 'mentor', 'Asha Mentor'),
      profile('mentor-2', 'mentor', 'Quiet Mentor'),
      profile('student-1', 'student', 'Ravi Student'),
      profile('student-2', 'student', 'Mira Student'),
    ]);
    api = await startServer(world.deps, world);
    for (const id of ['mentor-1', 'mentor-2', 'student-1', 'student-2']) tokens[id] = await world.sign({ sub: id, aal: id.startsWith('admin') ? 'aal2' : 'aal1' });
    world.clock.now = new Date('2026-12-08T10:00:00.000Z'); // a Tuesday
  });
  after(() => api.close());

  const call = (who: string, method: string, path: string, body?: unknown) =>
    fetch(`${api.base}/api${path}`, {
      method,
      headers: { authorization: `Bearer ${tokens[who]}`, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    }).then(async (r) => (r.status === 204 ? { status: 204, body: null } : json(r)));

  test('mentors fill in their card and choose to be listed', async () => {
    const r = await call('mentor-1', 'PATCH', '/me', { headline: 'DSA coach, ex-interviewer', skills: ['Python', 'Graphs'], spokenLanguages: ['English', 'Hindi'], timezone: 'Asia/Kolkata', yearsExperience: 6, listed: true });
    assert.equal(r.status, 200);
    assert.equal(r.body.user.listed, true);
    assert.equal(r.body.user.timezone, 'Asia/Kolkata');
    assert.equal((await call('student-1', 'PATCH', '/me', { listed: true })).body.error.code, 'wrong_role');
    assert.equal((await call('mentor-1', 'PATCH', '/me', { timezone: 'Mars/Olympus' })).status, 400);
    await call('mentor-2', 'PATCH', '/me', { headline: 'Not listed yet', skills: ['Rust'] });
  });

  test('weekly availability is checked and turned into free start times', async () => {
    assert.equal((await call('student-1', 'PUT', '/mentors/me/availability', { windows: [] })).body.error.code, 'wrong_role');
    const overlap = await call('mentor-1', 'PUT', '/mentors/me/availability', { windows: [{ weekday: 2, startMinute: 1080, endMinute: 1200 }, { weekday: 2, startMinute: 1140, endMinute: 1260 }] });
    assert.equal(overlap.body.error.code, 'overlap');
    assert.equal((await call('mentor-1', 'PUT', '/mentors/me/availability', { windows: [{ weekday: 2, startMinute: 1081, endMinute: 1200 }] })).status, 400, '15-minute steps');
    // Wednesdays 18:00–20:00 in India.
    const set = await call('mentor-1', 'PUT', '/mentors/me/availability', { windows: [{ weekday: 2, startMinute: 1080, endMinute: 1200 }] });
    assert.deepEqual(set.body, { timezone: 'Asia/Kolkata', windows: [{ weekday: 2, startMinute: 1080, endMinute: 1200 }] });

    const slots = await call('student-1', 'GET', '/mentors/mentor-1/slots?duration=60');
    assert.deepEqual(slots.body.starts, [
      '2026-12-09T12:30:00.000Z',
      '2026-12-09T13:00:00.000Z',
      '2026-12-09T13:30:00.000Z',
      '2026-12-16T12:30:00.000Z',
      '2026-12-16T13:00:00.000Z',
      '2026-12-16T13:30:00.000Z',
    ]);
  });

  test('discovery shows listed mentors only, with filters', async () => {
    const all = await call('student-1', 'GET', '/mentors');
    assert.deepEqual(all.body.mentors.map((m: { id: string }) => m.id), ['mentor-1']);
    const m = all.body.mentors[0];
    assert.equal(m.headline, 'DSA coach, ex-interviewer');
    assert.deepEqual(m.availableDays, [2]);
    assert.ok('avatarUrl' in m, 'cards carry the photo (or null) for the redesigned list');
    assert.deepEqual(all.body.facets, { skills: ['graphs', 'python'], languages: ['english', 'hindi'] });
    const ids = async (q: string) => (await call('student-1', 'GET', `/mentors?${q}`)).body.mentors.map((x: { id: string }) => x.id);
    assert.deepEqual(await ids('skill=PYTHON'), ['mentor-1']);
    assert.deepEqual(await ids('skill=rust'), []);
    assert.deepEqual(await ids('language=hindi'), ['mentor-1']);
    assert.deepEqual(await ids('q=interviewer'), ['mentor-1']);
    assert.deepEqual(await ids('day=2'), ['mentor-1']);
    assert.deepEqual(await ids('day=4'), []);
    assert.deepEqual(await ids('minRating=4'), [], 'no ratings yet');
    assert.equal((await call('student-1', 'GET', '/mentors/mentor-2')).status, 404, 'not listed');
    assert.equal((await call('mentor-2', 'GET', '/mentors/mentor-2')).status, 200, 'you can see your own');
  });

  test('booking: request, accept (a session with the student seated), decline, cancel', async () => {
    assert.equal((await call('mentor-2', 'POST', '/bookings', { mentorId: 'mentor-1', startsAt: '2026-12-09T12:30:00.000Z', durationMinutes: 60, topic: 'x' })).body.error.code, 'wrong_role');
    assert.equal((await call('student-1', 'POST', '/bookings', { mentorId: 'mentor-2', startsAt: '2026-12-09T12:30:00.000Z', durationMinutes: 60, topic: 'x' })).status, 404);
    assert.equal((await call('student-1', 'POST', '/bookings', { mentorId: 'mentor-1', startsAt: '2026-12-09T12:40:00.000Z', durationMinutes: 60, topic: 'x' })).body.error.code, 'slot_unavailable', 'not a start time');

    const first = await call('student-1', 'POST', '/bookings', { mentorId: 'mentor-1', startsAt: '2026-12-09T18:00:00+05:30', durationMinutes: 60, topic: 'Graphs: BFS vs DFS', note: 'I keep mixing them up' });
    assert.equal(first.status, 201);
    const b1 = first.body.booking;
    assert.equal(b1.status, 'pending');
    assert.equal(b1.startsAt, '2026-12-09T12:30:00.000Z');
    assert.equal(b1.mentor.fullName, 'Asha Mentor');

    // The time is taken now, and so is anything overlapping it.
    assert.equal((await call('student-2', 'POST', '/bookings', { mentorId: 'mentor-1', startsAt: '2026-12-09T12:30:00.000Z', durationMinutes: 60, topic: 'x' })).body.error.code, 'slot_unavailable');
    assert.equal((await call('student-2', 'POST', '/bookings', { mentorId: 'mentor-1', startsAt: '2026-12-09T13:00:00.000Z', durationMinutes: 60, topic: 'x' })).body.error.code, 'slot_unavailable');
    const slots = await call('student-2', 'GET', '/mentors/mentor-1/slots?duration=60');
    assert.equal(slots.body.starts[0], '2026-12-09T13:30:00.000Z');

    const second = await call('student-2', 'POST', '/bookings', { mentorId: 'mentor-1', startsAt: '2026-12-16T12:30:00.000Z', durationMinutes: 60, topic: 'Recursion' });
    const b2 = second.body.booking;

    const lists = await call('mentor-1', 'GET', '/bookings');
    assert.deepEqual(lists.body.incoming.map((b: { id: string }) => b.id), [b2.id, b1.id]);
    assert.deepEqual((await call('student-1', 'GET', '/bookings')).body.outgoing.map((b: { id: string }) => b.id), [b1.id]);
    assert.equal((await call('student-1', 'POST', `/bookings/${b1.id}/accept`)).body.error.code, 'not_your_booking');
    assert.equal((await call('mentor-2', 'POST', `/bookings/${b1.id}/accept`)).status, 404, 'not yours to see');

    const accepted = await call('mentor-1', 'POST', `/bookings/${b1.id}/accept`, { language: 'python' });
    assert.equal(accepted.status, 200);
    assert.equal(accepted.body.booking.status, 'accepted');
    const sid = accepted.body.booking.sessionId as string;
    const mine = await call('student-1', 'GET', '/sessions');
    const s = mine.body.sessions.find((x: { id: string }) => x.id === sid);
    assert.ok(s, 'the student is already in the session');
    assert.equal(s.title, 'Graphs: BFS vs DFS');
    assert.equal(s.language, 'python');
    assert.equal(s.scheduledAt, '2026-12-09T12:30:00.000Z');
    assert.equal((await call('mentor-1', 'POST', `/bookings/${b1.id}/accept`)).body.error.code, 'not_pending');

    const declined = await call('mentor-1', 'POST', `/bookings/${b2.id}/decline`, { reason: 'Away that week' });
    assert.equal(declined.body.booking.status, 'declined');
    assert.equal(declined.body.booking.declineReason, 'Away that week');

    const cancelled = await call('student-1', 'POST', `/bookings/${b1.id}/cancel`);
    assert.equal(cancelled.body.booking.status, 'cancelled');
    assert.equal(cancelled.body.booking.cancelledBy, 'student-1');
    const after = (await call('mentor-1', 'GET', '/sessions')).body.sessions.find((x: { id: string }) => x.id === sid);
    assert.equal(after.status, 'cancelled', 'the session goes with the booking');
    assert.equal((await call('student-1', 'GET', '/mentors/mentor-1/slots?duration=60')).body.starts[0], '2026-12-09T12:30:00.000Z', 'the time is free again');

    assert.deepEqual(
      world.platformEvents.map((e) => e.type),
      ['booking_requested', 'booking_requested', 'booking_accepted', 'booking_declined', 'booking_cancelled'],
    );
  });

  test('students rate ended sessions; ratings feed profiles, discovery and the leaderboard', async () => {
    const made = await call('mentor-1', 'POST', '/sessions', { title: 'Heaps', language: 'python', durationMinutes: 60 });
    const id = made.body.session.id as string;
    await call('student-1', 'POST', `/sessions/invite/${made.body.session.joinCode}/join`);
    await call('mentor-1', 'POST', `/sessions/${id}/start`);
    assert.equal((await call('student-1', 'PUT', `/sessions/${id}/rating`, { stars: 5 })).body.error.code, 'not_ended');
    await call('mentor-1', 'POST', `/sessions/${id}/end`);

    assert.deepEqual((await call('student-1', 'GET', `/sessions/${id}/rating`)).body, { canRate: true, rating: null });
    assert.equal((await call('mentor-1', 'PUT', `/sessions/${id}/rating`, { stars: 5 })).body.error.code, 'not_the_student');
    assert.equal((await call('student-2', 'PUT', `/sessions/${id}/rating`, { stars: 5 })).status, 404);
    assert.equal((await call('student-1', 'PUT', `/sessions/${id}/rating`, { stars: 6 })).status, 400);
    const r = await call('student-1', 'PUT', `/sessions/${id}/rating`, { stars: 4, comment: 'Clear on heaps' });
    assert.equal(r.body.rating.stars, 4);
    await call('student-1', 'PUT', `/sessions/${id}/rating`, { stars: 5, comment: 'Clear on heaps, patient' });
    const seen = await call('mentor-1', 'GET', `/sessions/${id}/rating`);
    assert.equal(seen.body.canRate, false);
    assert.equal(seen.body.rating.stars, 5, 'changing a rating replaces it');

    const p = (await call('student-2', 'GET', '/mentors/mentor-1')).body.mentor;
    assert.equal(p.ratingAvg, 5);
    assert.equal(p.ratingCount, 1);
    assert.equal(p.sessions, 1);
    assert.deepEqual(p.reviews.map((x: { stars: number; by: string; comment: string }) => [x.stars, x.by, x.comment]), [[5, 'Ravi', 'Clear on heaps, patient']], 'first name only');
    assert.deepEqual((await call('student-2', 'GET', '/mentors?minRating=4.5')).body.mentors.map((m: { id: string }) => m.id), ['mentor-1']);

    const byRating = (await call('student-2', 'GET', '/mentors/leaderboard')).body.leaders;
    assert.deepEqual(byRating.map((l: { rank: number; id: string; score: number }) => [l.rank, l.id, l.score]), [[1, 'mentor-1', 4.25]], 'one 5 shrinks towards 4');
    assert.ok('avatarUrl' in byRating[0]);
    const bySessions = (await call('student-2', 'GET', '/mentors/leaderboard?by=sessions')).body.leaders;
    assert.equal(bySessions[0].sessions30, 1);
    assert.deepEqual(world.platformEvents.filter((e) => e.type === 'rating_saved').map((e) => e.type === 'rating_saved' && e.first), [true, false]);
  });

  test('people who blocked each other do not find or book each other', async () => {
    world.platformStore.blocks.push({ blockerId: 'mentor-1', blockedId: 'student-2' });
    assert.deepEqual((await call('student-2', 'GET', '/mentors')).body.mentors, []);
    assert.equal((await call('student-2', 'GET', '/mentors/mentor-1')).status, 404);
    assert.equal((await call('student-2', 'POST', '/bookings', { mentorId: 'mentor-1', startsAt: '2026-12-16T13:30:00.000Z', durationMinutes: 60, topic: 'x' })).status, 404);
    assert.deepEqual((await call('student-2', 'GET', '/mentors/leaderboard')).body.leaders, []);
    world.platformStore.blocks.length = 0;
  });
});

describe('notifications (in-app, live, email)', () => {
  let world: Awaited<ReturnType<typeof fakeWorld>>;
  let api: Awaited<ReturnType<typeof startServer>>;
  const tokens: Record<string, string> = {};
  const settle = () => new Promise((r) => setTimeout(r, 30));

  before(async () => {
    world = await fakeWorld([profile('mentor-1', 'mentor', 'Asha Mentor'), profile('student-1', 'student', 'Ravi Student'), profile('guest-1', 'student', 'Guest One', true)]);
    api = await startServer(world.deps, world);
    for (const id of ['mentor-1', 'student-1', 'guest-1']) tokens[id] = await world.sign({ sub: id, aal: id.startsWith('admin') ? 'aal2' : 'aal1' });
    world.notificationStore.emails['mentor-1'] = 'mentor@example.com';
    world.notificationStore.emails['student-1'] = 'student@example.com';
    world.clock.now = new Date('2026-12-08T10:00:00.000Z');
  });
  after(() => api.close());

  const call = (who: string, method: string, path: string, body?: unknown) =>
    fetch(`${api.base}/api${path}`, {
      method,
      headers: { authorization: `Bearer ${tokens[who]}`, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    }).then(json);

  test('a booking request reaches the mentor in the bell, live and by email', async () => {
    await call('mentor-1', 'PATCH', '/me', { listed: true, timezone: 'UTC' });
    await call('mentor-1', 'PUT', '/mentors/me/availability', { windows: [{ weekday: 2, startMinute: 600, endMinute: 720 }] });
    const b = await call('student-1', 'POST', '/bookings', { mentorId: 'mentor-1', startsAt: '2026-12-09T10:00:00.000Z', durationMinutes: 60, topic: 'Tries <b>' });
    assert.equal(b.status, 201);
    await settle();

    const bell = await call('mentor-1', 'GET', '/notifications');
    assert.equal(bell.body.unread, 1);
    const n = bell.body.notifications[0];
    assert.equal(n.kind, 'booking_requested');
    assert.equal(n.link, '/bookings');
    assert.match(n.body, /Ravi Student asked for “Tries <b>”/);
    assert.deepEqual(world.pushed.map((p) => [p.userId, p.unread]), [['mentor-1', 1]]);
    assert.equal(world.outbox.length, 1);
    assert.equal(world.outbox[0].to, 'mentor@example.com');
    assert.match(world.outbox[0].html, /Tries &lt;b&gt;/, 'html is escaped');
    assert.match(world.outbox[0].text, /http:\/\/app\.test\/bookings/);
    assert.ok(world.notificationStore.rows[0].emailedAt);

    // Accepting tells the student, with a link into the session.
    await call('mentor-1', 'POST', `/bookings/${b.body.booking.id}/accept`);
    await settle();
    const sb = await call('student-1', 'GET', '/notifications');
    assert.equal(sb.body.notifications[0].title, 'Booking accepted');
    assert.match(sb.body.notifications[0].link, /^\/session\//);
    // Cancelling by the student tells the mentor, not the student.
    await call('student-1', 'POST', `/bookings/${b.body.booking.id}/cancel`);
    await settle();
    assert.equal((await call('mentor-1', 'GET', '/notifications')).body.notifications[0].kind, 'booking_cancelled');
    assert.equal((await call('student-1', 'GET', '/notifications')).body.notifications.length, 1);
  });

  test('marking read, one or all; nobody reads someone else’s', async () => {
    const before = await call('mentor-1', 'GET', '/notifications');
    assert.equal(before.body.unread, 2);
    const first = before.body.notifications[0].id;
    assert.equal((await call('student-1', 'POST', '/notifications/read', { ids: [first] })).body.unread, 1, 'only the student’s own changed');
    assert.equal((await call('mentor-1', 'POST', '/notifications/read', { ids: [first] })).body.unread, 1);
    assert.equal((await call('mentor-1', 'POST', '/notifications/read', {})).body.unread, 0);
  });

  test('settings: email off, muted kinds; a failed email never breaks the action', async () => {
    const p = await call('mentor-1', 'GET', '/notifications/prefs');
    assert.deepEqual(p.body, { email: true, push: true, mutedKinds: [], emailAvailable: true, pushAvailable: false });
    assert.equal((await call('guest-1', 'GET', '/notifications/prefs')).body.emailAvailable, false);
    assert.equal((await call('mentor-1', 'PUT', '/notifications/prefs', { email: true, mutedKinds: ['nope'] })).status, 400);
    await call('mentor-1', 'PUT', '/notifications/prefs', { email: false, mutedKinds: ['booking_cancelled'] });

    const sent = world.outbox.length;
    const b = await call('student-1', 'POST', '/bookings', { mentorId: 'mentor-1', startsAt: '2026-12-09T10:00:00.000Z', durationMinutes: 60, topic: 'Heaps' });
    await settle();
    assert.equal(world.outbox.length, sent, 'email off');
    assert.equal((await call('mentor-1', 'GET', '/notifications')).body.unread, 1, 'still in the bell');
    await call('student-1', 'POST', `/bookings/${b.body.booking.id}/cancel`);
    await settle();
    assert.equal((await call('mentor-1', 'GET', '/notifications')).body.unread, 1, 'cancellations muted');

    // The student's email fails: the decline still works and the bell still has it.
    world.email.failNext = true;
    const b2 = await call('student-1', 'POST', '/bookings', { mentorId: 'mentor-1', startsAt: '2026-12-09T10:00:00.000Z', durationMinutes: 60, topic: 'Graphs' });
    const d = await call('mentor-1', 'POST', `/bookings/${b2.body.booking.id}/decline`, { reason: 'Busy' });
    assert.equal(d.status, 200);
    await settle();
    const s = await call('student-1', 'GET', '/notifications');
    assert.equal(s.body.notifications[0].title, 'Booking declined');
    assert.match(s.body.notifications[0].body, /Reason: Busy/);
    assert.equal(s.body.notifications[0].emailedAt, null);
  });
});

describe('reports, blocks, admins and the audit log', () => {
  let world: Awaited<ReturnType<typeof fakeWorld>>;
  let api: Awaited<ReturnType<typeof startServer>>;
  const tokens: Record<string, string> = {};
  const settle = () => new Promise((r) => setTimeout(r, 30));

  before(async () => {
    world = await fakeWorld([
      profile('admin-1', 'mentor', 'Ada Admin'),
      profile('mentor-1', 'mentor', 'Asha Mentor'),
      profile('student-1', 'student', 'Ravi Student'),
      profile('student-2', 'student', 'Mira Student'),
    ]);
    api = await startServer(world.deps, world);
    for (const id of ['admin-1', 'mentor-1', 'student-1', 'student-2']) tokens[id] = await world.sign({ sub: id, aal: id.startsWith('admin') ? 'aal2' : 'aal1' });
    world.trustStore.admins.add('admin-1');
    world.clock.now = new Date('2026-12-08T10:00:00.000Z');
  });
  after(() => api.close());

  const call = (who: string, method: string, path: string, body?: unknown) =>
    fetch(`${api.base}/api${path}`, {
      method,
      headers: { authorization: `Bearer ${tokens[who]}`, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    }).then(json);

  test('reporting someone, optionally about a session you shared', async () => {
    const made = await call('mentor-1', 'POST', '/sessions', { title: 'Graphs', language: 'python', durationMinutes: 30 });
    const sid = made.body.session.id;
    await call('student-1', 'POST', `/sessions/invite/${made.body.session.joinCode}/join`);
    assert.equal((await call('student-1', 'POST', '/reports', { reportedId: 'student-1', reason: 'spam' })).status, 400, 'not yourself');
    assert.equal((await call('student-1', 'POST', '/reports', { reportedId: 'nobody', reason: 'spam' })).status, 404);
    assert.equal((await call('student-1', 'POST', '/reports', { reportedId: 'mentor-1', reason: 'rude' })).status, 400, 'known reasons only');
    assert.equal((await call('student-2', 'POST', '/reports', { reportedId: 'mentor-1', sessionId: sid, reason: 'no_show' })).status, 404, 'not your session');
    const r = await call('student-1', 'POST', '/reports', { reportedId: 'mentor-1', sessionId: sid, reason: 'harassment', details: 'Rude in chat' });
    assert.equal(r.status, 201);
    assert.equal(r.body.report.status, 'open');
  });

  test('only admins see the queue; closing a report tells the reporter', async () => {
    assert.equal((await call('student-1', 'GET', '/admin/status')).body.admin, false);
    assert.equal((await call('admin-1', 'GET', '/admin/status')).body.admin, true);
    // Step 9Q: an admin signed in without the code step can see they are an admin, but not act.
    tokens['admin-half'] = await world.sign({ sub: 'admin-1', aal: 'aal1' });
    assert.deepEqual((await call('admin-half', 'GET', '/admin/status')).body, { admin: true, twoStep: false });
    assert.equal((await call('admin-half', 'GET', '/admin/reports')).body.error.code, 'mfa_setup_required');
    assert.equal((await call('admin-half', 'GET', '/admin/health')).body.error.code, 'mfa_setup_required');
    assert.equal((await call('admin-1', 'GET', '/admin/status')).body.twoStep, true);
    assert.equal((await call('mentor-1', 'GET', '/admin/reports')).body.error.code, 'not_admin');
    const q = await call('admin-1', 'GET', '/admin/reports');
    assert.equal(q.body.reports.length, 1);
    const r = q.body.reports[0];
    assert.deepEqual([r.reporter.fullName, r.reported.fullName, r.reason, r.details], ['Ravi Student', 'Asha Mentor', 'harassment', 'Rude in chat']);
    const closed = await call('admin-1', 'POST', `/admin/reports/${r.id}/close`, { status: 'resolved', note: 'Warned' });
    assert.equal(closed.body.report.status, 'resolved');
    assert.equal(closed.body.report.resolver.fullName, 'Ada Admin');
    assert.equal((await call('admin-1', 'POST', `/admin/reports/${r.id}/close`, { status: 'dismissed' })).body.error.code, 'report_closed');
    assert.equal((await call('admin-1', 'GET', '/admin/reports')).body.reports.length, 0);
    assert.equal((await call('admin-1', 'GET', '/admin/reports?status=all')).body.reports.length, 1);
    await settle();
    const bell = await call('student-1', 'GET', '/notifications');
    assert.equal(bell.body.notifications[0].kind, 'report_update');
    assert.equal(bell.body.notifications[0].title, 'Your report was acted on');
  });

  test('suspending: the account is locked out and hidden; unsuspending lets it back', async () => {
    assert.equal((await call('mentor-1', 'POST', '/admin/users/student-2/suspend', { reason: 'x' })).status, 403);
    assert.equal((await call('admin-1', 'POST', '/admin/users/admin-1/suspend', { reason: 'x' })).status, 400, 'not yourself');
    assert.equal((await call('admin-1', 'POST', '/admin/users/student-2/suspend', {})).status, 400, 'a reason is needed');
    assert.equal((await call('admin-1', 'POST', '/admin/users/student-2/suspend', { reason: 'Spamming mentors' })).status, 200);
    const locked = await call('student-2', 'GET', '/me');
    assert.equal(locked.status, 403);
    assert.equal(locked.body.error.code, 'suspended');
    const users = await call('admin-1', 'GET', '/admin/users?suspended=1');
    assert.deepEqual(users.body.users.map((u: { id: string; suspendedReason: string }) => [u.id, u.suspendedReason]), [['student-2', 'Spamming mentors']]);
    assert.deepEqual((await call('admin-1', 'GET', '/admin/users?q=asha')).body.users.map((u: { id: string }) => u.id), ['mentor-1']);
    assert.equal((await call('admin-1', 'POST', '/admin/users/student-2/unsuspend')).status, 200);
    assert.equal((await call('student-2', 'GET', '/me')).status, 200);
    assert.equal((await call('admin-1', 'POST', '/admin/users/student-2/unsuspend')).body.error.code, 'not_suspended');
  });

  test('blocking: hidden from each other, no booking, no joining; unblocking undoes it', async () => {
    await call('mentor-1', 'PATCH', '/me', { listed: true, timezone: 'UTC' });
    assert.equal((await call('student-2', 'POST', '/blocks', { userId: 'student-2' })).status, 400);
    const b = await call('student-2', 'POST', '/blocks', { userId: 'mentor-1' });
    assert.deepEqual(b.body.blocked.map((x: { userId: string; fullName: string }) => [x.userId, x.fullName]), [['mentor-1', 'Asha Mentor']]);
    assert.deepEqual((await call('student-2', 'GET', '/mentors')).body.mentors, []);
    const made = await call('mentor-1', 'POST', '/sessions', { title: 'Heaps', language: 'python', durationMinutes: 30 });
    const join = await call('student-2', 'POST', `/sessions/invite/${made.body.session.joinCode}/join`);
    assert.equal(join.status, 403);
    assert.equal(join.body.error.code, 'blocked');
    assert.deepEqual((await call('mentor-1', 'GET', '/blocks')).body.blocked, [], 'the other side does not see it');
    assert.deepEqual((await call('student-2', 'DELETE', '/blocks/mentor-1')).body.blocked, []);
    assert.equal((await call('student-2', 'GET', '/mentors')).body.mentors.length, 1);
    assert.equal((await call('student-2', 'POST', `/sessions/invite/${made.body.session.joinCode}/join`)).status, 200);
  });

  test('an admin turns off two-step sign-in for someone who lost their phone (9Q)', async () => {
    world.mfaFactors.set('student-1', 1);
    const reset = (who: string, id: string, body: unknown = { reason: 'Lost phone' }) => call(who, 'POST', `/admin/users/${id}/two-step/reset`, body);
    assert.equal((await reset('mentor-1', 'student-1')).body.error.code, 'not_admin');
    assert.equal((await reset('admin-1', 'student-1', {})).status, 400, 'a reason is needed');
    assert.equal((await reset('admin-1', 'admin-1')).status, 400, 'not yourself');
    assert.equal((await reset('admin-1', 'student-1')).status, 200);
    assert.equal(world.mfaFactors.has('student-1'), false);
    assert.equal((await reset('admin-1', 'student-1')).body.error.code, 'no_two_step');
    const told = (await call('student-1', 'GET', '/notifications')).body.notifications[0];
    assert.equal(told.title, 'Two-step sign-in was turned off');
    const log = (await call('admin-1', 'GET', '/admin/audit')).body.entries;
    assert.ok(log.some((e: { action: string; targetId: string }) => e.action === 'user.two_step_reset' && e.targetId === 'student-1'));
  });

  test('the audit log has every action, newest first, for admins only', async () => {
    assert.equal((await call('student-1', 'GET', '/admin/audit')).status, 403);
    const log = await call('admin-1', 'GET', '/admin/audit');
    assert.deepEqual(
      log.body.entries.map((e: { action: string }) => e.action).reverse(),
      ['report.created', 'report.resolved', 'user.suspended', 'user.unsuspended', 'block.added', 'block.removed', 'user.two_step_reset'],
    );
    assert.equal(log.body.entries.at(-1).actor, 'Ravi Student');
    const older = await call('admin-1', 'GET', `/admin/audit?before=${log.body.entries[2].id}`);
    assert.equal(older.body.entries.length, 4);
  });
});
