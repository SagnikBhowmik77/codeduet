import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './helpers.ts';

let api: Awaited<ReturnType<typeof startServer>>;

// Without Supabase configured: the basics work and sign-in routes say so clearly.
before(async () => {
  api = await startServer(null);
});
after(() => api.close());

test('health reports ok and that Supabase is not set up', async () => {
  const res = await fetch(`${api.base}/api/health`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.equal(body.supabase, false);
});

test('unknown routes answer 404 in the standard error shape', async () => {
  const res = await fetch(`${api.base}/api/nope`);
  assert.equal(res.status, 404);
  assert.equal((await res.json()).error.code, 'not_found');
});

test('malformed JSON answers 400 bad_json', async () => {
  const res = await fetch(`${api.base}/api/health`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{oops',
  });
  assert.equal(res.status, 400);
  assert.equal((await res.json()).error.code, 'bad_json');
});

test('ice servers list the configured STUN urls', async () => {
  const body = await (await fetch(`${api.base}/api/ice-servers`)).json();
  assert.ok(body.iceServers.length >= 1);
  assert.match(body.iceServers[0].urls, /^stun:/);
});

test('CORS allows the web app origin only', async () => {
  const ok = await fetch(`${api.base}/api/health`, { headers: { origin: 'http://localhost:5250' } });
  assert.equal(ok.headers.get('access-control-allow-origin'), 'http://localhost:5250');
  const other = await fetch(`${api.base}/api/health`, { headers: { origin: 'https://evil.example' } });
  assert.equal(other.headers.get('access-control-allow-origin'), null);
});

test('/api/me answers 503 while sign-in is not configured', async () => {
  const res = await fetch(`${api.base}/api/me`, { headers: { authorization: 'Bearer x' } });
  assert.equal(res.status, 503);
  assert.equal((await res.json()).error.code, 'auth_not_configured');
});
