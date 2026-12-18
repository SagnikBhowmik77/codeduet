import { Router } from 'express';
import { z } from 'zod';
import { HttpError } from '../errors.ts';
import { currentUser, requireAuth, requireRole, type AuthDeps } from '../middleware.ts';
import type { SessionService } from '../sessionService.ts';
import type { EditorHub } from '../editor.ts';
import type { ChatService } from '../chat.ts';
import type { RecapService } from '../recap.ts';
import { allMessages, encodeFrames } from '../replay.ts';
import { agendaAddSchema, agendaPatchSchema, bookmarkSchema, type RoomTools } from '../classroom.ts';
import { getTemplate, templateStarter, TEMPLATE_IDS, TEMPLATES } from '../templates.ts';
import { LANGUAGES } from '../languages.ts';
import { complexitySchema, explainSchema, hintSchema, practiceSchema, type Assist } from '../assist.ts';
import { commentAddSchema, commentPatchSchema, testAddSchema, testPatchSchema, type CodeTools } from '../codeTools.ts';

// Session passwords: short enough to read out, long enough not to be a single word.
const password = z.string().min(4).max(64);

const createSchema = z
  .object({
    title: z.string().trim().min(1).max(120),
    language: z.enum(LANGUAGES).default('javascript'),
    // ISO 8601 with a time zone (what the browser's Date#toISOString sends). Omit for "now".
    scheduledAt: z.iso.datetime({ offset: true }).optional(),
    durationMinutes: z.number().int().optional(),
    template: z.enum(TEMPLATE_IDS).optional(),
    waitingRoom: z.boolean().optional(),
    password: password.optional(),
  })
  .strict();

const joinSchema = z.object({ password: z.string().max(64).optional() }).strict();
const decideSchema = z.object({ decision: z.enum(['admit', 'deny']) }).strict();
const accessSchema = z
  .object({ waitingRoom: z.boolean().optional(), password: password.nullable().optional() })
  .strict()
  .refine((a) => a.waitingRoom !== undefined || a.password !== undefined, 'Nothing to change');

const snapshotSchema = z.object({ label: z.string().trim().max(60).default('') }).strict();

const recapSchema = z.object({ regenerate: z.boolean().default(false) }).strict();

// A version of the code: a frame the editor recorded, or a snapshot (step 9C).
const versionKind = z.enum(['frame', 'snapshot']);
const restoreSchema = z.object({ kind: versionKind, id: z.string().min(1).max(64) }).strict();

const CODE = /^[A-Za-z0-9_-]{6,32}$/;

function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const r = schema.safeParse(body ?? {});
  if (!r.success) throw new HttpError(400, 'invalid', 'Some fields are not valid', z.flattenError(r.error).fieldErrors);
  return r.data;
}

function code(raw: string) {
  if (!CODE.test(raw)) throw new HttpError(404, 'invite_not_found', 'This invite link is not valid');
  return raw;
}

