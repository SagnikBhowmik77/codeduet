import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { HttpError } from './errors.ts';
import type { CurrentUser } from './middleware.ts';
import type { Role } from './profiles.ts';
import type { Session } from './sessions.ts';

// The live room toolkit (step 9A).
//
// Live state, kept in memory per session and sent whole to the room on every change:
//   control  who may type: 'both', 'mentor' ("watch me") or 'student' ("your turn"); the mentor sets it
//   signals  raised hands and "I'm stuck", per person (a quiet signal: no chat line)
//   timer    a shared countdown the mentor starts ("solve this in 15 min")
//   pomodoro whether both get break reminders every 25 minutes of the session
//   hints    whether the student may ask the AI for hints (step 9E); the mentor turns it on
// Reactions and the mentor's laser pointer are passed on and not kept.
//
// Stored (Supabase): the shared agenda (a checklist) and bookmarks (moments that open the replay).
// Step 9B adds goals: set before the session, ticked at the end (same table, kind 'goal').

// ── Live state ──
export type Control = 'both' | 'mentor' | 'student';
export type SignalKind = 'hand' | 'stuck';
export type RoomTimer = { label: string; minutes: number; startedAt: string; endsAt: string; by: string };
export type LiveState = {
  control: Control;
  signals: Record<string, { kind: SignalKind; at: string }>;
  timer: RoomTimer | null;
  pomodoro: boolean;
  hints: boolean;
};

export const REACTIONS = ['👍', '❓', '🤯', '🎉', '👀', '🙏'] as const;
export type Reaction = (typeof REACTIONS)[number];
export const MAX_TIMER_MINUTES = 180;

const fresh = (): LiveState => ({ control: 'both', signals: {}, timer: null, pomodoro: false, hints: false });

export function canEdit(control: Control, role: Role) {
  return control === 'both' || control === role;
}

export function createLiveRooms({ now = () => Date.now() }: { now?: () => number } = {}) {
  const rooms = new Map<string, LiveState>();
  const read = (id: string) => rooms.get(id) ?? fresh();
  const write = (id: string, change: (s: LiveState) => void) => {
    const s = structuredClone(read(id));
    change(s);
    rooms.set(id, s);
    return structuredClone(s);
  };
  return {
    state: (id: string) => structuredClone(read(id)),
    canEdit: (id: string, role: Role) => canEdit(read(id).control, role),
    setControl: (id: string, control: Control) => write(id, (s) => void (s.control = control)),
    setSignal: (id: string, userId: string, kind: SignalKind | null) =>
      write(id, (s) => {
        if (kind) s.signals[userId] = { kind, at: new Date(now()).toISOString() };
        else delete s.signals[userId];
      }),
    startTimer: (id: string, by: string, minutes: number, label: string) =>
      write(id, (s) => {
        const start = now();
        s.timer = { label, minutes, by, startedAt: new Date(start).toISOString(), endsAt: new Date(start + minutes * 60_000).toISOString() };
      }),
    stopTimer: (id: string) => write(id, (s) => void (s.timer = null)),
    setPomodoro: (id: string, on: boolean) => write(id, (s) => void (s.pomodoro = on)),
    setHints: (id: string, on: boolean) => write(id, (s) => void (s.hints = on)),
    forget: (id: string) => void rooms.delete(id),
  };
}
export type LiveRooms = ReturnType<typeof createLiveRooms>;

// Socket payloads. Each returns null for anything malformed.
const sessionId = z.string().min(1).max(64);
const controlSchema = z.object({ sessionId, control: z.enum(['both', 'mentor', 'student']) });
const signalSchema = z.object({ sessionId, kind: z.enum(['hand', 'stuck']).nullable(), userId: z.string().max(64).optional() });
const timerSchema = z.union([
  z.object({ sessionId, action: z.literal('start'), minutes: z.number().int().min(1).max(MAX_TIMER_MINUTES), label: z.string().trim().max(60).default('') }),
  z.object({ sessionId, action: z.literal('stop') }),
]);
const pomodoroSchema = z.object({ sessionId, on: z.boolean() });
const reactionSchema = z.object({ sessionId, emoji: z.enum(REACTIONS) });
const laserSchema = z.object({
  sessionId,
  // file: which file of the workspace (step 9D); older clients send none, meaning the first.
  at: z
    .object({ line: z.number().int().min(1).max(100_000), column: z.number().int().min(1).max(10_000), file: z.string().regex(/^[a-z0-9]{1,16}$/).default('main') })
    .nullable(),
});
const ok = <T>(r: { success: boolean; data?: T }) => (r.success ? (r.data as T) : null);
export const parseControl = (p: unknown) => ok(controlSchema.safeParse(p));
export const parseRoomSignal = (p: unknown) => ok(signalSchema.safeParse(p));
export const parseTimer = (p: unknown) => ok(timerSchema.safeParse(p));
export const parsePomodoro = (p: unknown) => ok(pomodoroSchema.safeParse(p));
export const parseHints = (p: unknown) => ok(pomodoroSchema.safeParse(p));
export const parseReaction = (p: unknown) => ok(reactionSchema.safeParse(p));
export const parseLaser = (p: unknown) => ok(laserSchema.safeParse(p));

