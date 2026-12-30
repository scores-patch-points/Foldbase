// sealed-view.test.mjs: what the encrypted view paints with is what is stored, and says nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { storedBytes, sliceFor, appWords, dataWords } from '../sealed-view.mjs';
import { memoryBackend, openBrowserStore } from '../vendor/pharos/browser-store.mjs';

test('the bytes painted are the stored ones, read without a key', async () => {
  const log = memoryBackend(), s = await openBrowserStore({ name: 'a', backend: log, passphrase: 'correct horse', iterations: 1000 });
  s.append('writer-one', new TextEncoder().encode('otters counted at the weir '.repeat(50))); await s.flush(); s.close();
  const { iv, ct } = log.chunksSync(log.streamsSync()[0])[0].record, pool = await storedBytes([log]), got = Buffer.from(pool, 'base64');
  assert.deepEqual(got.subarray(0, 12), Buffer.from(iv)); assert.deepEqual(got.subarray(12), Buffer.from(ct).subarray(0, got.length - 12));
  assert.ok(got.length > 1000 && !got.includes('otters') && !pool.includes('='));
});
test('no more is read than asked for, and an empty store gives nothing', async () => {
  const b = memoryBackend(); await b.putChunk('s', 1, { iv: new Uint8Array(12), ct: new Uint8Array(900) });
  assert.equal(Buffer.from(await storedBytes([b], 300), 'base64').length, 300); assert.equal(await storedBytes([memoryBackend()]), '');
});
test('the same text is always the same bytes, at any length', () => {
  const pool = 'ABCDEFGHIJ'; assert.equal(sliceFor(pool, 'x', 0, 25), sliceFor(pool, 'x', 0, 25)); assert.equal(sliceFor(pool, 'x', 0, 25).length, 25); assert.equal(sliceFor(pool, 'x', 3, 4), sliceFor(pool, 'x', 0, 7).slice(3));
});
test('the app\'s words are the texts written whole in its files; the data\'s are what the entries say', () => {
  const app = appWords(["h+='<b>Nothing here yet.</b>'+ic('x')+'<i>Don\\'t ask</i> Rename\\u2026'"]);
  for (const t of ['Nothing here yet.', "Don't ask", 'Rename\u2026']) assert.ok(app.has(t), t);
  assert.ok(!app.has('Nothing') && !app.has('Otter count'));
  assert.deepEqual([...dataWords([{ title: 'Otter  count', kind: 'note', tags: ['River Mill'] }])], ['Otter count', 'River Mill']);
});
