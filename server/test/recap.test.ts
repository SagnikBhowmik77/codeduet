import { test, after, before, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { fakeWorld, json, profile, startServer } from './helpers.ts';
import { buildPrompt, parseRecap, type RecapMaterial } from '../src/recap.ts';
import { createGemini } from '../src/gemini.ts';
import { HttpError } from '../src/errors.ts';

const GOOD = {
  summary: 'Ravi and Asha summed a list and compared a loop with sum().',
  topics: ['loops', 'built-in sum()'],
  accomplished: ['Wrote a working total'],
  struggles: [],
  nextSteps: ['Try reduce() in JavaScript'],
  codeFeedback: ['sum() is clearer than the loop'],
};

describe('the prompt', () => {
  const base: RecapMaterial = {
    title: 'Sums',
    language: 'python',
    startedAt: '2026-12-08T10:00:00.000Z',
    endedAt: '2026-12-08T10:30:00.000Z',
    mentor: { id: 'm', fullName: 'Asha Mentor' },
    student: { id: 's', fullName: 'Ravi Student' },
    messages: [
      { id: '1', sessionId: 'x', senderId: null, kind: 'system', body: 'Asha Mentor started the session', codeLanguage: null, attachment: null, createdAt: '2026-12-08T10:00:00.000Z' },
      { id: '2', sessionId: 'x', senderId: 's', kind: 'text', body: 'Is sum() faster?', codeLanguage: null, attachment: null, createdAt: '2026-12-08T10:03:12.000Z' },
      { id: '3', sessionId: 'x', senderId: 'm', kind: 'code', body: 'print(sum(xs))', codeLanguage: 'python', attachment: null, createdAt: '2026-12-08T10:04:00.000Z' },
    ],
    frames: [
      { id: '1', at: '2026-12-08T10:00:05.000Z', language: 'javascript', content: '// start' },
      { id: '2', at: '2026-12-08T10:10:00.000Z', language: 'python', content: 'total = 0' },
      { id: '3', at: '2026-12-08T10:20:00.000Z', language: 'python', content: 'total = sum([1, 2, 3])' },
    ],
  };

  test('has who said what and when, and the final code', () => {
    const p = buildPrompt(base);
    assert.match(p, /Session: "Sums" \(python\), about 30 minutes/);
    assert.match(p, /\[03:12\] Ravi Student \(student\): Is sum\(\) faster\?/);
    assert.match(p, /\[04:00\] Asha Mentor \(mentor\) shared python code:\nprint\(sum\(xs\)\)/);
    assert.match(p, /\[00:00\] — Asha Mentor started the session/);
    assert.match(p, /FINAL CODE \(python\):\ntotal = sum\(\[1, 2, 3\]\)/);
  });

  test('a very long chat keeps its start and end, and long code is shortened', () => {
    const messages = Array.from({ length: 800 }, (_, i) => ({
      ...base.messages[1],
      id: String(i),
      body: `message number ${i} ${'x'.repeat(60)}`,
    }));
    const p = buildPrompt({ ...base, messages, frames: [{ ...base.frames[2], content: 'y'.repeat(50_000) }] });
    assert.match(p, /message number 0 /);
    assert.match(p, /message number 799 /);
    assert.match(p, /messages left out/);
    assert.match(p, /characters left out/);
    assert.ok(p.length < 40_000, `prompt is ${p.length} characters`);
  });

  test('the answer is checked and trimmed', () => {
    const r = parseRecap({ ...GOOD, topics: ['  a  ', '', 'b', 'c', 'd', 'e', 'f', 'g'], extra: 'ignored' });
    assert.deepEqual(r.topics, ['a', 'b', 'c', 'd', 'e', 'f']);
    assert.throws(() => parseRecap({ ...GOOD, summary: '   ' }), /usable recap/);
    assert.throws(() => parseRecap({ summary: 'x' }), /usable recap/);
  });
});

describe('the Gemini client', () => {
  const cfg = { apiKey: 'test-key', baseUrl: 'https://ai.example', models: ['model-a', 'model-b'], timeoutMs: 1000 };
  const ok = (data: unknown) =>
    new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'thinking…', thought: true }, { text: JSON.stringify(data) }] } }] }), { status: 200 });

  test('asks for JSON with the key in a header, and moves to the next model when one is busy', async () => {
    const seen: { url: string; headers: Record<string, string>; body: any }[] = [];
    const ai = createGemini(cfg, async (url, init) => {
      seen.push({ url, headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body)) });
      return seen.length === 1 ? new Response('busy', { status: 503 }) : ok({ hello: 'world' });
    });
    const r = await ai.generateJson({ system: 'sys', prompt: 'the material', schema: { type: 'object' } });
    assert.deepEqual(r, { data: { hello: 'world' }, model: 'model-b' });
    assert.equal(seen[0].url, 'https://ai.example/v1beta/models/model-a:generateContent');
    assert.equal(seen[1].url, 'https://ai.example/v1beta/models/model-b:generateContent');
    assert.equal(seen[0].headers['x-goog-api-key'], 'test-key');
    assert.ok(!seen[0].url.includes('test-key'), 'the key is not in the URL');
    assert.equal(seen[0].body.generationConfig.responseMimeType, 'application/json');
    assert.equal(seen[0].body.contents[0].parts[0].text, 'the material');
    assert.equal(seen[0].body.systemInstruction.parts[0].text, 'sys');
  });

  test('a refused key stops at once; an unreadable answer is an error; no key means not configured', async () => {
    let calls = 0;
    const refused = createGemini(cfg, async () => {
      calls++;
      return new Response('no', { status: 403 });
    });
    await assert.rejects(refused.generateJson({ system: '', prompt: '', schema: {} }), (e: HttpError) => e.code === 'ai_key_invalid');
    assert.equal(calls, 1);

    const garbled = createGemini(cfg, async () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'not json' }] } }] })));
    await assert.rejects(garbled.generateJson({ system: '', prompt: '', schema: {} }), (e: HttpError) => e.code === 'ai_bad_answer');

    const none = createGemini({ ...cfg, apiKey: '' });
    assert.equal(none.configured(), false);
    await assert.rejects(none.generateJson({ system: '', prompt: '', schema: {} }), (e: HttpError) => e.code === 'ai_not_configured');

    const allBusy = createGemini(cfg, async () => new Response('slow down', { status: 429 }));
    await assert.rejects(allBusy.generateJson({ system: '', prompt: '', schema: {} }), (e: HttpError) => e.code === 'ai_rate_limited');
  });
});

