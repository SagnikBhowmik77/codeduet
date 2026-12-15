import type { SupabaseClient } from '@supabase/supabase-js';
import { HttpError } from './errors.ts';

export type Role = 'mentor' | 'student';

export type Profile = {
  id: string;
  role: Role;
  fullName: string;
  bio: string;
  skills: string[];
  avatarUrl: string | null;
  createdAt: string;
  // A guest joined with a name only (Supabase anonymous sign-in) and has no email or password yet.
  isGuest: boolean;
  // Step 9J: what a mentor shows in discovery. listed = appears there.
  headline: string;
  yearsExperience: number | null;
  spokenLanguages: string[];
  timezone: string;
  listed: boolean;
  // Set by an admin (9J); a suspended person cannot use the API.
  suspendedAt: string | null;
};

export type ProfilePatch = Partial<Pick<Profile, 'fullName' | 'bio' | 'skills' | 'headline' | 'yearsExperience' | 'spokenLanguages' | 'timezone' | 'listed'>>;
export const PROFILE_DEFAULTS = { headline: '', yearsExperience: null, spokenLanguages: [] as string[], timezone: 'UTC', listed: false, suspendedAt: null };

// Storage for profiles. The real one talks to Supabase; tests use the in-memory one.
export interface ProfileStore {
  get(id: string): Promise<Profile | null>;
  update(id: string, patch: ProfilePatch): Promise<Profile>;
  // The guest saved their account (email + password): they are a normal student from now on.
  clearGuest(id: string): Promise<void>;
}

type Row = {
  id: string;
  role: Role;
  full_name: string;
  bio: string;
  skills: string[] | null;
  avatar_url: string | null;
  created_at: string;
  is_guest: boolean | null;
  headline: string | null;
  years_experience: number | null;
  spoken_languages: string[] | null;
  timezone: string | null;
  listed: boolean | null;
  suspended_at: string | null;
};

export const PROFILE_COLUMNS = 'id, role, full_name, bio, skills, avatar_url, created_at, is_guest, headline, years_experience, spoken_languages, timezone, listed, suspended_at';
const COLUMNS = PROFILE_COLUMNS;
export type ProfileRow = Row;

export function profileFromRow(row: Row): Profile {
  return fromRow(row);
}

function fromRow(row: Row): Profile {
  return {
    id: row.id,
    role: row.role,
    fullName: row.full_name,
    bio: row.bio,
    skills: row.skills ?? [],
    avatarUrl: row.avatar_url,
    createdAt: row.created_at,
    isGuest: Boolean(row.is_guest),
    headline: row.headline ?? '',
    yearsExperience: row.years_experience ?? null,
    spokenLanguages: row.spoken_languages ?? [],
    timezone: row.timezone || 'UTC',
    listed: Boolean(row.listed),
    suspendedAt: row.suspended_at ?? null,
  };
}

export function supabaseProfileStore(db: SupabaseClient): ProfileStore {
  return {
    async get(id) {
      const { data, error } = await db.from('profiles').select(COLUMNS).eq('id', id).maybeSingle();
      if (error) throw new HttpError(502, 'db_error', 'Could not load the profile');
      return data ? fromRow(data as Row) : null;
    },
    async update(id, patch) {
      const values: Record<string, unknown> = {};
      if (patch.fullName !== undefined) values.full_name = patch.fullName;
      if (patch.bio !== undefined) values.bio = patch.bio;
      if (patch.skills !== undefined) values.skills = patch.skills;
      if (patch.headline !== undefined) values.headline = patch.headline;
      if (patch.yearsExperience !== undefined) values.years_experience = patch.yearsExperience;
      if (patch.spokenLanguages !== undefined) values.spoken_languages = patch.spokenLanguages;
      if (patch.timezone !== undefined) values.timezone = patch.timezone;
      if (patch.listed !== undefined) values.listed = patch.listed;
      const { data, error } = await db.from('profiles').update(values).eq('id', id).select(COLUMNS).maybeSingle();
      if (error) throw new HttpError(502, 'db_error', 'Could not save the profile');
      if (!data) throw new HttpError(404, 'no_profile', 'Profile not found');
      return fromRow(data as Row);
    },
    async clearGuest(id) {
      const { error } = await db.from('profiles').update({ is_guest: false }).eq('id', id);
      if (error) throw new HttpError(502, 'db_error', 'Could not save the profile');
    },
  };
}

export function memoryProfileStore(seed: Profile[] = []): ProfileStore & { rows: Map<string, Profile> } {
  const rows = new Map(seed.map((p) => [p.id, { ...PROFILE_DEFAULTS, ...p }]));
  return {
    rows,
    async get(id) {
      const p = rows.get(id);
      return p ? { ...p } : null;
    },
    async update(id, patch) {
      const p = rows.get(id);
      if (!p) throw new HttpError(404, 'no_profile', 'Profile not found');
      Object.assign(p, patch);
      return { ...p };
    },
    async clearGuest(id) {
      const p = rows.get(id);
      if (p) p.isGuest = false;
    },
  };
}

// Turning a guest into a normal account (step 9B): gives the Supabase user an email and password.
// Done by the server with the admin API, so the account keeps its id (and its sessions).
export interface AccountAdmin {
  saveGuest(id: string, input: { email: string; password: string }): Promise<void>;
}

export function supabaseAccountAdmin(db: SupabaseClient): AccountAdmin {
  return {
    async saveGuest(id, { email, password }) {
      const { error } = await db.auth.admin.updateUserById(id, { email, password, email_confirm: true });
      if (!error) return;
      if (error.code === 'email_exists' || /already (been )?registered|already exists/i.test(error.message)) {
        throw new HttpError(409, 'email_taken', 'An account with this email already exists. Sign in to it instead.');
      }
      if (error.code === 'weak_password') throw new HttpError(400, 'weak_password', 'Pick a longer or less common password');
      throw new HttpError(502, 'auth_error', 'Could not save the account');
    },
  };
}

export function memoryAccountAdmin(): AccountAdmin & { saved: Map<string, string> } {
  const saved = new Map<string, string>(); // id → email
  return {
    saved,
    async saveGuest(id, { email }) {
      if ([...saved.values()].includes(email.toLowerCase())) throw new HttpError(409, 'email_taken', 'An account with this email already exists. Sign in to it instead.');
      saved.set(id, email.toLowerCase());
    },
  };
}
