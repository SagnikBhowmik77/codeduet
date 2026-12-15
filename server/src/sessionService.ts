import { randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { HttpError } from './errors.ts';
import type { CurrentUser } from './middleware.ts';
import type { ProfileStore } from './profiles.ts';
import type { JoinRequestStatus, JoinRequestStore, Language, Session, SessionStore, TemplateId } from './sessions.ts';
import { getTemplate } from './templates.ts';

const scrypt = promisify(scryptCb) as (password: string, salt: Buffer, keylen: number) => Promise<Buffer>;

// Session passwords are stored as "scrypt:<salt>:<hash>" (base64url), never as typed.
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await scrypt(password, salt, 32);
  return `scrypt:${salt.toString('base64url')}:${hash.toString('base64url')}`;
}
export async function checkPassword(password: string, stored: string): Promise<boolean> {
  const [kind, salt, hash] = stored.split(':');
  if (kind !== 'scrypt' || !salt || !hash) return false;
  const want = Buffer.from(hash, 'base64url');
  const got = await scrypt(password, Buffer.from(salt, 'base64url'), want.length);
  return got.length === want.length && timingSafeEqual(got, want);
}

// Wrong session passwords allowed per person per session in PASSWORD_WINDOW_MS.
export const PASSWORD_TRIES = 5;
const PASSWORD_WINDOW_MS = 10 * 60_000;
// Most people waiting to be let into one session.
const MAX_WAITING = 20;

export type WaitingPerson = { userId: string; fullName: string; isGuest: boolean; since: string };
export type JoinResult = { session: SessionView } | { waiting: JoinRequestStatus };

export type SessionView = {
  id: string;
  title: string;
  language: Language;
  status: Session['status'];
  scheduledAt: string;
  durationMinutes: number;
  startedAt: string | null;
  endedAt: string | null;
  // When the session ends (or ended / would have ended) by its time limit.
  endsAt: string;
  mentor: { id: string; fullName: string };
  student: { id: string; fullName: string; isGuest: boolean } | null;
  template: TemplateId | null;
  // Only the mentor sees the invite code and how people get in.
  joinCode?: string;
  waitingRoom?: boolean;
  hasPassword?: boolean;
  myRole: 'mentor' | 'student';
};

// What anyone with the invite link may see before joining.
export type SessionPreview = {
  title: string;
  language: Language;
  status: Session['status'];
  scheduledAt: string;
  durationMinutes: number;
  mentorName: string;
  seatTaken: boolean;
  needsPassword: boolean;
  waitingRoom: boolean;
  // The asker's own request, when the session has a waiting room and they knocked.
  request: JoinRequestStatus | null;
  // Set when the person asking is already part of this session.
  sessionId?: string;
};

// reason says what happened, for the chat's system messages. A 'notice' changes nothing about the
// session (only the chat hears about it).
export type SessionEventReason = 'joined' | 'started' | 'ended' | 'expired' | 'abandoned' | 'cancelled' | 'language' | 'ending_soon';
export type SessionEvent = { type: 'updated' | 'ended' | 'notice'; reason: SessionEventReason; session: Session };

// The chat warns once when a live session has this little time left.
export const ENDING_SOON_MS = 5 * 60_000;

export type SessionServiceDeps = {
  sessions: SessionStore;
  profiles: ProfileStore;
  requests?: JoinRequestStore;
  now?: () => Date;
  onEvent?: (event: SessionEvent) => void;
  // The waiting room changed: who is waiting now (for the mentor's screen).
  onWaiting?: (session: Session, waiting: WaitingPerson[]) => void;
  // A waiting student was let in or turned away.
  onDecision?: (userId: string, sessionId: string, status: JoinRequestStatus) => void;
  limits?: { defaultMinutes: number; maxMinutes: number };
  // Step 9J: true when either person blocked the other; they cannot join each other's sessions.
  isBlocked?: (a: string, b: string) => Promise<boolean>;
};

