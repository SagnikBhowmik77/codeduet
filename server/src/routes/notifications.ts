import { Router } from 'express';
import { z } from 'zod';
import { HttpError } from '../errors.ts';
import { currentUser, requireAuth, type AuthDeps } from '../middleware.ts';
import { prefsSchema, readSchema, type Notifications } from '../notifications.ts';
import { subscribeSchema, unsubscribeSchema, type Push } from '../push.ts';

// Step 9J part 2: GET / (latest 50 + unread count), POST /read ({ ids } or all),
// GET and PUT /prefs (email and push on or off, muted kinds).
// Step 9P, Web Push: GET /push/key (the public VAPID key), POST and DELETE /push/subscriptions
// (this browser on or off), POST /push/test (send me one).

function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const r = schema.safeParse(body ?? {});
  if (!r.success) throw new HttpError(400, 'invalid', 'Some fields are not valid', z.flattenError(r.error).fieldErrors);
  return r.data;
}

function ready(n: Notifications | null): Notifications {
  if (!n) throw new HttpError(503, 'notifications_not_configured', 'Notifications are not set up on this server yet');
  return n;
}

function pushReady(p: Push | null): Push {
  if (!p?.configured()) throw new HttpError(503, 'push_not_configured', 'Push notifications are not set up on this server yet');
  return p;
}

export function notificationsRouter(auth: AuthDeps, notifications: Notifications | null, push: Push | null = null) {
  const router = Router();
  router.use(requireAuth(auth));
  router.get('/', async (_req, res) => {
    res.json(await ready(notifications).list(currentUser(res)));
  });
  router.post('/read', async (req, res) => {
    res.json(await ready(notifications).read(currentUser(res), parse(readSchema, req.body).ids));
  });
  router.get('/prefs', async (_req, res) => {
    res.json(await ready(notifications).prefs(currentUser(res)));
  });
  router.put('/prefs', async (req, res) => {
    res.json(await ready(notifications).setPrefs(currentUser(res), parse(prefsSchema, req.body)));
  });
  router.get('/push/key', (_req, res) => {
    res.json(push ? push.key() : { publicKey: null });
  });
  router.post('/push/subscriptions', async (req, res) => {
    res.json(await pushReady(push).subscribe(currentUser(res), parse(subscribeSchema, req.body), req.get('user-agent') ?? null));
  });
  router.delete('/push/subscriptions', async (req, res) => {
    res.json(await pushReady(push).unsubscribe(currentUser(res), parse(unsubscribeSchema, req.body).endpoint));
  });
  router.post('/push/test', async (_req, res) => {
    res.json(await pushReady(push).test(currentUser(res)));
  });
  return router;
}
