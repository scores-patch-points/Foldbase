// agent-seal.test.mjs: the workspace sealed at rest — ciphertext in, text out, and refusals where guessing would be.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sealed, sealBytes, openBytes } from '../keys/ins-figure/agent-seal.mjs';

/** a workspace in a Map, holding exactly what was written */
function memory() {
  const m = new Map();
  return {
    m,
    async list(at) { const d = String(at || ''); const out = []; for (const k of m.keys()) if ((d === '' || k.startsWith(d + '/')) && !k.slice(d ? d.length + 1 : 0).includes('/')) out.push({ name: k.slice(d ? d.length + 1 : 0), dir: false, size: 0 }); return out; },
    async read(p) { if (!m.has(p)) throw new Error('no such file: ' + p); return m.get(p); },
    async write(p, text) { m.set(p, String(text)); },
    async remove(p) { m.delete(p); },
  };
}
const K = (n) => Uint8Array.from({ length: 32 }, (_, i) => (n + i) & 255);
const b64 = (b) => Buffer.from(b).toString('base64');

test('what is written is sealed: the stored bytes hold no plaintext, and read back exact', async () => {
  const fs = memory(), s = sealed(fs, K(1));
  await s.write('a.txt', 'the plans for the treehouse');
  const stored = fs.m.get('a.txt');
  assert.ok(!stored.includes('treehouse'), 'no plaintext where it rests');
  assert.equal(await s.read('a.txt'), 'the plans for the treehouse');
  const again = await (async () => { await s.write('a.txt', 'the plans for the treehouse'); return fs.m.get('a.txt'); })();
  assert.notEqual(stored, again, 'a fresh IV each write: the same text never looks the same');
});

test('a wrong key, or changed bytes, fail closed instead of returning something', async () => {
  const fs = memory(), s = sealed(fs, K(1));
  await s.write('a.txt', 'x');
  await assert.rejects(() => sealed(fs, K(2)).read('a.txt'), /does not open/);
  const raw = Buffer.from(fs.m.get('a.txt'), 'base64'); raw[raw.length - 1] ^= 1;
  fs.m.set('a.txt', b64(raw));
  await assert.rejects(() => s.read('a.txt'), /does not open/);
});

test('a file that was never sealed is refused, not read', async () => {
  const fs = memory(); fs.m.set('old.txt', 'plaintext left by an older copy');
  await assert.rejects(() => sealed(fs, K(1)).read('old.txt'), /not sealed/);
});

test('listing and removal pass through; names stay visible by design', async () => {
  const fs = memory(), s = sealed(fs, K(1));
  await s.write('src/a.txt', '1');
  const items = await s.list('src');
  assert.deepEqual(items.map((e) => e.name), ['a.txt']);
  await s.remove('src/a.txt');
  assert.deepEqual(await s.list('src'), []);
});

test('the byte format opens directly, and rejects its own first byte when wrong', async () => {
  const bytes = await sealBytes('hi', K(3));
  assert.equal(bytes[0], 1);
  assert.equal(Buffer.from(await openBytes(bytes, K(3))).toString(), 'hi');
  const bad = bytes.slice(); bad[0] = 2;
  await assert.rejects(() => openBytes(bad, K(3)), /not sealed/);
});

test('sealing needs a real 256-bit key', () => {
  assert.throws(() => sealed(memory(), new Uint8Array(16)), /256-bit/);
  assert.throws(() => sealed(memory(), 'not a key'), /256-bit/);
});