// ── Agenda and bookmarks (stored) ──
export type ListKind = 'agenda' | 'goal';
export type AgendaItem = {
  id: string;
  sessionId: string;
  kind: ListKind;
  text: string;
  done: boolean;
  position: number;
  createdById: string | null;
  createdAt: string;
  updatedAt: string;
};
export type Bookmark = { id: string; sessionId: string; createdById: string | null; at: string; note: string; createdAt: string };

export const MAX_AGENDA = 20;
export const MAX_GOALS = 8;
const LIST_MAX: Record<ListKind, number> = { agenda: MAX_AGENDA, goal: MAX_GOALS };
const LIST_NAME: Record<ListKind, string> = { agenda: 'agenda item', goal: 'goal' };
export const MAX_BOOKMARKS = 100;

export interface RoomToolsStore {
  listAgenda(sessionId: string, kind: ListKind): Promise<AgendaItem[]>;
  addAgenda(item: { sessionId: string; kind: ListKind; text: string; position: number; createdById: string }): Promise<AgendaItem>;
  updateAgenda(sessionId: string, id: string, patch: { text?: string; done?: boolean }): Promise<AgendaItem | null>;
  removeAgenda(sessionId: string, id: string): Promise<boolean>;
  listBookmarks(sessionId: string): Promise<Bookmark[]>;
  addBookmark(b: { sessionId: string; createdById: string; at: string; note: string }): Promise<Bookmark>;
  removeBookmark(sessionId: string, id: string, createdById: string): Promise<boolean>;
}

type SessionLookup = { membership(userId: string, id: string): Promise<Session | null> };

export const agendaAddSchema = z.object({ text: z.string().trim().min(1).max(200) }).strict();
export const agendaPatchSchema = z
  .object({ text: z.string().trim().min(1).max(200).optional(), done: z.boolean().optional() })
  .strict()
  .refine((p) => p.text !== undefined || p.done !== undefined, 'Nothing to change');
export const bookmarkSchema = z.object({ note: z.string().trim().max(200).default('') }).strict();

export type RoomToolsChange = 'agenda' | 'goals' | 'bookmarks';

