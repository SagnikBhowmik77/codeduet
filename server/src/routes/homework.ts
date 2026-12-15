import { Router } from 'express';
import { z } from 'zod';
import { HttpError } from '../errors.ts';
import { currentUser, requireAuth, type AuthDeps } from '../middleware.ts';
import { commentSchema, draftSchema, homeworkAddSchema, homeworkPatchSchema, resolveSchema, submitSchema, verifySchema, type HomeworkService } from '../homework.ts';

// Homework (step 9M), all under /api/homework:
//   GET    /                       mentor: what I set (?studentId=); student: what was set for me
//   POST   /                       mentor sets homework for a student they have met
//   GET    /:id                    the homework as this person may see it
//   PATCH  /:id                    mentor edits it, or answers a submission (status)
//   DELETE /:id                    mentor deletes it
//   PUT    /:id/draft              student saves their work in progress
//   GET    /:id/inputs             every test's input (never the expected output), for grading
//   POST   /:id/submissions        student hands in code + what it printed per test
//   POST   /:id/submissions/:sid/verify     mentor's own run of a submission
//   POST   /:id/submissions/:sid/comments   review thread on a line, or a reply
//   PATCH  /:id/comments/:cid      mentor resolves a thread

function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const r = schema.safeParse(body ?? {});
  if (!r.success) throw new HttpError(400, 'invalid', 'Some fields are not valid', z.flattenError(r.error).fieldErrors);
  return r.data;
}

function ready<T>(x: T | null | undefined): T {
  if (!x) throw new HttpError(503, 'homework_not_configured', 'Homework is not set up on this server yet');
  return x;
}

export function homeworkRouter(auth: AuthDeps, homework: HomeworkService | null) {
  const router = Router();
  router.use(requireAuth(auth));
  const id = (p: unknown) => String(p);

  router.get('/', async (req, res) => {
    const studentId = typeof req.query.studentId === 'string' && req.query.studentId ? req.query.studentId.slice(0, 64) : undefined;
    res.json({ homework: await ready(homework).list(currentUser(res), studentId) });
  });
  router.post('/', async (req, res) => {
    res.status(201).json({ homework: await ready(homework).add(currentUser(res), parse(homeworkAddSchema, req.body)) });
  });
  router.get('/:id', async (req, res) => {
    res.json({ homework: await ready(homework).get(currentUser(res), id(req.params.id)) });
  });
  router.patch('/:id', async (req, res) => {
    res.json({ homework: await ready(homework).update(currentUser(res), id(req.params.id), parse(homeworkPatchSchema, req.body)) });
  });
  router.delete('/:id', async (req, res) => {
    await ready(homework).remove(currentUser(res), id(req.params.id));
    res.status(204).end();
  });
  router.put('/:id/draft', async (req, res) => {
    res.json(await ready(homework).saveDraft(currentUser(res), id(req.params.id), parse(draftSchema, req.body).code));
  });
  router.get('/:id/inputs', async (req, res) => {
    res.json({ inputs: await ready(homework).inputs(currentUser(res), id(req.params.id)) });
  });
  router.post('/:id/submissions', async (req, res) => {
    res.status(201).json({ homework: await ready(homework).submit(currentUser(res), id(req.params.id), parse(submitSchema, req.body)) });
  });
  router.post('/:id/submissions/:sid/verify', async (req, res) => {
    const { verified, ...h } = await ready(homework).verify(currentUser(res), id(req.params.id), id(req.params.sid), parse(verifySchema, req.body));
    res.json({ homework: h, verified });
  });
  router.post('/:id/submissions/:sid/comments', async (req, res) => {
    res.status(201).json({ homework: await ready(homework).comment(currentUser(res), id(req.params.id), id(req.params.sid), parse(commentSchema, req.body)) });
  });
  router.patch('/:id/comments/:cid', async (req, res) => {
    res.json({ homework: await ready(homework).resolve(currentUser(res), id(req.params.id), id(req.params.cid), parse(resolveSchema, req.body).resolved) });
  });
  return router;
}