const MIN_MINUTES = 5;
const MAX_DAYS_AHEAD = 90;
// A scheduled session may be started this early.
const START_EARLY_MS = 24 * 60 * 60 * 1000;

export function endsAt(s: Session): Date {
  const from = s.startedAt ?? s.scheduledAt;
  return new Date(new Date(from).getTime() + s.durationMinutes * 60_000);
}

export function newJoinCode(): string {
  // 12 URL-safe characters (72 random bits): unguessable, short enough to read out.
  return randomBytes(9).toString('base64url');
}

export function createSessionService(deps: SessionServiceDeps) {
  const now = deps.now ?? (() => new Date());
  const limits = deps.limits ?? { defaultMinutes: 60, maxMinutes: 180 };
  const emit = (type: SessionEvent['type'], reason: SessionEventReason, session: Session) => deps.onEvent?.({ type, reason, session });
  // Sessions already warned that time is nearly up (by id and end time, in case it changes).
  const warned = new Set<string>();

  type Person = { fullName: string; isGuest: boolean };
  async function names(ids: (string | null)[]) {
    const map = new Map<string, Person>();
    await Promise.all(
      [...new Set(ids.filter((x): x is string => Boolean(x)))].map(async (id) => {
        const p = await deps.profiles.get(id);
        map.set(id, { fullName: p?.fullName || 'Unknown', isGuest: Boolean(p?.isGuest) });
      }),
    );
    return map;
  }
  const nameOf = (map: Map<string, Person>, id: string) => map.get(id)?.fullName ?? 'Unknown';
  // Wrong password attempts: "userId:sessionId" → times.
  const tries = new Map<string, number[]>();

  async function view(s: Session, user: CurrentUser, nameMap?: Map<string, Person>): Promise<SessionView> {
    const map = nameMap ?? (await names([s.mentorId, s.studentId]));
    const isMentor = user.id === s.mentorId;
    return {
      id: s.id,
      title: s.title,
      language: s.language,
      status: s.status,
      scheduledAt: s.scheduledAt,
      durationMinutes: s.durationMinutes,
      startedAt: s.startedAt,
      endedAt: s.endedAt,
      endsAt: endsAt(s).toISOString(),
      mentor: { id: s.mentorId, fullName: nameOf(map, s.mentorId) },
      student: s.studentId ? { id: s.studentId, fullName: nameOf(map, s.studentId), isGuest: Boolean(map.get(s.studentId)?.isGuest) } : null,
      template: s.template,
      ...(isMentor ? { joinCode: s.joinCode, waitingRoom: s.waitingRoom, hasPassword: Boolean(s.passwordHash) } : {}),
      myRole: isMentor ? 'mentor' : 'student',
    };
  }

  // Ends a live session whose time is up, or drops a scheduled one whose slot passed unused.
  // Called lazily on every read and periodically by the sweeper, so nothing waits for either.
  async function expire(s: Session): Promise<Session> {
    const t = now();
    if (s.status === 'live' && endsAt(s) <= t) {
      const done = await deps.sessions.transition(s.id, ['live'], { status: 'ended', endedAt: endsAt(s).toISOString() });
      if (done) emit('ended', 'expired', done);
      return done ?? ((await deps.sessions.get(s.id)) as Session);
    }
    if (s.status === 'scheduled' && endsAt(s) <= t) {
      const done = await deps.sessions.transition(s.id, ['scheduled'], { status: 'cancelled' });
      if (done) emit('updated', 'cancelled', done);
      return done ?? ((await deps.sessions.get(s.id)) as Session);
    }
    return s;
  }

  // Loads a session the person takes part in; anyone else gets the same 404 as a missing one.
  async function loadOwn(id: string, user: CurrentUser): Promise<Session> {
    const s = await deps.sessions.get(id);
    if (!s || (s.mentorId !== user.id && s.studentId !== user.id)) {
      throw new HttpError(404, 'session_not_found', 'Session not found');
    }
    return expire(s);
  }

  function requireMentorOf(s: Session, user: CurrentUser) {
    if (s.mentorId !== user.id) throw new HttpError(403, 'not_your_session', 'Only the mentor of this session can do this');
  }

  function requests() {
    if (!deps.requests) throw new HttpError(503, 'waiting_room_not_configured', 'The waiting room is not set up on this server yet');
    return deps.requests;
  }

  // Who is waiting to be let in. Empty once the seat is taken (nobody else can come in then).
  async function waitingList(s: Session): Promise<WaitingPerson[]> {
    if (!deps.requests || s.studentId || (s.status !== 'scheduled' && s.status !== 'live')) return [];
    const pending = await deps.requests.listPending(s.id);
    const map = await names(pending.map((r) => r.userId));
    return pending.map((r) => ({ userId: r.userId, fullName: nameOf(map, r.userId), isGuest: Boolean(map.get(r.userId)?.isGuest), since: r.createdAt }));
  }
  async function waitingChanged(s: Session) {
    if (!deps.onWaiting) return;
    deps.onWaiting(s, await waitingList(s));
  }

  // Throws unless the password is right. Counts wrong tries per person and session.
  async function checkSessionPassword(s: Session, user: CurrentUser, password: string | undefined) {
    if (!s.passwordHash) return;
    const key = `${user.id}:${s.id}`;
    const t = now().getTime();
    const recent = (tries.get(key) ?? []).filter((at) => t - at < PASSWORD_WINDOW_MS);
    if (recent.length >= PASSWORD_TRIES) throw new HttpError(429, 'too_many_tries', 'Too many wrong passwords. Try again in a few minutes.');
    if (password && (await checkPassword(password, s.passwordHash))) {
      tries.delete(key);
      return;
    }
    if (password) {
      recent.push(t);
      tries.set(key, recent);
    }
    // Keep the map small: forget keys whose tries are all old.
    if (tries.size > 10_000) for (const [k, v] of tries) if (v.every((at) => t - at >= PASSWORD_WINDOW_MS)) tries.delete(k);
    throw new HttpError(403, password ? 'wrong_password' : 'password_required', password ? 'That password is not right' : 'This session needs a password');
  }

  async function seat(s: Session, studentId: string) {
    const claimed = await deps.sessions.claimSeat(s.id, studentId);
    if (!claimed) {
      // Lost a race, or the seat was taken already: 1-on-1 means one student.
      const again = await deps.sessions.get(s.id);
      if (again?.studentId === studentId) return again;
      throw new HttpError(409, 'session_full', 'Another student has already joined this session');
    }
    emit('updated', 'joined', claimed);
    return claimed;
  }

  return {
    endsAt,

    async create(
      user: CurrentUser,
      input: { title: string; language: Language; scheduledAt?: string; durationMinutes?: number; template?: TemplateId; waitingRoom?: boolean; password?: string },
    ) {
      if (user.profile.role !== 'mentor') throw new HttpError(403, 'wrong_role', 'Only a mentor can create sessions');
      const t = now();
      const minutes = input.durationMinutes ?? getTemplate(input.template)?.minutes ?? limits.defaultMinutes;
      if (minutes < MIN_MINUTES || minutes > limits.maxMinutes) {
        throw new HttpError(400, 'invalid', `A session lasts between ${MIN_MINUTES} and ${limits.maxMinutes} minutes`);
      }
      const when = input.scheduledAt ? new Date(input.scheduledAt) : t;
      if (Number.isNaN(when.getTime())) throw new HttpError(400, 'invalid', 'The start time is not a valid date');
      // A few minutes of slack for clocks and slow forms; otherwise no booking in the past.
      if (when.getTime() < t.getTime() - 5 * 60_000) throw new HttpError(400, 'in_the_past', 'Pick a start time in the future');
      if (when.getTime() > t.getTime() + MAX_DAYS_AHEAD * 86_400_000) {
        throw new HttpError(400, 'too_far', `Sessions can be booked up to ${MAX_DAYS_AHEAD} days ahead`);
      }
      const s = await deps.sessions.create({
        mentorId: user.id,
        title: input.title,
        language: input.language,
        joinCode: newJoinCode(),
        scheduledAt: when.toISOString(),
        durationMinutes: minutes,
        template: input.template ?? null,
        waitingRoom: input.waitingRoom ?? false,
        passwordHash: input.password ? await hashPassword(input.password) : null,
      });
      return view(s, user);
    },

    async list(user: CurrentUser) {
      const rows = await Promise.all((await deps.sessions.listFor(user.id, user.profile.role)).map(expire));
      const map = await names(rows.flatMap((s) => [s.mentorId, s.studentId]));
      return Promise.all(rows.map((s) => view(s, user, map)));
    },

    async get(user: CurrentUser, id: string) {
      return view(await loadOwn(id, user), user);
    },

    // For the invite page: safe to show to any signed-in person who has the link.
    async preview(user: CurrentUser, code: string): Promise<SessionPreview> {
      const found = await deps.sessions.getByCode(code);
      if (!found) throw new HttpError(404, 'invite_not_found', 'This invite link is not valid');
      const s = await expire(found);
      const mine = s.mentorId === user.id || s.studentId === user.id;
      const map = await names([s.mentorId]);
      const request = !mine && s.waitingRoom && deps.requests ? ((await deps.requests.get(s.id, user.id))?.status ?? null) : null;
      return {
        title: s.title,
        language: s.language,
        status: s.status,
        scheduledAt: s.scheduledAt,
        durationMinutes: s.durationMinutes,
        mentorName: nameOf(map, s.mentorId),
        seatTaken: Boolean(s.studentId) && !mine,
        needsPassword: Boolean(s.passwordHash) && !mine,
        waitingRoom: s.waitingRoom,
        request,
        ...(mine ? { sessionId: s.id } : {}),
      };
    },

    // Joins straight away, or (with a waiting room) knocks and waits for the mentor: { waiting }.
    async join(user: CurrentUser, code: string, opts: { password?: string } = {}): Promise<JoinResult> {
      const found = await deps.sessions.getByCode(code);
      if (!found) throw new HttpError(404, 'invite_not_found', 'This invite link is not valid');
      const s = await expire(found);
      if (s.mentorId === user.id || s.studentId === user.id) return { session: await view(s, user) }; // already in
      if (user.profile.role !== 'student') throw new HttpError(403, 'wrong_role', 'Only a student can join a session');
      if (deps.isBlocked && (await deps.isBlocked(user.id, s.mentorId))) throw new HttpError(403, 'blocked', 'You cannot join this session');
      if (s.status === 'ended' || s.status === 'cancelled') {
        throw new HttpError(410, 'session_over', s.status === 'ended' ? 'This session has already ended' : 'This session was cancelled');
      }
      if (s.studentId) throw new HttpError(409, 'session_full', 'Another student has already joined this session');
      await checkSessionPassword(s, user, opts.password);
      if (!s.waitingRoom) return { session: await view(await seat(s, user.id), user) };
      const store = requests();
      const mine = await store.get(s.id, user.id);
      if (mine?.status === 'denied') throw new HttpError(403, 'join_denied', 'The mentor did not let you in to this session');
      if (mine?.status !== 'pending') {
        if ((await store.listPending(s.id)).length >= MAX_WAITING) throw new HttpError(429, 'waiting_room_full', 'The waiting room is full. Try again later.');
        await store.knock(s.id, user.id);
        await waitingChanged(s);
      }
      return { waiting: 'pending' };
    },

    // Step 9J: a booking the mentor accepted. The session is made with the student already in its
    // seat, so neither needs an invite link. Times and lengths were checked by the booking.
    async createBooked(mentor: CurrentUser, input: { title: string; scheduledAt: string; durationMinutes: number; language: Language }, studentId: string) {
      if (mentor.profile.role !== 'mentor') throw new HttpError(403, 'wrong_role', 'Only a mentor can create sessions');
      const s = await deps.sessions.create({
        mentorId: mentor.id,
        title: input.title,
        language: input.language,
        joinCode: newJoinCode(),
        scheduledAt: input.scheduledAt,
        durationMinutes: input.durationMinutes,
      });
      const seated = await deps.sessions.claimSeat(s.id, studentId);
      return seated ?? s;
    },

    // Step 9J: the booking behind a session was cancelled. Only a session that has not started.
    async cancelBooked(id: string) {
      const done = await deps.sessions.transition(id, ['scheduled'], { status: 'cancelled' });
      if (done) emit('updated', 'cancelled', done);
      return done;
    },

    // Leaves the waiting room (the student closed the page or gave up).
    async leaveWaiting(user: CurrentUser, code: string) {
      const s = await deps.sessions.getByCode(code);
      if (!s || !deps.requests) return;
      const mine = await deps.requests.get(s.id, user.id);
      if (mine?.status !== 'pending') return;
      await deps.requests.remove(s.id, user.id);
      await waitingChanged(s);
    },

    // The mentor's view of the waiting room.
    async waiting(user: CurrentUser, id: string) {
      const s = await loadOwn(id, user);
      requireMentorOf(s, user);
      return waitingList(s);
    },

    // The mentor lets a waiting student in, or turns them away.
    async decide(user: CurrentUser, id: string, studentId: string, decision: 'admit' | 'deny') {
      const s = await loadOwn(id, user);
      requireMentorOf(s, user);
      const store = requests();
      const req = await store.get(s.id, studentId);
      if (!req || req.status !== 'pending') throw new HttpError(404, 'request_not_found', 'That person is no longer waiting');
      if (decision === 'deny') {
        await store.setStatus(s.id, studentId, 'denied');
        deps.onDecision?.(studentId, s.id, 'denied');
        await waitingChanged(s);
        return view(s, user);
      }
      if (s.status !== 'scheduled' && s.status !== 'live') throw new HttpError(409, 'session_over', 'This session is over');
      const after = await seat(s, studentId);
      await store.setStatus(s.id, studentId, 'admitted');
      deps.onDecision?.(studentId, s.id, 'admitted');
      await waitingChanged(after);
      return view(after, user);
    },

    // The mentor turns the waiting room on or off, or sets / removes the password.
    async setAccess(user: CurrentUser, id: string, input: { waitingRoom?: boolean; password?: string | null }) {
      const s = await loadOwn(id, user);
      requireMentorOf(s, user);
      if (s.status !== 'scheduled' && s.status !== 'live') throw new HttpError(409, 'session_over', 'This session is over');
      const patch: { waitingRoom?: boolean; passwordHash?: string | null } = {};
      if (input.waitingRoom !== undefined) patch.waitingRoom = input.waitingRoom;
      if (input.password !== undefined) patch.passwordHash = input.password ? await hashPassword(input.password) : null;
      const after = await deps.sessions.transition(s.id, ['scheduled', 'live'], patch);
      if (!after) throw new HttpError(409, 'session_over', 'This session is over');
      // Turning the waiting room off leaves earlier knocks pending; they can simply join now.
      await waitingChanged(after);
      return view(after, user);
    },

    async start(user: CurrentUser, id: string) {
      const s = await loadOwn(id, user);
      requireMentorOf(s, user);
      if (s.status === 'live') return view(s, user);
      if (s.status !== 'scheduled') throw new HttpError(409, 'not_startable', `This session is ${s.status}`);
      if (new Date(s.scheduledAt).getTime() - now().getTime() > START_EARLY_MS) {
        throw new HttpError(409, 'too_early', 'This session can be started up to a day before its scheduled time');
      }
      const live = await deps.sessions.transition(s.id, ['scheduled'], { status: 'live', startedAt: now().toISOString() });
      if (!live) return view(await loadOwn(id, user), user);
      emit('updated', 'started', live);
      return view(live, user);
    },

    async end(user: CurrentUser, id: string) {
      const s = await loadOwn(id, user);
      requireMentorOf(s, user);
      if (s.status === 'ended') return view(s, user);
      if (s.status !== 'live') throw new HttpError(409, 'not_live', 'Only a live session can be ended');
      const done = await deps.sessions.transition(s.id, ['live'], { status: 'ended', endedAt: now().toISOString() });
      if (done) emit('ended', 'ended', done);
      return view(done ?? (await loadOwn(id, user)), user);
    },

    async cancel(user: CurrentUser, id: string) {
      const s = await loadOwn(id, user);
      requireMentorOf(s, user);
      if (s.status === 'cancelled') return view(s, user);
      if (s.status !== 'scheduled') throw new HttpError(409, 'not_cancellable', 'Only a session that has not started can be cancelled');
      const done = await deps.sessions.transition(s.id, ['scheduled'], { status: 'cancelled' });
      if (done) emit('updated', 'cancelled', done);
      return view(done ?? (await loadOwn(id, user)), user);
    },

    // The editor switched language (either person may): remember it on the session.
    async setLanguage(id: string, language: Language) {
      const s = await deps.sessions.transition(id, ['scheduled', 'live'], { language });
      if (s) emit('updated', 'language', s);
      return s;
    },

    // Is this person part of this session? Used by the socket layer. Applies the time limit too.
    async membership(userId: string, id: string) {
      const s = await deps.sessions.get(id);
      if (!s || (s.mentorId !== userId && s.studentId !== userId)) return null;
      return expire(s);
    },

    // Periodic clean-up: ends sessions whose time is up even if nobody is looking, and warns a
    // live session (once) when it has less than ENDING_SOON_MS left.
    async sweep() {
      const open = await deps.sessions.listByStatus(['live', 'scheduled']);
      let changed = 0;
      for (const s of open) {
        const after = await expire(s);
        if (after.status !== s.status) {
          changed += 1;
          warned.delete(`${s.id}:${endsAt(s).toISOString()}`);
          continue;
        }
        if (after.status !== 'live' || !after.startedAt) continue;
        const t = now().getTime();
        const left = endsAt(after).getTime() - t;
        const ran = t - new Date(after.startedAt).getTime();
        const key = `${after.id}:${endsAt(after).toISOString()}`;
        // Not in the first minute: a short session would be warned the moment it starts.
        if (left > 0 && left <= ENDING_SOON_MS && ran >= 60_000 && !warned.has(key)) {
          warned.add(key);
          emit('notice', 'ending_soon', after);
        }
      }
      // Forget warnings for sessions that are no longer open.
      const openIds = new Set(open.map((s) => s.id));
      for (const key of warned) if (!openIds.has(key.slice(0, key.indexOf(':')))) warned.delete(key);
      return changed;
    },

    // Ends live sessions whose room has been empty for idleMinutes (both people left and did not
    // come back). emptySince comes from the realtime layer, which knows who is in each room.
    async endIdle(emptySince: (sessionId: string) => number | null, idleMinutes: number) {
      if (idleMinutes <= 0) return 0;
      const live = await deps.sessions.listByStatus(['live']);
      const t = now().getTime();
      let ended = 0;
      for (const s of live) {
        const empty = emptySince(s.id);
        if (empty === null) continue;
        // A room nobody has entered yet counts as empty since the server started, which can be long
        // before this session did. Count from its own start, so people have time to come in.
        const since = Math.max(empty, s.startedAt ? Date.parse(s.startedAt) : 0);
        if (t - since < idleMinutes * 60_000) continue;
        const done = await deps.sessions.transition(s.id, ['live'], { status: 'ended', endedAt: now().toISOString() });
        if (done) {
          ended += 1;
          emit('ended', 'abandoned', done);
        }
      }
      return ended;
    },
  };
}

export type SessionService = ReturnType<typeof createSessionService>;
