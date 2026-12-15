import { Router } from 'express';
import { z } from 'zod';
import { HttpError } from '../errors.ts';
import { currentUser, requireAuth, type AuthDeps } from '../middleware.ts';
import { closeSchema, reportSchema, suspendSchema, type ReportStatus, type Trust } from '../trust.ts';
import type { Health } from '../health.ts';

// Step 9J part 3:
//   POST /api/reports                      report someone
//   GET/POST /api/blocks, DELETE /:userId   your blocks
//   /api/admin                             status (anyone), reports, users, suspend, audit (admins)

function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const r = schema.safeParse(body ?? {});
  if (!r.success) throw new HttpError(400, 'invalid', 'Some fields are not valid', z.flattenError(r.error).fieldErrors);
  return r.data;
}

function ready(t: Trust | null): Trust {
  if (!t) throw new HttpError(503, 'trust_not_configured', 'Reports and admin tools are not set up on this server yet');
  return t;
}

const userIdSchema = z.object({ userId: z.string().min(1).max(64) }).strict();

export function reportsRouter(auth: AuthDeps, trust: Trust | null) {
  const router = Router();
  router.use(requireAuth(auth));
  router.post('/', async (req, res) => {
    res.status(201).json({ report: await ready(trust).report(currentUser(res), parse(reportSchema, req.body)) });
  });
  return router;
}

export function blocksRouter(auth: AuthDeps, trust: Trust | null) {
  const router = Router();
  router.use(requireAuth(auth));
  router.get('/', async (_req, res) => {
    res.json(await ready(trust).blocks(currentUser(res)));
  });
  router.post('/', async (req, res) => {
    res.json(await ready(trust).block(currentUser(res), parse(userIdSchema, req.body).userId));
  });
  router.delete('/:userId', async (req, res) => {
    res.json(await ready(trust).unblock(currentUser(res), String(req.params.userId)));
  });
  return router;
}

export function adminRouter(auth: AuthDeps, trust: Trust | null, health: Health | null = null) {
  const router = Router();
  router.use(requireAuth(auth));
  router.get('/status', async (_req, res) => {
    res.json(await ready(trust).isAdmin(currentUser(res)));
  });
  router.get('/reports', async (req, res) => {
    const s = String(req.query.status ?? 'open');
    const status: ReportStatus | 'all' = s === 'resolved' || s === 'dismissed' || s === 'all' ? s : 'open';
    res.json(await ready(trust).reports(currentUser(res), status));
  });
  router.post('/reports/:id/close', async (req, res) => {
    res.json({ report: await ready(trust).closeReport(currentUser(res), String(req.params.id), parse(closeSchema, req.body)) });
  });
  router.get('/users', async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.slice(0, 80) : '';
    res.json(await ready(trust).users(currentUser(res), q, req.query.suspended === '1'));
  });
  router.post('/users/:id/suspend', async (req, res) => {
    res.json(await ready(trust).suspend(currentUser(res), String(req.params.id), parse(suspendSchema, req.body).reason));
  });
  // Step 9Q: turn off someone's two-step sign-in ({ reason }, kept in the audit log).
  router.post('/users/:id/two-step/reset', async (req, res) => {
    res.json(await ready(trust).resetTwoStep(currentUser(res), String(req.params.id), parse(suspendSchema, req.body).reason));
  });
  router.post('/users/:id/unsuspend', async (req, res) => {
    res.json(await ready(trust).unsuspend(currentUser(res), String(req.params.id)));
  });
  // Step 9K: the health and analytics dashboard (?hours=1…720).
  router.get('/health', async (req, res) => {
    if (!(await ready(trust).isAdmin(currentUser(res))).admin) throw new HttpError(403, 'not_admin', 'Only CodeDuet admins can do this');
    if (currentUser(res).aal !== 'aal2') throw new HttpError(403, 'mfa_setup_required', 'Admins must use two-step sign-in. Turn it on under Security, then sign in again with the code.');
    if (!health) throw new HttpError(503, 'health_not_configured', 'The health dashboard is not set up on this server');
    res.json(await health.dashboard(Number(req.query.hours) || 24));
  });
  router.get('/audit', async (req, res) => {
    const before = Number(req.query.before);
    res.json(await ready(trust).auditLog(currentUser(res), Number.isInteger(before) && before > 0 ? before : undefined));
  });
  return router;
}
