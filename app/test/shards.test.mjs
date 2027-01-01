// shards.mjs: any k of n give the piece back; fewer give nothing, also with the space's key.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { split, join, readShard } from '../shards.mjs';
const rand = (n) => { const u = new Uint8Array(n); for (let i = 0; i < n; i += 65536) crypto.getRandomValues(u.subarray(i, i + 65536)); return u; }, S = 'a'.repeat(64);
const ways = (n, k, from = 0, had = []) => (had.length === k ? [had] : Array.from({ length: n - from }, (_, i) => ways(n, k, from + i + 1, [...had, from + i])).flat());
const has = (big, small) => Buffer.from(big).includes(Buffer.from(small));

test('1. every way of choosing enough gives the piece back, for each setting and odd lengths', async () => {
  for (const [k, n, size] of [[2, 3, 1], [2, 3, 1000], [3, 5, 1001], [4, 12, 777]]) { const p = rand(size), all = await split(S, p, k, n); for (const w of ways(n, k)) assert.deepEqual(await join(w.map((i) => all[i].bytes)), p, `${w} of ${k}/${n}`); }
});
test('2. one too few give nothing', async () => { const all = await split(S, rand(500), 4, 12); for (const w of ways(12, 3)) assert.equal(await join(w.map((i) => all[i].bytes)), null); });
test('3. with the key and k-1 shards: no part of the piece is there, and the key of a part that is there cannot be made', async () => {
  // the piece as a place gets it is locked with the space's key; here it is open text, the worst case, so that any part that could be read would be seen
  const p = new TextEncoder().encode('the quick brown fox jumps over the lazy dog. '.repeat(200)), all = await split(S, p, 4, 12);
  for (const { bytes } of all) for (let i = 0; i + 12 <= 90; i++) assert.ok(!has(bytes, p.subarray(i, i + 12)));
  // what somebody with the space's key can make without the whole piece: a K from a wrong or cut piece. None opens what is there
  const { hmac } = await import('../vendor/noble-secp256k1/hashes/hmac.js'), { sha256 } = await import('../vendor/noble-secp256k1/hashes/sha2.js'), first = readShard(all[0].bytes).body;
  for (const guess of [new Uint8Array(0), p.subarray(0, 100), first]) { const K = hmac(sha256, new TextEncoder().encode(`foldbase-shards/1|${S}`), guess), k = await crypto.subtle.importKey('raw', K, 'AES-CTR', false, ['decrypt']), iv = new Uint8Array(16); iv[15] = 2; const o = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-CTR', counter: iv, length: 32 }, k, first)); assert.ok(!has(o, p.subarray(0, 12))); }
});
test('4. every device makes the same shards, so one that was lost is made again; another key makes others', async () => { const p = rand(4000), a = await split(S, p, 4, 12), [b] = await split(S, p, 4, 12, [9]); assert.deepEqual(b, a[9]); assert.notDeepEqual((await split('b'.repeat(64), p, 4, 12))[9], a[9]); assert.deepEqual(await join([a[0], a[5], b, a[11]].map((x) => x.bytes)), p); });
test('5. false ones, cut ones and those of another piece do no harm while enough are true, and never give a wrong piece', async () => {
  const p = rand(3000), a = (await split(S, p, 4, 12)).map((x) => x.bytes), other = (await split(S, rand(3000), 4, 12)).map((x) => x.bytes), bad = (i) => { const b = a[i].slice(); b[100] ^= 1; return b; }, lies = a[1].slice(); lies[3] = 7;
  assert.deepEqual(await join([bad(0), other[1], a[2].subarray(0, 50), new Uint8Array(0), lies, a[3], a[4], a[8], a[10]]), p); assert.equal(await join([bad(0), bad(1), a[2], a[3]]), null); assert.equal(await join([a[2], a[2], a[2], a[2]]), null);
});
test('6. a full piece of 1 MB takes little time, and settings that protect nothing are refused', async () => { const p = rand(1024 * 1024 - 72), t = Date.now(), a = await split(S, p, 4, 12); assert.deepEqual(await join([7, 9, 10, 11].map((i) => a[i].bytes)), p); assert.ok(Date.now() - t < 5000); for (const [k, n] of [[1, 3], [3, 3], [4, 40]]) await assert.rejects(split(S, p, k, n)); });
