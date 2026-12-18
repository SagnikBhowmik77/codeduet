import { Router } from 'express';
import { z } from 'zod';
import { HttpError } from '../errors.ts';
import { currentUser, requireAuth, type AuthDeps } from '../middleware.ts';
import { availabilitySchema, bookingSchema, ratingSchema, type Platform } from '../platform.ts';
import { isLanguage } from '../languages.ts';

// Step 9J part 1:
//   /api/mentors                 discovery (?q, skill, language, minRating, day), leaderboard,
//                                your availability (mentors), a mentor's profile and free times
//   /api/bookings                your requests and bookings; accept, decline, cancel
//   /api/sessions/:id/rating     the student's rating of an ended session

function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const r = schema.safeParse(body ?? {});
  if (!r.success) throw new HttpError(400, 'invalid', 'Some fields are not valid', z.flattenError(r.error).fieldErrors);
  return r.data;
}

function ready(p: Platform | null): Platform {
  if (!p) throw new HttpError(503, 'platform_not_configured', 'Mentors and booking are not set up on this server yet');
  return p;
}

const str = (v: unknown, max = 60) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined);
const num = (v: unknown) => (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : undefined);

export function mentorsRouter(auth: AuthDeps, platform: Platform | null) {
  const router = Router();
  router.use(requireAuth(auth));
  router.get('/', async (req, res) => {
    const day = num(req.query.day);
    const minRating = num(req.query.minRating);
    res.json(
      await ready(platform).discover(currentUser(res), {
        q: str(req.query.q, 80),
        skill: str(req.query.skill),
        language: str(req.query.language),
        minRating: minRating !== undefined && minRating >= 1 && minRating <= 5 ? minRating : undefined,
        day: day !== undefined && Number.isInteger(day) && day >= 0 && day <= 6 ? day : undefined,
      }),
    );
  });
  router.get('/leaderboard', async (req, res) => {
    res.json({ leaders: await ready(platform).leaderboard(currentUser(res), req.query.by === 'sessions' ? 'sessions' : 'rating') });
  });
  router.get('/me/availability', async (_req, res) => {
    res.json(await ready(platform).myAvailability(currentUser(res)));
  });
  router.put('/me/availability', async (req, res) => {
    res.json(await ready(platform).setAvailability(currentUser(res), parse(availabilitySchema, req.body).windows));
  });
  router.get('/:id', async (req, res) => {
    res.json({ mentor: await ready(platform).mentor(currentUser(res), String(req.params.id)) });
  });
  router.get('/:id/slots', async (req, res) => {
    const d = num(req.query.duration);
    const duration = d && [30, 45, 60, 90, 120].includes(d) ? d : 60;
    res.json(await ready(platform).slots(currentUser(res), String(req.params.id), duration, num(req.query.days) ?? 14));
  });
  return router;
}

export function bookingsRouter(auth: AuthDeps, platform: Platform | null) {
  const router = Router();
  router.use(requireAuth(auth));
  router.get('/', async (_req, res) => {
    res.json(await ready(platform).bookings(currentUser(res)));
  });
  router.post('/', async (req, res) => {
    res.status(201).json({ booking: await ready(platform).book(currentUser(res), parse(bookingSchema, req.body)) });
  });
  router.post('/:id/accept', async (req, res) => {
    const asked = (req.body ?? {}).language;
    const language = isLanguage(asked) ? asked : 'javascript';
    res.json({ booking: await ready(platform).accept(currentUser(res), String(req.params.id), language) });
  });
  router.post('/:id/decline', async (req, res) => {
    res.json({ booking: await ready(platform).decline(currentUser(res), String(req.params.id), str((req.body ?? {}).reason, 500)) });
  });
  router.post('/:id/cancel', async (req, res) => {
    res.json({ booking: await ready(platform).cancel(currentUser(res), String(req.params.id)) });
  });
  return router;
}

export function sessionRatingRouter(auth: AuthDeps, platform: Platform | null) {
  const router = Router();
  const signedIn = requireAuth(auth);
  router.get('/:id/rating', signedIn, async (req, res) => {
    res.json(await ready(platform).myRating(currentUser(res), String(req.params.id)));
  });
  router.put('/:id/rating', signedIn, async (req, res) => {
    res.json({ rating: await ready(platform).rate(currentUser(res), String(req.params.id), parse(ratingSchema, req.body)) });
  });
  return router;
}
