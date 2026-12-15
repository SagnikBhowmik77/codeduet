import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createPresence } from '../src/presence.ts';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

function tracker(graceMs = 40) {
  const clock = { now: 1_000 };
  const said: string[] = [];
  const p = createPresence({
    graceMs,
    now: () => clock.now,
    onLeft: (s, u) => said.push(`${s}:${u} left`),
    onBack: (s, u) => said.push(`${s}:${u} back`),
  });
  return { p, clock, said };
}

describe('presence', () => {
  test('someone gone past the grace period is announced once, then "back" when they return', async () => {
    const { p, said } = tracker();
    p.update('s1', ['a', 'b']);
    p.update('s1', ['a']);
    assert.deepEqual(said, []);
    await wait(80);
    assert.deepEqual(said, ['s1:b left']);
    p.update('s1', ['a']);
    await wait(60);
    assert.deepEqual(said, ['s1:b left']);
    p.update('s1', ['a', 'b']);
    assert.deepEqual(said, ['s1:b left', 's1:b back']);
    p.close();
  });

  test('a refresh within the grace period says nothing', async () => {
    const { p, said } = tracker();
    p.update('s1', ['a', 'b']);
    p.update('s1', ['a']);
    p.update('s1', ['a', 'b']);
    await wait(80);
    assert.deepEqual(said, []);
    p.close();
  });

  test('tracks how long a room has been empty', () => {
    const { p, clock } = tracker();
    // Never seen: empty since the tracker started.
    assert.equal(p.emptySince('s1'), 1_000);
    clock.now = 5_000;
    p.update('s1', ['a']);
    assert.equal(p.emptySince('s1'), null);
    clock.now = 9_000;
    p.update('s1', []);
    assert.equal(p.emptySince('s1'), 9_000);
    clock.now = 12_000;
    p.update('s1', ['b']);
    assert.equal(p.emptySince('s1'), null);
    p.close();
  });

  test('a forgotten session stops announcing', async () => {
    const { p, said } = tracker();
    p.update('s1', ['a', 'b']);
    p.update('s1', []);
    p.forget('s1');
    await wait(80);
    assert.deepEqual(said, []);
    p.close();
  });
});
