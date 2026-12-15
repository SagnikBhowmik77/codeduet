import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { HttpError } from './errors.ts';
import type { CurrentUser } from './middleware.ts';
import { PROFILE_COLUMNS, profileFromRow, type Profile, type ProfileRow, type ProfileStore } from './profiles.ts';
import type { Language, Session, SessionStore } from './sessions.ts';
import type { SessionService } from './sessionService.ts';

// Step 9J, part 1: mentors people can find and book.
//   • discovery: listed mentors with filters, their public profile and reviews;
//   • weekly availability in the mentor's own time zone, turned into bookable start times;
//   • booking: a student asks for a time, the mentor accepts (a session is made with the student
//     already seated) or declines, either may cancel before it starts;
//   • ratings: the student rates the mentor once a session has ended;
//   • a leaderboard of mentors.
// Blocks (part 3) already count here: people who blocked each other do not see or book each other.

export type Window = { weekday: number; startMinute: number; endMinute: number }; // weekday 0 = Monday
export type BookingStatus = 'pending' | 'accepted' | 'declined' | 'cancelled';
export type Booking = {
  id: string;
  mentorId: string;
  studentId: string;
  startsAt: string;
  durationMinutes: number;
  topic: string;
  note: string;
  status: BookingStatus;
  sessionId: string | null;
  decidedAt: string | null;
  declineReason: string | null;
  cancelledBy: string | null;
  createdAt: string;
};
export type NewBooking = Pick<Booking, 'mentorId' | 'studentId' | 'startsAt' | 'durationMinutes' | 'topic' | 'note'>;
export type BookingPatch = Partial<Pick<Booking, 'status' | 'sessionId' | 'decidedAt' | 'declineReason' | 'cancelledBy'>>;
export type Rating = { sessionId: string; mentorId: string; studentId: string; stars: number; comment: string; createdAt: string; updatedAt: string };

export interface PlatformStore {
  listedMentors(): Promise<Profile[]>;
  availability(mentorIds: string[]): Promise<(Window & { mentorId: string })[]>;
  setAvailability(mentorId: string, windows: Window[]): Promise<void>;
  createBooking(b: NewBooking): Promise<Booking>; // 409 slot_taken when the slot already has a live request
  booking(id: string): Promise<Booking | null>;
  bookingsFor(userId: string): Promise<Booking[]>;
  activeBookingsOf(mentorId: string): Promise<Booking[]>; // pending or accepted
  pendingCountOf(studentId: string): Promise<number>;
  // Applies the patch only while the status is one of `from`; null if it was not.
  transitionBooking(id: string, from: BookingStatus[], patch: BookingPatch): Promise<Booking | null>;
  rating(sessionId: string): Promise<Rating | null>;
  saveRating(r: Omit<Rating, 'createdAt' | 'updatedAt'>): Promise<Rating>;
  ratingsOf(mentorIds: string[]): Promise<{ mentorId: string; stars: number }[]>;
  reviewsOf(mentorId: string, limit: number): Promise<Rating[]>;
  endedSessionsOf(mentorIds: string[]): Promise<{ mentorId: string; endedAt: string }[]>;
  // Everyone the person blocked or was blocked by.
  blockedWith(userId: string): Promise<Set<string>>;
}

export type PlatformEvent =
  | { type: 'booking_requested' | 'booking_accepted' | 'booking_declined' | 'booking_cancelled'; booking: Booking; actorId: string }
  | { type: 'rating_saved'; rating: Rating; actorId: string; first: boolean };

export const MIN_NOTICE_MS = 2 * 3_600_000; // a booking starts at least 2 hours from now
export const BOOK_DAYS = 30; // and at most 30 days ahead
export const MAX_PENDING = 5; // open requests a student may have at once
export const SLOT_STEP = 30; // bookable start times every 30 minutes inside a window
export const MAX_WINDOWS = 28;

// ── Time zones without a library ────────────────────────────────────────────

const formats = new Map<string, Intl.DateTimeFormat>();
function format(tz: string) {
  let f = formats.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
    formats.set(tz, f);
  }
  return f;
}

