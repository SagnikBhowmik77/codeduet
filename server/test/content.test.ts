import { test, after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { fakeWorld, json, makeTarGz, profile, startServer } from './helpers.ts';
import { cleanFileName, fileType, gistName, openToken, parseGithubUrl, safeReturn, sealToken } from '../src/content.ts';
import { bundle } from '../src/workspace.ts';

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), randomBytes(40)]);

describe('content helpers', () => {
  test('a file is what its bytes say, and only some kinds are allowed', () => {
    assert.equal(fileType('photo.jpg', PNG), 'image/png', 'the bytes win over the name');
    assert.equal(fileType('notes.txt', PNG), 'image/png');
    assert.equal(fileType('sort.py', Buffer.from('def f():\n    pass\n')), 'text/x-python');
    assert.equal(fileType('Main.java', Buffer.from('class Main {}')), 'text/plain');
    assert.equal(fileType('doc.pdf', Buffer.from('%PDF-1.7 ...')), 'application/pdf');
    assert.equal(fileType('sort.py', Buffer.from([0x00, 0x01, 0x02])), null, 'binary with a text name');
    assert.equal(fileType('page.html', Buffer.from('<script>alert(1)</script>')), null, 'HTML could run scripts');
    assert.equal(fileType('pic.svg', Buffer.from('<svg onload="x()"/>')), null, 'SVG could run scripts');
    assert.equal(fileType('app.exe', Buffer.from('MZ....')), null);
  });

  test('file names are cleaned', () => {
    assert.equal(cleanFileName('../../etc/passwd'), 'passwd');
    assert.equal(cleanFileName('C:\\Users\\me\\a.py'), 'a.py');
    assert.equal(cleanFileName('a\u0000b\u001f.txt'), 'ab.txt');
    assert.equal(cleanFileName(''), 'file');
    assert.equal(cleanFileName('..'), 'file');
    const long = cleanFileName(`${'x'.repeat(300)}.py`);
    assert.equal(long.length, 120);
    assert.ok(long.endsWith('.py'));
  });

  test('GitHub addresses are read strictly', () => {
    assert.deepEqual(parseGithubUrl('acme/algo'), { kind: 'tree', owner: 'acme', repo: 'algo', ref: null, path: '' });
    assert.deepEqual(parseGithubUrl('https://github.com/acme/algo.git'), { kind: 'tree', owner: 'acme', repo: 'algo', ref: null, path: '' });
    assert.deepEqual(parseGithubUrl('github.com/acme/algo/tree/dev/src/graphs'), { kind: 'tree', owner: 'acme', repo: 'algo', ref: 'dev', path: 'src/graphs' });
    assert.deepEqual(parseGithubUrl('https://github.com/acme/algo/blob/main/src/sort.py'), { kind: 'file', owner: 'acme', repo: 'algo', ref: 'main', path: 'src/sort.py' });
    assert.deepEqual(parseGithubUrl('https://raw.githubusercontent.com/acme/algo/main/a.js'), { kind: 'file', owner: 'acme', repo: 'algo', ref: 'main', path: 'a.js' });
    assert.deepEqual(parseGithubUrl('https://gist.github.com/ravi/0123456789abcdef0123'), { kind: 'gist', id: '0123456789abcdef0123' });
    for (const bad of ['https://gitlab.com/acme/algo', 'https://github.com.evil.test/acme/algo', 'https://github.com/acme/algo/blob/main/%2e%2e/x', 'https://github.com/acme', 'ftp://github.com/acme/algo', 'https://github.com/acme/algo/issues/1', '', 42]) {
      assert.throws(() => parseGithubUrl(bad), /GitHub address/, String(bad));
    }
  });

  test('tokens are encrypted, and a changed one does not open', () => {
    const key = randomBytes(32);
    const sealed = sealToken(key, 'gho_example');
    assert.doesNotMatch(sealed, /gho_example/);
    assert.equal(openToken(key, sealed), 'gho_example');
    assert.equal(openToken(randomBytes(32), sealed), null);
    const parts = sealed.split('.');
    parts[3] = Buffer.from('gho_examplf').toString('base64url');
    assert.equal(openToken(key, parts.join('.')), null);
  });

  test('return addresses stay inside the app; Gist names have no folders', () => {
    assert.equal(safeReturn('/session/abc'), '/session/abc');
    assert.equal(safeReturn('//evil.test'), '/dashboard');
    assert.equal(safeReturn('https://evil.test'), '/dashboard');
    assert.equal(safeReturn('/\\evil.test'), '/dashboard');
    assert.equal(gistName('lib/util.js'), 'lib__util.js');
  });
});

