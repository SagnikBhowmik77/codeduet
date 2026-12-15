import { Router, type Request } from 'express';
import { z } from 'zod';
import { HttpError } from '../errors.ts';
import { currentUser, requireAuth, type AuthDeps } from '../middleware.ts';
import { ratingSchema, resourceAddSchema, resourcePatchSchema, snippetAddSchema, snippetPatchSchema, type Progress } from '../progress.ts';
import type { Exporter } from '../exporting.ts';

// Learning and progress (step 9H):
//   /api/progress    your progress, a mentor's students and their progress, skill ratings
//   /api/snippets    your snippet library
//   /api/resources   resource boards
//   /api/calendar    your private calendar address; /api/calendar/feeds/<token>.ics is what a
//                    calendar app reads (no sign-in: the long random token is the key)
//   /api/sessions/:id/export, /api/sessions/:id/calendar   one session as Markdown or .ics

function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const r = schema.safeParse(body ?? {});
  if (!r.success) throw new HttpError(400, 'invalid', 'Some fields are not valid', z.flattenError(r.error).fieldErrors);
  return r.data;
}

function ready<T>(x: T | null | undefined): T {
  if (!x) throw new HttpError(503, 'progress_not_configured', 'Progress tracking is not set up on this server yet');
  return x;
}

// The reader's time zone as minutes to add to UTC (the browser sends -getTimezoneOffset()).
function tzOf(req: Request) {
  const n = Number(req.query.tz);
  return Number.isInteger(n) && Math.abs(n) <= 840 ? n : 0;
}
const text = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined);
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'session';

export function progressRouter(auth: AuthDeps, progress: Progress | null) {
  const router = Router();
  router.use(requireAuth(auth));
  router.get('/me', async (req, res) => {
    res.json({ progress: await ready(progress).mine(currentUser(res), tzOf(req)) });
  });
  router.get('/badges', (_req, res) => {
    res.json({ badges: ready(progress).badges });
  });
  router.get('/students', async (_req, res) => {
    res.json({ students: await ready(progress).students(currentUser(res)) });
  });
  router.get('/students/:studentId', async (req, res) => {
    res.json({ progress: await ready(progress).student(currentUser(res), String(req.params.studentId), tzOf(req)) });
  });
  router.post('/students/:studentId/skills', async (req, res) => {
    res.status(201).json({ rating: await ready(progress).rate(currentUser(res), String(req.params.studentId), parse(ratingSchema, req.body)) });
  });
  return router;
}

export function snippetsRouter(auth: AuthDeps, progress: Progress | null) {
  const router = Router();
  router.use(requireAuth(auth));
  router.get('/', async (req, res) => {
    const filter = { q: text(req.query.q, 200), tag: text(req.query.tag, 30)?.toLowerCase(), language: text(req.query.language, 20)?.toLowerCase() };
    res.json({ items: await ready(progress).snippets(currentUser(res), filter) });
  });
  router.post('/', async (req, res) => {
    res.status(201).json({ snippet: await ready(progress).addSnippet(currentUser(res), parse(snippetAddSchema, req.body)) });
  });
  router.patch('/:snippetId', async (req, res) => {
    res.json({ snippet: await ready(progress).updateSnippet(currentUser(res), String(req.params.snippetId), parse(snippetPatchSchema, req.body)) });
  });
  router.delete('/:snippetId', async (req, res) => {
    await ready(progress).removeSnippet(currentUser(res), String(req.params.snippetId));
    res.status(204).end();
  });
  return router;
}

export function resourcesRouter(auth: AuthDeps, progress: Progress | null) {
  const router = Router();
  router.use(requireAuth(auth));
  router.get('/', async (req, res) => {
    res.json(await ready(progress).resources(currentUser(res), text(req.query.studentId, 64)));
  });
  router.post('/', async (req, res) => {
    res.status(201).json({ resource: await ready(progress).addResource(currentUser(res), parse(resourceAddSchema, req.body)) });
  });
  router.patch('/:resourceId', async (req, res) => {
    res.json({ resource: await ready(progress).updateResource(currentUser(res), String(req.params.resourceId), parse(resourcePatchSchema, req.body)) });
  });
  router.delete('/:resourceId', async (req, res) => {
    await ready(progress).removeResource(currentUser(res), String(req.params.resourceId));
    res.status(204).end();
  });
  return router;
}

export function calendarRouter(auth: AuthDeps, progress: Progress | null) {
  const router = Router();
  // What calendar apps read. A wrong or turned-off address answers 404 and says nothing more.
  router.get('/feeds/:file', async (req, res) => {
    const file = String(req.params.file);
    const ics = file.endsWith('.ics') ? await ready(progress).feedIcs(file.slice(0, -4)) : null;
    if (!ics) throw new HttpError(404, 'not_found', 'There is no calendar at this address');
    res.set('Cache-Control', 'private, max-age=300');
    res.type('text/calendar; charset=utf-8').send(ics);
  });
  const signedIn = requireAuth(auth);
  router.get('/feed', signedIn, async (_req, res) => {
    res.json(await ready(progress).feed(currentUser(res)));
  });
  router.post('/feed', signedIn, async (_req, res) => {
    res.status(201).json(await ready(progress).newFeed(currentUser(res)));
  });
  router.delete('/feed', signedIn, async (_req, res) => {
    res.json(await ready(progress).removeFeed(currentUser(res)));
  });
  return router;
}

// Mounted under /api/sessions before the sessions router: each route checks the sign-in itself.
export function sessionExportRouter(auth: AuthDeps, progress: Progress | null, exporter: Exporter | null) {
  const router = Router();
  const signedIn = requireAuth(auth);
  router.get('/:id/export', signedIn, async (req, res) => {
    const { markdown, session } = await ready(exporter).markdown(currentUser(res), String(req.params.id), tzOf(req));
    res.json({ markdown, filename: `${slug(session.title)}-${(session.startedAt ?? session.scheduledAt).slice(0, 10)}.md`, title: session.title });
  });
  router.get('/:id/calendar', signedIn, async (req, res) => {
    const { ics, title } = await ready(progress).sessionIcs(currentUser(res), String(req.params.id));
    res.json({ ics, filename: `${slug(title)}.ics` });
  });
  return router;
}
