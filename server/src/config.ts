import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// Load server/.env when it exists (Node's built-in loader, no dotenv needed).
// On Render the variables come from the dashboard instead. Tests never read it.
const envFile = fileURLToPath(new URL('../.env', import.meta.url));
if (existsSync(envFile) && process.env.NODE_ENV !== 'test') process.loadEnvFile(envFile);

const list = (value: string | undefined, fallback: string): string[] =>
  (value || fallback).split(',').map((s) => s.trim()).filter(Boolean);

// Like Number(value) || fallback, but keeps an explicit 0.
function numberOr(value: string | undefined, fallback: number): number {
  if (value === undefined || value === '') return fallback;
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

export const config = {
  env: process.env.NODE_ENV || 'development',
  port: numberOr(process.env.PORT, 8780),
  // Browser origins allowed to call the API and open sockets (comma-separated).
  clientOrigins: list(process.env.CLIENT_ORIGIN, 'http://localhost:5250'),
  // Behind Render's proxy this must be 1 so rate limits see the real client IP.
  trustProxy: numberOr(process.env.TRUST_PROXY, 0),
  appUrl: (process.env.APP_URL || 'http://localhost:5250').replace(/\/+$/, ''),
  // This server's own public address (GitHub sends people back to <apiUrl>/api/github/callback).
  apiUrl: (process.env.API_URL || 'http://localhost:8780').replace(/\/+$/, ''),
  // Step 9I: a GitHub OAuth app, only for pushing code to a Gist. Without it that one feature is
  // off; importing public code from GitHub needs no app. GITHUB_TOKEN_KEY (32 random bytes,
  // base64) encrypts the tokens stored for linked accounts.
  github: {
    clientId: (process.env.GITHUB_CLIENT_ID || '').trim(),
    clientSecret: (process.env.GITHUB_CLIENT_SECRET || '').trim(),
    tokenKey: (process.env.GITHUB_TOKEN_KEY || '').trim(),
  },
  // Step 9K: rate limits. API: requests per minute per address (all, and changes); sockets: a
  // multiplier on the per-person event budgets in limits.ts (2 = twice as many).
  limits: {
    apiPerMinute: numberOr(process.env.API_RATE_PER_MINUTE, 300),
    apiWritesPerMinute: numberOr(process.env.API_WRITES_PER_MINUTE, 90),
    socketScale: numberOr(process.env.SOCKET_RATE_SCALE, 1),
  },
  // Step 9J: email notifications through Brevo's free HTTP API (300 a day). Without a key,
  // notifications are in-app only. EMAIL_FROM must be a sender verified in Brevo.
  // Practice interviews with the AI (step 9R): how many each person may start a day (free AI quota).
  practicePerDay: numberOr(process.env.PRACTICE_PER_DAY, 5),
  // Web Push (step 9P): keys made locally with web-push. Without both, push is simply off.
  push: {
    publicKey: (process.env.VAPID_PUBLIC_KEY || '').trim(),
    privateKey: (process.env.VAPID_PRIVATE_KEY || '').trim(),
    subject: (process.env.VAPID_SUBJECT || 'mailto:admin@codeduet.invalid').trim(),
  },
  email: {
    brevoKey: (process.env.BREVO_API_KEY || '').trim(),
    from: (process.env.EMAIL_FROM || '').trim(),
    fromName: (process.env.EMAIL_FROM_NAME || 'CodeDuet').trim(),
  },
  // Supabase project (step 1). Until both are set, routes that need them answer 503.
  supabase: {
    url: (process.env.SUPABASE_URL || '').trim().replace(/\/+$/, ''),
    // Server-only key. Never sent to the browser, never logged.
    serviceRoleKey: (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim(),
  },
  // Free public STUN servers for WebRTC (comma-separated). TURN is optional (see docs).
  iceServers: list(process.env.STUN_URLS, 'stun:stun.l.google.com:19302,stun:stun1.l.google.com:19302'),
  sessions: {
    // Default length of a session, and the longest a mentor may book.
    defaultMinutes: numberOr(process.env.SESSION_DEFAULT_MINUTES, 60),
    maxMinutes: numberOr(process.env.SESSION_MAX_MINUTES, 180),
    // A live session with nobody in the room for this long is ended (0 turns this off).
    idleMinutes: numberOr(process.env.SESSION_IDLE_MINUTES, 10),
  },
  // The AI recap (step 8): Google Gemini, free tier key from aistudio.google.com. Without a key the
  // recap is switched off and everything else works. Models are tried in order when one is busy.
  gemini: {
    apiKey: (process.env.GEMINI_API_KEY || '').trim(),
    baseUrl: (process.env.GEMINI_BASE_URL || 'https://generativelanguage.googleapis.com').replace(/\/+$/, ''),
    models: list(process.env.GEMINI_MODELS, 'gemini-3.6-flash,gemini-3.5-flash-lite,gemini-3-flash-preview'),
    timeoutMs: numberOr(process.env.GEMINI_TIMEOUT_MS, 45_000),
    // Search (step 9O): the embedding model; changing it re-indexes every session as people search.
    embedModel: (process.env.GEMINI_EMBED_MODEL || 'gemini-embedding-2').trim(),
  },
  // Someone whose last tab left a room counts as gone after this long (a refresh is shorter).
  presenceGraceMs: numberOr(process.env.PRESENCE_GRACE_MS, 15_000),
};

export type Config = typeof config;
