import type { SupabaseClient } from '@supabase/supabase-js';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { HttpError } from './errors.ts';
import type { CurrentUser } from './middleware.ts';
import type { SessionService, SessionView } from './sessionService.ts';
import type { ProfileStore, Role } from './profiles.ts';
import { languageLabel } from './languages.ts';

// Learning and progress (step 9H).
//
//   Progress      worked out from what is already kept: the sessions (activity heatmap, weekly
//                 streak), the topics they covered (AI recap, revealed mock interviews, practice
//                 problems) and the skill ratings mentors give. A mentor sees only what happened
//                 between them and that student; the student sees all of it.
//   Badges        rules in BADGES below, checked when someone opens their own progress page. A
//                 badge is stored the first time a rule is met, with the moment it was met, and
//                 is never taken back.
//   Snippets      each person's own code library, searched by Postgres (title and tags first).
//   Resources     a board of links a mentor pins for one student, who ticks them off.
//   Calendar      a private .ics address per person, for calendar apps (which cannot sign in).

// ── Types ──
export type SkillRating = {
  id: string;
  studentId: string;
  mentorId: string;
  sessionId: string | null;
  skill: string;
  level: number;
  note: string;
  createdAt: string;
};
export type Snippet = {
  id: string;
  ownerId: string;
  title: string;
  description: string;
  language: string;
  code: string;
  tags: string[];
  sourceSessionId: string | null;
  createdAt: string;
  updatedAt: string;
};
export const RESOURCE_KINDS = ['article', 'video', 'course', 'problem', 'docs', 'other'] as const;
export type ResourceKind = (typeof RESOURCE_KINDS)[number];
export type Resource = {
  id: string;
  mentorId: string;
  studentId: string;
  title: string;
  url: string;
  kind: ResourceKind;
  note: string;
  done: boolean;
  doneAt: string | null;
  position: number;
  createdAt: string;
  updatedAt: string;
};
export type EarnedBadge = { badge: string; earnedAt: string; sessionId: string | null };
// What the progress page needs from one finished session, read in one go for many sessions.
export type SessionFacts = {
  sessionId: string;
  recapTopics: string[];
  practiceTopics: string[];
  // Only an interview whose problem was revealed (a hidden one says nothing to the student).
  interview: { topics: string[]; finished: boolean; average: number | null; complete: boolean; scoredById: string | null } | null;
};
export type SnippetFilter = { q?: string; tag?: string; language?: string };

export const MAX_SNIPPETS = 500;
export const MAX_RESOURCES = 200;
export const MAX_RATINGS = 2000;

export interface ProgressStore {
  listRatings(studentId: string): Promise<SkillRating[]>;
  addRating(r: Omit<SkillRating, 'id' | 'createdAt'>): Promise<SkillRating>;
  listSnippets(ownerId: string, filter: SnippetFilter): Promise<Snippet[]>;
  countSnippets(ownerId: string): Promise<number>;
  getSnippet(id: string): Promise<Snippet | null>;
  addSnippet(s: Omit<Snippet, 'id' | 'createdAt' | 'updatedAt'>): Promise<Snippet>;
  updateSnippet(id: string, patch: Partial<Pick<Snippet, 'title' | 'description' | 'language' | 'code' | 'tags'>>): Promise<Snippet>;
  removeSnippet(id: string): Promise<void>;
  listResources(filter: { studentId: string; mentorId?: string }): Promise<Resource[]>;
  getResource(id: string): Promise<Resource | null>;
  addResource(r: Omit<Resource, 'id' | 'createdAt' | 'updatedAt' | 'done' | 'doneAt'>): Promise<Resource>;
  updateResource(id: string, patch: Partial<Pick<Resource, 'title' | 'url' | 'kind' | 'note' | 'done' | 'doneAt' | 'position'>>): Promise<Resource>;
  removeResource(id: string): Promise<void>;
  listBadges(userId: string): Promise<EarnedBadge[]>;
  // Adds the ones not there yet; one already earned keeps its first date.
  awardBadges(userId: string, badges: EarnedBadge[]): Promise<void>;
  getFeed(userId: string): Promise<string | null>;
  setFeed(userId: string, token: string | null): Promise<void>;
  feedOwner(token: string): Promise<string | null>;
  sessionFacts(sessionIds: string[]): Promise<SessionFacts[]>;
}

// ── Input checks ──
const trimmed = (min: number, max: number) => z.string().trim().min(min).max(max);
const tagList = z
  .array(z.string().trim().toLowerCase().min(1).max(30))
  .max(10)
  .transform((t) => [...new Set(t)]);

