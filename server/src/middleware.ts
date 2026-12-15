import type { RequestHandler, Response } from 'express';
import { bearerToken, type HasMfa, type VerifyToken } from './auth.ts';
import { HttpError } from './errors.ts';
import type { Profile, ProfileStore, Role } from './profiles.ts';

// aal2: signed in with a code from an authenticator app as well (step 9Q).
export type CurrentUser = { id: string; email: string; profile: Profile; aal?: 'aal1' | 'aal2' };

// Everything the auth layer needs. Null while Supabase is not configured.
export type AuthDeps = { verifyToken: VerifyToken; profiles: ProfileStore; hasMfa?: HasMfa } | null;

// The signed-in person for this request (set by requireAuth).
export function currentUser(res: Response): CurrentUser {
  const user = res.locals.user as CurrentUser | undefined;
  if (!user) throw new HttpError(401, 'unauthorized', 'Please sign in');
  return user;
}

// Turns a token into a person with a profile, or throws the right HTTP error.
export async function authenticate(deps: AuthDeps, token: string | null): Promise<CurrentUser> {
  if (!deps) throw new HttpError(503, 'auth_not_configured', 'Sign-in is not set up on this server yet');
  if (!token) throw new HttpError(401, 'unauthorized', 'Please sign in');
  const who = await deps.verifyToken(token);
  const profile = await deps.profiles.get(who.id);
  // Every account gets a profile from the sign-up trigger; a missing one means a broken account.
  if (!profile) throw new HttpError(403, 'no_profile', 'This account has no profile');
  // An admin suspended this account (step 9J).
  if (profile.suspendedAt) throw new HttpError(403, 'suspended', 'This account is suspended. Contact the CodeDuet team if you think this is a mistake.');
  // Step 9Q: someone with an authenticator app is not signed in until they also enter its code.
  if (who.aal !== 'aal2' && deps.hasMfa && (await deps.hasMfa(who.id))) throw new HttpError(403, 'mfa_required', 'Enter the code from your authenticator app to finish signing in');
  return { id: who.id, email: who.email, profile, aal: who.aal };
}

export function requireAuth(deps: AuthDeps): RequestHandler {
  return async (req, res, next) => {
    try {
      res.locals.user = await authenticate(deps, bearerToken(req.headers.authorization));
      next();
    } catch (err) {
      next(err);
    }
  };
}

export function requireRole(role: Role): RequestHandler {
  return (_req, res, next) => {
    const user = currentUser(res);
    if (user.profile.role !== role) {
      next(new HttpError(403, 'wrong_role', `Only a ${role} can do this`));
      return;
    }
    next();
  };
}
