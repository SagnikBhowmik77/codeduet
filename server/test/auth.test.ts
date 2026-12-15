import { test, after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fakeSupabase, json, profile, startServer } from './helpers.ts';
import { bearerToken, MFA_CACHE_MS, supabaseMfaLookup } from '../src/auth.ts';
import { requireAuth, requireRole } from '../src/middleware.ts';
import { errorHandler } from '../src/errors.ts';

let fake: Awaited<ReturnType<typeof fakeSupabase>>;
let api: Awaited<ReturnType<typeof startServer>>;

before(async () => {
  fake = await fakeSupabase([profile('mentor-1', 'mentor', 'Asha Mentor'), profile('student-1', 'student', 'Ravi Student')]);
  api = await startServer(fake.deps);
});
after(() => api.close());

const me = (token?: string, init: RequestInit = {}) =>
  fetch(`${api.base}/api/me`, {
    ...init,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
  }).then(json);

describe('bearer tokens', () => {
  test('parses the Authorization header', () => {
    assert.equal(bearerToken('Bearer abc.def'), 'abc.def');
    assert.equal(bearerToken('bearer abc'), 'abc');
    assert.equal(bearerToken('Basic abc'), null);
    assert.equal(bearerToken(undefined), null);
  });
});

describe('GET /api/me', () => {
  test('health now says Supabase is set up', async () => {
    assert.equal((await (await fetch(`${api.base}/api/health`)).json()).supabase, true);
  });

  test('no token → 401 unauthorized', async () => {
    const { status, body } = await me();
    assert.equal(status, 401);
    assert.equal(body.error.code, 'unauthorized');
  });

  test('garbage token → 401 bad_token', async () => {
    const { status, body } = await me('not.a.jwt');
    assert.equal(status, 401);
    assert.equal(body.error.code, 'bad_token');
  });

  test('expired token → 401 token_expired', async () => {
    const token = await fake.sign({ sub: 'mentor-1', expiresIn: Math.floor(Date.now() / 1000) - 60 });
    const { status, body } = await me(token);
    assert.equal(status, 401);
    assert.equal(body.error.code, 'token_expired');
  });

  test('token from another project (issuer) → 401', async () => {
    const token = await fake.sign({ sub: 'mentor-1', iss: 'https://other.supabase.co/auth/v1' });
    assert.equal((await me(token)).status, 401);
  });

  test('anon-style token (wrong audience) → 401', async () => {
    const token = await fake.sign({ sub: 'mentor-1', aud: 'anon' });
    assert.equal((await me(token)).status, 401);
  });

  test('token signed by a different key → 401', async () => {
    const other = await fakeSupabase();
    const token = await other.sign({ sub: 'mentor-1' });
    assert.equal((await me(token)).status, 401);
  });

  test('valid token but no profile → 403 no_profile', async () => {
    const { status, body } = await me(await fake.sign({ sub: 'ghost' }));
    assert.equal(status, 403);
    assert.equal(body.error.code, 'no_profile');
  });

  test('valid token → the profile with role and email', async () => {
    const token = await fake.sign({ sub: 'mentor-1', email: 'asha@example.com' });
    const { status, body } = await me(token);
    assert.equal(status, 200);
    assert.equal(body.user.id, 'mentor-1');
    assert.equal(body.user.role, 'mentor');
    assert.equal(body.user.email, 'asha@example.com');
    assert.equal(body.user.fullName, 'Asha Mentor');
  });
});

describe('PATCH /api/me', () => {
  test('updates name, bio and skills (deduplicated, trimmed)', async () => {
    const token = await fake.sign({ sub: 'student-1' });
    const { status, body } = await me(token, {
      method: 'PATCH',
      body: JSON.stringify({ fullName: '  Ravi K ', bio: 'Learning DSA', skills: ['js', 'python', 'js'] }),
    });
    assert.equal(status, 200);
    assert.equal(body.user.fullName, 'Ravi K');
    assert.deepEqual(body.user.skills, ['js', 'python']);
    assert.equal(fake.profiles.rows.get('student-1')!.bio, 'Learning DSA');
  });

  test('role cannot be changed (unknown field → 400)', async () => {
    const token = await fake.sign({ sub: 'student-1' });
    const { status, body } = await me(token, { method: 'PATCH', body: JSON.stringify({ role: 'mentor' }) });
    assert.equal(status, 400);
    assert.equal(body.error.code, 'invalid');
    assert.equal(fake.profiles.rows.get('student-1')!.role, 'student');
  });

  test('empty name and too many skills → 400 with field errors', async () => {
    const token = await fake.sign({ sub: 'student-1' });
    const { status, body } = await me(token, {
      method: 'PATCH',
      body: JSON.stringify({ fullName: '   ', skills: Array.from({ length: 16 }, (_, i) => `s${i}`) }),
    });
    assert.equal(status, 400);
    assert.ok(body.error.details.fullName);
    assert.ok(body.error.details.skills);
  });

  test('needs sign-in', async () => {
    assert.equal((await me(undefined, { method: 'PATCH', body: '{}' })).status, 401);
  });
});