export const ratingSchema = z.object({
  skill: z.string().trim().toLowerCase().min(1).max(40),
  level: z.number().int().min(1).max(5),
  note: z.string().trim().max(500).default(''),
  sessionId: z.string().min(1).max(64).nullish(),
});
const snippetFields = {
  title: trimmed(1, 120),
  description: z.string().trim().max(1000),
  language: z.string().trim().toLowerCase().regex(/^[a-z0-9+#.-]{1,20}$/),
  code: z.string().min(1).max(20000).refine((c) => c.trim().length > 0, 'The code is empty'),
  tags: tagList,
};
export const snippetAddSchema = z.object({
  ...snippetFields,
  description: snippetFields.description.default(''),
  language: snippetFields.language.default('javascript'),
  tags: tagList.default([]),
  sourceSessionId: z.string().min(1).max(64).nullish(),
});
// No defaults here: a field left out of an edit stays as it is.
export const snippetPatchSchema = z
  .object(snippetFields)
  .partial()
  .refine((p) => Object.keys(p).length > 0, 'Nothing to change');
const url = z
  .string()
  .trim()
  .max(2000)
  .url()
  .refine((u) => /^https?:\/\//i.test(u), 'Use an http or https link');
export const resourceAddSchema = z.object({
  studentId: z.string().min(1).max(64),
  title: trimmed(1, 160),
  url,
  kind: z.enum(RESOURCE_KINDS).default('other'),
  note: z.string().trim().max(1000).default(''),
});
export const resourcePatchSchema = z
  .object({
    title: trimmed(1, 160),
    url,
    kind: z.enum(RESOURCE_KINDS),
    note: z.string().trim().max(1000),
    done: z.boolean(),
    position: z.number().int().min(0).max(100000),
  })
  .partial()
  .refine((p) => Object.keys(p).length > 0, 'Nothing to change');

// ── Badges ──
export type BadgeDef = { id: string; name: string; description: string; role: Role | 'any' };
export const BADGES: BadgeDef[] = [
  { id: 'first_session', name: 'First session', description: 'Finished a first session', role: 'student' },
  { id: 'five_sessions', name: 'Regular', description: 'Finished 5 sessions', role: 'student' },
  { id: 'ten_sessions', name: 'Committed', description: 'Finished 10 sessions', role: 'student' },
  { id: 'streak_3', name: 'On a roll', description: 'Sessions 3 weeks in a row', role: 'any' },
  { id: 'streak_8', name: 'Habit', description: 'Sessions 8 weeks in a row', role: 'any' },
  { id: 'first_interview', name: 'Interviewed', description: 'Went through a mock interview to the end', role: 'student' },
  { id: 'strong_interview', name: 'Strong interview', description: 'Averaged 4 or more on a fully scored mock interview', role: 'student' },
  { id: 'topics_10', name: 'Well rounded', description: 'Covered 10 different topics', role: 'student' },
  { id: 'skill_up', name: 'Levelling up', description: 'A mentor rated a skill higher than before', role: 'student' },
  { id: 'resources_5', name: 'Bookworm', description: 'Finished 5 resources from a mentor', role: 'student' },
  { id: 'mentor_first', name: 'First mentee', description: 'Mentored a first session', role: 'mentor' },
  { id: 'mentor_ten', name: 'Seasoned mentor', description: 'Mentored 10 sessions', role: 'mentor' },
  { id: 'mentor_three_students', name: 'Many mentees', description: 'Mentored 3 different students', role: 'mentor' },
  { id: 'interviewer', name: 'Interviewer', description: 'Scored a first mock interview', role: 'mentor' },
  { id: 'snippets_10', name: 'Collector', description: 'Saved 10 snippets', role: 'any' },
];

// A finished session, as the progress page counts it.
export type DoneSession = { id: string; at: string; minutes: number; title: string; otherId: string | null; otherName: string | null };

const DAY = 86_400_000;
const WEEK = 7 * DAY;
const MONDAY_ZERO = Date.UTC(1970, 0, 5);
// tz: minutes to add to UTC for the person's local time (India is +330).
export const localDay = (iso: string, tz: number) => new Date(Date.parse(iso) + tz * 60_000).toISOString().slice(0, 10);
export function weekIndex(iso: string, tz: number) {
  const day = Date.parse(localDay(iso, tz));
  const monday = day - ((new Date(day).getUTCDay() + 6) % 7) * DAY;
  return Math.round((monday - MONDAY_ZERO) / WEEK);
}

// Weeks in a row with at least one session: now (counting this week, or last week if there is
// nothing yet this week) and the longest ever.
export function weeklyStreak(done: { at: string }[], tz: number, now: Date) {
  const weeks = new Set(done.map((d) => weekIndex(d.at, tz)));
  let w = weekIndex(now.toISOString(), tz);
  if (!weeks.has(w)) w -= 1;
  let current = 0;
  while (weeks.has(w)) {
    current += 1;
    w -= 1;
  }
  let longest = 0;
  let run = 0;
  let prev: number | null = null;
  for (const x of [...weeks].sort((a, b) => a - b)) {
    run = prev !== null && x === prev + 1 ? run + 1 : 1;
    longest = Math.max(longest, run);
    prev = x;
  }
  return { current, longest };
}

export function heatmap(done: DoneSession[], tz: number, now: Date, days = 371) {
  const from = localDay(new Date(now.getTime() - (days - 1) * DAY).toISOString(), tz);
  const by = new Map<string, { date: string; sessions: number; minutes: number }>();
  for (const d of done) {
    const date = localDay(d.at, tz);
    if (date < from) continue;
    const cell = by.get(date) ?? { date, sessions: 0, minutes: 0 };
    cell.sessions += 1;
    cell.minutes += d.minutes;
    by.set(date, cell);
  }
  return [...by.values()].sort((a, b) => a.date.localeCompare(b.date));
}

export function topicsOf(done: DoneSession[], facts: Map<string, SessionFacts>) {
  const by = new Map<string, { topic: string; sessions: number; lastAt: string; sources: Set<string> }>();
  for (const d of done) {
    const f = facts.get(d.id);
    if (!f) continue;
    const seen = new Map<string, Set<string>>();
    const add = (list: string[], source: string) => {
      for (const raw of list) {
        const t = raw.trim().toLowerCase().replace(/\s+/g, ' ').slice(0, 60);
        if (!t) continue;
        if (!seen.has(t)) seen.set(t, new Set());
        seen.get(t)!.add(source);
      }
    };
    add(f.recapTopics, 'recap');
    add(f.interview?.topics ?? [], 'interview');
    add(f.practiceTopics, 'practice');
    for (const [t, sources] of seen) {
      const row = by.get(t) ?? { topic: t, sessions: 0, lastAt: d.at, sources: new Set<string>() };
      row.sessions += 1;
      if (d.at > row.lastAt) row.lastAt = d.at;
      for (const s of sources) row.sources.add(s);
      by.set(t, row);
    }
  }
  return [...by.values()]
    .sort((a, b) => b.sessions - a.sessions || b.lastAt.localeCompare(a.lastAt))
    .slice(0, 40)
    .map((t) => ({ ...t, sources: [...t.sources].sort() }));
}

// Which badges the facts earn, each with the moment it was earned. done must be oldest first.
export function badgeRules(input: {
  userId: string;
  role: Role;
  done: DoneSession[];
  facts: Map<string, SessionFacts>;
  ratings: SkillRating[];
  snippetCount: number;
  resourcesDone: Resource[];
  tz: number;
  now: Date;
}): EarnedBadge[] {
  const { done, facts, role } = input;
  const out: EarnedBadge[] = [];
  const earn = (badge: string, at: string | null | undefined, sessionId: string | null = null) => {
    if (at) out.push({ badge, earnedAt: at, sessionId });
  };
  const nth = (badge: string, n: number) => earn(badge, done[n - 1]?.at, done[n - 1]?.id ?? null);

  // Streaks (both roles): the session that made the run reach N weeks.
  for (const [badge, n] of [['streak_3', 3], ['streak_8', 8]] as const) {
    let run = 0;
    let prev: number | null = null;
    for (const d of done) {
      const w = weekIndex(d.at, input.tz);
      if (w === prev) continue;
      run = prev !== null && w === prev + 1 ? run + 1 : 1;
      prev = w;
      if (run === n) {
        earn(badge, d.at, d.id);
        break;
      }
    }
  }
  if (input.snippetCount >= 10) earn('snippets_10', input.now.toISOString());

  if (role === 'student') {
    nth('first_session', 1);
    nth('five_sessions', 5);
    nth('ten_sessions', 10);
    const interviewed = done.find((d) => facts.get(d.id)?.interview?.finished);
    earn('first_interview', interviewed?.at, interviewed?.id ?? null);
    const strong = done.find((d) => {
      const i = facts.get(d.id)?.interview;
      return i?.complete && i.average !== null && i.average >= 4;
    });
    earn('strong_interview', strong?.at, strong?.id ?? null);
    const topics = new Set<string>();
    for (const d of done) {
      const f = facts.get(d.id);
      for (const t of [...(f?.recapTopics ?? []), ...(f?.interview?.topics ?? []), ...(f?.practiceTopics ?? [])]) topics.add(t.trim().toLowerCase());
      topics.delete('');
      if (topics.size >= 10) {
        earn('topics_10', d.at, d.id);
        break;
      }
    }
    const first = new Map<string, number>();
    for (const r of [...input.ratings].sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
      if (!first.has(r.skill)) first.set(r.skill, r.level);
      else if (r.level > first.get(r.skill)!) {
        earn('skill_up', r.createdAt, r.sessionId);
        break;
      }
    }
    const finished = input.resourcesDone.filter((r) => r.doneAt).sort((a, b) => a.doneAt!.localeCompare(b.doneAt!));
    earn('resources_5', finished[4]?.doneAt);
  } else {
    nth('mentor_first', 1);
    nth('mentor_ten', 10);
    const students = new Set<string>();
    for (const d of done) {
      if (d.otherId) students.add(d.otherId);
      if (students.size >= 3) {
        earn('mentor_three_students', d.at, d.id);
        break;
      }
    }
    const scored = done.find((d) => facts.get(d.id)?.interview?.scoredById === input.userId);
    earn('interviewer', scored?.at, scored?.id ?? null);
  }
  return out;
}

// ── Calendar (.ics, RFC 5545) ──
export type CalendarEvent = { uid: string; start: string; end: string; summary: string; description: string; url: string; cancelled: boolean };
const icsText = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
const icsTime = (iso: string) => new Date(iso).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
// Lines longer than 75 bytes are folded: a line break and a space (never inside a character).
function fold(line: string) {
  const parts: string[] = [];
  let cur = '';
  let bytes = 0;
  for (const ch of line) {
    const b = Buffer.byteLength(ch);
    if (bytes + b > (parts.length ? 74 : 75)) {
      parts.push(cur);
      cur = '';
      bytes = 0;
    }
    cur += ch;
    bytes += b;
  }
  parts.push(cur);
  return parts.join('\r\n ');
}
export function toIcs(name: string, events: CalendarEvent[], now: Date) {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//CodeDuet//Sessions//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', `X-WR-CALNAME:${icsText(name)}`];
  for (const e of events) {
    lines.push(
      'BEGIN:VEVENT',
      `UID:${e.uid}`,
      `DTSTAMP:${icsTime(now.toISOString())}`,
      `DTSTART:${icsTime(e.start)}`,
      `DTEND:${icsTime(e.end)}`,
      `SUMMARY:${icsText(e.summary)}`,
      `DESCRIPTION:${icsText(e.description)}`,
      `URL:${e.url}`,
      `STATUS:${e.cancelled ? 'CANCELLED' : 'CONFIRMED'}`,
      'END:VEVENT',
    );
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}
export function sessionEvent(s: SessionView, appUrl: string): CalendarEvent {
  const other = s.myRole === 'mentor' ? s.student?.fullName : s.mentor.fullName;
  const start = s.startedAt ?? s.scheduledAt;
  const end = s.endedAt ?? new Date(Date.parse(start) + s.durationMinutes * 60_000).toISOString();
  return {
    uid: `${s.id}@codeduet`,
    start,
    end,
    summary: other ? `${s.title} (CodeDuet with ${other})` : `${s.title} (CodeDuet)`,
    description: `${languageLabel(s.language)} session, ${s.durationMinutes} min. Open: ${appUrl}/session/${s.id}`,
    url: `${appUrl}/session/${s.id}`,
    cancelled: s.status === 'cancelled',
  };
}

// ── The service ──
export type ProgressDeps = {
  store: ProgressStore;
  sessions: SessionService;
  profiles: ProfileStore;
  appUrl: string;
  now?: () => Date;
};

const notFound = (what: string, code: string) => new HttpError(404, code, `${what} was not found`);

export function createProgress(deps: ProgressDeps) {
  const now = () => (deps.now ? deps.now() : new Date());

  const doneOf = (views: SessionView[]): DoneSession[] =>
    views
      .filter((s) => s.status === 'ended')
      .map((s) => {
        const at = s.startedAt ?? s.scheduledAt;
        const minutes = s.startedAt && s.endedAt ? Math.max(1, Math.round((Date.parse(s.endedAt) - Date.parse(s.startedAt)) / 60_000)) : s.durationMinutes;
        const other = s.myRole === 'mentor' ? s.student : s.mentor;
        return { id: s.id, at, minutes, title: s.title, otherId: other?.id ?? null, otherName: other?.fullName ?? null };
      })
      .sort((a, b) => a.at.localeCompare(b.at));

  function mentorOnly(user: CurrentUser) {
    if (user.profile.role !== 'mentor') throw new HttpError(403, 'mentor_only', 'Only mentors can do this');
  }

  // The mentor's sessions with this student (not cancelled). Empty: they have never met.
  async function pairSessions(mentor: CurrentUser, studentId: string) {
    mentorOnly(mentor);
    const all = await deps.sessions.list(mentor);
    const mine = all.filter((s) => s.student?.id === studentId && s.status !== 'cancelled');
    if (!mine.length) throw notFound('That student', 'student_not_found');
    return mine;
  }

  const withDefs = (earned: EarnedBadge[]) =>
    earned
      .map((e) => {
        const def = BADGES.find((b) => b.id === e.badge);
        return def ? { id: def.id, name: def.name, description: def.description, earnedAt: e.earnedAt, sessionId: e.sessionId } : null;
      })
      .filter((b): b is NonNullable<typeof b> => b !== null)
      .sort((a, b) => a.earnedAt.localeCompare(b.earnedAt));

  function skillsOf(ratings: SkillRating[], names: Map<string, string>) {
    const by = new Map<string, SkillRating[]>();
    for (const r of [...ratings].sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
      if (!by.has(r.skill)) by.set(r.skill, []);
      by.get(r.skill)!.push(r);
    }
    return [...by.entries()]
      .map(([skill, list]) => ({
        skill,
        level: list[list.length - 1].level,
        firstLevel: list[0].level,
        ratedAt: list[list.length - 1].createdAt,
        history: list.map((r) => ({ id: r.id, level: r.level, note: r.note, at: r.createdAt, sessionId: r.sessionId, mentorId: r.mentorId, mentorName: names.get(r.mentorId) ?? 'A mentor' })),
      }))
      .sort((a, b) => b.ratedAt.localeCompare(a.ratedAt));
  }

  async function nameMap(ids: string[]) {
    const map = new Map<string, string>();
    await Promise.all(
      [...new Set(ids)].map(async (id) => {
        const p = await deps.profiles.get(id);
        if (p) map.set(id, p.fullName);
      }),
    );
    return map;
  }

  async function build(person: { id: string; fullName: string; role: Role; skills: string[] }, views: SessionView[], ratings: SkillRating[], badges: EarnedBadge[], tz: number, facts: Map<string, SessionFacts>) {
    const done = doneOf(views);
    const names = await nameMap(ratings.map((r) => r.mentorId));
    return {
      person: { id: person.id, fullName: person.fullName, role: person.role },
      totals: {
        sessions: done.length,
        minutes: done.reduce((n, d) => n + d.minutes, 0),
        firstAt: done[0]?.at ?? null,
        lastAt: done[done.length - 1]?.at ?? null,
        people: new Set(done.map((d) => d.otherId).filter(Boolean)).size,
      },
      heatmap: heatmap(done, tz, now()),
      streak: weeklyStreak(done, tz, now()),
      topics: topicsOf(done, facts),
      skills: skillsOf(ratings, names),
      selfSkills: person.skills,
      badges: withDefs(badges),
      recent: [...done].reverse().slice(0, 10),
    };
  }

  async function factsFor(views: SessionView[]) {
    const ids = views.filter((s) => s.status === 'ended').map((s) => s.id);
    const list = ids.length ? await deps.store.sessionFacts(ids) : [];
    return new Map(list.map((f) => [f.sessionId, f]));
  }

  return {
    badges: BADGES,

    // Your own progress; checks the badge rules and stores any newly earned.
    async mine(user: CurrentUser, tz: number) {
      const views = await deps.sessions.list(user);
      const facts = await factsFor(views);
      const role = user.profile.role;
      const [ratings, snippetCount, resources, stored] = await Promise.all([
        role === 'student' ? deps.store.listRatings(user.id) : Promise.resolve([]),
        deps.store.countSnippets(user.id),
        role === 'student' ? deps.store.listResources({ studentId: user.id }) : Promise.resolve([]),
        deps.store.listBadges(user.id),
      ]);
      const earned = badgeRules({ userId: user.id, role, done: doneOf(views), facts, ratings, snippetCount, resourcesDone: resources.filter((r) => r.done), tz, now: now() });
      const have = new Set(stored.map((b) => b.badge));
      const fresh = earned.filter((b) => !have.has(b.badge));
      if (fresh.length) await deps.store.awardBadges(user.id, fresh);
      const progress = await build(
        { id: user.id, fullName: user.profile.fullName, role, skills: user.profile.skills },
        views,
        ratings,
        [...stored, ...fresh],
        tz,
        facts,
      );
      return { ...progress, newBadges: withDefs(fresh).map((b) => b.id), canRate: false };
    },

    // A mentor's view of one student: only their sessions together and their own ratings.
    async student(mentor: CurrentUser, studentId: string, tz: number) {
      const views = await pairSessions(mentor, studentId);
      const profile = await deps.profiles.get(studentId);
      if (!profile) throw notFound('That student', 'student_not_found');
      const [ratings, badges, facts] = await Promise.all([deps.store.listRatings(studentId), deps.store.listBadges(studentId), factsFor(views)]);
      const progress = await build(
        { id: studentId, fullName: profile.fullName, role: profile.role, skills: profile.skills },
        views,
        ratings.filter((r) => r.mentorId === mentor.id),
        badges,
        tz,
        facts,
      );
      return { ...progress, newBadges: [] as string[], canRate: true };
    },

    // The students a mentor has had sessions with (for picking one).
    async students(mentor: CurrentUser) {
      mentorOnly(mentor);
      const all = await deps.sessions.list(mentor);
      const by = new Map<string, { id: string; fullName: string; isGuest: boolean; sessions: number; lastAt: string | null; upcoming: number }>();
      for (const s of all) {
        if (!s.student || s.status === 'cancelled') continue;
        const row = by.get(s.student.id) ?? { id: s.student.id, fullName: s.student.fullName, isGuest: s.student.isGuest, sessions: 0, lastAt: null, upcoming: 0 };
        if (s.status === 'ended') {
          row.sessions += 1;
          const at = s.startedAt ?? s.scheduledAt;
          if (!row.lastAt || at > row.lastAt) row.lastAt = at;
        } else row.upcoming += 1;
        by.set(s.student.id, row);
      }
      return [...by.values()].sort((a, b) => (b.lastAt ?? '').localeCompare(a.lastAt ?? '') || a.fullName.localeCompare(b.fullName));
    },

    async rate(mentor: CurrentUser, studentId: string, input: z.infer<typeof ratingSchema>) {
      const views = await pairSessions(mentor, studentId);
      if (input.sessionId && !views.some((s) => s.id === input.sessionId)) throw notFound('That session', 'session_not_found');
      const existing = await deps.store.listRatings(studentId);
      if (existing.length >= MAX_RATINGS) throw new HttpError(409, 'too_many_ratings', 'This student has too many ratings already');
      return deps.store.addRating({ studentId, mentorId: mentor.id, sessionId: input.sessionId ?? null, skill: input.skill, level: input.level, note: input.note });
    },

    // ── Snippets ──
    snippets: (user: CurrentUser, filter: SnippetFilter) => deps.store.listSnippets(user.id, filter),

    async addSnippet(user: CurrentUser, input: z.infer<typeof snippetAddSchema>) {
      if ((await deps.store.countSnippets(user.id)) >= MAX_SNIPPETS) throw new HttpError(409, 'library_full', `Your library holds ${MAX_SNIPPETS} snippets; delete some first`);
      if (input.sourceSessionId) await deps.sessions.get(user, input.sourceSessionId); // 404 unless you were in it
      return deps.store.addSnippet({ ownerId: user.id, title: input.title, description: input.description, language: input.language, code: input.code, tags: input.tags, sourceSessionId: input.sourceSessionId ?? null });
    },

    async updateSnippet(user: CurrentUser, id: string, patch: z.infer<typeof snippetPatchSchema>) {
      const s = await deps.store.getSnippet(id);
      if (!s || s.ownerId !== user.id) throw notFound('That snippet', 'snippet_not_found');
      return deps.store.updateSnippet(id, patch);
    },

    async removeSnippet(user: CurrentUser, id: string) {
      const s = await deps.store.getSnippet(id);
      if (!s || s.ownerId !== user.id) throw notFound('That snippet', 'snippet_not_found');
      await deps.store.removeSnippet(id);
    },

    // ── Resource board ──
    // A mentor reads the board for one student; a student reads every board pinned for them.
    async resources(user: CurrentUser, studentId: string | undefined) {
      if (user.profile.role === 'mentor') {
        if (!studentId) throw new HttpError(400, 'student_needed', 'Pick a student');
        await pairSessions(user, studentId);
        return { items: await deps.store.listResources({ studentId, mentorId: user.id }), mentors: [{ id: user.id, fullName: user.profile.fullName }] };
      }
      const items = await deps.store.listResources({ studentId: user.id });
      const names = await nameMap(items.map((r) => r.mentorId));
      return { items, mentors: [...names.entries()].map(([id, fullName]) => ({ id, fullName })) };
    },

    async addResource(mentor: CurrentUser, input: z.infer<typeof resourceAddSchema>) {
      await pairSessions(mentor, input.studentId);
      const board = await deps.store.listResources({ studentId: input.studentId, mentorId: mentor.id });
      if (board.length >= MAX_RESOURCES) throw new HttpError(409, 'board_full', `A board holds ${MAX_RESOURCES} resources`);
      const position = board.reduce((m, r) => Math.max(m, r.position + 1), 0);
      return deps.store.addResource({ mentorId: mentor.id, studentId: input.studentId, title: input.title, url: input.url, kind: input.kind, note: input.note, position });
    },

    // The mentor edits their own pins; the student can only tick them off (or back on).
    async updateResource(user: CurrentUser, id: string, patch: z.infer<typeof resourcePatchSchema>) {
      const r = await deps.store.getResource(id);
      if (!r || (r.mentorId !== user.id && r.studentId !== user.id)) throw notFound('That resource', 'resource_not_found');
      const owner = r.mentorId === user.id;
      const keys = Object.keys(patch);
      if (!owner && keys.some((k) => k !== 'done')) throw new HttpError(403, 'mentor_only', 'Only the mentor who pinned it can change it');
      const change: Parameters<ProgressStore['updateResource']>[1] = { ...patch };
      if (patch.done !== undefined) change.doneAt = patch.done ? now().toISOString() : null;
      return deps.store.updateResource(id, change);
    },

    async removeResource(user: CurrentUser, id: string) {
      const r = await deps.store.getResource(id);
      if (!r || r.mentorId !== user.id) throw notFound('That resource', 'resource_not_found');
      await deps.store.removeResource(id);
    },

    // ── Calendar ──
    feed: async (user: CurrentUser) => ({ token: await deps.store.getFeed(user.id) }),

    // A new private address; the old one stops working.
    async newFeed(user: CurrentUser) {
      const token = randomBytes(32).toString('base64url');
      await deps.store.setFeed(user.id, token);
      return { token };
    },

    async removeFeed(user: CurrentUser) {
      await deps.store.setFeed(user.id, null);
      return { token: null };
    },

    // The feed a calendar app reads: sessions from 6 months back onwards. Null: no such address.
    async feedIcs(token: string) {
      if (!/^[A-Za-z0-9_-]{32,128}$/.test(token)) return null;
      const owner = await deps.store.feedOwner(token);
      if (!owner) return null;
      const profile = await deps.profiles.get(owner);
      if (!profile) return null;
      const user: CurrentUser = { id: owner, email: '', profile };
      const from = now().getTime() - 183 * DAY;
      const views = (await deps.sessions.list(user)).filter((s) => Date.parse(s.scheduledAt) >= from);
      return toIcs('CodeDuet sessions', views.map((s) => sessionEvent(s, deps.appUrl)), now());
    },

    async sessionIcs(user: CurrentUser, id: string) {
      const s = await deps.sessions.get(user, id);
      return { ics: toIcs(s.title, [sessionEvent(s, deps.appUrl)], now()), title: s.title };
    },
  };
}
export type Progress = ReturnType<typeof createProgress>;

// ── Storage ──
type RatingRow = { id: string; student_id: string; mentor_id: string; session_id: string | null; skill: string; level: number; note: string; created_at: string };
type SnippetRow = { id: string; owner_id: string; title: string; description: string; language: string; code: string; tags: string[]; source_session_id: string | null; created_at: string; updated_at: string };
type ResourceRow = { id: string; mentor_id: string; student_id: string; title: string; url: string; kind: ResourceKind; note: string; done: boolean; done_at: string | null; position: number; created_at: string; updated_at: string };
const RATING_COLUMNS = 'id, student_id, mentor_id, session_id, skill, level, note, created_at';
const SNIPPET_COLUMNS = 'id, owner_id, title, description, language, code, tags, source_session_id, created_at, updated_at';
const RESOURCE_COLUMNS = 'id, mentor_id, student_id, title, url, kind, note, done, done_at, position, created_at, updated_at';
const ratingFromRow = (r: RatingRow): SkillRating => ({ id: r.id, studentId: r.student_id, mentorId: r.mentor_id, sessionId: r.session_id, skill: r.skill, level: r.level, note: r.note, createdAt: r.created_at });
const snippetFromRow = (r: SnippetRow): Snippet => ({
  id: r.id,
  ownerId: r.owner_id,
  title: r.title,
  description: r.description,
  language: r.language,
  code: r.code,
  tags: r.tags ?? [],
  sourceSessionId: r.source_session_id,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});
const resourceFromRow = (r: ResourceRow): Resource => ({
  id: r.id,
  mentorId: r.mentor_id,
  studentId: r.student_id,
  title: r.title,
  url: r.url,
  kind: r.kind,
  note: r.note,
  done: r.done,
  doneAt: r.done_at,
  position: r.position,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

// The words of a search, each matched as the start of a word ("two" finds "twoSum").
export const searchWords = (q: string) => (q.toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? []).slice(0, 8);

type ScoreMap = Record<string, { score?: number } | undefined> | null;
function interviewFacts(i: { topics: string[]; revealedAt: string | null; finishedAt: string | null; scores: ScoreMap; scoredById: string | null }) {
  if (!i.revealedAt) return null;
  const scores = Object.values(i.scores ?? {}).map((v) => v?.score).filter((n): n is number => typeof n === 'number');
  return {
    topics: i.topics,
    finished: Boolean(i.finishedAt),
    average: scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : null,
    complete: scores.length >= 4,
    scoredById: i.scoredById,
  };
}

export function supabaseProgressStore(db: SupabaseClient): ProgressStore {
  const fail = (what: string) => new HttpError(500, 'db_error', `Could not ${what}`);
  return {
    async listRatings(studentId) {
      const { data, error } = await db.from('skill_ratings').select(RATING_COLUMNS).eq('student_id', studentId).order('created_at').limit(MAX_RATINGS + 10);
      if (error) throw fail('load the skill ratings');
      return (data as RatingRow[]).map(ratingFromRow);
    },
    async addRating(r) {
      const { data, error } = await db
        .from('skill_ratings')
        .insert({ student_id: r.studentId, mentor_id: r.mentorId, session_id: r.sessionId, skill: r.skill, level: r.level, note: r.note })
        .select(RATING_COLUMNS)
        .single();
      if (error) throw fail('save the rating');
      return ratingFromRow(data as RatingRow);
    },
    async listSnippets(ownerId, filter) {
      let q = db.from('snippets').select(SNIPPET_COLUMNS).eq('owner_id', ownerId);
      const words = searchWords(filter.q ?? '');
      if (words.length) q = q.textSearch('search', words.map((w) => `${w}:*`).join(' & '), { config: 'simple' });
      if (filter.tag) q = q.contains('tags', [filter.tag]);
      if (filter.language) q = q.eq('language', filter.language);
      const { data, error } = await q.order('updated_at', { ascending: false }).limit(200);
      if (error) throw fail('search the snippets');
      return (data as SnippetRow[]).map(snippetFromRow);
    },
    async countSnippets(ownerId) {
      const { count, error } = await db.from('snippets').select('id', { count: 'exact', head: true }).eq('owner_id', ownerId);
      if (error) throw fail('count the snippets');
      return count ?? 0;
    },
    async getSnippet(id) {
      const { data, error } = await db.from('snippets').select(SNIPPET_COLUMNS).eq('id', id).maybeSingle();
      if (error) throw fail('load the snippet');
      return data ? snippetFromRow(data as SnippetRow) : null;
    },
    async addSnippet(s) {
      const { data, error } = await db
        .from('snippets')
        .insert({ owner_id: s.ownerId, title: s.title, description: s.description, language: s.language, code: s.code, tags: s.tags, source_session_id: s.sourceSessionId })
        .select(SNIPPET_COLUMNS)
        .single();
      if (error) throw fail('save the snippet');
      return snippetFromRow(data as SnippetRow);
    },
    async updateSnippet(id, p) {
      const { data, error } = await db
        .from('snippets')
        .update({ ...p, updated_at: new Date().toISOString() })
        .eq('id', id)
        .select(SNIPPET_COLUMNS)
        .single();
      if (error) throw fail('save the snippet');
      return snippetFromRow(data as SnippetRow);
    },
    async removeSnippet(id) {
      const { error } = await db.from('snippets').delete().eq('id', id);
      if (error) throw fail('delete the snippet');
    },
    async listResources(f) {
      let q = db.from('student_resources').select(RESOURCE_COLUMNS).eq('student_id', f.studentId);
      if (f.mentorId) q = q.eq('mentor_id', f.mentorId);
      const { data, error } = await q.order('position').order('created_at').limit(MAX_RESOURCES * 5);
      if (error) throw fail('load the resources');
      return (data as ResourceRow[]).map(resourceFromRow);
    },
    async getResource(id) {
      const { data, error } = await db.from('student_resources').select(RESOURCE_COLUMNS).eq('id', id).maybeSingle();
      if (error) throw fail('load the resource');
      return data ? resourceFromRow(data as ResourceRow) : null;
    },
    async addResource(r) {
      const { data, error } = await db
        .from('student_resources')
        .insert({ mentor_id: r.mentorId, student_id: r.studentId, title: r.title, url: r.url, kind: r.kind, note: r.note, position: r.position })
        .select(RESOURCE_COLUMNS)
        .single();
      if (error) throw fail('save the resource');
      return resourceFromRow(data as ResourceRow);
    },
    async updateResource(id, p) {
      const row: Record<string, unknown> = { updated_at: new Date().toISOString() };
      if (p.title !== undefined) row.title = p.title;
      if (p.url !== undefined) row.url = p.url;
      if (p.kind !== undefined) row.kind = p.kind;
      if (p.note !== undefined) row.note = p.note;
      if (p.done !== undefined) row.done = p.done;
      if (p.doneAt !== undefined) row.done_at = p.doneAt;
      if (p.position !== undefined) row.position = p.position;
      const { data, error } = await db.from('student_resources').update(row).eq('id', id).select(RESOURCE_COLUMNS).single();
      if (error) throw fail('save the resource');
      return resourceFromRow(data as ResourceRow);
    },
    async removeResource(id) {
      const { error } = await db.from('student_resources').delete().eq('id', id);
      if (error) throw fail('delete the resource');
    },
    async listBadges(userId) {
      const { data, error } = await db.from('badges').select('badge, earned_at, session_id').eq('user_id', userId);
      if (error) throw fail('load the badges');
      return (data as { badge: string; earned_at: string; session_id: string | null }[]).map((b) => ({ badge: b.badge, earnedAt: b.earned_at, sessionId: b.session_id }));
    },
    async awardBadges(userId, badges) {
      const { error } = await db
        .from('badges')
        .upsert(
          badges.map((b) => ({ user_id: userId, badge: b.badge, earned_at: b.earnedAt, session_id: b.sessionId })),
          { onConflict: 'user_id,badge', ignoreDuplicates: true },
        );
      if (error) throw fail('save the badges');
    },
    async getFeed(userId) {
      const { data, error } = await db.from('calendar_feeds').select('token').eq('user_id', userId).maybeSingle();
      if (error) throw fail('load the calendar address');
      return (data as { token: string } | null)?.token ?? null;
    },
    async setFeed(userId, token) {
      const { error } = token
        ? await db.from('calendar_feeds').upsert({ user_id: userId, token, created_at: new Date().toISOString() }, { onConflict: 'user_id' })
        : await db.from('calendar_feeds').delete().eq('user_id', userId);
      if (error) throw fail('save the calendar address');
    },
    async feedOwner(token) {
      const { data, error } = await db.from('calendar_feeds').select('user_id').eq('token', token).maybeSingle();
      if (error) throw fail('load the calendar');
      return (data as { user_id: string } | null)?.user_id ?? null;
    },
    async sessionFacts(ids) {
      const chunks: string[][] = [];
      for (let i = 0; i < ids.length; i += 100) chunks.push(ids.slice(i, i + 100));
      const out = new Map<string, SessionFacts>(ids.map((id) => [id, { sessionId: id, recapTopics: [], practiceTopics: [], interview: null }]));
      for (const chunk of chunks) {
        const [recaps, interviews, practice] = await Promise.all([
          db.from('session_recaps').select('session_id, topics:content->topics').in('session_id', chunk),
          db.from('session_interviews').select('session_id, topics, revealed_at, finished_at, scores, scored_by').in('session_id', chunk),
          db.from('session_practice').select('session_id, problems').in('session_id', chunk),
        ]);
        if (recaps.error || interviews.error || practice.error) throw fail('load what the sessions covered');
        for (const r of recaps.data as { session_id: string; topics: unknown }[]) {
          out.get(r.session_id)!.recapTopics = Array.isArray(r.topics) ? r.topics.filter((t): t is string => typeof t === 'string') : [];
        }
        for (const r of interviews.data as { session_id: string; topics: string[]; revealed_at: string | null; finished_at: string | null; scores: ScoreMap; scored_by: string | null }[]) {
          out.get(r.session_id)!.interview = interviewFacts({ topics: r.topics ?? [], revealedAt: r.revealed_at, finishedAt: r.finished_at, scores: r.scores, scoredById: r.scored_by });
        }
        for (const r of practice.data as { session_id: string; problems: { topic?: unknown }[] | null }[]) {
          out.get(r.session_id)!.practiceTopics = (r.problems ?? []).map((p) => p.topic).filter((t): t is string => typeof t === 'string');
        }
      }
      return [...out.values()];
    },
  };
}

// For tests: what a session covered comes from the other stores' test versions.
export type FactSources = {
  recap: (sessionId: string) => Promise<{ content: { topics: string[] } } | null>;
  interview: (sessionId: string) => Promise<{ topics: string[]; revealedAt: string | null; finishedAt: string | null; scores: ScoreMap; scoredById: string | null } | null>;
  practice: (sessionId: string) => Promise<{ problems: { topic: string }[] } | null>;
};

export function memoryProgressStore(sources: FactSources, clock: () => Date = () => new Date()) {
  const ratings: SkillRating[] = [];
  const snippets = new Map<string, Snippet>();
  const resources = new Map<string, Resource>();
  const badges = new Map<string, EarnedBadge[]>();
  const feeds = new Map<string, string>();
  let n = 0;
  const id = () => `00000000-0000-4000-9000-${String(++n).padStart(12, '0')}`;
  // Each new row is a millisecond later, so "newest first" is well defined in tests.
  let tick = 0;
  const stamp = () => new Date(clock().getTime() + ++tick).toISOString();
  const store: ProgressStore & { feeds: Map<string, string> } = {
    feeds,
    async listRatings(studentId) {
      return ratings.filter((r) => r.studentId === studentId).map((r) => ({ ...r }));
    },
    async addRating(r) {
      const row = { ...r, id: id(), createdAt: stamp() };
      ratings.push(row);
      return { ...row };
    },
    async listSnippets(ownerId, filter) {
      const words = searchWords(filter.q ?? '');
      return [...snippets.values()]
        .filter((s) => s.ownerId === ownerId)
        .filter((s) => !filter.tag || s.tags.includes(filter.tag))
        .filter((s) => !filter.language || s.language === filter.language)
        .filter((s) => {
          if (!words.length) return true;
          const tokens = searchWords([s.title, s.description, s.tags.join(' '), s.code].join(' '));
          return words.every((w) => tokens.some((t) => t.startsWith(w)));
        })
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .map((s) => structuredClone(s));
    },
    async countSnippets(ownerId) {
      return [...snippets.values()].filter((s) => s.ownerId === ownerId).length;
    },
    async getSnippet(sid) {
      const s = snippets.get(sid);
      return s ? structuredClone(s) : null;
    },
    async addSnippet(s) {
      const at = stamp();
      const row = { ...structuredClone(s), id: id(), createdAt: at, updatedAt: at };
      snippets.set(row.id, row);
      return structuredClone(row);
    },
    async updateSnippet(sid, p) {
      const row = { ...snippets.get(sid)!, ...structuredClone(p), updatedAt: stamp() };
      snippets.set(sid, row);
      return structuredClone(row);
    },
    async removeSnippet(sid) {
      snippets.delete(sid);
    },
    async listResources(f) {
      return [...resources.values()]
        .filter((r) => r.studentId === f.studentId && (!f.mentorId || r.mentorId === f.mentorId))
        .sort((a, b) => a.position - b.position || a.createdAt.localeCompare(b.createdAt))
        .map((r) => ({ ...r }));
    },
    async getResource(rid) {
      const r = resources.get(rid);
      return r ? { ...r } : null;
    },
    async addResource(r) {
      const at = stamp();
      const row: Resource = { ...r, id: id(), done: false, doneAt: null, createdAt: at, updatedAt: at };
      resources.set(row.id, row);
      return { ...row };
    },
    async updateResource(rid, p) {
      const row = { ...resources.get(rid)!, ...p, updatedAt: stamp() };
      resources.set(rid, row);
      return { ...row };
    },
    async removeResource(rid) {
      resources.delete(rid);
    },
    async listBadges(userId) {
      return (badges.get(userId) ?? []).map((b) => ({ ...b }));
    },
    async awardBadges(userId, list) {
      const have = badges.get(userId) ?? [];
      for (const b of list) if (!have.some((x) => x.badge === b.badge)) have.push({ ...b });
      badges.set(userId, have);
    },
    async getFeed(userId) {
      return feeds.get(userId) ?? null;
    },
    async setFeed(userId, token) {
      if (token) feeds.set(userId, token);
      else feeds.delete(userId);
    },
    async feedOwner(token) {
      for (const [user, t] of feeds) if (t === token) return user;
      return null;
    },
    async sessionFacts(ids) {
      return Promise.all(
        ids.map(async (sid) => {
          const [recap, interview, practice] = await Promise.all([sources.recap(sid), sources.interview(sid), sources.practice(sid)]);
          return {
            sessionId: sid,
            recapTopics: recap?.content.topics ?? [],
            practiceTopics: (practice?.problems ?? []).map((p) => p.topic),
            interview: interview ? interviewFacts(interview) : null,
          };
        }),
      );
    },
  };
  return store;
}
