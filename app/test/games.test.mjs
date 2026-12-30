// Games: only the exact files are kept or run, they come once, and the page a game gets reaches nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { GAMES, load, kept, remove, page } from '../games.mjs';
const sha = (b) => createHash('sha256').update(b).digest('hex'), A = Buffer.from('loader'), B = Buffer.from('level one');
const g = { id: 'x', name: 'X', start: 'b', loader: 'a', files: [{ name: 'a', at: 'https://h.example/a', size: A.length, sha256: sha(A) }, { name: 'b', at: 'https://h.example/b', size: B.length, sha256: sha(B) }] };
const shelf = () => { const m = new Map(), c = { match: async (k) => m.get(k)?.clone(), put: async (k, r) => { m.set(k, r); }, delete: async (k) => m.delete(k) }; return { m, open: async () => c }; };
const from = (files, asked = []) => async (u, o) => { asked.push([u, o]); const b = files[u.split('/').pop()]; return b ? new Response(b) : new Response('', { status: 404 }); };

test('fetched once, then from this computer; removed when asked', async () => {
  const store = shelf(), asked = [], parts = [], fetcher = from({ a: A, b: B }, asked); assert.equal(await kept(g, { store }), false);
  const got = await load(g, { store, fetcher, progress: (p) => parts.push(p) }); assert.equal(Buffer.from(got.b).toString(), 'level one'); assert.equal(parts.at(-1), 1); assert.equal(await kept(g, { store }), true);
  assert.ok(asked.every(([, o]) => o.credentials === 'omit' && o.referrerPolicy === 'no-referrer'));
  await load(g, { store, fetcher }); assert.equal(asked.length, 2, 'nothing asked again'); await remove(g, { store }); assert.equal(store.m.size, 0);
});
test('changed, longer, shorter or missing files are neither kept nor given', async () => {
  for (const b of [Buffer.from('level two'), Buffer.from('level one and more'), Buffer.from('level'), null]) { const store = shelf(); await assert.rejects(load(g, { store, fetcher: from({ a: A, b }) })); assert.equal(await kept(g, { store }), false); }
  const store = shelf(), asked = []; await load(g, { store, fetcher: from({ a: A, b: B }) }); const k = [...store.m.keys()][1]; store.m.set(k, new Response('level 0ne')); const got = await load(g, { store, fetcher: from({ a: A, b: B }, asked) });
  assert.equal(Buffer.from(got.b).toString(), 'level one'); assert.equal(asked.length, 1, 'a damaged copy is fetched again');
});
test('the page a game gets reaches nothing, and every file is pinned to one version', () => {
  for (const x of GAMES) {
    const p = page(x), rules = /Content-Security-Policy" content="([^"]+)"/.exec(p)[1]; assert.match(rules, /default-src 'none'/); assert.match(rules, /connect-src blob:;/); assert.doesNotMatch(rules, /https?:|\*|frame-src|'self'/); assert.match(p, /RTCPeerConnection/);
    for (const f of x.files) { assert.match(f.sha256, /^[0-9a-f]{64}$/); assert.match(f.at, /\/[0-9a-f]{40}\//); } assert.ok(x.licence && !/GPL/.test(x.licence));
  }
});
