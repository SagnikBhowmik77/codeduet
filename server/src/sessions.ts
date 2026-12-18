import type { SupabaseClient } from '@supabase/supabase-js';
import { HttpError } from './errors.ts';
import type { Role } from './profiles.ts';

import type { Language } from './languages.ts';
export type { Language };
export type SessionStatus = 'scheduled' | 'live' | 'ended' | 'cancelled';
export type TemplateId = 'dsa' | 'code_review' | 'mock_interview' | 'debugging';

export type Session = {
  id: string;
  mentorId: string;
  studentId: string | null;
  title: string;
  language: Language;
  status: SessionStatus;
  joinCode: string;
  scheduledAt: string;
  durationMinutes: number;
  startedAt: string | null;
  endedAt: string | null;
  createdAt: string;
  // Step 9B: the starting kit picked at creation, the waiting room, the optional password (hashed).
  template: TemplateId | null;
  waitingRoom: boolean;
  passwordHash: string | null;
};

export type NewSession = Pick<Session, 'mentorId' | 'title' | 'language' | 'joinCode' | 'scheduledAt' | 'durationMinutes'> &
  Partial<Pick<Session, 'template' | 'waitingRoom' | 'passwordHash'>>;
export type SessionPatch = Partial<Pick<Session, 'status' | 'studentId' | 'startedAt' | 'endedAt' | 'language' | 'waitingRoom' | 'passwordHash'>>;

// Storage for sessions. Every change is conditional ("only if it is still in this state"),
// so two clicks or two tabs racing each other cannot both win.
export interface SessionStore {
  create(input: NewSession): Promise<Session>;
  get(id: string): Promise<Session | null>;
  getByCode(code: string): Promise<Session | null>;
  listFor(userId: string, role: Role): Promise<Session[]>;
  listByStatus(statuses: SessionStatus[]): Promise<Session[]>;
  // Applies the patch only while the session's status is one of `from`. Returns null if it was not.
  transition(id: string, from: SessionStatus[], patch: SessionPatch): Promise<Session | null>;
  // Gives the free student seat to studentId. Returns null if the seat was already taken.
  claimSeat(id: string, studentId: string): Promise<Session | null>;
}

type Row = {
  id: string;
  mentor_id: string;
  student_id: string | null;
  title: string;
  language: Language;
  status: SessionStatus;
  join_code: string;
  scheduled_at: string;
  duration_minutes: number;
  started_at: string | null;
  ended_at: string | null;
  created_at: string;
  template: TemplateId | null;
  waiting_room: boolean;
  password_hash: string | null;
};

const COLUMNS = 'id, mentor_id, student_id, title, language, status, join_code, scheduled_at, duration_minutes, started_at, ended_at, created_at, template, waiting_room, password_hash';

function fromRow(r: Row): Session {
  return {
    id: r.id,
    mentorId: r.mentor_id,
    studentId: r.student_id,
    title: r.title,
    language: r.language,
    status: r.status,
    joinCode: r.join_code,
    scheduledAt: r.scheduled_at,
    durationMinutes: r.duration_minutes,
    startedAt: r.started_at,
    endedAt: r.ended_at,
    createdAt: r.created_at,
    template: r.template ?? null,
    waitingRoom: Boolean(r.waiting_room),
    passwordHash: r.password_hash ?? null,
  };
}