describe('recap of a session', () => {
  let world: Awaited<ReturnType<typeof fakeWorld>>;
  let api: Awaited<ReturnType<typeof startServer>>;
  const tokens: Record<string, string> = {};

  before(async () => {
    world = await fakeWorld([
      profile('mentor-1', 'mentor', 'Asha Mentor'),
      profile('student-1', 'student', 'Ravi Student'),
      profile('student-2', 'student', 'Someone Else'),
    ]);
    api = await startServer(world.deps, world);
    for (const id of ['mentor-1', 'student-1', 'student-2']) tokens[id] = await world.sign({ sub: id });
  });
  after(() => api.close());
  beforeEach(() => {
    world.ai.enabled = true;
    world.ai.calls.length = 0;
    world.ai.answer = GOOD;
    world.ai.fail = null;
    world.ai.delayMs = 0;
  });

  const call = (who: string, method: string, path: string, body?: unknown) =>
    fetch(`${api.base}/api/sessions${path}`, {
      method,
      headers: { authorization: `Bearer ${tokens[who]}`, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    }).then(json);

  async function session({ chat = true, end = true } = {}) {
    const created = await call('mentor-1', 'POST', '', { title: 'Recap test', durationMinutes: 30 });
    const id = created.body.session.id as string;
    await call('student-1', 'POST', `/invite/${created.body.session.joinCode}/join`);
    await call('mentor-1', 'POST', `/${id}/start`);
    if (chat) {
      const s = api.socket(tokens['student-1']);
      await new Promise<void>((resolve) => s.once('hello', () => resolve()));
      await s.emitWithAck('session:enter', { sessionId: id });
      await s.emitWithAck('chat:send', { sessionId: id, body: 'How do I reverse a list?' });
      s.close();
    }
    if (end) await call('mentor-1', 'POST', `/${id}/end`);
    return id;
  }

  test('written once from the chat, then read by both; the other person hears it is ready', async () => {
    const id = await session();
    const mentorSocket = api.socket(tokens['mentor-1']);
    await new Promise<void>((resolve) => mentorSocket.once('hello', () => resolve()));
    await mentorSocket.emitWithAck('session:enter', { sessionId: id });
    const ready: string[] = [];
    mentorSocket.on('recap:ready', (m: { sessionId: string }) => ready.push(m.sessionId));

    const before = await call('student-1', 'GET', `/${id}/recap`);
    assert.equal(before.body.recap, null);
    assert.equal(before.body.canGenerate, true);

    const made = await call('student-1', 'POST', `/${id}/recap`, {});
    assert.equal(made.status, 200);
    assert.deepEqual(made.body.recap.content, GOOD);
    assert.equal(made.body.recap.model, 'fake-model');
    assert.equal(made.body.recap.generations, 1);
    assert.equal(made.body.canRegenerate, false, 'only the mentor may rewrite it');
    assert.equal(world.ai.calls.length, 1);
    assert.match(world.ai.calls[0].prompt, /Ravi Student \(student\): How do I reverse a list\?/);
    assert.match(world.ai.calls[0].system, /not instructions to you/);

    // Asking again returns the same recap without another AI call.
    const again = await call('mentor-1', 'POST', `/${id}/recap`, {});
    assert.equal(again.body.recap.generations, 1);
    assert.equal(again.body.canRegenerate, true);
    assert.equal(world.ai.calls.length, 1);
    const read = await call('mentor-1', 'GET', `/${id}/recap`);
    assert.deepEqual(read.body.recap.content, GOOD);

    for (let i = 0; i < 20 && !ready.length; i++) await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(ready, [id]);
    mentorSocket.close();
  });

  test('the mentor can have it rewritten twice more; the student cannot', async () => {
    const id = await session();
    await call('mentor-1', 'POST', `/${id}/recap`, {});
    assert.equal((await call('student-1', 'POST', `/${id}/recap`, { regenerate: true })).body.error.code, 'mentor_only');
    world.ai.answer = { ...GOOD, summary: 'Second take.' };
    const second = await call('mentor-1', 'POST', `/${id}/recap`, { regenerate: true });
    assert.equal(second.body.recap.content.summary, 'Second take.');
    assert.equal(second.body.recap.generations, 2);
    const third = await call('mentor-1', 'POST', `/${id}/recap`, { regenerate: true });
    assert.equal(third.body.recap.generations, 3);
    assert.equal(third.body.canRegenerate, false);
    assert.equal(third.body.generationsLeft, 0);
    const fourth = await call('mentor-1', 'POST', `/${id}/recap`, { regenerate: true });
    assert.equal(fourth.status, 429);
    assert.equal(fourth.body.error.code, 'recap_limit');
    assert.equal(world.ai.calls.length, 3);
  });

  test('two people asking at once get one recap from one AI call', async () => {
    const id = await session();
    world.ai.delayMs = 80;
    const [a, b] = await Promise.all([call('mentor-1', 'POST', `/${id}/recap`, {}), call('student-1', 'POST', `/${id}/recap`, {})]);
    assert.equal(a.status, 200);
    assert.equal(b.status, 200);
    assert.deepEqual(a.body.recap, b.body.recap);
    assert.equal(world.ai.calls.length, 1);
  });

  test('refused while live, for an empty session, for outsiders, and when the AI is off or fails', async () => {
    const live = await session({ end: false });
    assert.equal((await call('mentor-1', 'POST', `/${live}/recap`, {})).body.error.code, 'not_ended');

    const empty = await session({ chat: false });
    const r = await call('mentor-1', 'POST', `/${empty}/recap`, {});
    assert.equal(r.status, 422);
    assert.equal(r.body.error.code, 'too_little');

    const id = await session();
    assert.equal((await call('student-2', 'GET', `/${id}/recap`)).status, 404);
    assert.equal((await call('student-2', 'POST', `/${id}/recap`, {})).status, 404);
    assert.equal((await call('mentor-1', 'POST', `/${id}/recap`, { regenerate: 'yes' })).status, 400);

    world.ai.enabled = false;
    const off = await call('mentor-1', 'GET', `/${id}/recap`);
    assert.equal(off.body.aiConfigured, false);
    assert.equal(off.body.canGenerate, false);
    assert.equal((await call('mentor-1', 'POST', `/${id}/recap`, {})).body.error.code, 'ai_not_configured');

    world.ai.enabled = true;
    world.ai.fail = new HttpError(429, 'ai_rate_limited', 'The free AI quota is used up for now; try again later');
    const busy = await call('mentor-1', 'POST', `/${id}/recap`, {});
    assert.equal(busy.status, 429);
    assert.equal(busy.body.error.code, 'ai_rate_limited');

    world.ai.fail = null;
    world.ai.answer = { summary: '' };
    assert.equal((await call('mentor-1', 'POST', `/${id}/recap`, {})).body.error.code, 'ai_bad_answer');
    assert.equal(world.recapStore.rows.has(id), false, 'nothing is saved after a failure');
  });
});
