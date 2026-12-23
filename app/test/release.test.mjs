// Signed releases (app/release.mjs, app/versions.mjs): enough approvals for exactly these files, or nothing moves.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign, createHash } from 'node:crypto';
import { TRUST, enforced, check, approvals, message } from '../release.mjs';
import { use, autoUpdate } from '../versions.mjs';

const signer = (name) => { const { privateKey, publicKey } = generateKeyPairSync('ed25519'); return { name, key: Buffer.from(publicKey.export({ format: 'jwk' }).x, 'base64url').toString('base64'), sign: (r) => sign(null, message(r), privateKey).toString('base64') }; };
const [ada, ben, eve] = ['Ada', 'Ben', 'Eve'].map(signer), trust = { threshold: 2, signers: [ada, ben] };
const sha = 'a'.repeat(40), body = '<p>app</p>';
const h = (s) => createHash('sha256').update(s).digest('hex');
const release = (by, over = {}) => { const r = { commit: sha, at: '2027-01-01T00:00:00Z', notes: 'n', files: { 'app/index.html': h(body) }, ...over }; r.signatures = by.map((s) => s.sign(r)); return r; };

test('staged: no signers are named, so nothing is enforced', () => { assert.equal(TRUST.signers.length, 0); assert.equal(enforced(), false); });

test('two named signers approve; one, a stranger, a repeat or an altered release does not', async () => {
  assert.deepEqual(await check(release([ada, ben]), sha, trust), ['Ada', 'Ben']);
  for (const bad of [release([ada]), release([ada, ada]), release([ada, eve])]) await assert.rejects(check(bad, sha, trust), /1 of the 2/);
  await assert.rejects(check({ ...release([ada, ben]), notes: 'other' }, sha, trust), /0 of the 2/);
  await assert.rejects(check(release([ada, ben]), 'b'.repeat(40), trust), /nobody has approved/);
  assert.equal((await approvals(release([ada]), { threshold: 2, signers: [ada, { name: 'Ada again', key: ada.key }] })).length, 1);
  await assert.rejects(check(release([ada]), sha, { threshold: 2, signers: [ada] }), /1 of the 2/, 'too few signers named fails closed');
});

const world = ({ served = body, rel = release([ada, ben]), running = sha } = {}) => {
  const store = new Map(), json = (v) => new Response(JSON.stringify(v));
  globalThis.caches = { open: async (n) => { const m = store.get(n) || store.set(n, new Map()).get(n); return { put: async (k, v) => { m.set(k, v); }, match: async (k) => m.get(k)?.clone() }; }, delete: async (n) => store.delete(n), keys: async () => [...store.keys()] };
  globalThis.fetch = async (u) => { u = String(u); if (u === './version.json') return json({ sha: running, at: 'x' }); if (u.includes('/releases/')) return rel ? json(rel) : new Response('', { status: 404 }); if (u.includes('/git/trees/')) return json({ tree: [{ type: 'blob', path: 'app/index.html', sha: createHash('sha1').update(`blob ${served.length}\0${served}`).digest('hex') }] }); return new Response(served); };
  return { pinned: async () => (await (await globalThis.caches.open('eodb-pin')).match('/__pin'))?.json() };
};

test('an approved version is taken; other files, or no approval, change nothing', async () => {
  let w = world(); await use({ sha }, () => {}, { trust }); assert.equal((await w.pinned()).sha, sha);
  w = world({ served: '<p>swapped</p>' }); await assert.rejects(use({ sha }, () => {}, { trust }), /not what was approved/); assert.equal(await w.pinned(), undefined);
  w = world({ rel: null }); await assert.rejects(use({ sha }, () => {}, { trust }), /nobody has approved/); assert.equal(await w.pinned(), undefined);
});

test('once on, the app holds what it runs and only offers what comes next', async (t) => {
  globalThis.addEventListener = () => {};
  const every = globalThis.setInterval; globalThis.setInterval = () => 0; t.after(() => { globalThis.setInterval = every; });
  const offered = [], next = 'c'.repeat(40);
  const w = world();
  const tick = autoUpdate({ trust, offer: (r) => offered.push(r.commit), every: 1e9, quiet: () => true, locked: () => false });
  await new Promise((r) => setTimeout(r, 100));
  assert.equal((await w.pinned()).kept, true);
  const was = globalThis.fetch;
  let at = '2026-06-01T00:00:00Z';
  globalThis.fetch = async (u) => (String(u) === './version.json' ? new Response(JSON.stringify({ sha: next })) : String(u).includes('/releases/') ? new Response(JSON.stringify(release([ada, ben], { commit: next, at }))) : was(u));
  await tick();
  assert.deepEqual(offered, [], 'an approved release older than the held one is not offered');
  at = '2027-02-01T00:00:00Z';
  await tick();
  assert.deepEqual(offered, [next]);
  assert.equal((await w.pinned()).sha, sha, 'offered, not applied');
});

test('with nothing approved held, an unapproved version is left; a GitHub that does not answer is not a verdict', async (t) => {
  globalThis.addEventListener = () => {};
  const every = globalThis.setInterval; globalThis.setInterval = () => 0; t.after(() => { globalThis.setInterval = every; });
  const run = async () => { const blocked = []; autoUpdate({ trust, offer: () => {}, block: (e) => blocked.push(e.message) }); await new Promise((r) => setTimeout(r, 100)); return blocked; };
  for (const bad of [{ rel: null }, { rel: release([ada]) }, { served: '<p>swapped</p>' }]) { const w = world(bad); assert.equal((await run()).length, 1, JSON.stringify(Object.keys(bad))); assert.equal(await w.pinned(), undefined); }
  world(); const was = globalThis.fetch;
  globalThis.fetch = async (u) => (String(u).includes('/releases/') ? new Response('', { status: 429 }) : was(u));
  assert.deepEqual(await run(), []);
});