// The wall clock in `tz` at an instant.
export function wallClock(instant: number, tz: string) {
  const parts = format(tz).formatToParts(new Date(instant));
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  const y = get('year');
  const m = get('month');
  const d = get('day');
  const minute = get('hour') * 60 + get('minute');
  const weekday = (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
  return { y, m, d, minute, weekday, second: get('second') };
}

function offsetMs(instant: number, tz: string) {
  const w = wallClock(instant, tz);
  return Date.UTC(w.y, w.m - 1, w.d, 0, w.minute, w.second) - Math.floor(instant / 1000) * 1000;
}

// The instant when the wall clock in `tz` shows that day and minute (checked twice for DST).
export function zonedInstant(y: number, m: number, d: number, minute: number, tz: string) {
  const guess = Date.UTC(y, m - 1, d, 0, minute);
  const first = guess - offsetMs(guess, tz);
  return guess - offsetMs(first, tz);
}

const overlaps = (a0: number, a1: number, b0: number, b1: number) => a0 < b1 && b0 < a1;

// ── Checks ──────────────────────────────────────────────────────────────────

const windowSchema = z
  .object({
    weekday: z.number().int().min(0).max(6),
    startMinute: z.number().int().min(0).max(1440),
    endMinute: z.number().int().min(0).max(1440),
  })
  .strict()
  .refine((w) => w.startMinute % 15 === 0 && w.endMinute % 15 === 0, 'Times go in steps of 15 minutes')
  .refine((w) => w.endMinute - w.startMinute >= 30, 'A window lasts at least 30 minutes');
export const availabilitySchema = z.object({ windows: z.array(windowSchema).max(MAX_WINDOWS) }).strict();

export const bookingSchema = z
  .object({
    mentorId: z.string().min(1).max(64),
    startsAt: z.iso.datetime({ offset: true }),
    durationMinutes: z.union([z.literal(30), z.literal(45), z.literal(60), z.literal(90), z.literal(120)]),
    topic: z.string().trim().min(1).max(120),
    note: z.string().trim().max(1000).default(''),
  })
  .strict();

export const ratingSchema = z.object({ stars: z.number().int().min(1).max(5), comment: z.string().trim().max(1000).default('') }).strict();

export type DiscoverQuery = { q?: string; skill?: string; language?: string; minRating?: number; day?: number };

const lower = (s: string) => s.trim().toLowerCase();
// Ratings shrink towards 4 stars until there are a few (3 imaginary 4-star ratings), so one
// 5-star rating does not top the list.
const weighted = (sum: number, count: number) => (sum + 4 * 3) / (count + 3);

export type PlatformDeps = {
  store: PlatformStore;
  profiles: ProfileStore;
  sessions: SessionService;
  sessionStore: SessionStore;
  onEvent?: (e: PlatformEvent) => void;
  now?: () => Date;
};

export function createPlatform(deps: PlatformDeps) {
  const now = () => (deps.now ? deps.now() : new Date()).getTime();
  const emit = (e: PlatformEvent) => {
    try {
      deps.onEvent?.(e);
    } catch {
      // a listener's problem is not the caller's
    }
  };

  async function stats(ids: string[]) {
    const [ratings, ended, windows] = await Promise.all([deps.store.ratingsOf(ids), deps.store.endedSessionsOf(ids), deps.store.availability(ids)]);
    const since = now() - 30 * 86_400_000;
    const by = new Map(ids.map((id) => [id, { sum: 0, count: 0, sessions: 0, sessions30: 0, days: new Set<number>() }]));
    for (const r of ratings) {
      const s = by.get(r.mentorId);
      if (s) {
        s.sum += r.stars;
        s.count += 1;
      }
    }
    for (const e of ended) {
      const s = by.get(e.mentorId);
      if (s) {
        s.sessions += 1;
        if (Date.parse(e.endedAt) >= since) s.sessions30 += 1;
      }
    }
    for (const w of windows) by.get(w.mentorId)?.days.add(w.weekday);
    return by;
  }

  function card(p: Profile, s: { sum: number; count: number; sessions: number; days: Set<number> }) {
    return {
      id: p.id,
      fullName: p.fullName || 'Mentor',
      avatarUrl: p.avatarUrl,
      headline: p.headline,
      bio: p.bio.length > 220 ? `${p.bio.slice(0, 219)}…` : p.bio,
      skills: p.skills,
      spokenLanguages: p.spokenLanguages,
      yearsExperience: p.yearsExperience,
      timezone: p.timezone,
      ratingAvg: s.count ? Math.round((s.sum / s.count) * 10) / 10 : null,
      ratingCount: s.count,
      sessions: s.sessions,
      availableDays: [...s.days].sort(),
    };
  }

  // A mentor someone may see: listed, not suspended, not blocked either way (or yourself).
  async function visibleMentor(viewer: CurrentUser, mentorId: string) {
    const p = await deps.profiles.get(mentorId);
    const own = viewer.id === mentorId;
    if (!p || p.role !== 'mentor' || p.suspendedAt || (!p.listed && !own)) throw new HttpError(404, 'mentor_not_found', 'Mentor not found');
    if (!own && (await deps.store.blockedWith(viewer.id)).has(mentorId)) throw new HttpError(404, 'mentor_not_found', 'Mentor not found');
    return p;
  }

  // Times the mentor is taken: requests and bookings, and sessions not yet over.
  async function busy(mentorId: string, exceptBooking?: string) {
    const [bookings, sessions] = await Promise.all([deps.store.activeBookingsOf(mentorId), deps.sessionStore.listFor(mentorId, 'mentor')]);
    const out: [number, number][] = [];
    for (const b of bookings) {
      if (b.id === exceptBooking) continue;
      const t = Date.parse(b.startsAt);
      out.push([t, t + b.durationMinutes * 60_000]);
    }
    for (const s of sessions) {
      if (s.status !== 'scheduled' && s.status !== 'live') continue;
      if (bookings.some((b) => b.sessionId === s.id)) continue; // already counted by its booking
      const t = Date.parse(s.startedAt ?? s.scheduledAt);
      out.push([t, t + s.durationMinutes * 60_000]);
    }
    return out;
  }

  // Start times (as instants) inside the mentor's windows over the next `days` days.
  function candidateStarts(windows: Window[], tz: string, durationMinutes: number, days: number) {
    const today = wallClock(now(), tz);
    const out: number[] = [];
    for (let i = 0; i <= days; i += 1) {
      const date = new Date(Date.UTC(today.y, today.m - 1, today.d + i));
      const y = date.getUTCFullYear();
      const m = date.getUTCMonth() + 1;
      const d = date.getUTCDate();
      const weekday = (date.getUTCDay() + 6) % 7;
      for (const w of windows) {
        if (w.weekday !== weekday) continue;
        for (let start = w.startMinute; start + durationMinutes <= w.endMinute; start += SLOT_STEP) out.push(zonedInstant(y, m, d, start, tz));
      }
    }
    return [...new Set(out)].sort((a, b) => a - b);
  }

  async function freeStarts(mentor: Profile, durationMinutes: number, days: number, exceptBooking?: string) {
    const [windows, taken] = await Promise.all([deps.store.availability([mentor.id]), busy(mentor.id, exceptBooking)]);
    const earliest = now() + MIN_NOTICE_MS;
    const latest = now() + BOOK_DAYS * 86_400_000;
    return candidateStarts(windows, mentor.timezone, durationMinutes, days).filter(
      (t) => t >= earliest && t <= latest && !taken.some(([a, b]) => overlaps(t, t + durationMinutes * 60_000, a, b)),
    );
  }

  async function names(ids: string[]) {
    const map = new Map<string, string>();
    await Promise.all([...new Set(ids)].map(async (id) => map.set(id, (await deps.profiles.get(id))?.fullName || 'Someone')));
    return map;
  }

  async function bookingViews(list: Booking[]) {
    const n = await names(list.flatMap((b) => [b.mentorId, b.studentId]));
    const t = now();
    return list.map((b) => ({
      ...b,
      mentor: { id: b.mentorId, fullName: n.get(b.mentorId) ?? 'Someone' },
      student: { id: b.studentId, fullName: n.get(b.studentId) ?? 'Someone' },
      // A request nobody answered before its time is shown as expired.
      expired: b.status === 'pending' && Date.parse(b.startsAt) <= t,
    }));
  }

  async function ownBooking(user: CurrentUser, id: string) {
    const b = await deps.store.booking(id);
    if (!b || (b.mentorId !== user.id && b.studentId !== user.id)) throw new HttpError(404, 'booking_not_found', 'Booking not found');
    return b;
  }

  return {
    // ── Discovery ──
    async discover(user: CurrentUser, q: DiscoverQuery) {
      const [all, blocked] = await Promise.all([deps.store.listedMentors(), deps.store.blockedWith(user.id)]);
      const mentors = all.filter((p) => p.id !== user.id && !blocked.has(p.id) && !p.suspendedAt);
      const st = await stats(mentors.map((m) => m.id));
      const text = q.q ? lower(q.q) : '';
      const skill = q.skill ? lower(q.skill) : '';
      const language = q.language ? lower(q.language) : '';
      const cards = mentors
        .map((p) => ({ p, s: st.get(p.id)! }))
        .filter(({ p, s }) => {
          if (text && ![p.fullName, p.headline, p.bio, ...p.skills].some((x) => lower(x).includes(text))) return false;
          if (skill && !p.skills.some((x) => lower(x) === skill)) return false;
          if (language && !p.spokenLanguages.some((x) => lower(x) === language)) return false;
          if (q.minRating && (!s.count || s.sum / s.count < q.minRating)) return false;
          if (q.day !== undefined && !s.days.has(q.day)) return false;
          return true;
        })
        .sort((a, b) => weighted(b.s.sum, b.s.count) - weighted(a.s.sum, a.s.count) || b.s.sessions - a.s.sessions || a.p.fullName.localeCompare(b.p.fullName))
        .map(({ p, s }) => card(p, s));
      // What the filters can offer, from everyone listed (not only the matches).
      const facets = {
        skills: [...new Set(mentors.flatMap((m) => m.skills.map(lower)))].sort(),
        languages: [...new Set(mentors.flatMap((m) => m.spokenLanguages.map(lower)))].sort(),
      };
      return { mentors: cards, facets };
    },

    async mentor(user: CurrentUser, id: string) {
      const p = await visibleMentor(user, id);
      const [st, windows, reviews] = await Promise.all([stats([p.id]), deps.store.availability([p.id]), deps.store.reviewsOf(p.id, 10)]);
      const n = await names(reviews.map((r) => r.studentId));
      return {
        ...card(p, st.get(p.id)!),
        bio: p.bio,
        listed: p.listed,
        availability: windows.map(({ weekday, startMinute, endMinute }) => ({ weekday, startMinute, endMinute })),
        // Reviewers by first name only.
        reviews: reviews.map((r) => ({ stars: r.stars, comment: r.comment, at: r.updatedAt, by: (n.get(r.studentId) ?? 'A student').split(' ')[0] })),
      };
    },

    async slots(user: CurrentUser, mentorId: string, durationMinutes: number, days = 14) {
      const p = await visibleMentor(user, mentorId);
      const free = await freeStarts(p, durationMinutes, Math.min(Math.max(days, 1), BOOK_DAYS));
      return { timezone: p.timezone, durationMinutes, starts: free.map((t) => new Date(t).toISOString()) };
    },

    // ── Availability (mentors) ──
    async myAvailability(user: CurrentUser) {
      if (user.profile.role !== 'mentor') throw new HttpError(403, 'wrong_role', 'Only mentors set availability');
      const windows = await deps.store.availability([user.id]);
      return { timezone: user.profile.timezone, windows: windows.map(({ weekday, startMinute, endMinute }) => ({ weekday, startMinute, endMinute })) };
    },
    async setAvailability(user: CurrentUser, windows: Window[]) {
      if (user.profile.role !== 'mentor') throw new HttpError(403, 'wrong_role', 'Only mentors set availability');
      const sorted = [...windows].sort((a, b) => a.weekday - b.weekday || a.startMinute - b.startMinute);
      for (let i = 1; i < sorted.length; i += 1) {
        const a = sorted[i - 1];
        const b = sorted[i];
        if (a.weekday === b.weekday && b.startMinute < a.endMinute) throw new HttpError(400, 'overlap', 'Two windows on the same day overlap');
      }
      await deps.store.setAvailability(user.id, sorted);
      return this.myAvailability(user);
    },

    // ── Booking ──
    async book(user: CurrentUser, input: z.infer<typeof bookingSchema>) {
      if (user.profile.role !== 'student') throw new HttpError(403, 'wrong_role', 'Only students book sessions');
      const mentor = await visibleMentor(user, input.mentorId);
      if (mentor.id === user.id) throw new HttpError(400, 'invalid', 'You cannot book yourself');
      const start = Date.parse(input.startsAt);
      const free = await freeStarts(mentor, input.durationMinutes, BOOK_DAYS);
      if (!free.includes(start)) throw new HttpError(409, 'slot_unavailable', 'That time is not free any more. Pick another one.');
      if ((await deps.store.pendingCountOf(user.id)) >= MAX_PENDING) {
        throw new HttpError(429, 'too_many_requests', `You can have up to ${MAX_PENDING} open requests. Wait for answers or cancel one.`);
      }
      const b = await deps.store.createBooking({ mentorId: mentor.id, studentId: user.id, startsAt: new Date(start).toISOString(), durationMinutes: input.durationMinutes, topic: input.topic, note: input.note });
      emit({ type: 'booking_requested', booking: b, actorId: user.id });
      return (await bookingViews([b]))[0];
    },

    async bookings(user: CurrentUser) {
      const list = (await deps.store.bookingsFor(user.id)).sort((a, b) => b.startsAt.localeCompare(a.startsAt));
      const views = await bookingViews(list);
      return { incoming: views.filter((b) => b.mentorId === user.id), outgoing: views.filter((b) => b.studentId === user.id) };
    },

    async accept(user: CurrentUser, id: string, language: Language = 'javascript') {
      const b = await ownBooking(user, id);
      if (b.mentorId !== user.id) throw new HttpError(403, 'not_your_booking', 'Only the mentor can accept a request');
      if (b.status !== 'pending') throw new HttpError(409, 'not_pending', 'This request was already answered');
      if (Date.parse(b.startsAt) <= now()) throw new HttpError(409, 'expired', 'This request\'s time has passed');
      if ((await deps.store.blockedWith(user.id)).has(b.studentId)) throw new HttpError(409, 'blocked', 'You have blocked this person');
      const t = Date.parse(b.startsAt);
      const clash = (await busy(user.id, b.id)).some(([a, e]) => overlaps(t, t + b.durationMinutes * 60_000, a, e));
      if (clash) throw new HttpError(409, 'slot_taken', 'You already have a session at that time');
      // Claim the request first so two clicks cannot make two sessions.
      const claimed = await deps.store.transitionBooking(b.id, ['pending'], { status: 'accepted', decidedAt: new Date(now()).toISOString() });
      if (!claimed) throw new HttpError(409, 'not_pending', 'This request was already answered');
      let session: Session;
      try {
        session = await deps.sessions.createBooked(user, { title: b.topic, scheduledAt: b.startsAt, durationMinutes: b.durationMinutes, language }, b.studentId);
      } catch (err) {
        await deps.store.transitionBooking(b.id, ['accepted'], { status: 'pending', decidedAt: null });
        throw err;
      }
      const done = (await deps.store.transitionBooking(b.id, ['accepted'], { sessionId: session.id })) ?? { ...claimed, sessionId: session.id };
      emit({ type: 'booking_accepted', booking: done, actorId: user.id });
      // Other requests for an overlapping time cannot happen now: decline them.
      for (const other of await deps.store.activeBookingsOf(user.id)) {
        if (other.id === b.id || other.status !== 'pending') continue;
        const o = Date.parse(other.startsAt);
        if (!overlaps(t, t + b.durationMinutes * 60_000, o, o + other.durationMinutes * 60_000)) continue;
        const declined = await deps.store.transitionBooking(other.id, ['pending'], { status: 'declined', decidedAt: new Date(now()).toISOString(), declineReason: 'The mentor booked another session at this time' });
        if (declined) emit({ type: 'booking_declined', booking: declined, actorId: user.id });
      }
      return (await bookingViews([done]))[0];
    },

    async decline(user: CurrentUser, id: string, reason?: string) {
      const b = await ownBooking(user, id);
      if (b.mentorId !== user.id) throw new HttpError(403, 'not_your_booking', 'Only the mentor can decline a request');
      const done = await deps.store.transitionBooking(b.id, ['pending'], { status: 'declined', decidedAt: new Date(now()).toISOString(), declineReason: reason?.trim().slice(0, 500) || null });
      if (!done) throw new HttpError(409, 'not_pending', 'This request was already answered');
      emit({ type: 'booking_declined', booking: done, actorId: user.id });
      return (await bookingViews([done]))[0];
    },

    // Either side, before the start. An accepted booking's session is cancelled with it.
    async cancel(user: CurrentUser, id: string) {
      const b = await ownBooking(user, id);
      if (Date.parse(b.startsAt) <= now() && b.status === 'accepted') throw new HttpError(409, 'started', 'This session has already started');
      const done = await deps.store.transitionBooking(b.id, ['pending', 'accepted'], { status: 'cancelled', cancelledBy: user.id });
      if (!done) throw new HttpError(409, 'not_cancellable', 'This booking is already closed');
      if (done.sessionId) await deps.sessions.cancelBooked(done.sessionId);
      emit({ type: 'booking_cancelled', booking: done, actorId: user.id });
      return (await bookingViews([done]))[0];
    },

    // ── Ratings ──
    async myRating(user: CurrentUser, sessionId: string) {
      const s = await deps.sessions.membership(user.id, sessionId);
      if (!s) throw new HttpError(404, 'session_not_found', 'Session not found');
      const r = await deps.store.rating(s.id);
      // The student sees their own rating; the mentor sees what they were given.
      return { canRate: s.status === 'ended' && s.studentId === user.id, rating: r };
    },
    async rate(user: CurrentUser, sessionId: string, input: z.infer<typeof ratingSchema>) {
      const s = await deps.sessions.membership(user.id, sessionId);
      if (!s) throw new HttpError(404, 'session_not_found', 'Session not found');
      if (s.studentId !== user.id) throw new HttpError(403, 'not_the_student', 'Only the student rates a session');
      if (s.status !== 'ended') throw new HttpError(409, 'not_ended', 'A session can be rated once it has ended');
      const first = !(await deps.store.rating(s.id));
      const r = await deps.store.saveRating({ sessionId: s.id, mentorId: s.mentorId, studentId: user.id, stars: input.stars, comment: input.comment });
      emit({ type: 'rating_saved', rating: r, actorId: user.id, first });
      return r;
    },

    // ── Leaderboard ──
    async leaderboard(user: CurrentUser, by: 'rating' | 'sessions') {
      const blocked = await deps.store.blockedWith(user.id);
      const mentors = (await deps.store.listedMentors()).filter((p) => !p.suspendedAt && !blocked.has(p.id));
      const st = await stats(mentors.map((m) => m.id));
      const rows = mentors
        .map((p) => ({ p, s: st.get(p.id)! }))
        .filter(({ s }) => (by === 'rating' ? s.count > 0 : s.sessions30 > 0))
        .sort((a, b) =>
          by === 'rating'
            ? weighted(b.s.sum, b.s.count) - weighted(a.s.sum, a.s.count) || b.s.count - a.s.count
            : b.s.sessions30 - a.s.sessions30 || b.s.sessions - a.s.sessions,
        )
        .slice(0, 20);
      return rows.map(({ p, s }, i) => ({
        rank: i + 1,
        id: p.id,
        fullName: p.fullName || 'Mentor',
        avatarUrl: p.avatarUrl,
        headline: p.headline,
        ratingAvg: s.count ? Math.round((s.sum / s.count) * 10) / 10 : null,
        ratingCount: s.count,
        score: Math.round(weighted(s.sum, s.count) * 100) / 100,
        sessions: s.sessions,
        sessions30: s.sessions30,
      }));
    },
  };
}
export type Platform = ReturnType<typeof createPlatform>;

// ── Supabase ────────────────────────────────────────────────────────────────

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fail = (what: string) => new HttpError(500, 'db_error', `Could not ${what}`);
const chunks = <T,>(list: T[], n = 100) => Array.from({ length: Math.ceil(list.length / n) }, (_, i) => list.slice(i * n, i * n + n));

type BookingRow = {
  id: string;
  mentor_id: string;
  student_id: string;
  starts_at: string;
  duration_minutes: number;
  topic: string;
  note: string;
  status: BookingStatus;
  session_id: string | null;
  decided_at: string | null;
  decline_reason: string | null;
  cancelled_by: string | null;
  created_at: string;
};
const bookingFrom = (r: BookingRow): Booking => ({
  id: r.id,
  mentorId: r.mentor_id,
  studentId: r.student_id,
  startsAt: new Date(r.starts_at).toISOString(),
  durationMinutes: r.duration_minutes,
  topic: r.topic,
  note: r.note,
  status: r.status,
  sessionId: r.session_id,
  decidedAt: r.decided_at,
  declineReason: r.decline_reason,
  cancelledBy: r.cancelled_by,
  createdAt: r.created_at,
});
type RatingRow = { session_id: string; mentor_id: string; student_id: string; stars: number; comment: string; created_at: string; updated_at: string };
const ratingFrom = (r: RatingRow): Rating => ({ sessionId: r.session_id, mentorId: r.mentor_id, studentId: r.student_id, stars: r.stars, comment: r.comment, createdAt: r.created_at, updatedAt: r.updated_at });

export function supabasePlatformStore(db: SupabaseClient): PlatformStore {
  return {
    async listedMentors() {
      const { data, error } = await db.from('profiles').select(PROFILE_COLUMNS).eq('role', 'mentor').eq('listed', true).is('suspended_at', null).limit(500);
      if (error) throw fail('load mentors');
      return (data as ProfileRow[]).map(profileFromRow);
    },
    async availability(ids) {
      const out: (Window & { mentorId: string })[] = [];
      for (const part of chunks(ids.filter((id) => UUID.test(id)))) {
        const { data, error } = await db.from('mentor_availability').select('mentor_id, weekday, start_minute, end_minute').in('mentor_id', part).order('weekday').order('start_minute');
        if (error) throw fail('load availability');
        for (const r of data as { mentor_id: string; weekday: number; start_minute: number; end_minute: number }[]) {
          out.push({ mentorId: r.mentor_id, weekday: r.weekday, startMinute: r.start_minute, endMinute: r.end_minute });
        }
      }
      return out;
    },
    async setAvailability(mentorId, windows) {
      const del = await db.from('mentor_availability').delete().eq('mentor_id', mentorId);
      if (del.error) throw fail('save availability');
      if (!windows.length) return;
      const { error } = await db.from('mentor_availability').insert(windows.map((w) => ({ mentor_id: mentorId, weekday: w.weekday, start_minute: w.startMinute, end_minute: w.endMinute })));
      if (error) throw fail('save availability');
    },
    async createBooking(b) {
      const { data, error } = await db
        .from('bookings')
        .insert({ mentor_id: b.mentorId, student_id: b.studentId, starts_at: b.startsAt, duration_minutes: b.durationMinutes, topic: b.topic, note: b.note })
        .select('*')
        .single();
      if (error?.code === '23505') throw new HttpError(409, 'slot_taken', 'Someone just asked for that time. Pick another one.');
      if (error) throw fail('save the request');
      return bookingFrom(data as BookingRow);
    },
    async booking(id) {
      if (!UUID.test(id)) return null;
      const { data, error } = await db.from('bookings').select('*').eq('id', id).maybeSingle();
      if (error) throw fail('load the booking');
      return data ? bookingFrom(data as BookingRow) : null;
    },
    async bookingsFor(userId) {
      const { data, error } = await db.from('bookings').select('*').or(`mentor_id.eq.${userId},student_id.eq.${userId}`).order('starts_at', { ascending: false }).limit(200);
      if (error) throw fail('load bookings');
      return (data as BookingRow[]).map(bookingFrom);
    },
    async activeBookingsOf(mentorId) {
      const { data, error } = await db.from('bookings').select('*').eq('mentor_id', mentorId).in('status', ['pending', 'accepted']).gte('starts_at', new Date(Date.now() - 6 * 3_600_000).toISOString());
      if (error) throw fail('load bookings');
      return (data as BookingRow[]).map(bookingFrom);
    },
    async pendingCountOf(studentId) {
      const { count, error } = await db.from('bookings').select('id', { count: 'exact', head: true }).eq('student_id', studentId).eq('status', 'pending').gt('starts_at', new Date().toISOString());
      if (error) throw fail('count requests');
      return count ?? 0;
    },
    async transitionBooking(id, from, patch) {
      const values: Record<string, unknown> = {};
      if (patch.status !== undefined) values.status = patch.status;
      if (patch.sessionId !== undefined) values.session_id = patch.sessionId;
      if (patch.decidedAt !== undefined) values.decided_at = patch.decidedAt;
      if (patch.declineReason !== undefined) values.decline_reason = patch.declineReason;
      if (patch.cancelledBy !== undefined) values.cancelled_by = patch.cancelledBy;
      const { data, error } = await db.from('bookings').update(values).eq('id', id).in('status', from).select('*').maybeSingle();
      if (error) throw fail('update the booking');
      return data ? bookingFrom(data as BookingRow) : null;
    },
    async rating(sessionId) {
      if (!UUID.test(sessionId)) return null;
      const { data, error } = await db.from('session_ratings').select('*').eq('session_id', sessionId).maybeSingle();
      if (error) throw fail('load the rating');
      return data ? ratingFrom(data as RatingRow) : null;
    },
    async saveRating(r) {
      const { data, error } = await db
        .from('session_ratings')
        .upsert({ session_id: r.sessionId, mentor_id: r.mentorId, student_id: r.studentId, stars: r.stars, comment: r.comment, updated_at: new Date().toISOString() })
        .select('*')
        .single();
      if (error) throw fail('save the rating');
      return ratingFrom(data as RatingRow);
    },
    async ratingsOf(ids) {
      const out: { mentorId: string; stars: number }[] = [];
      for (const part of chunks(ids.filter((id) => UUID.test(id)))) {
        const { data, error } = await db.from('session_ratings').select('mentor_id, stars').in('mentor_id', part);
        if (error) throw fail('load ratings');
        for (const r of data as { mentor_id: string; stars: number }[]) out.push({ mentorId: r.mentor_id, stars: r.stars });
      }
      return out;
    },
    async reviewsOf(mentorId, limit) {
      if (!UUID.test(mentorId)) return [];
      const { data, error } = await db.from('session_ratings').select('*').eq('mentor_id', mentorId).order('updated_at', { ascending: false }).limit(limit);
      if (error) throw fail('load reviews');
      return (data as RatingRow[]).map(ratingFrom);
    },
    async endedSessionsOf(ids) {
      const out: { mentorId: string; endedAt: string }[] = [];
      for (const part of chunks(ids.filter((id) => UUID.test(id)))) {
        const { data, error } = await db.from('sessions').select('mentor_id, ended_at, scheduled_at').in('mentor_id', part).eq('status', 'ended');
        if (error) throw fail('load sessions');
        for (const r of data as { mentor_id: string; ended_at: string | null; scheduled_at: string }[]) out.push({ mentorId: r.mentor_id, endedAt: r.ended_at ?? r.scheduled_at });
      }
      return out;
    },
    async blockedWith(userId) {
      if (!UUID.test(userId)) return new Set();
      const { data, error } = await db.from('blocks').select('blocker_id, blocked_id').or(`blocker_id.eq.${userId},blocked_id.eq.${userId}`);
      if (error) throw fail('load blocks');
      return new Set((data as { blocker_id: string; blocked_id: string }[]).map((r) => (r.blocker_id === userId ? r.blocked_id : r.blocker_id)));
    },
  };
}

// ── In memory (tests) ───────────────────────────────────────────────────────

export function memoryPlatformStore(sources: { profiles: Map<string, Profile>; sessions: SessionStore; clock: () => Date }) {
  const windows: (Window & { mentorId: string })[] = [];
  const bookings = new Map<string, Booking>();
  const ratings = new Map<string, Rating>();
  const blocks: { blockerId: string; blockedId: string }[] = [];
  let n = 0;
  const iso = () => sources.clock().toISOString();
  const store: PlatformStore & { blocks: typeof blocks; bookings: typeof bookings } = {
    blocks,
    bookings,
    async listedMentors() {
      return [...sources.profiles.values()].filter((p) => p.role === 'mentor' && p.listed && !p.suspendedAt).map((p) => ({ ...p }));
    },
    async availability(ids) {
      return windows.filter((w) => ids.includes(w.mentorId)).map((w) => ({ ...w }));
    },
    async setAvailability(mentorId, list) {
      for (let i = windows.length - 1; i >= 0; i -= 1) if (windows[i].mentorId === mentorId) windows.splice(i, 1);
      windows.push(...list.map((w) => ({ ...w, mentorId })));
    },
    async createBooking(b) {
      if ([...bookings.values()].some((x) => x.mentorId === b.mentorId && x.startsAt === b.startsAt && (x.status === 'pending' || x.status === 'accepted'))) {
        throw new HttpError(409, 'slot_taken', 'Someone just asked for that time. Pick another one.');
      }
      n += 1;
      const row: Booking = { ...b, id: `booking-${n}`, status: 'pending', sessionId: null, decidedAt: null, declineReason: null, cancelledBy: null, createdAt: iso() };
      bookings.set(row.id, row);
      return { ...row };
    },
    async booking(id) {
      const b = bookings.get(id);
      return b ? { ...b } : null;
    },
    async bookingsFor(userId) {
      return [...bookings.values()].filter((b) => b.mentorId === userId || b.studentId === userId).map((b) => ({ ...b }));
    },
    async activeBookingsOf(mentorId) {
      return [...bookings.values()].filter((b) => b.mentorId === mentorId && (b.status === 'pending' || b.status === 'accepted')).map((b) => ({ ...b }));
    },
    async pendingCountOf(studentId) {
      const t = sources.clock().getTime();
      return [...bookings.values()].filter((b) => b.studentId === studentId && b.status === 'pending' && Date.parse(b.startsAt) > t).length;
    },
    async transitionBooking(id, from, patch) {
      const b = bookings.get(id);
      if (!b || !from.includes(b.status)) return null;
      Object.assign(b, patch);
      return { ...b };
    },
    async rating(sessionId) {
      const r = ratings.get(sessionId);
      return r ? { ...r } : null;
    },
    async saveRating(r) {
      const old = ratings.get(r.sessionId);
      const row: Rating = { ...r, createdAt: old?.createdAt ?? iso(), updatedAt: iso() };
      ratings.set(r.sessionId, row);
      return { ...row };
    },
    async ratingsOf(ids) {
      return [...ratings.values()].filter((r) => ids.includes(r.mentorId)).map((r) => ({ mentorId: r.mentorId, stars: r.stars }));
    },
    async reviewsOf(mentorId, limit) {
      return [...ratings.values()].filter((r) => r.mentorId === mentorId).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, limit);
    },
    async endedSessionsOf(ids) {
      const out: { mentorId: string; endedAt: string }[] = [];
      for (const id of ids) {
        for (const s of await sources.sessions.listFor(id, 'mentor')) if (s.status === 'ended') out.push({ mentorId: id, endedAt: s.endedAt ?? s.scheduledAt });
      }
      return out;
    },
    async blockedWith(userId) {
      return new Set(blocks.flatMap((b) => (b.blockerId === userId ? [b.blockedId] : b.blockedId === userId ? [b.blockerId] : [])));
    },
  };
  return store;
}
