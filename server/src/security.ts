import { createHash, randomInt } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { HttpError } from './errors.ts';
import type { MfaAdmin } from './auth.ts';
import type { CurrentUser } from './middleware.ts';
import type { NewNotification } from './notifications.ts';

// Redesign phase 5: the Security page's server side (db/018_security.sql).
//   Backup codes  ten one-time codes, shown once when two-step sign-in is set up. Only a hash is
//                 kept. Using one (the phone is lost) turns two-step sign-in off for the account,
//                 so the person can sign in with the password and set it up again.
//   Sign-ins      the browser and time of the account's recent signed-in sessions (Supabase Auth).

export const BACKUP_CODE_COUNT = 10;
// No 0/o, 1/l/i: a code is read off paper and typed in.
const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
const MAX_TRIES_PER_HOUR = 10;

export type SignIn = { signedInAt: string; lastActiveAt: string; userAgent: string | null; twoStep: boolean };

export type BackupCodeStore = {
  replace(userId: string, hashes: string[]): Promise<void>;
  remaining(userId: string): Promise<number>;
  // Marks the code used if it is there and unused; true when it was.
  use(userId: string, hash: string): Promise<boolean>;
  clear(userId: string): Promise<void>;
};
export type SignInStore = { recent(userId: string): Promise<SignIn[]> };

export type SecurityDeps = {
  codes: BackupCodeStore;
  signIns?: SignInStore | null;
  mfa: MfaAdmin | null;
  hasMfa?: (userId: string) => Promise<boolean>;
  notify?: (userId: string, n: NewNotification) => Promise<unknown>;
  newCode?: () => string;
  now?: () => number;
};

export const normalizeCode = (raw: unknown) => (typeof raw === 'string' ? raw.toLowerCase().replace(/[^a-z0-9]/g, '') : '');
export const hashCode = (userId: string, code: string) => createHash('sha256').update(`${userId}:${normalizeCode(code)}`).digest('hex');
function randomCode() {
  let s = '';
  for (let i = 0; i < 10; i += 1) s += ALPHABET[randomInt(ALPHABET.length)];
  return `${s.slice(0, 5)}-${s.slice(5)}`;
}

export function createSecurity(deps: SecurityDeps) {
  const now = deps.now ?? Date.now;
  const tries = new Map<string, number[]>();

  return {
    // What the Security page shows. A part this server cannot answer (018 not run yet) is null.
    async status(user: CurrentUser) {
      const [backupCodesLeft, signIns] = await Promise.all([deps.codes.remaining(user.id).catch(() => null), deps.signIns ? deps.signIns.recent(user.id).catch(() => null) : Promise.resolve(null)]);
      return { backupCodesLeft, signIns };
    },

    // New codes replace the old ones. Only right after the code step (aal2): a stolen password
    // alone must not be able to make codes that later switch two-step sign-in off.
    async newCodes(user: CurrentUser) {
      if (user.aal !== 'aal2') throw new HttpError(403, 'mfa_required', 'Enter a code from your authenticator app first');
      const codes = Array.from({ length: BACKUP_CODE_COUNT }, deps.newCode ?? randomCode);
      try {
        await deps.codes.replace(user.id, codes.map((c) => hashCode(user.id, c)));
      } catch {
        throw new HttpError(503, 'backup_codes_not_configured', 'Backup codes are not set up on this server yet');
      }
      return { codes };
    },

    // Two-step sign-in was turned off: the old codes mean nothing now.
    async clearCodes(user: CurrentUser) {
      if (deps.hasMfa && (await deps.hasMfa(user.id))) throw new HttpError(409, 'two_step_on', 'Two-step sign-in is still on');
      await deps.codes.clear(user.id).catch(() => {});
      return { ok: true };
    },

    // From the code page, signed in with the password only: a backup code turns two-step
    // sign-in off. Few tries an hour, so the codes cannot be guessed.
    async recover(userId: string, raw: unknown) {
      if (!deps.mfa) throw new HttpError(503, 'two_step_not_configured', 'Two-step sign-in is not set up on this server yet');
      const t = now();
      const recent = (tries.get(userId) ?? []).filter((x) => t - x < 3_600_000);
      if (recent.length >= MAX_TRIES_PER_HOUR) throw new HttpError(429, 'too_many_tries', 'Too many tries. Wait an hour, or ask a CodeDuet admin for help.');
      tries.set(userId, [...recent, t]);
      const code = normalizeCode(raw);
      if (code.length !== 10) throw new HttpError(400, 'bad_backup_code', 'That backup code did not work. Check it and try again.');
      let ok: boolean;
      try {
        ok = await deps.codes.use(userId, hashCode(userId, code));
      } catch {
        throw new HttpError(503, 'backup_codes_not_configured', 'Backup codes are not set up on this server yet');
      }
      if (!ok) throw new HttpError(400, 'bad_backup_code', 'That backup code did not work. Check it and try again.');
      tries.delete(userId);
      await deps.mfa.reset(userId);
      await deps.codes.clear(userId).catch(() => {});
      await deps
        .notify?.(userId, { kind: 'account', title: 'Two-step sign-in was turned off', body: 'A backup code was used to sign in, so two-step sign-in is off. Set it up again under Security.', link: '/security' })
        .catch(() => {});
      return { ok: true };
    },
  };
}
export type Security = ReturnType<typeof createSecurity>;

