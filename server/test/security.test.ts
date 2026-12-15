import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { createSecurity, hashCode, memoryBackupCodeStore, normalizeCode } from '../src/security.ts';
import type { CurrentUser } from '../src/middleware.ts';

// Redesign phase 5: backup codes for two-step sign-in, and the Security page status.

const user = (aal: 'aal1' | 'aal2' = 'aal2'): CurrentUser => ({ id: 'u1', email: 'u1@example.com', aal, profile: { id: 'u1', role: 'student', fullName: 'U One' } as CurrentUser['profile'] });

function setup() {
  const codes = memoryBackupCodeStore();
  const resets: string[] = [];
  const notes: string[] = [];
  let n = 0;
  let clock = 1_000_000;
  const security = createSecurity({
    codes,
    mfa: { reset: async (id) => (resets.push(id), 1) },
    notify: async (_id, x) => notes.push(x.title),
    newCode: () => `abcde-${String(n++).padStart(5, '0')}`,
    now: () => clock,
  });
  return { security, codes, resets, notes, tick: (ms: number) => (clock += ms) };
}

test('codes are made only after the code step, ten of them, and only hashes are kept', async () => {
  const { security, codes } = setup();
  await assert.rejects(security.newCodes(user('aal1')), /authenticator/);
  const { codes: list } = await security.newCodes(user());
  assert.equal(list.length, 10);
  assert.equal(await codes.remaining('u1'), 10);
  assert.equal(hashCode('u1', list[0]!).length, 64);
  assert.notEqual(hashCode('u1', list[0]!), hashCode('u2', list[0]!));
  assert.equal(normalizeCode(' ABCDE-00001 '), 'abcde00001');
});

test('a backup code turns two-step sign-in off once, and tells the person', async () => {
  const { security, resets, notes, codes } = setup();
  const { codes: list } = await security.newCodes(user());
  assert.deepEqual(await security.recover('u1', list[3]!.toUpperCase().replace('-', ' ')), { ok: true });
  assert.deepEqual(resets, ['u1']);
  assert.deepEqual(notes, ['Two-step sign-in was turned off']);
  // All the codes go with it; the same code does not work twice.
  assert.equal(await codes.remaining('u1'), 0);
  await assert.rejects(security.recover('u1', list[3]), /did not work/);
});

test('wrong codes are refused, and there are few tries an hour', async () => {
  const { security, tick } = setup();
  await security.newCodes(user());
  await assert.rejects(security.recover('u1', 'short'), /did not work/);
  for (let i = 0; i < 9; i += 1) await assert.rejects(security.recover('u1', 'zzzzz-zzzzz'), /did not work/);
  await assert.rejects(security.recover('u1', 'abcde-00000'), /Too many tries/);
  tick(3_600_001);
  assert.deepEqual(await security.recover('u1', 'abcde-00000'), { ok: true });
});

test('new codes replace the old; status answers null for what it cannot know', async () => {
  const { security } = setup();
  const first = (await security.newCodes(user())).codes;
  await security.newCodes(user());
  await assert.rejects(security.recover('u1', first[0]), /did not work/);
  assert.deepEqual(await security.status(user()), { backupCodesLeft: 10, signIns: null });
  const broken = createSecurity({ codes: { replace: async () => Promise.reject(new Error('no table')), remaining: async () => Promise.reject(new Error('no table')), use: async () => false, clear: async () => {} }, mfa: null });
  assert.deepEqual(await broken.status(user()), { backupCodesLeft: null, signIns: null });
  await assert.rejects(broken.newCodes(user()), /not set up/);
});

test('codes are cleared only once two-step sign-in is really off', async () => {
  const codes = memoryBackupCodeStore();
  let on = true;
  const security = createSecurity({ codes, mfa: null, hasMfa: async () => on });
  await codes.replace('u1', ['a'.repeat(64)]);
  await assert.rejects(security.clearCodes(user()), /still on/);
  on = false;
  await security.clearCodes(user());
  assert.equal(await codes.remaining('u1'), 0);
});