export function createRoomTools(deps: {
  store: RoomToolsStore;
  sessions: SessionLookup;
  now?: () => Date;
  onChange?: (sessionId: string, what: RoomToolsChange, items: AgendaItem[] | Bookmark[]) => void;
}) {
  const now = deps.now ?? (() => new Date());

  async function member(user: CurrentUser, id: string) {
    const s = await deps.sessions.membership(user.id, id);
    if (!s) throw new HttpError(404, 'session_not_found', 'Session not found');
    return s;
  }
  // Lists can be planned before the session and changed during it; afterwards they are read-only,
  // except that goals can still be ticked ("did we reach it?") once the session has ended.
  async function editable(user: CurrentUser, id: string, kind: ListKind, tickOnly = false) {
    const s = await member(user, id);
    if (s.status === 'cancelled' || (s.status === 'ended' && !(kind === 'goal' && tickOnly))) {
      throw new HttpError(409, 'session_over', `This session is over; the ${kind === 'goal' ? 'goals' : 'agenda'} can no longer be changed`);
    }
    return s;
  }
  async function listChanged(id: string, kind: ListKind) {
    const items = await deps.store.listAgenda(id, kind);
    deps.onChange?.(id, kind === 'goal' ? 'goals' : 'agenda', items);
    return items;
  }
  async function bookmarksChanged(id: string) {
    const items = await deps.store.listBookmarks(id);
    deps.onChange?.(id, 'bookmarks', items);
    return items;
  }

  const list = {
    async get(user: CurrentUser, id: string, kind: ListKind) {
      await member(user, id);
      return deps.store.listAgenda(id, kind);
    },
    async add(user: CurrentUser, id: string, kind: ListKind, text: string) {
      await editable(user, id, kind);
      const items = await deps.store.listAgenda(id, kind);
      if (items.length >= LIST_MAX[kind]) throw new HttpError(422, kind === 'goal' ? 'goals_full' : 'agenda_full', `Up to ${LIST_MAX[kind]} of these`);
      const position = items.reduce((max, i) => Math.max(max, i.position), -1) + 1;
      await deps.store.addAgenda({ sessionId: id, kind, text, position, createdById: user.id });
      return listChanged(id, kind);
    },
    async update(user: CurrentUser, id: string, kind: ListKind, itemId: string, patch: { text?: string; done?: boolean }) {
      await editable(user, id, kind, patch.text === undefined);
      const mine = (await deps.store.listAgenda(id, kind)).some((i) => i.id === itemId);
      const item = mine ? await deps.store.updateAgenda(id, itemId, patch) : null;
      if (!item) throw new HttpError(404, 'item_not_found', `That ${LIST_NAME[kind]} is gone`);
      return listChanged(id, kind);
    },
    async remove(user: CurrentUser, id: string, kind: ListKind, itemId: string) {
      await editable(user, id, kind);
      const mine = (await deps.store.listAgenda(id, kind)).some((i) => i.id === itemId);
      if (!mine || !(await deps.store.removeAgenda(id, itemId))) throw new HttpError(404, 'item_not_found', `That ${LIST_NAME[kind]} is gone`);
      return listChanged(id, kind);
    },
  };

  return {
    agenda: (user: CurrentUser, id: string) => list.get(user, id, 'agenda'),
    addAgendaItem: (user: CurrentUser, id: string, text: string) => list.add(user, id, 'agenda', text),
    updateAgendaItem: (user: CurrentUser, id: string, itemId: string, patch: { text?: string; done?: boolean }) => list.update(user, id, 'agenda', itemId, patch),
    removeAgendaItem: (user: CurrentUser, id: string, itemId: string) => list.remove(user, id, 'agenda', itemId),
    goals: (user: CurrentUser, id: string) => list.get(user, id, 'goal'),
    addGoal: (user: CurrentUser, id: string, text: string) => list.add(user, id, 'goal', text),
    updateGoal: (user: CurrentUser, id: string, itemId: string, patch: { text?: string; done?: boolean }) => list.update(user, id, 'goal', itemId, patch),
    removeGoal: (user: CurrentUser, id: string, itemId: string) => list.remove(user, id, 'goal', itemId),

    // A template's agenda and goals, written when the session is created (no checks: the caller made it).
    async seed(sessionId: string, createdById: string, input: { agenda: string[]; goals: string[] }) {
      for (const [kind, texts] of [['agenda', input.agenda], ['goal', input.goals]] as const) {
        for (const [position, text] of texts.slice(0, LIST_MAX[kind]).entries()) {
          await deps.store.addAgenda({ sessionId, kind, text, position, createdById });
        }
      }
    },

    async bookmarks(user: CurrentUser, id: string) {
      await member(user, id);
      return deps.store.listBookmarks(id);
    },
    // Marks this moment of a live session.
    async addBookmark(user: CurrentUser, id: string, note: string) {
      const s = await member(user, id);
      if (s.status !== 'live') throw new HttpError(409, 'not_live', 'Moments can be marked while the session is live');
      const items = await deps.store.listBookmarks(id);
      if (items.length >= MAX_BOOKMARKS) throw new HttpError(422, 'bookmarks_full', `A session can have up to ${MAX_BOOKMARKS} bookmarks`);
      await deps.store.addBookmark({ sessionId: id, createdById: user.id, at: now().toISOString(), note });
      return bookmarksChanged(id);
    },
    // Only your own bookmarks can be removed (also after the session).
    async removeBookmark(user: CurrentUser, id: string, bookmarkId: string) {
      await member(user, id);
      if (!(await deps.store.removeBookmark(id, bookmarkId, user.id))) throw new HttpError(404, 'bookmark_not_found', 'That bookmark is gone or is not yours');
      return bookmarksChanged(id);
    },
    // For the replay (no membership check: the caller has done it).
    listBookmarks: (id: string) => deps.store.listBookmarks(id),
  };
}
export type RoomTools = ReturnType<typeof createRoomTools>;

// ── Storage ──
type AgendaRow = { id: string; session_id: string; kind: ListKind | null; text: string; done: boolean; position: number; created_by: string | null; created_at: string; updated_at: string };
type BookmarkRow = { id: string; session_id: string; created_by: string | null; at: string; note: string; created_at: string };
const AGENDA_COLUMNS = 'id, session_id, kind, text, done, position, created_by, created_at, updated_at';
const BOOKMARK_COLUMNS = 'id, session_id, created_by, at, note, created_at';
const agendaFromRow = (r: AgendaRow): AgendaItem => ({
  id: r.id,
  sessionId: r.session_id,
  kind: r.kind ?? 'agenda',
  text: r.text,
  done: r.done,
  position: r.position,
  createdById: r.created_by,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});
const bookmarkFromRow = (r: BookmarkRow): Bookmark => ({ id: r.id, sessionId: r.session_id, createdById: r.created_by, at: r.at, note: r.note, createdAt: r.created_at });
const UUID = /^[0-9a-f-]{36}$/i;