// ---- Stores ----

export function memoryBackupCodeStore(): BackupCodeStore {
  const rows = new Map<string, { hash: string; used: boolean }[]>();
  return {
    async replace(userId, hashes) {
      rows.set(
        userId,
        hashes.map((hash) => ({ hash, used: false })),
      );
    },
    async remaining(userId) {
      return (rows.get(userId) ?? []).filter((r) => !r.used).length;
    },
    async use(userId, hash) {
      const r = (rows.get(userId) ?? []).find((x) => x.hash === hash && !x.used);
      if (!r) return false;
      r.used = true;
      return true;
    },
    async clear(userId) {
      rows.delete(userId);
    },
  };
}

export function supabaseBackupCodeStore(db: SupabaseClient): BackupCodeStore {
  const fail = (what: string, error: { message: string }) => {
    throw new Error(`backup codes ${what}: ${error.message}`);
  };
  return {
    async replace(userId, hashes) {
      const del = await db.from('mfa_backup_codes').delete().eq('user_id', userId);
      if (del.error) fail('delete', del.error);
      const ins = await db.from('mfa_backup_codes').insert(hashes.map((code_hash) => ({ user_id: userId, code_hash })));
      if (ins.error) fail('insert', ins.error);
    },
    async remaining(userId) {
      const { count, error } = await db.from('mfa_backup_codes').select('id', { count: 'exact', head: true }).eq('user_id', userId).is('used_at', null);
      if (error) fail('count', error);
      return count ?? 0;
    },
    async use(userId, hash) {
      const { data, error } = await db.from('mfa_backup_codes').update({ used_at: new Date().toISOString() }).eq('user_id', userId).eq('code_hash', hash).is('used_at', null).select('id');
      if (error) fail('use', error);
      return (data ?? []).length > 0;
    },
    async clear(userId) {
      const { error } = await db.from('mfa_backup_codes').delete().eq('user_id', userId);
      if (error) fail('clear', error);
    },
  };
}

type SignInRow = { signed_in_at: string; last_active_at: string; user_agent: string | null; aal: string | null };
export function supabaseSignInStore(db: SupabaseClient): SignInStore {
  return {
    async recent(userId) {
      const { data, error } = await db.rpc('recent_sign_ins', { p_user: userId });
      if (error) throw new Error(`recent sign-ins: ${error.message}`);
      return ((data ?? []) as SignInRow[]).map((r) => ({ signedInAt: r.signed_in_at, lastActiveAt: r.last_active_at, userAgent: r.user_agent ? r.user_agent.slice(0, 300) : null, twoStep: r.aal === 'aal2' }));
    },
  };
}
