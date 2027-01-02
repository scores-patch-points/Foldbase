// A video kept on this device is locked (media-lock.mjs): a piece at a time, under a key of its own.  The browser's own database is driven in app/e2e/file-homes.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lockUp, openLocked, isLocked, idsOf, pieceAt, PART } from '../media-lock.mjs';
import { mediaKept } from '../vault-page.mjs';
import { newKey, destroyedKey } from '../keys/seg-figure/sealed.mjs';
import { readable } from '../file-homes.mjs';

const rnd = (n) => { const b = new Uint8Array(n); for (let i = 0; i < n; i += 65536) crypto.getRandomValues(b.subarray(i, Math.min(n, i + 65536))); return b; };
const made = async (bytes, id = 'v', name = 'Wedding.mp4') => { const key = newKey(), at = new Map(), head = await lockUp(id, new File([bytes], name, { type: 'video/mp4' }), key, async (i, b) => { at.set(i, b); }); return { key, at, head, open: (k = key, x = id) => openLocked(x, head, k, async (i) => at.get(i)) }; };

test('it reads back as the file it was, whole and in any part, at every length around a piece', async () => {
  for (const n of [0, 1, PART - 1, PART, PART + 1, 2 * PART + 77]) {
    const b = rnd(n), v = await made(b), f = await v.open(); assert.ok(isLocked(v.head)); assert.equal(f.size, n); assert.equal(f.type, 'video/mp4'); assert.equal(f.name, 'Wedding.mp4'); assert.equal(v.at.size, Math.ceil(n / PART));
    assert.deepEqual(Buffer.from(await f.arrayBuffer()), Buffer.from(b)); assert.deepEqual(Buffer.from(await (await f.whole()).arrayBuffer()), Buffer.from(b));
    for (const [s, e] of [[0, 1], [PART - 3, PART + 3], [5, undefined], [-4, undefined], [n + 5, n + 9], [9, 2]]) { const want = b.slice(s, e), got = f.slice(s, e); assert.deepEqual(Buffer.from(await got.arrayBuffer()), Buffer.from(want), `${n}: ${s} to ${e}`); assert.equal(got.size, want.length); }
  }
});
test('nothing of it, its name or its kind can be read in what is kept', async () => {
  const b = new TextEncoder().encode('moving pictures '.repeat(9000)), v = await made(b); for (const x of [...v.at.values(), v.head.box]) { assert.equal(readable(b, x).found, 0); const t = Buffer.from(x).toString('latin1'); assert.ok(!t.includes('Wedding') && !t.includes('video/')); }
});
test('without its key, with another, or once the key is destroyed it does not open; a changed, missing or swapped piece is said, never played', async () => {
  const v = await made(rnd(2 * PART + 9)), no = (e) => e.code === 'NO_KEY';
  for (const k of [null, newKey(), destroyedKey]) await assert.rejects(v.open(k), no); await assert.rejects(v.open(v.key, 'another'), no);
  const f = async () => (await v.open()).arrayBuffer(), [a, b] = [v.at.get(0), v.at.get(1)], missing = /A part of that video is missing/;
  v.at.set(0, b); v.at.set(1, a); await assert.rejects(f(), missing); v.at.set(0, a); v.at.delete(1); await assert.rejects(f(), missing); const c = b.slice(); c[500] ^= 1; v.at.set(1, c); await assert.rejects(f(), missing); v.at.set(1, b); await f();
});
test('only the pieces asked for are opened', async () => {
  const v = await made(rnd(5 * PART)), got = [], f = await openLocked('v', v.head, v.key, async (i) => { got.push(i); return v.at.get(i); }); await f.slice(3 * PART + 1, 3 * PART + 9).arrayBuffer(); await f.slice(3 * PART + 9, 3 * PART + 20).arrayBuffer(); assert.deepEqual(got, [3]);
});
test('brought into the computer\'s locked store it stays locked, and opens there; the names of pieces are never taken for videos', async () => {
  const held = new Map(), ask = async (op, name, body) => (op === 'list' ? { ok: true, names: [...held.keys()].filter((n) => n.startsWith(name)) } : op === 'get' ? { ok: true, there: held.has(name), body: held.get(name) } : op === 'put' ? (held.set(name, body), { ok: true }) : (held.delete(name), { ok: true }));
  const b = rnd(PART + 50), v = await made(b), store = mediaKept(ask, ''); await store.bring('v', v.head, async (i) => v.at.get(i)); const x = await store.fileFor('v'); assert.ok(isLocked(x.head));
  assert.deepEqual(Buffer.from(await (await openLocked('v', x.head, v.key, x.piece)).arrayBuffer()), Buffer.from(b)); for (const y of held.values()) assert.equal(readable(b, y).found, 0); await store.forget('v'); assert.equal(held.size, 0);
  assert.deepEqual(idsOf(['v', pieceAt('v', 0), pieceAt('v', 12), 'pod-3']), ['v', 'pod-3']);
});