export function supabaseRoomToolsStore(db: SupabaseClient): RoomToolsStore {
  const fail = (what: string): never => {
    throw new HttpError(500, 'db_error', `Could not ${what}`);
  };
  return {
    async listAgenda(sessionId, kind) {
      const { data, error } = await db.from('session_agenda').select(AGENDA_COLUMNS).eq('session_id', sessionId).eq('kind', kind).order('position').order('created_at');
      if (error) fail('load the agenda');
      return (data as AgendaRow[]).map(agendaFromRow);
    },
    async addAgenda(i) {
      const { data, error } = await db
        .from('session_agenda')
        .insert({ session_id: i.sessionId, kind: i.kind, text: i.text, position: i.position, created_by: i.createdById })
        .select(AGENDA_COLUMNS)
        .single();
      if (error) fail('save the agenda item');
      return agendaFromRow(data as AgendaRow);
    },
    async updateAgenda(sessionId, id, patch) {
      if (!UUID.test(id)) return null;
      const { data, error } = await db
        .from('session_agenda')
        .update({ ...patch, updated_at: new Date().toISOString() })
        .eq('session_id', sessionId)
        .eq('id', id)
        .select(AGENDA_COLUMNS)
        .maybeSingle();
      if (error) fail('change the agenda item');
      return data ? agendaFromRow(data as AgendaRow) : null;
    },
    async removeAgenda(sessionId, id) {
      if (!UUID.test(id)) return false;
      const { data, error } = await db.from('session_agenda').delete().eq('session_id', sessionId).eq('id', id).select('id');
      if (error) fail('remove the agenda item');
      return (data ?? []).length > 0;
    },
    async listBookmarks(sessionId) {
      const { data, error } = await db.from('session_bookmarks').select(BOOKMARK_COLUMNS).eq('session_id', sessionId).order('at');
      if (error) fail('load the bookmarks');
      return (data as BookmarkRow[]).map(bookmarkFromRow);
    },
    async addBookmark(b) {
      const { data, error } = await db
        .from('session_bookmarks')
        .insert({ session_id: b.sessionId, created_by: b.createdById, at: b.at, note: b.note })
        .select(BOOKMARK_COLUMNS)
        .single();
      if (error) fail('save the bookmark');
      return bookmarkFromRow(data as BookmarkRow);
    },
    async removeBookmark(sessionId, id, createdById) {
      if (!UUID.test(id)) return false;
      const { data, error } = await db.from('session_bookmarks').delete().eq('session_id', sessionId).eq('id', id).eq('created_by', createdById).select('id');
      if (error) fail('remove the bookmark');
      return (data ?? []).length > 0;
    },
  };
}

export function memoryRoomToolsStore() {
  const agenda: AgendaItem[] = [];
  const bookmarks: Bookmark[] = [];
  let n = 0;
  const id = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
  const store: RoomToolsStore & { agenda: AgendaItem[]; bookmarks: Bookmark[] } = {
    agenda,
    bookmarks,
    async listAgenda(sessionId, kind) {
      return structuredClone(agenda.filter((i) => i.sessionId === sessionId && i.kind === kind).sort((a, b) => a.position - b.position || a.createdAt.localeCompare(b.createdAt)));
    },
    async addAgenda(i) {
      const at = new Date().toISOString();
      const item: AgendaItem = { id: id(), sessionId: i.sessionId, kind: i.kind, text: i.text, done: false, position: i.position, createdById: i.createdById, createdAt: at, updatedAt: at };
      agenda.push(item);
      return structuredClone(item);
    },
    async updateAgenda(sessionId, itemId, patch) {
      const item = agenda.find((i) => i.sessionId === sessionId && i.id === itemId);
      if (!item) return null;
      Object.assign(item, patch, { updatedAt: new Date().toISOString() });
      return structuredClone(item);
    },
    async removeAgenda(sessionId, itemId) {
      const i = agenda.findIndex((x) => x.sessionId === sessionId && x.id === itemId);
      if (i < 0) return false;
      agenda.splice(i, 1);
      return true;
    },
    async listBookmarks(sessionId) {
      return structuredClone(bookmarks.filter((b) => b.sessionId === sessionId).sort((a, b) => a.at.localeCompare(b.at)));
    },
    async addBookmark(b) {
      const saved: Bookmark = { id: id(), ...b, createdAt: new Date().toISOString() };
      bookmarks.push(saved);
      return structuredClone(saved);
    },
    async removeBookmark(sessionId, bookmarkId, createdById) {
      const i = bookmarks.findIndex((b) => b.sessionId === sessionId && b.id === bookmarkId && b.createdById === createdById);
      if (i < 0) return false;
      bookmarks.splice(i, 1);
      return true;
    },
  };
  return store;
}
