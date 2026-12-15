import type { SupabaseClient } from '@supabase/supabase-js';
import { createRemoteJWKSet, jwtVerify, errors as joseErrors, type JWTVerifyGetKey } from 'jose';
import { HttpError } from './errors.ts';

// Who is calling, as proven by a Supabase access token.
// aal: 'aal2' once the person also entered a code from their authenticator app (step 9Q).
export type TokenUser = { id: string; email: string; aal: 'aal1' | 'aal2' };
export type VerifyToken = (token: string) => Promise<TokenUser>;

// Checks Supabase access tokens locally: the signature against the project's public keys (JWKS),
// plus issuer, audience and expiry. No network call per request (jose caches the keys).
export function createTokenVerifier(opts: { getKey: JWTVerifyGetKey; issuer: string }): VerifyToken {
  return async (token) => {
    try {
      const { payload } = await jwtVerify(token, opts.getKey, {
        issuer: opts.issuer,
        audience: 'authenticated',
        clockTolerance: 5,
      });
      if (typeof payload.sub !== 'string' || !payload.sub) throw new HttpError(401, 'bad_token', 'Token has no subject');
      return { id: payload.sub, email: typeof payload.email === 'string' ? payload.email : '', aal: payload.aal === 'aal2' ? 'aal2' : 'aal1' };
    } catch (err) {
      if (err instanceof HttpError) throw err;
      if (err instanceof joseErrors.JWTExpired) throw new HttpError(401, 'token_expired', 'Your sign-in has expired');
      throw new HttpError(401, 'bad_token', 'Invalid sign-in token');
    }
  };
}

export function supabaseTokenVerifier(supabaseUrl: string): VerifyToken {
  return createTokenVerifier({
    getKey: createRemoteJWKSet(new URL(`${supabaseUrl}/auth/v1/.well-known/jwks.json`)),
    issuer: `${supabaseUrl}/auth/v1`,
  });
}

// Step 9Q: does this person have an authenticator app set up (a verified TOTP factor)? Asked of
// Supabase's admin API and kept for a short while, so most requests need no call.
export type HasMfa = (userId: string) => Promise<boolean>;
export const MFA_CACHE_MS = 20_000;
export function supabaseMfaLookup(db: SupabaseClient, now: () => number = Date.now): HasMfa & { forget: (userId: string) => void } {
  const cache = new Map<string, { has: boolean; at: number }>();
  const lookup = async (userId: string) => {
    const hit = cache.get(userId);
    if (hit && now() - hit.at < MFA_CACHE_MS) return hit.has;
    const { data, error } = await db.auth.admin.mfa.listFactors({ userId });
    // If Supabase cannot answer, fail closed only for those we know have it.
    if (error) return hit?.has ?? false;
    const has = (data?.factors ?? []).some((f) => f.status === 'verified');
    cache.set(userId, { has, at: now() });
    if (cache.size > 5000) cache.delete(cache.keys().next().value!);
    return has;
  };
  return Object.assign(lookup, { forget: (userId: string) => void cache.delete(userId) });
}

// An admin turns off someone's two-step sign-in (they lost their phone): every factor goes.
export type MfaAdmin = { reset(userId: string): Promise<number> };
export function supabaseMfaAdmin(db: SupabaseClient, lookup?: { forget: (userId: string) => void }): MfaAdmin {
  return {
    async reset(userId) {
      const { data, error } = await db.auth.admin.mfa.listFactors({ userId });
      if (error) throw new HttpError(502, 'mfa_unavailable', 'Could not reach the sign-in service');
      let n = 0;
      for (const f of data?.factors ?? []) {
        const r = await db.auth.admin.mfa.deleteFactor({ userId, id: f.id });
        if (r.error) throw new HttpError(502, 'mfa_unavailable', 'Could not remove a sign-in factor');
        if (f.status === 'verified') n += 1;
      }
      lookup?.forget(userId);
      return n;
    },
  };
}

// "Bearer <token>" → token, or null.
export function bearerToken(header: string | undefined): string | null {
  const match = /^Bearer\s+(\S+)$/i.exec(header || '');
  return match ? match[1] : null;
}