describe('files in chat and GitHub', () => {
  let world: Awaited<ReturnType<typeof fakeWorld>>;
  let api: Awaited<ReturnType<typeof startServer>>;
  const tokens: Record<string, string> = {};

  before(async () => {
    world = await fakeWorld([profile('mentor-1', 'mentor', 'Asha Mentor'), profile('student-1', 'student', 'Ravi Student'), profile('student-2', 'student', 'Mira Student')]);
    api = await startServer(world.deps, world);
    for (const id of ['mentor-1', 'student-1', 'student-2']) tokens[id] = await world.sign({ sub: id });
  });
  after(() => api.close());

  const call = (who: string, method: string, path: string, body?: unknown) =>
    fetch(`${api.base}/api${path}`, {
      method,
      headers: { authorization: `Bearer ${tokens[who]}`, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    }).then(async (r) => (r.status === 204 ? { status: 204, body: null } : json(r)));

  const upload = (who: string, sessionId: string, name: string, bytes: Buffer, caption?: string) =>
    fetch(`${api.base}/api/sessions/${sessionId}/files`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${tokens[who]}`,
        'content-type': 'application/octet-stream',
        'x-file-name': encodeURIComponent(name),
        ...(caption ? { 'x-caption': encodeURIComponent(caption) } : {}),
      },
      body: new Uint8Array(bytes),
    }).then(json);

  async function liveSession() {
    const created = await call('mentor-1', 'POST', '/sessions', { title: 'Sorting', language: 'javascript', durationMinutes: 60 });
    const id = created.body.session.id as string;
    await call('student-1', 'POST', `/sessions/invite/${created.body.session.joinCode}/join`);
    await call('mentor-1', 'POST', `/sessions/${id}/start`);
    return id;
  }

  test('people in a session share files; nobody else can send or open them', async () => {
    const id = await liveSession();
    const sent = await upload('student-1', id, 'whiteboard photo.png', PNG, 'my BFS sketch');
    assert.equal(sent.status, 201);
    const m = sent.body.message;
    assert.equal(m.kind, 'file');
    assert.equal(m.body, 'my BFS sketch');
    assert.equal(m.attachment.name, 'whiteboard photo.png');
    assert.equal(m.attachment.type, 'image/png');
    assert.equal(m.attachment.size, PNG.length);
    assert.match(m.attachment.path, new RegExp(`^${id}/[0-9a-f-]{36}/whiteboard_photo\\.png$`));
    assert.ok(world.fileStore.files.has(m.attachment.path));

    const noCaption = await upload('mentor-1', id, 'sort.py', Buffer.from('print(sorted([3, 1, 2]))\n'));
    assert.equal(noCaption.body.message.body, 'sort.py', 'the name stands in for a caption');

    const history = await call('mentor-1', 'GET', `/sessions/${id}/messages`);
    assert.ok(history.body.messages.some((x: { id: string; attachment: unknown }) => x.id === m.id && x.attachment));

    const link = await call('mentor-1', 'GET', `/sessions/${id}/files/${m.id}`);
    assert.equal(link.status, 200);
    assert.match(link.body.url, /^memory:\/\//);
    assert.doesNotMatch(link.body.url, /download=/, 'images open in place');
    const pyLink = await call('student-1', 'GET', `/sessions/${id}/files/${noCaption.body.message.id}`);
    assert.match(pyLink.body.url, /download=sort\.py/, 'other files download under their name');

    assert.equal((await call('student-2', 'GET', `/sessions/${id}/files/${m.id}`)).status, 404, 'an outsider cannot open it');
    assert.equal((await upload('student-2', id, 'x.png', PNG)).status, 404, 'an outsider cannot send one');

    const text = (await call('mentor-1', 'GET', `/sessions/${id}/messages`)).body.messages.find((x: { kind: string }) => x.kind === 'system');
    assert.equal((await call('mentor-1', 'GET', `/sessions/${id}/files/${text.id}`)).body.error.code, 'file_not_found');
  });

  test('wrong kinds, empty and oversized files are refused and nothing is stored', async () => {
    const id = await liveSession();
    const before = world.fileStore.files.size;
    assert.equal((await upload('mentor-1', id, 'tool.exe', Buffer.from('MZ\u0090\u0000binary'))).body.error.code, 'unsupported_file');
    assert.equal((await upload('mentor-1', id, 'page.html', Buffer.from('<h1>x</h1>'))).body.error.code, 'unsupported_file');
    assert.equal((await upload('mentor-1', id, 'a.txt', Buffer.alloc(0))).body.error.code, 'empty');
    const big = await upload('mentor-1', id, 'big.png', Buffer.concat([PNG, Buffer.alloc(5 * 1024 * 1024)]));
    assert.equal(big.status, 413);
    assert.equal(world.fileStore.files.size, before);

    await call('mentor-1', 'POST', `/sessions/${id}/end`);
    assert.equal((await upload('mentor-1', id, 'late.png', PNG)).body.error.code, 'session_over');
    assert.equal(world.fileStore.files.size, before);
  });

  // A small GitHub: OAuth, one public repo, and Gists.
  const gh = { calls: [] as { method: string; url: string; body: Record<string, unknown> | null; auth: string | null }[], gists: new Map<string, Record<string, string>>(), made: 0, revoked: false, limited: false };
  function fakeGithub() {
    world.setGithub(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
      const headers = (init?.headers ?? {}) as Record<string, string>;
      gh.calls.push({ method, url, body, auth: headers.Authorization ?? null });
      const j = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json' } });
      if (gh.revoked && headers.Authorization && url.startsWith('https://api.github.com/repos/')) return j({ message: 'Bad credentials' }, 401);
      if (gh.limited && url.startsWith('https://api.github.com/')) return j({ message: 'API rate limit exceeded' }, 403);
      if (url === 'https://codeload.github.com/acme/algo/tar.gz/HEAD' || url === 'https://codeload.github.com/acme/algo/tar.gz/main') {
        const top = url.endsWith('HEAD') ? 'algo-HEAD' : 'algo-main';
        return new Response(new Uint8Array(makeTarGz(top, { 'README.md': '# Algo\n', 'src/sort.py': 'def sort(xs):\n    return sorted(xs)\n', 'node_modules/x/index.js': 'x', 'logo.png': PNG })));
      }
      if (url === 'https://codeload.github.com/acme/huge/tar.gz/HEAD') return new Response(new Uint8Array(randomBytes(11 * 1024 * 1024)));
      if (url === 'https://github.com/login/oauth/access_token') return body?.code === 'good-code' ? j({ access_token: 'gho_fake_token_123', scope: 'gist' }) : j({ error: 'bad_verification_code' });
      if (url === 'https://api.github.com/user') return headers.Authorization === 'Bearer gho_fake_token_123' ? j({ id: 42, login: 'ravi-codes' }) : j({}, 401);
      if (url === 'https://api.github.com/repos/acme/algo') return j({ default_branch: 'main' });
      if (url === 'https://api.github.com/repos/acme/algo/git/trees/main?recursive=1') {
        return j({
          tree: [
            { path: 'README.md', type: 'blob', size: 10 },
            { path: 'src', type: 'tree' },
            { path: 'src/sort.py', type: 'blob', size: 40 },
            { path: 'node_modules/x/index.js', type: 'blob', size: 5 },
            { path: 'logo.png', type: 'blob', size: 500 },
          ],
        });
      }
      if (url === 'https://raw.githubusercontent.com/acme/algo/main/README.md') return new Response('# Algo\n');
      if (url === 'https://raw.githubusercontent.com/acme/algo/main/src/sort.py') return new Response('def sort(xs):\n    return sorted(xs)\n');
      if (url === 'https://api.github.com/gists' && method === 'POST') {
        gh.made += 1;
        const gid = `abc${gh.made}def0123456789abcdef`;
        const files = body!.files as Record<string, { content: string }>;
        gh.gists.set(gid, Object.fromEntries(Object.entries(files).map(([k, v]) => [k, v.content])));
        return j({ id: gid, html_url: `https://gist.github.com/ravi-codes/${gid}` }, 201);
      }
      const gm = /^https:\/\/api\.github\.com\/gists\/([a-z0-9]+)$/.exec(url);
      if (gm && gh.gists.has(gm[1])) {
        const g = gh.gists.get(gm[1])!;
        if (method === 'GET') return j({ id: gm[1], files: Object.fromEntries(Object.entries(g).map(([k, v]) => [k, { content: v }])) });
        if (method === 'PATCH') {
          for (const [k, v] of Object.entries(body!.files as Record<string, { content: string } | null>)) {
            if (v === null) delete g[k];
            else g[k] = v.content;
          }
          return j({ id: gm[1] });
        }
      }
      if (url === 'https://api.github.com/applications/client-id/grant' && method === 'DELETE') return new Response(null, { status: 204 });
      return j({ message: 'Not Found' }, 404);
    });
  }

  test('linking GitHub: signed state, encrypted token, safe return address', async () => {
    fakeGithub();
    assert.deepEqual((await call('student-1', 'GET', '/github')).body.github, { available: true, linked: false, login: null });
    const c = await call('student-1', 'POST', '/github/connect', { back: '/session/abc?tab=chat' });
    const u = new URL(c.body.url);
    assert.equal(u.origin + u.pathname, 'https://github.com/login/oauth/authorize');
    assert.equal(u.searchParams.get('client_id'), 'client-id');
    assert.equal(u.searchParams.get('scope'), 'gist');
    assert.equal(u.searchParams.get('redirect_uri'), 'http://api.test/api/github/callback');
    const state = u.searchParams.get('state')!;

    const back = (q: string) => fetch(`${api.base}/api/github/callback?${q}`, { redirect: 'manual' }).then((r) => [r.status, r.headers.get('location')]);
    assert.deepEqual(await back(`code=good-code&state=${state.slice(0, -2)}xx`), [303, 'http://app.test/dashboard?github=expired'], 'a changed state is refused');
    assert.deepEqual(await back(`error=access_denied&state=${state}`), [303, 'http://app.test/session/abc?tab=chat&github=cancelled']);
    assert.deepEqual(await back(`code=bad-code&state=${state}`), [303, 'http://app.test/session/abc?tab=chat&github=failed']);
    assert.equal((await call('student-1', 'GET', '/github')).body.github.linked, false);
    assert.deepEqual(await back(`code=good-code&state=${state}`), [303, 'http://app.test/session/abc?tab=chat&github=linked']);

    const saved = world.githubStore.accounts.get('student-1')!;
    assert.equal(saved.login, 'ravi-codes');
    assert.doesNotMatch(saved.tokenCipher, /gho_fake_token_123/, 'stored encrypted');
    assert.deepEqual((await call('student-1', 'GET', '/github')).body.github, { available: true, linked: true, login: 'ravi-codes' });

    // A state is only good for 10 minutes.
    const c2 = await call('mentor-1', 'POST', '/github/connect', {});
    const late = new URL(c2.body.url).searchParams.get('state')!;
    world.clock.now = new Date(world.clock.now.getTime() + 11 * 60_000);
    assert.deepEqual(await back(`code=good-code&state=${late}`), [303, 'http://app.test/dashboard?github=expired']);
    assert.equal(world.githubStore.accounts.has('mentor-1'), false);
  });

  test('importing a public repo keeps code files and leaves out the rest', async () => {
    fakeGithub();
    gh.calls.length = 0;
    const r = await call('mentor-1', 'POST', '/github/import', { url: 'https://github.com/acme/algo' });
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.import.files, [
      { name: 'README.md', content: '# Algo\n' },
      { name: 'src/sort.py', content: 'def sort(xs):\n    return sorted(xs)\n' },
    ]);
    assert.equal(r.body.import.skipped, 1, 'the image (node_modules is not even counted)');
    assert.equal(r.body.import.source, 'https://github.com/acme/algo/tree/main');
    assert.ok(gh.calls.every((c) => c.url.startsWith('https://api.github.com/') || c.url.startsWith('https://raw.githubusercontent.com/')));

    const one = await call('mentor-1', 'POST', '/github/import', { url: 'https://github.com/acme/algo/blob/main/src/sort.py' });
    assert.deepEqual(one.body.import.files.map((f: { name: string }) => f.name), ['sort.py']);
    assert.equal((await call('mentor-1', 'POST', '/github/import', { url: 'https://github.com/acme/missing' })).body.error.code, 'github_not_found');
    assert.equal((await call('mentor-1', 'POST', '/github/import', { url: 'http://169.254.169.254/latest' })).body.error.code, 'bad_github_url');
  });

  test('importing still works when GitHub turns away the linked account token', async () => {
    fakeGithub();
    const c = await call('mentor-1', 'POST', '/github/connect', {});
    const state = new URL(c.body.url).searchParams.get('state')!;
    await fetch(`${api.base}/api/github/callback?code=good-code&state=${state}`, { redirect: 'manual' });
    assert.equal(world.githubStore.accounts.has('mentor-1'), true);
    gh.revoked = true;
    gh.calls.length = 0;
    try {
      const r = await call('mentor-1', 'POST', '/github/import', { url: 'https://github.com/acme/algo' });
      assert.equal(r.status, 200);
      assert.deepEqual(r.body.import.files.map((f: { name: string }) => f.name), ['README.md', 'src/sort.py']);
      const repo = gh.calls.filter((x) => x.url === 'https://api.github.com/repos/acme/algo').map((x) => x.auth);
      assert.deepEqual(repo, ['Bearer gho_fake_token_123', null], 'tried with the token, then without');
    } finally {
      gh.revoked = false;
      world.githubStore.accounts.delete('mentor-1');
    }
  });

  test('when GitHub limits requests, the repo is downloaded instead, with the same result', async () => {
    fakeGithub();
    const before = (await call('mentor-1', 'POST', '/github/import', { url: 'https://github.com/acme/algo' })).body.import;
    gh.limited = true;
    gh.calls.length = 0;
    try {
      const r = await call('mentor-1', 'POST', '/github/import', { url: 'https://github.com/acme/algo' });
      assert.equal(r.status, 200);
      assert.deepEqual(r.body.import.files, before.files);
      assert.equal(r.body.import.skipped, before.skipped);
      assert.equal(r.body.import.source, 'https://github.com/acme/algo/tree/HEAD');
      assert.deepEqual(gh.calls.map((c) => [c.url, c.auth]), [
        ['https://api.github.com/repos/acme/algo', null],
        ['https://codeload.github.com/acme/algo/tar.gz/HEAD', null],
      ]);

      const folder = await call('mentor-1', 'POST', '/github/import', { url: 'https://github.com/acme/algo/tree/main/src' });
      assert.deepEqual(folder.body.import.files, [{ name: 'sort.py', content: 'def sort(xs):\n    return sorted(xs)\n' }]);

      assert.equal((await call('mentor-1', 'POST', '/github/import', { url: 'https://github.com/acme/missing' })).body.error.code, 'github_not_found');
      assert.equal((await call('mentor-1', 'POST', '/github/import', { url: 'https://github.com/acme/huge' })).body.error.code, 'repo_too_large');
    } finally {
      gh.limited = false;
    }
  });

  test('pushing to a Gist makes one, then keeps it in step with the code', async () => {
    fakeGithub();
    const id = await liveSession();
    assert.equal((await call('mentor-1', 'POST', `/sessions/${id}/gist`, {})).body.error.code, 'github_not_linked');
    assert.equal((await call('student-2', 'POST', `/sessions/${id}/gist`, {})).status, 404, 'not your session');
    assert.equal((await call('student-1', 'POST', `/sessions/${id}/gist`, {})).body.error.code, 'nothing_to_push');

    await world.editor.restore(id, bundle({ entry: 'main', files: [{ id: 'main', name: 'main.js', content: 'console.log(1)\n' }, { id: 'u1', name: 'lib/util.js', content: 'export const x = 1\n' }] }), 'javascript');
    const first = await call('student-1', 'POST', `/sessions/${id}/gist`, { public: false });
    assert.equal(first.status, 200);
    assert.equal(first.body.created, true);
    const gid = first.body.gist.gistId as string;
    assert.deepEqual(gh.gists.get(gid), { 'main.js': 'console.log(1)\n', 'lib__util.js': 'export const x = 1\n' });
    const made = gh.calls.find((c) => c.method === 'POST' && c.url === 'https://api.github.com/gists')!;
    assert.equal(made.auth, 'Bearer gho_fake_token_123');
    assert.equal(made.body!.public, false);
    assert.match(String(made.body!.description), /^Sorting \(CodeDuet session, \d{4}-\d\d-\d\d\)$/);
    assert.deepEqual((await call('student-1', 'GET', `/sessions/${id}/gist`)).body.gist.url, `https://gist.github.com/ravi-codes/${gid}`);

    await world.editor.restore(id, bundle({ entry: 'main', files: [{ id: 'main', name: 'main.js', content: 'console.log(2)\n' }] }), 'javascript');
    const second = await call('student-1', 'POST', `/sessions/${id}/gist`, {});
    assert.equal(second.body.created, false);
    assert.deepEqual(gh.gists.get(gid), { 'main.js': 'console.log(2)\n' }, 'the removed file is gone from the Gist');

    // Deleted on GitHub: the next push makes a new one.
    gh.gists.delete(gid);
    const third = await call('student-1', 'POST', `/sessions/${id}/gist`, {});
    assert.equal(third.body.created, true);
    assert.notEqual(third.body.gist.gistId, gid);
  });

  test('unlinking forgets the account and asks GitHub to drop the grant', async () => {
    fakeGithub();
    gh.calls.length = 0;
    assert.equal((await call('student-1', 'DELETE', '/github')).status, 204);
    assert.equal(world.githubStore.accounts.has('student-1'), false);
    const revoke = gh.calls.find((c) => c.method === 'DELETE');
    assert.ok(revoke);
    assert.equal(revoke.auth, `Basic ${Buffer.from('client-id:client-secret').toString('base64')}`);
    assert.deepEqual(revoke.body, { access_token: 'gho_fake_token_123' });
  });
});
