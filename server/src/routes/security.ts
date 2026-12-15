import { Router } from 'express';
import { bearerToken } from '../auth.ts';
import { HttpError } from '../errors.ts';
import { currentUser, requireAuth, type AuthDeps } from '../middleware.ts';
import type { Security } from '../security.ts';

// Redesign phase 5: the Security page (server/src/security.ts, db/018_security.sql).
//   GET    /api/security/status         backup codes left, recent sign-ins (null: not known)
//   POST   /api/security/backup-codes   ten new codes, shown once (needs the code step done)
//   DELETE /api/security/backup-codes   after two-step sign-in was turned off
//   POST   /api/security/recover        { code }: a backup code turns two-step sign-in off
export function securityRouter(auth: AuthDeps, security: Security | null) {
  const router = Router();
  const ready = () => {
    if (!security) throw new HttpError(503, 'security_not_configured', 'This is not set up on this server yet');
    return security;
  };

  // Before the code step: the password alone is enough here (the person lost the phone), so
  // this one cannot use requireAuth, which asks for the code first.
  router.post('/recover', async (req, res) => {
    const s = ready();
    if (!auth) throw new HttpError(503, 'auth_not_configured', 'Sign-in is not set up on this server yet');
    const token = bearerToken(req.headers.authorization);
    if (!token) throw new HttpError(401, 'unauthorized', 'Please sign in');
    const who = await auth.verifyToken(token);
    const profile = await auth.profiles.get(who.id);
    if (!profile) throw new HttpError(403, 'no_profile', 'This account has no profile');
    if (profile.suspendedAt) throw new HttpError(403, 'suspended', 'This account is suspended. Contact the CodeDuet team if you think this is a mistake.');
    res.json(await s.recover(who.id, (req.body as { code?: unknown } | undefined)?.code));
  });

  router.use(requireAuth(auth));
  router.get('/status', async (_req, res) => {
    res.json(await ready().status(currentUser(res)));
  });
  router.post('/backup-codes', async (_req, res) => {
    res.json(await ready().newCodes(currentUser(res)));
  });
  router.delete('/backup-codes', async (_req, res) => {
    res.json(await ready().clearCodes(currentUser(res)));
  });
  return router;
}