describe('requireRole', () => {
  test('lets the right role through and stops the other with 403 wrong_role', async () => {
    const app = express();
    app.get('/mentor-only', requireAuth(fake.deps), requireRole('mentor'), (_req, res) => {
      res.json({ ok: true });
    });
    app.use(errorHandler);
    const server = createServer(app);
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const url = `http://localhost:${(server.address() as AddressInfo).port}/mentor-only`;
    try {
      const asMentor = await fetch(url, { headers: { authorization: `Bearer ${await fake.sign({ sub: 'mentor-1' })}` } });
      assert.equal(asMentor.status, 200);
      const asStudent = await fetch(url, { headers: { authorization: `Bearer ${await fake.sign({ sub: 'student-1' })}` } });
      assert.equal(asStudent.status, 403);
      assert.equal((await asStudent.json()).error.code, 'wrong_role');
    } finally {
      server.close();
    }
  });
});

describe('socket sign-in', () => {
  const outcome = (s: ReturnType<typeof api.socket>) =>
    new Promise<{ ok: true; hello: any } | { ok: false; code: string }>((resolve) => {
      s.once('hello', (hello) => resolve({ ok: true, hello }));
      s.once('connect_error', (err) => resolve({ ok: false, code: err.message }));
    });

  test('no token → refused with unauthorized', async () => {
    const r = await outcome(api.socket());
    assert.deepEqual(r, { ok: false, code: 'unauthorized' });
  });

  test('bad token → refused with bad_token', async () => {
    const r = await outcome(api.socket('nope'));
    assert.deepEqual(r, { ok: false, code: 'bad_token' });
  });

  test('valid token → hello with the person and role', async () => {
    const r = await outcome(api.socket(await fake.sign({ sub: 'student-1' })));
    assert.equal(r.ok, true);
    if (r.ok) {
      assert.equal(r.hello.userId, 'student-1');
      assert.equal(r.hello.role, 'student');
    }
  });
});

describe('two-step sign-in (step 9Q)', () => {
  test('with an authenticator app, a token without the code step is refused; with it, fine', async () => {
    fake.deps!.hasMfa = async (id) => id === 'mentor-1';
    try {
      const half = await me(await fake.sign({ sub: 'mentor-1', aal: 'aal1' }));
      assert.equal(half.status, 403);
      assert.equal(half.body.error.code, 'mfa_required');
      assert.equal((await me(await fake.sign({ sub: 'mentor-1', aal: 'aal2' }))).status, 200);
      // Someone without an app is not asked for one.
      assert.equal((await me(await fake.sign({ sub: 'student-1', aal: 'aal1' }))).status, 200);
    } finally {
      delete fake.deps!.hasMfa;
    }
  });

  test('the factor lookup asks Supabase once in a while, counts only verified factors', async () => {
    let calls = 0;
    let factors = [{ status: 'unverified' }];
    let t = 0;
    const db = { auth: { admin: { mfa: { listFactors: async () => (calls++, { data: { factors }, error: null }) } } } } as never;
    const has = supabaseMfaLookup(db, () => t);
    assert.equal(await has('u1'), false);
    factors = [{ status: 'verified' }];
    assert.equal(await has('u1'), false); // still the cached answer
    assert.equal(calls, 1);
    t += MFA_CACHE_MS + 1;
    assert.equal(await has('u1'), true);
    has.forget('u1');
    assert.equal(await has('u1'), true);
    assert.equal(calls, 3);
  });
});
