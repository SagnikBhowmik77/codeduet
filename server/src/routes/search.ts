import { Router } from 'express';
import { HttpError } from '../errors.ts';
import { currentUser, requireAuth, type AuthDeps } from '../middleware.ts';
import type { Search } from '../search.ts';

// Search past sessions by meaning (step 9O):
//   GET /api/search?q=…   the nearest moments from sessions you were in, and how many of your
//                         sessions are still waiting to be indexed (a few are indexed per search)
export function searchRouter(auth: AuthDeps, search: Search | null) {
  const router = Router();
  router.use(requireAuth(auth));
  router.get('/', async (req, res) => {
    if (!search?.configured()) throw new HttpError(503, 'search_not_configured', 'Search is not set up on this server yet');
    res.json(await search.search(currentUser(res), req.query.q));
  });
  return router;
}
