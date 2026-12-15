import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { config as defaultConfig, type Config } from './config.ts';
import { errorHandler, HttpError, notFound } from './errors.ts';
import type { AuthDeps } from './middleware.ts';
import type { SessionService } from './sessionService.ts';
import type { EditorHub } from './editor.ts';
import type { ChatService } from './chat.ts';
import type { RecapService } from './recap.ts';
import type { RoomTools } from './classroom.ts';
import type { CodeTools } from './codeTools.ts';
import type { Assist } from './assist.ts';
import type { AccountAdmin } from './profiles.ts';
import type { Interviews } from './interviews.ts';
import { questionsRouter, sessionInterviewRouter } from './routes/interviews.ts';
import type { Progress } from './progress.ts';
import type { Exporter } from './exporting.ts';
import { calendarRouter, progressRouter, resourcesRouter, sessionExportRouter, snippetsRouter } from './routes/progress.ts';
import { meRouter } from './routes/me.ts';
import { githubRouter, sessionContentRouter } from './routes/content.ts';
import type { ChatFiles, Github } from './content.ts';
import { bookingsRouter, mentorsRouter, sessionRatingRouter } from './routes/platform.ts';
import type { Platform } from './platform.ts';
import { notificationsRouter } from './routes/notifications.ts';
import type { Notifications } from './notifications.ts';
import { adminRouter, blocksRouter, reportsRouter } from './routes/trust.ts';
import type { Trust } from './trust.ts';
import { apiLimiter, newCounters, type Counters } from './limits.ts';
import type { Health } from './health.ts';
import { sessionsRouter } from './routes/sessions.ts';
import { homeworkRouter } from './routes/homework.ts';
import type { HomeworkService } from './homework.ts';
import { searchRouter } from './routes/search.ts';
import type { Search } from './search.ts';
import type { Push } from './push.ts';
import { practiceRouter } from './routes/practice.ts';
import { securityRouter } from './routes/security.ts';
import type { Security } from './security.ts';
import type { PracticeService } from './practice.ts';
import type { Stats } from './stats.ts';

// Everything the routes need. All null while Supabase is not configured.
// now: the clock (tests pass a fake one; defaults to the real time).
export type AppDeps = { auth: AuthDeps; sessions: SessionService | null; editor?: EditorHub | null; chat?: ChatService | null; recap?: RecapService | null; roomTools?: RoomTools | null; codeTools?: CodeTools | null; assist?: Assist | null; interviews?: Interviews | null; progress?: Progress | null; exporter?: Exporter | null; files?: ChatFiles | null; github?: Github | null; platform?: Platform | null; notifications?: Notifications | null; trust?: Trust | null; counters?: Counters; health?: Health | null; homework?: HomeworkService | null; search?: Search | null; push?: Push | null; practice?: PracticeService | null; security?: Security | null; stats?: Stats | null; accounts?: AccountAdmin | null; now?: () => Date };

export function createApp(config: Config = defaultConfig, deps: AppDeps = { auth: null, sessions: null }) {
  const app = express();
  app.disable('x-powered-by');
  if (config.trustProxy) app.set('trust proxy', config.trustProxy);

  app.use(helmet());
  app.use(cors({ origin: config.clientOrigins, credentials: true }));
  // Step 9K: every request counts against its address's budget (counted for the health dashboard).
  app.use(apiLimiter({ perMinute: config.limits.apiPerMinute, writesPerMinute: config.limits.apiWritesPerMinute }, deps.counters ?? newCounters(), deps.now ? () => deps.now!().getTime() : undefined));
  app.use(express.json({ limit: '256kb' }));

  app.get('/', (_req, res) => {
    res.json({ name: 'CodeDuet API', docs: 'See README.md', app: config.appUrl });
  });

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'codeduet-api',
      time: new Date().toISOString(),
      // Lets the web app show what is not set up yet, without revealing any secret.
      supabase: Boolean(deps.auth),
    });
  });

  // WebRTC needs to know which STUN/TURN servers to use; the browser asks here.
  app.get('/api/ice-servers', (_req, res) => {
    res.json({ iceServers: config.iceServers.map((urls) => ({ urls })) });
  });

  // Redesign phase 1: the real numbers on the landing page (counts only, cached 10 minutes).
  app.get('/api/stats', async (_req, res, next) => {
    try {
      const stats = deps.stats ? await deps.stats.get() : null;
      if (!stats) throw new HttpError(503, 'stats_unavailable', 'Numbers are not available right now');
      res.set('cache-control', 'public, max-age=300');
      res.json(stats);
    } catch (err) {
      next(err);
    }
  });

  app.use('/api/me', meRouter(deps.auth, deps.accounts ?? null));
  app.use('/api/questions', questionsRouter(deps.auth, deps.interviews ?? null));
  app.use('/api/progress', progressRouter(deps.auth, deps.progress ?? null));
  app.use('/api/snippets', snippetsRouter(deps.auth, deps.progress ?? null));
  app.use('/api/resources', resourcesRouter(deps.auth, deps.progress ?? null));
  app.use('/api/calendar', calendarRouter(deps.auth, deps.progress ?? null));
  app.use('/api/github', githubRouter(deps.auth, deps.github ?? null));
  app.use('/api/mentors', mentorsRouter(deps.auth, deps.platform ?? null));
  app.use('/api/bookings', bookingsRouter(deps.auth, deps.platform ?? null));
  app.use('/api/notifications', notificationsRouter(deps.auth, deps.notifications ?? null, deps.push ?? null));
  app.use('/api/reports', reportsRouter(deps.auth, deps.trust ?? null));
  app.use('/api/blocks', blocksRouter(deps.auth, deps.trust ?? null));
  app.use('/api/homework', homeworkRouter(deps.auth, deps.homework ?? null));
  app.use('/api/search', searchRouter(deps.auth, deps.search ?? null));
  app.use('/api/practice-interviews', practiceRouter(deps.auth, deps.practice ?? null));
  app.use('/api/security', securityRouter(deps.auth, deps.security ?? null));
  app.use('/api/admin', adminRouter(deps.auth, deps.trust ?? null, deps.health ?? null));
  app.use('/api/sessions', sessionRatingRouter(deps.auth, deps.platform ?? null));
  app.use('/api/sessions', sessionContentRouter(deps.auth, deps.files ?? null, deps.github ?? null));
  app.use('/api/sessions', sessionInterviewRouter(deps.auth, deps.interviews ?? null));
  app.use('/api/sessions', sessionExportRouter(deps.auth, deps.progress ?? null, deps.exporter ?? null));
  app.use('/api/sessions', sessionsRouter(deps.auth, deps.sessions, deps.editor ?? null, deps.chat ?? null, deps.recap ?? null, deps.roomTools ?? null, deps.codeTools ?? null, deps.assist ?? null));

  app.use(notFound);
  app.use(errorHandler);
  return app;
}
