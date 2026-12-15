import express, { Router } from 'express';
import { HttpError } from '../errors.ts';
import { currentUser, requireAuth, type AuthDeps } from '../middleware.ts';
import { MAX_FILE_BYTES, type ChatFiles, type Github } from '../content.ts';

// Step 9I:
//   POST /api/sessions/:id/files              the file's bytes as the body; its name in X-File-Name
//                                             and an optional caption in X-Caption (both URI-encoded)
//   GET  /api/sessions/:id/files/:messageId   a short-lived link to a shared file
//   GET|POST /api/sessions/:id/gist           your Gist of this session / push the code to it
//   /api/github                               link status, connect, callback, unlink, import

function header(v: unknown, max: number) {
  if (typeof v !== 'string' || !v) return '';
  try {
    return decodeURIComponent(v).slice(0, max);
  } catch {
    return '';
  }
}

export function sessionContentRouter(auth: AuthDeps, files: ChatFiles | null, github: Github | null) {
  const router = Router();
  const signedIn = requireAuth(auth);
  const needFiles = () => {
    if (!files) throw new HttpError(503, 'files_not_configured', 'File sharing is not set up on this server yet');
    return files;
  };
  const needGithub = () => {
    if (!github) throw new HttpError(503, 'github_not_configured', 'GitHub is not set up on this server yet');
    return github;
  };

  // A little over the file limit so the service can answer with its own message.
  const raw = express.raw({ type: () => true, limit: MAX_FILE_BYTES + 1024 });
  router.post('/:id/files', signedIn, raw, async (req, res) => {
    const bytes = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    const message = await needFiles().upload(currentUser(res), String(req.params.id), {
      name: header(req.headers['x-file-name'], 300),
      caption: header(req.headers['x-caption'], 4000),
      bytes,
    });
    res.status(201).json({ message });
  });
  router.get('/:id/files/:messageId', signedIn, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json(await needFiles().link(currentUser(res), String(req.params.id), String(req.params.messageId)));
  });

  router.get('/:id/gist', signedIn, async (req, res) => {
    res.json({ gist: await needGithub().sessionGist(currentUser(res), String(req.params.id)) });
  });
  router.post('/:id/gist', signedIn, async (req, res) => {
    res.json(await needGithub().pushGist(currentUser(res), String(req.params.id), { public: (req.body ?? {}).public }));
  });
  return router;
}

export function githubRouter(auth: AuthDeps, github: Github | null) {
  const router = Router();
  const signedIn = requireAuth(auth);
  const need = () => {
    if (!github) throw new HttpError(503, 'github_not_configured', 'GitHub is not set up on this server yet');
    return github;
  };

  // GitHub sends the browser here after the person approves (or cancels). No sign-in header can
  // come with a redirect: the signed state says who started it.
  router.get('/callback', async (req, res) => {
    res.redirect(303, await need().callback({ code: req.query.code, state: req.query.state, error: req.query.error }));
  });

  router.get('/', signedIn, async (_req, res) => {
    res.json({ github: await need().status(currentUser(res)) });
  });
  router.post('/connect', signedIn, (req, res) => {
    res.json({ url: need().connectUrl(currentUser(res), (req.body ?? {}).back) });
  });
  router.delete('/', signedIn, async (_req, res) => {
    await need().unlink(currentUser(res));
    res.status(204).end();
  });
  router.post('/import', signedIn, async (req, res) => {
    res.json({ import: await need().importFrom(currentUser(res), (req.body ?? {}).url) });
  });
  return router;
}
