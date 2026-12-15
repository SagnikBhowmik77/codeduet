import { Router } from 'express';
import { z } from 'zod';
import { HttpError } from '../errors.ts';
import { currentUser, requireAuth, type AuthDeps } from '../middleware.ts';
import { chooseSchema, questionAddSchema, questionPatchSchema, scoreSchema, type Interviews } from '../interviews.ts';

// Mock interview mode (step 9G): the mentor's question bank (/api/questions) and the interview of a
// session (/api/sessions/:id/interview). Each route checks the sign-in itself, so other requests
// under /api/sessions pass straight through to the sessions router.

function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const r = schema.safeParse(body ?? {});
  if (!r.success) throw new HttpError(400, 'invalid', 'Some fields are not valid', z.flattenError(r.error).fieldErrors);
  return r.data;
}

function ready(interviews: Interviews | null) {
  if (!interviews) throw new HttpError(503, 'interviews_not_configured', 'Interview mode is not set up on this server yet');
  return interviews;
}

export function questionsRouter(auth: AuthDeps, interviews: Interviews | null) {
  const router = Router();
  router.use(requireAuth(auth));
  router.get('/', async (_req, res) => {
    res.json({ items: await ready(interviews).questions(currentUser(res)) });
  });
  router.post('/', async (req, res) => {
    res.status(201).json({ question: await ready(interviews).addQuestion(currentUser(res), parse(questionAddSchema, req.body)) });
  });
  router.patch('/:qid', async (req, res) => {
    res.json({ question: await ready(interviews).updateQuestion(currentUser(res), req.params.qid, parse(questionPatchSchema, req.body)) });
  });
  router.delete('/:qid', async (req, res) => {
    await ready(interviews).removeQuestion(currentUser(res), req.params.qid);
    res.status(204).end();
  });
  return router;
}

export function sessionInterviewRouter(auth: AuthDeps, interviews: Interviews | null) {
  const router = Router();
  const signedIn = requireAuth(auth);
  router.get('/:id/interview', signedIn, async (req, res) => {
    res.json(await ready(interviews).get(currentUser(res), String(req.params.id)));
  });
  router.put('/:id/interview', signedIn, async (req, res) => {
    res.json(await ready(interviews).choose(currentUser(res), String(req.params.id), parse(chooseSchema, req.body)));
  });
  router.delete('/:id/interview', signedIn, async (req, res) => {
    res.json(await ready(interviews).clear(currentUser(res), String(req.params.id)));
  });
  router.post('/:id/interview/reveal', signedIn, async (req, res) => {
    res.json(await ready(interviews).reveal(currentUser(res), String(req.params.id)));
  });
  router.post('/:id/interview/finish', signedIn, async (req, res) => {
    res.json(await ready(interviews).finish(currentUser(res), String(req.params.id)));
  });
  router.put('/:id/interview/score', signedIn, async (req, res) => {
    res.json(await ready(interviews).score(currentUser(res), String(req.params.id), parse(scoreSchema, req.body)));
  });
  return router;
}
