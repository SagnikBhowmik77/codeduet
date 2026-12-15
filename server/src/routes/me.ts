import { Router } from 'express';
import { z } from 'zod';
import { HttpError } from '../errors.ts';
import { currentUser, requireAuth, type AuthDeps } from '../middleware.ts';
import type { AccountAdmin } from '../profiles.ts';

// Role is not editable: it is fixed at sign-up (the database refuses changes too).
const patchSchema = z
  .object({
    fullName: z.string().trim().min(1).max(80),
    bio: z.string().trim().max(500),
    skills: z
      .array(z.string().trim().min(1).max(30))
      .max(15)
      .transform((list) => [...new Set(list)]),
    // Step 9J: the mentor's card in discovery.
    headline: z.string().trim().max(120),
    yearsExperience: z.number().int().min(0).max(60).nullable(),
    spokenLanguages: z
      .array(z.string().trim().min(1).max(30))
      .max(8)
      .transform((list) => [...new Set(list)]),
    timezone: z.string().max(64).refine(validTimeZone, 'Not a known time zone'),
    listed: z.boolean(),
  })
  .partial()
  .strict();

// An IANA zone the runtime knows (Asia/Kolkata, Europe/London, UTC …).
export function validTimeZone(tz: string) {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

// A guest saving their account: an email and a password to sign in with next time.
const saveGuestSchema = z
  .object({
    email: z.email().max(254).transform((e) => e.toLowerCase()),
    password: z.string().min(8).max(72),
  })
  .strict();

export function meRouter(deps: AuthDeps, accounts: AccountAdmin | null = null) {
  const router = Router();
  router.use(requireAuth(deps));

  router.get('/', (_req, res) => {
    const { id, email, profile } = currentUser(res);
    res.json({ user: { ...profile, id, email } });
  });

  router.patch('/', async (req, res) => {
    const parsed = patchSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      throw new HttpError(400, 'invalid', 'Some fields are not valid', z.flattenError(parsed.error).fieldErrors);
    }
    const user = currentUser(res);
    if (parsed.data.listed !== undefined && user.profile.role !== 'mentor') throw new HttpError(403, 'wrong_role', 'Only mentors are listed in discovery');
    if (parsed.data.listed && user.profile.isGuest) throw new HttpError(403, 'guest', 'Save your account before listing yourself');
    const profile = await deps!.profiles.update(user.id, parsed.data);
    res.json({ user: { ...profile, id: user.id, email: user.email } });
  });

  // The guest keeps the same account (and its sessions); afterwards they sign in with the email.
  router.post('/save-account', async (req, res) => {
    const user = currentUser(res);
    if (!user.profile.isGuest) throw new HttpError(409, 'not_a_guest', 'This account already has an email and password');
    if (!accounts) throw new HttpError(503, 'accounts_not_configured', 'Saving accounts is not set up on this server yet');
    const parsed = saveGuestSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      throw new HttpError(400, 'invalid', 'Some fields are not valid', z.flattenError(parsed.error).fieldErrors);
    }
    await accounts.saveGuest(user.id, parsed.data);
    await deps!.profiles.clearGuest(user.id);
    const profile = await deps!.profiles.get(user.id);
    res.json({ user: { ...profile, id: user.id, email: parsed.data.email } });
  });

  return router;
}
