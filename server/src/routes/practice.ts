import { Router } from 'express';
import { z } from 'zod';
import { HttpError } from '../errors.ts';
import { currentUser, requireAuth, type AuthDeps } from '../middleware.ts';
import { draftSchema, startSchema, submitSchema, type PracticeService } from '../practice.ts';

// Practice interviews with the AI interviewer (step 9R), all under /api/practice-interviews:
//   GET  /              my attempts, how many are left today, the topics
//   POST /              start one ({ language, difficulty, topic }): Gemini writes the question
//   GET  /library       problems with tests for when the AI is not available (redesign phase 5)
//   GET  /:id           one attempt (hints so far; the private notes once it is scored)
//   POST /:id/hint      the next hint (three at most)
//   PUT  /:id/draft     save the code and explanation as you go
//   POST /:id/submit    hand it in: Gemini scores it on the mock interview rubric

function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const r = schema.safeParse(body ?? {});
  if (!r.success) throw new HttpError(400, 'invalid', 'Some fields are not valid', z.flattenError(r.error).fieldErrors);
  return r.data;
}

export function practiceRouter(auth: AuthDeps, practice: PracticeService | null) {
  const router = Router();
  router.use(requireAuth(auth));
  const svc = () => {
    if (!practice) throw new HttpError(503, 'practice_not_configured', 'Practice interviews are not set up on this server yet');
    return practice;
  };
  router.get('/', async (_req, res) => {
    res.json(await svc().list(currentUser(res)));
  });
  router.post('/', async (req, res) => {
    res.status(201).json({ practice: await svc().start(currentUser(res), parse(startSchema, req.body)) });
  });
  router.get('/library', async (_req, res) => {
    res.json(await svc().library(currentUser(res)));
  });
  router.get('/:id', async (req, res) => {
    res.json({ practice: await svc().get(currentUser(res), req.params.id) });
  });
  router.post('/:id/hint', async (req, res) => {
    res.json({ practice: await svc().hint(currentUser(res), req.params.id) });
  });
  router.put('/:id/draft', async (req, res) => {
    res.json(await svc().saveDraft(currentUser(res), req.params.id, parse(draftSchema, req.body)));
  });
  router.post('/:id/submit', async (req, res) => {
    res.json({ practice: await svc().submit(currentUser(res), req.params.id, parse(submitSchema, req.body)) });
  });
  return router;
}
