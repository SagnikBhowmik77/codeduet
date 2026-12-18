import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readTarGz, TarTooLarge } from '../src/tarball.ts';
import { makeTarGz } from './helpers.ts';

describe('reading a repo download (.tar.gz)', () => {
  test('files come back with their paths and bytes; folders and headers are left out', async () => {
    const long = `${'deep/'.repeat(25)}x.py`;
    const bin = randomBytes(700);
    const entries = await readTarGz(makeTarGz('algo-HEAD', { 'README.md': '# Algo\n', 'src/sort.py': 'def sort(xs):\n    return sorted(xs)\n', [long]: 'print(1)\n', 'logo.png': bin }), 1_000_000);
    assert.deepEqual(entries.map((e) => e.path), ['algo-HEAD/README.md', 'algo-HEAD/src/sort.py', `algo-HEAD/${long}`, 'algo-HEAD/logo.png'], 'the long name comes from the pax record');
    assert.equal(entries[1].data.toString(), 'def sort(xs):\n    return sorted(xs)\n');
    assert.ok(entries[3].data.equals(bin), 'a file over one block keeps every byte');
  });

  test('an archive that unpacks to more than the limit is refused', async () => {
    const gz = makeTarGz('big-HEAD', { 'a.txt': 'a'.repeat(200_000) });
    assert.ok(gz.length < 5_000, 'small to download');
    await assert.rejects(readTarGz(gz, 100_000), TarTooLarge);
  });

  test('something that is not gzip is an error', async () => {
    await assert.rejects(readTarGz(Buffer.from('<html>not a tarball</html>'), 100_000));
  });
});