function toRow(p: SessionPatch): Record<string, unknown> {
  const row: Record<string, unknown> = {};
  if (p.status !== undefined) row.status = p.status;
  if (p.studentId !== undefined) row.student_id = p.studentId;
  if (p.startedAt !== undefined) row.started_at = p.startedAt;
  if (p.endedAt !== undefined) row.ended_at = p.endedAt;
  if (p.language !== undefined) row.language = p.language;
  if (p.waitingRoom !== undefined) row.waiting_room = p.waitingRoom;
  if (p.passwordHash !== undefined) row.password_hash = p.passwordHash;
  return row;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function supabaseSessionStore(db: SupabaseClient): SessionStore {
  const fail = (what: string) => new HttpError(502, 'db_error', `Could not ${what}`);
  const one = (data: unknown) => (data ? fromRow(data as Row) : null);
  return {
    async create(input) {
      const { data, error } = await db
        .from('sessions')
        .insert({
          mentor_id: input.mentorId,
          title: input.title,
          language: input.language,
          join_code: input.joinCode,
          scheduled_at: input.scheduledAt,
          duration_minutes: input.durationMinutes,
          template: input.template ?? null,
          waiting_room: input.waitingRoom ?? false,
          password_hash: input.passwordHash ?? null,
        })
        .select(COLUMNS)
        .single();
      if (error) throw fail('create the session');
      return fromRow(data as Row);
    },
    async get(id) {
      // A malformed id would make Postgres throw; it simply does not exist.
      if (!UUID.test(id)) return null;
      const { data, error } = await db.from('sessions').select(COLUMNS).eq('id', id).maybeSingle();
      if (error) throw fail('load the session');
      return one(data);
    },
    async getByCode(code) {
      const { data, error } = await db.from('sessions').select(COLUMNS).eq('join_code', code).maybeSingle();
      if (error) throw fail('load the session');
      return one(data);
    },
    async listFor(userId, role) {
      const { data, error } = await db
        .from('sessions')
        .select(COLUMNS)
        .eq(role === 'mentor' ? 'mentor_id' : 'student_id', userId)
        .order('scheduled_at', { ascending: false })
        .limit(200);
      if (error) throw fail('list sessions');
      return (data as Row[]).map(fromRow);
    },
    async listByStatus(statuses) {
      const { data, error } = await db.from('sessions').select(COLUMNS).in('status', statuses).limit(1000);
      if (error) throw fail('list sessions');
      return (data as Row[]).map(fromRow);
    },
    async transition(id, from, patch) {
      if (!UUID.test(id)) return null;
      const { data, error } = await db
        .from('sessions')
        .update(toRow(patch))
        .eq('id', id)
        .in('status', from)
        .select(COLUMNS)
        .maybeSingle();
      if (error) throw fail('update the session');
      return one(data);
    },
    async claimSeat(id, studentId) {
      if (!UUID.test(id)) return null;
      const { data, error } = await db
        .from('sessions')
        .update({ student_id: studentId })
        .eq('id', id)
        .is('student_id', null)
        .in('status', ['scheduled', 'live'])
        .select(COLUMNS)
        .maybeSingle();
      if (error) throw fail('join the session');
      return one(data);
    },
  };
}

export function memorySessionStore(): SessionStore & { rows: Map<string, Session> } {
  const rows = new Map<string, Session>();
  let n = 0;
  const copy = (s: Session | undefined) => (s ? { ...s } : null);
  return {
    rows,
    async create(input) {
      n += 1;
      const id = `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
      const s: Session = { template: null, waitingRoom: false, passwordHash: null, ...input, id, studentId: null, status: 'scheduled', startedAt: null, endedAt: null, createdAt: new Date().toISOString() };
      rows.set(id, s);
      return { ...s };
    },
    async get(id) {
      return copy(rows.get(id));
    },
    async getByCode(code) {
      return copy([...rows.values()].find((s) => s.joinCode === code));
    },
    async listFor(userId, role) {
      return [...rows.values()]
        .filter((s) => (role === 'mentor' ? s.mentorId : s.studentId) === userId)
        .sort((a, b) => b.scheduledAt.localeCompare(a.scheduledAt))
        .map((s) => ({ ...s }));
    },
    async listByStatus(statuses) {
      return [...rows.values()].filter((s) => statuses.includes(s.status)).map((s) => ({ ...s }));
    },
    async transition(id, from, patch) {
      const s = rows.get(id);
      if (!s || !from.includes(s.status)) return null;
      Object.assign(s, patch);
      return { ...s };
    },
    async claimSeat(id, studentId) {
      const s = rows.get(id);
      if (!s || s.studentId !== null || !['scheduled', 'live'].includes(s.status)) return null;
      s.studentId = studentId;
      return { ...s };
    },
  };
}

// ── Waiting room (step 9B) ──
// A student who knocks on a session with a waiting room gets a request; the mentor admits or denies it.
export type JoinRequestStatus = 'pending' | 'admitted' | 'denied';
export type JoinRequest = { sessionId: string; userId: string; status: JoinRequestStatus; createdAt: string; updatedAt: string };

export interface JoinRequestStore {
  get(sessionId: string, userId: string): Promise<JoinRequest | null>;
  // Creates the request as pending, or sets an existing one back to pending.
  knock(sessionId: string, userId: string): Promise<JoinRequest>;
  setStatus(sessionId: string, userId: string, status: JoinRequestStatus): Promise<JoinRequest | null>;
  // Forgets a request (the student stopped waiting), so they can knock again later.
  remove(sessionId: string, userId: string): Promise<void>;
  // Oldest first.
  listPending(sessionId: string): Promise<JoinRequest[]>;
}

type RequestRow = { session_id: string; user_id: string; status: JoinRequestStatus; created_at: string; updated_at: string };
const REQUEST_COLUMNS = 'session_id, user_id, status, created_at, updated_at';
const requestFromRow = (r: RequestRow): JoinRequest => ({ sessionId: r.session_id, userId: r.user_id, status: r.status, createdAt: r.created_at, updatedAt: r.updated_at });

export function supabaseJoinRequestStore(db: SupabaseClient): JoinRequestStore {
  const fail = (what: string) => new HttpError(502, 'db_error', `Could not ${what}`);
  return {
    async get(sessionId, userId) {
      if (!UUID.test(sessionId) || !UUID.test(userId)) return null;
      const { data, error } = await db.from('session_join_requests').select(REQUEST_COLUMNS).eq('session_id', sessionId).eq('user_id', userId).maybeSingle();
      if (error) throw fail('load the request');
      return data ? requestFromRow(data as RequestRow) : null;
    },
    async knock(sessionId, userId) {
      const { data, error } = await db
        .from('session_join_requests')
        .upsert({ session_id: sessionId, user_id: userId, status: 'pending', updated_at: new Date().toISOString() }, { onConflict: 'session_id,user_id' })
        .select(REQUEST_COLUMNS)
        .single();
      if (error) throw fail('ask to join');
      return requestFromRow(data as RequestRow);
    },
    async setStatus(sessionId, userId, status) {
      if (!UUID.test(sessionId) || !UUID.test(userId)) return null;
      const { data, error } = await db
        .from('session_join_requests')
        .update({ status, updated_at: new Date().toISOString() })
        .eq('session_id', sessionId)
        .eq('user_id', userId)
        .select(REQUEST_COLUMNS)
        .maybeSingle();
      if (error) throw fail('answer the request');
      return data ? requestFromRow(data as RequestRow) : null;
    },
    async remove(sessionId, userId) {
      if (!UUID.test(sessionId) || !UUID.test(userId)) return;
      const { error } = await db.from('session_join_requests').delete().eq('session_id', sessionId).eq('user_id', userId);
      if (error) throw fail('leave the waiting room');
    },
    async listPending(sessionId) {
      if (!UUID.test(sessionId)) return [];
      const { data, error } = await db
        .from('session_join_requests')
        .select(REQUEST_COLUMNS)
        .eq('session_id', sessionId)
        .eq('status', 'pending')
        .order('created_at')
        .limit(50);
      if (error) throw fail('load the waiting room');
      return (data as RequestRow[]).map(requestFromRow);
    },
  };
}

export function memoryJoinRequestStore(): JoinRequestStore & { rows: JoinRequest[] } {
  const rows: JoinRequest[] = [];
  const find = (s: string, u: string) => rows.find((r) => r.sessionId === s && r.userId === u);
  return {
    rows,
    async get(s, u) {
      const r = find(s, u);
      return r ? { ...r } : null;
    },
    async knock(s, u) {
      const at = new Date().toISOString();
      let r = find(s, u);
      if (r) Object.assign(r, { status: 'pending', updatedAt: at });
      else rows.push((r = { sessionId: s, userId: u, status: 'pending', createdAt: at, updatedAt: at }));
      return { ...r };
    },
    async setStatus(s, u, status) {
      const r = find(s, u);
      if (!r) return null;
      Object.assign(r, { status, updatedAt: new Date().toISOString() });
      return { ...r };
    },
    async remove(s, u) {
      const i = rows.findIndex((r) => r.sessionId === s && r.userId === u);
      if (i >= 0) rows.splice(i, 1);
    },
    async listPending(s) {
      return rows.filter((r) => r.sessionId === s && r.status === 'pending').map((r) => ({ ...r }));
    },
  };
}