export function sessionsRouter(
  auth: AuthDeps,
  service: SessionService | null,
  editor: EditorHub | null = null,
  chat: ChatService | null = null,
  recap: RecapService | null = null,
  roomTools: RoomTools | null = null,
  codeTools: CodeTools | null = null,
  assist: Assist | null = null,
) {
  const router = Router();
  router.use(requireAuth(auth));
  router.use((_req, _res, next) => {
    next(service ? undefined : new HttpError(503, 'sessions_not_configured', 'Sessions are not set up on this server yet'));
  });
  const svc = () => service!;
  const ed = () => {
    if (!editor) throw new HttpError(503, 'editor_not_configured', 'The code editor is not set up on this server yet');
    return editor;
  };

  router.get('/', async (_req, res) => {
    res.json({ sessions: await svc().list(currentUser(res)) });
  });

  // The starting kits a mentor can pick (step 9B).
  router.get('/templates', (_req, res) => {
    res.json({ templates: TEMPLATES });
  });

  router.post('/', requireRole('mentor'), async (req, res) => {
    const input = parse(createSchema, req.body);
    const user = currentUser(res);
    const session = await svc().create(user, input);
    // A template also brings an agenda, goals and starter code. The session exists either way, so a
    // failure here is logged rather than turned into an error for something that did happen.
    const kit = getTemplate(input.template);
    if (kit) {
      await Promise.all([
        roomTools?.seed(session.id, user.id, { agenda: kit.agenda, goals: kit.goals }),
        editor?.seed(session.id, session.language, templateStarter(kit, session.language)),
      ]).catch((err) => console.error(`template ${kit.id} for ${session.id}: ${(err as Error).message}`));
    }
    res.status(201).json({ session });
  });

  // Invite links: preview before joining, then join (students only; mentors are already in).
  // With a waiting room, joining answers 202 { waiting: 'pending' } and the mentor decides.
  router.get('/invite/:code', async (req, res) => {
    res.json({ invite: await svc().preview(currentUser(res), code(req.params.code)) });
  });
  router.post('/invite/:code/join', async (req, res) => {
    const { password } = parse(joinSchema, req.body);
    const result = await svc().join(currentUser(res), code(req.params.code), { password });
    if ('waiting' in result) res.status(202).json(result);
    else res.json(result);
  });
  router.delete('/invite/:code/join', async (req, res) => {
    await svc().leaveWaiting(currentUser(res), code(req.params.code));
    res.status(204).end();
  });

  // The waiting room, for the mentor: who is waiting, and let them in or turn them away.
  router.get('/:id/waiting', async (req, res) => {
    res.json({ waiting: await svc().waiting(currentUser(res), req.params.id) });
  });
  router.post('/:id/waiting/:userId', async (req, res) => {
    const { decision } = parse(decideSchema, req.body);
    res.json({ session: await svc().decide(currentUser(res), req.params.id, req.params.userId, decision) });
  });
  // How people get in: the waiting room on or off, and the password (null removes it).
  router.patch('/:id/access', async (req, res) => {
    const input = parse(accessSchema, req.body);
    res.json({ session: await svc().setAccess(currentUser(res), req.params.id, input) });
  });

  router.get('/:id', async (req, res) => {
    res.json({ session: await svc().get(currentUser(res), req.params.id) });
  });
  router.post('/:id/start', async (req, res) => {
    res.json({ session: await svc().start(currentUser(res), req.params.id) });
  });
  router.post('/:id/end', async (req, res) => {
    res.json({ session: await svc().end(currentUser(res), req.params.id) });
  });
  router.post('/:id/cancel', async (req, res) => {
    res.json({ session: await svc().cancel(currentUser(res), req.params.id) });
  });

  // The shared whiteboard (step 9N): what is on it now, for the replay and the export.
  router.get('/:id/board', async (req, res) => {
    const s = await svc().get(currentUser(res), req.params.id); // 404 unless you are in it
    res.json({ elements: await ed().board(s.id) });
  });

  // Snapshots of the shared code: named versions, plus one saved automatically when a session ends.
  router.get('/:id/snapshots', async (req, res) => {
    const s = await svc().get(currentUser(res), req.params.id); // 404 unless you are in it
    res.json({ snapshots: await ed().listSnapshots(s.id) });
  });
  router.post('/:id/snapshots', async (req, res) => {
    const { label } = parse(snapshotSchema, req.body);
    const user = currentUser(res);
    const s = await svc().get(user, req.params.id);
    if (s.status !== 'live') throw new HttpError(409, 'not_live', 'Snapshots can be saved while the session is live');
    const snapshot = await ed().saveSnapshot(s.id, user.id, label, s.language);
    await chat?.snapshotSaved(s.id, user.id, snapshot.label).catch(() => {});
    res.status(201).json({ snapshot });
  });

  // Chat history, oldest first, a page at a time (?before=<createdAt of the oldest you have>).
  // Sending goes over the socket (chat:send) so it reaches the other person at once.
  router.get('/:id/messages', async (req, res) => {
    if (!chat) throw new HttpError(503, 'chat_not_configured', 'Chat is not set up on this server yet');
    const before = typeof req.query.before === 'string' && !Number.isNaN(Date.parse(req.query.before)) ? req.query.before : undefined;
    res.json({ messages: await chat.history(currentUser(res), req.params.id, before) });
  });

  // The replay of a finished session: the code over time (as small changes, see replay.ts) and
  // the whole chat, both oldest first.
  router.get('/:id/replay', async (req, res) => {
    if (!chat) throw new HttpError(503, 'chat_not_configured', 'Chat is not set up on this server yet');
    const user = currentUser(res);
    const s = await svc().get(user, req.params.id);
    if (s.status !== 'ended') throw new HttpError(409, 'not_ended', 'The replay is ready once the session has ended');
    const [frames, messages, bookmarks] = await Promise.all([
      ed().frames(s.id),
      allMessages(chat, user, s.id),
      roomTools ? roomTools.listBookmarks(s.id) : Promise.resolve([]),
    ]);
    res.json({ replay: { startedAt: s.startedAt, endedAt: s.endedAt, frames: encodeFrames(frames), messages, bookmarks } });
  });

  // The shared agenda (a checklist both people edit) and bookmarks (marked moments, step 9A).
  // Each change answers with the whole list and sends it to the room (agenda:changed, bookmarks:changed).
  const tools = () => {
    if (!roomTools) throw new HttpError(503, 'room_tools_not_configured', 'The agenda and bookmarks are not set up on this server yet');
    return roomTools;
  };
  router.get('/:id/agenda', async (req, res) => {
    res.json({ items: await tools().agenda(currentUser(res), req.params.id) });
  });
  router.post('/:id/agenda', async (req, res) => {
    const { text } = parse(agendaAddSchema, req.body);
    res.status(201).json({ items: await tools().addAgendaItem(currentUser(res), req.params.id, text) });
  });
  router.patch('/:id/agenda/:itemId', async (req, res) => {
    const patch = parse(agendaPatchSchema, req.body);
    res.json({ items: await tools().updateAgendaItem(currentUser(res), req.params.id, req.params.itemId, patch) });
  });
  router.delete('/:id/agenda/:itemId', async (req, res) => {
    res.json({ items: await tools().removeAgendaItem(currentUser(res), req.params.id, req.params.itemId) });
  });
  // Goals (step 9B): set before the session, ticked at the end (ticking still works after it ends).
  router.get('/:id/goals', async (req, res) => {
    res.json({ items: await tools().goals(currentUser(res), req.params.id) });
  });
  router.post('/:id/goals', async (req, res) => {
    const { text } = parse(agendaAddSchema, req.body);
    res.status(201).json({ items: await tools().addGoal(currentUser(res), req.params.id, text) });
  });
  router.patch('/:id/goals/:itemId', async (req, res) => {
    const patch = parse(agendaPatchSchema, req.body);
    res.json({ items: await tools().updateGoal(currentUser(res), req.params.id, req.params.itemId, patch) });
  });
  router.delete('/:id/goals/:itemId', async (req, res) => {
    res.json({ items: await tools().removeGoal(currentUser(res), req.params.id, req.params.itemId) });
  });
  router.get('/:id/bookmarks', async (req, res) => {
    res.json({ items: await tools().bookmarks(currentUser(res), req.params.id) });
  });
  router.post('/:id/bookmarks', async (req, res) => {
    const { note } = parse(bookmarkSchema, req.body);
    res.status(201).json({ items: await tools().addBookmark(currentUser(res), req.params.id, note) });
  });
  router.delete('/:id/bookmarks/:bookmarkId', async (req, res) => {
    res.json({ items: await tools().removeBookmark(currentUser(res), req.params.id, req.params.bookmarkId) });
  });

  // Versions of the code (step 9C): every recorded frame (times only) and the snapshots, one
  // version's code for the diff view, and putting one back (the mentor, while the session is live).
  async function version(sessionId: string, kind: 'frame' | 'snapshot', id: string) {
    if (kind === 'frame') {
      const f = await ed().frame(sessionId, id);
      if (f) return { kind, id: f.id, at: f.at, label: '', language: f.language, content: f.content };
    } else {
      const s = (await ed().listSnapshots(sessionId)).find((x) => x.id === id);
      if (s) return { kind, id: s.id, at: s.createdAt, label: s.label, language: s.language, content: s.content };
    }
    throw new HttpError(404, 'version_not_found', 'That version is gone');
  }
  router.get('/:id/versions', async (req, res) => {
    const s = await svc().get(currentUser(res), req.params.id);
    const [frames, snapshots] = await Promise.all([ed().frameIndex(s.id), ed().listSnapshots(s.id)]);
    res.json({
      frames,
      snapshots: snapshots.map((x) => ({ id: x.id, at: x.createdAt, label: x.label, kind: x.kind, language: x.language })),
    });
  });
  router.get('/:id/versions/:kind/:versionId', async (req, res) => {
    const kind = versionKind.safeParse(req.params.kind);
    if (!kind.success) throw new HttpError(404, 'version_not_found', 'That version is gone');
    const s = await svc().get(currentUser(res), req.params.id);
    res.json({ version: await version(s.id, kind.data, req.params.versionId) });
  });
  router.post('/:id/restore', requireRole('mentor'), async (req, res) => {
    const { kind, id } = parse(restoreSchema, req.body);
    const user = currentUser(res);
    const s = await svc().get(user, String(req.params.id));
    if (s.status !== 'live') throw new HttpError(409, 'not_live', 'Code can be restored while the session is live');
    const v = await version(s.id, kind, id);
    const { changed } = await ed().restore(s.id, v.content, v.language);
    if (changed) await chat?.codeRestored(s.id, user.id, v.kind === 'snapshot' ? v.label || 'a snapshot' : null).catch(() => {});
    res.json({ changed });
  });

  // Test cases and review comments (step 9C). Each change answers with the whole list and sends it
  // to the room (tests:changed, comments:changed).
  const code9c = () => {
    if (!codeTools) throw new HttpError(503, 'code_tools_not_configured', 'Test cases and comments are not set up on this server yet');
    return codeTools;
  };
  router.get('/:id/tests', async (req, res) => {
    res.json({ items: await code9c().tests(currentUser(res), req.params.id) });
  });
  router.post('/:id/tests', async (req, res) => {
    const t = parse(testAddSchema, req.body);
    res.status(201).json({ items: await code9c().addTest(currentUser(res), req.params.id, t) });
  });
  router.patch('/:id/tests/:testId', async (req, res) => {
    const patch = parse(testPatchSchema, req.body);
    res.json({ items: await code9c().updateTest(currentUser(res), req.params.id, req.params.testId, patch) });
  });
  router.delete('/:id/tests/:testId', async (req, res) => {
    res.json({ items: await code9c().removeTest(currentUser(res), req.params.id, req.params.testId) });
  });
  router.get('/:id/comments', async (req, res) => {
    res.json({ items: await code9c().comments(currentUser(res), req.params.id) });
  });
  router.post('/:id/comments', async (req, res) => {
    const input = parse(commentAddSchema, req.body);
    res.status(201).json({ items: await code9c().addComment(currentUser(res), req.params.id, input) });
  });
  router.patch('/:id/comments/:commentId', async (req, res) => {
    const { resolved } = parse(commentPatchSchema, req.body);
    res.json({ items: await code9c().resolveThread(currentUser(res), req.params.id, req.params.commentId, resolved) });
  });
  router.delete('/:id/comments/:commentId', async (req, res) => {
    res.json({ items: await code9c().removeComment(currentUser(res), req.params.id, req.params.commentId) });
  });

  // The AI recap of a finished session (Google Gemini, free tier): read it, or have it written.
  const rec = () => {
    if (!recap) throw new HttpError(503, 'recap_not_configured', 'The AI recap is not set up on this server yet');
    return recap;
  };
  router.get('/:id/recap', async (req, res) => {
    res.json(await rec().get(currentUser(res), req.params.id));
  });
  router.post('/:id/recap', async (req, res) => {
    const { regenerate } = parse(recapSchema, req.body);
    res.json(await rec().generate(currentUser(res), req.params.id, { regenerate }));
  });

  // AI help in the room, practice problems and the captions transcript (step 9E).
  const ai9e = () => {
    if (!assist) throw new HttpError(503, 'assist_not_configured', 'AI help is not set up on this server yet');
    return assist;
  };
  router.get('/:id/ai', async (req, res) => {
    res.json(await ai9e().notes(currentUser(res), req.params.id));
  });
  router.post('/:id/ai/hint', async (req, res) => {
    res.status(201).json(await ai9e().hint(currentUser(res), req.params.id, parse(hintSchema, req.body)));
  });
  router.post('/:id/ai/explain', async (req, res) => {
    res.status(201).json(await ai9e().explain(currentUser(res), req.params.id, parse(explainSchema, req.body)));
  });
  router.post('/:id/ai/complexity', async (req, res) => {
    res.status(201).json(await ai9e().complexity(currentUser(res), req.params.id, parse(complexitySchema, req.body)));
  });
  router.get('/:id/practice', async (req, res) => {
    res.json(await ai9e().practice(currentUser(res), req.params.id));
  });
  router.post('/:id/practice', async (req, res) => {
    const { regenerate } = parse(practiceSchema, req.body);
    res.json(await ai9e().writePractice(currentUser(res), req.params.id, { regenerate }));
  });
  router.get('/:id/transcript', async (req, res) => {
    res.json({ items: await ai9e().transcript(currentUser(res), req.params.id) });
  });

  return router;
}
