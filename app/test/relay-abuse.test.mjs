// Two things a stranger could do to a relay for nothing: take every pairing drop, so that nobody could add a device, and claim a box first after a restart, so as to erase what its owner puts back.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startRelay } from '../relay.mjs';
import { openSpace, parseJoin } from '../engine.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as BX from '../keys/def-ground/box.mjs';
import * as I from '../vendor/pharos/identity-pure.mjs';
import * as W from '../relay-work.mjs';
import * as Pairs from '../relay-pairs.mjs';
import { offerCode, takeCode } from '../keys/ins-figure/link.mjs';

const cells = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const opened = [], relays = [], dirs = [];
after(async () => { for (const s of opened) { try { s.close(); } catch { /* closed */ } } for (const r of relays) await r.close().catch(() => {}); for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
const relay = async (o) => { const r = await startRelay({ port: 0, ...o }); relays.push(r); return r; };
const open = async (x = {}) => { const s = await openSpace({ name: 'x', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, syncMs: 3_600_000, ...x }); opened.push(s); return s; };
const sync = async (...s) => { for (let i = 0; i < 4; i++) for (const x of s) { await x.settle(); await x.syncOnce(); } };
const say = async (s, id) => { s.append('row+', { tb: 't1', id }); await s.settle(); };
const sees = (s, id) => s.view().some((e) => e.op === 'row+' && e.body.id === id);
const id = (i) => i.toString(16).padStart(32, '0');

for (const [who, headers] of [['with no address to tell it by', () => ({})], ['from one address', () => ({ 'x-forwarded-for': '203.0.113.9' })], ['from many addresses', (i) => ({ 'x-forwarded-for': `198.51.${i % 200}.${i % 250}` })]]) {
  test(`a flood of free drops ${who} does not stop a real pairing`, async () => {
    const r = await relay({ limits: { pairs: 60 } });
    let free = 0;
    for (let i = 0; i < 300; i++) if ((await fetch(`${r.url}/pair/${id(i)}`, { method: 'PUT', body: 'x', headers: headers(i) })).status === 201) free++;
    assert.ok(free < 300, 'past a point a drop is no longer free');
    const code = await offerCode('the link', r.url);   // the app's own code path: pays if asked
    assert.equal(await takeCode(code, r.url), 'the link');
  });
}

test('the price rises with how full the table is, and one source keeps only a few drops', async () => {
  assert.equal(Pairs.pairPrice({ waiting: 0, limit: 10_000 }), 0);
  assert.equal(Pairs.pairPrice({ waiting: 999, limit: 10_000 }), 0);
  assert.ok(Pairs.pairPrice({ waiting: 1000, limit: 10_000 }) > 0);
  assert.equal(Pairs.pairPrice({ waiting: 10_000, limit: 10_000 }), 18);
  const shelf = Pairs.pairShelf({ limit: 100, perSource: 3 });
  for (let i = 0; i < 10; i++) shelf.put(id(i), 'x', { source: 'a', until: Date.now() + 1000 });
  assert.equal(shelf.size, 3);
  assert.ok(shelf.has(id(9)) && !shelf.has(id(0)));
});

test('a wrong or missing proof is refused while the table is crowded', async () => {
  const r = await relay({ limits: { pairs: 10 } });
  await fetch(`${r.url}/pair/${id(1)}`, { method: 'PUT', body: 'x' });
  const no = await fetch(`${r.url}/pair/${id(2)}`, { method: 'PUT', body: 'x' });
  assert.equal(no.status, 428);
  assert.ok(W.readAsk(await no.text()).bits >= 12);
  assert.equal((await fetch(`${r.url}/pair/${id(2)}`, { method: 'PUT', body: 'x', headers: { [W.WORK_HEADER]: '1.zz' } })).status, 428);
});

async function claimAndErase(url, link) {
  const pass = await BX.passFor(parseJoin(link).key, url), box = await BX.boxOf(pass), g = await I.provider.generate(), c = BX.claimFor(g.priv, g.pub, box);
  const h = { [BX.PASS_HEADER]: pass, [BX.KEEPER_PUB_HEADER]: c.pub, [BX.KEEPER_SIG_HEADER]: c.sig };
  const emptyErase = (await fetch(`${url}/o`, { method: 'DELETE', headers: h })).status;
  const put = (await fetch(`${url}/o/junk`, { method: 'PUT', headers: h, body: 'j' })).status;
  const erase = (await fetch(`${url}/o`, { method: 'DELETE', headers: h })).status;
  const bare = (await fetch(`${url}/o`, { method: 'DELETE', headers: { [BX.PASS_HEADER]: pass } })).status;
  return { emptyErase, put, erase, bare };
}

/** an owner and a member, both with entries of their own at the relay */
async function pairOf(url) {
  const A = await open(); A.append('ws+', { id: 'w1', name: 'W' }); A.append('tb+', { id: 't1', ws: 'w1', name: 'T' }); await A.settle();
  const link = await A.share({ routes: [`relay:${url}`] }); await sync(A);
  const M = await open({ join: link }); await say(A, 'from the owner'); await say(M, 'from the member'); await sync(M, A, M);
  return { A, M, link };
}

test('a claim kept on disk outlives a restart: whoever holds the link and comes first can add, not erase', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'claims-')); dirs.push(dir); const claimsFile = path.join(dir, 'claims.log');
  let r = await relay({ claimsFile }); const port = r.server.address().port;
  const { A, link } = await pairOf(r.url);
  await r.close(); r = await relay({ port, claimsFile });
  const got = await claimAndErase(r.url, link);
  assert.deepEqual(got, { emptyErase: 403, put: 201, erase: 403, bare: 403 });
  await sync(A);
  const J = await open({ join: link }); await sync(J, A, J);
  assert.ok(sees(J, 'from the owner'), 'the owner\'s pass put it back and a newcomer reads it');
});

test('a relay with no disk: a stranger can still claim first and erase, and the owner\'s next pass puts back what it holds, others\' writing and all', async () => {
  let r = await relay(); const port = r.server.address().port;
  const { A, M, link } = await pairOf(r.url);
  M.close();   // the member is away: only the owner is left to repair it
  await r.close(); r = await relay({ port });
  const pass = await BX.passFor(parseJoin(link).key, r.url), box = await BX.boxOf(pass), g = await I.provider.generate(), c = BX.claimFor(g.priv, g.pub, box);
  const h = { [BX.PASS_HEADER]: pass, [BX.KEEPER_PUB_HEADER]: c.pub, [BX.KEEPER_SIG_HEADER]: c.sig };
  await fetch(`${r.url}/o/junk`, { method: 'PUT', headers: h, body: 'j' });
  await sync(A);
  assert.equal((await fetch(`${r.url}/o`, { method: 'DELETE', headers: h })).status, 200, 'typed gap: with nothing kept, the first claim wins');
  await sync(A);
  const J = await open({ join: link }); await sync(J, A, J);
  assert.ok(sees(J, 'from the owner'), 'the owner\'s own writing is back');
  assert.ok(sees(J, 'from the member'), 'and so is what the member wrote, though the member is away');
});
