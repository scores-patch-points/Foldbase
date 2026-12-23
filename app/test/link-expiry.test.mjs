// A full link is not a key for good. It ends a week after it is made. What closes it is the maker's device: past the date it keeps those already in, takes the invitation back, changes the key and empties the
// old box. The app's own date check is a courtesy, so the attacks here leave it out: they use the link with the date taken off.
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace, parseJoin, joinLink } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import worker from '../../cloudflare/src/index.js';
import http from 'node:http';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import * as N from '../net.mjs';
import * as BX from '../keys/def-ground/box.mjs';
import * as I from '../vendor/pharos/identity-pure.mjs';
import * as RS from '../rules-space.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const cells = JSON.parse(fs.readFileSync(path.join(root, 'app', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const RealDate = Date, DAY = 86400e3; let offset = 0;
globalThis.Date = class extends RealDate { constructor(...a) { super(...(a.length ? a : [RealDate.now() + offset])); } static now() { return RealDate.now() + offset; } };
beforeEach(() => { offset = 0; });
const opened = [], closers = [];
after(async () => { for (const s of opened) { try { s.close(); } catch { /* closed */ } } for (const c of closers) await c(); globalThis.Date = RealDate; });
const open = async (x = {}) => { const s = await openSpace({ name: 'x', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, syncMs: 3_600_000, ...x }); opened.push(s); return s; };
const sync = async (...s) => { for (let i = 0; i < 4; i++) for (const x of s) { await x.settle(); await x.syncOnce(); } };
const say = async (s, id) => { s.append('row+', { tb: 't1', id }); await s.settle(); };
const sees = (s, id) => s.view().some((e) => e.op === 'row+' && e.body.id === id && e.ok);
/** the link as an app that skips the date check would use it */
const undated = (link) => { const j = parseJoin(link); return joinLink({ space: j.space, routes: j.routes, key: j.key, root: j.root, invite: j.invite, keys: j.keys, eras: j.eras }); };

function d1() {
  const db = new DatabaseSync(':memory:'), dir = path.join(root, 'cloudflare', 'migrations');
  for (const f of fs.readdirSync(dir).sort()) db.exec(fs.readFileSync(path.join(dir, f), 'utf8'));
  const prepare = (sql, args = []) => ({ bind: (...a) => prepare(sql, a.map((v) => (v instanceof ArrayBuffer ? new Uint8Array(v) : v))), first: async () => db.prepare(sql).get(...args) || null, all: async () => ({ results: db.prepare(sql).all(...args) }), run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...args).changes) } }) });
  return { prepare, batch: async (list) => { for (const s of list) await s.run(); } };
}
async function cloudflare() {
  const DB = d1(), server = http.createServer(async (req, res) => {
    const chunks = []; for await (const c of req) chunks.push(c);
    const headers = Object.entries(req.headers).filter(([k]) => !['host', 'connection', 'content-length', 'transfer-encoding'].includes(k));
    const a = await worker.fetch(new Request(`http://${req.headers.host}${req.url}`, { method: req.method, headers, body: req.method === 'PUT' ? Buffer.concat(chunks) : undefined }), { DB });
    res.writeHead(a.status, Object.fromEntries(a.headers)); res.end(Buffer.from(await a.arrayBuffer()));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r)); closers.push(() => new Promise((r) => { server.closeAllConnections(); server.close(r); }));
  return `http://127.0.0.1:${server.address().port}`;
}
async function memory() { const r = await startRelay({ port: 0 }); closers.push(() => r.close()); return r.url; }

async function room(url, maker = {}) {
  const A = await open(maker); A.append('ws+', { id: 'w1', name: 'W' }); A.append('tb+', { id: 't1', ws: 'w1', name: 'T' }); await A.settle();
  const link = await A.share({ routes: [`relay:${url}`] }); await say(A, 'old history'); await sync(A);
  return { A, link };
}

for (const [kind, relayAt] of [['relay.mjs', memory], ['Cloudflare Worker', cloudflare]]) {
  test(`${kind}: a full link ends in a week; who came in stays; the old link then reads nothing and writes nothing`, async () => {
    const url = await relayAt(), { A, link } = await room(url);
    const days = (Date.parse(parseJoin(link).ends) - Date.now()) / DAY;
    assert.ok(days > 6.9 && days < 7.1, 'the link says when it ends');
    const M = await open({ join: link }); await say(M, 'from the member'); await sync(M, A, M);
    offset = 30 * DAY;
    await assert.rejects(open({ join: link }), (e) => e.code === 'LINK_ENDED');
    await A.sweepLeases(); await say(A, 'after the end'); await sync(A, M, A, M);
    assert.ok(A.devices().some((d) => d.pub === M.devicePub), 'the member is still in');
    assert.ok(sees(M, 'after the end'), 'and reads what is written now');
    await say(M, 'member writes on'); await sync(M, A);
    assert.ok(sees(A, 'member writes on') && sees(A, 'from the member'));
    // the attack: thirty days on, a fresh device with the old link, the date taken off
    let J = null; try { J = await open({ join: undated(link) }); await say(J, 'intruder'); } catch (e) { assert.ok(['NOT_PUBLISHED', 'NOT_VERIFIED', 'NO_ROUTE', 'REMOVED'].includes(e.code), e.code); }
    if (J) { await sync(J, A, J); for (const id of ['old history', 'from the member', 'after the end']) assert.equal(sees(J, id), false, `the old link does not read "${id}"`); }
    assert.equal(sees(A, 'intruder'), false, 'nor write');
    // a link made now works, and reads the history
    const next = await A.share(); assert.notEqual(parseJoin(next).invite, parseJoin(link).invite);
    const K = await open({ join: next }); await sync(K, A, K); assert.ok(sees(K, 'old history'));
  });

  test(`${kind}: after stop sharing, a fresh device with the old link reads no history`, async () => {
    const url = await relayAt(), { A, link } = await room(url);
    const M = await open({ join: link }); await sync(M, A, M);
    assert.ok(sees(M, 'old history'), 'control');
    await A.stopSharing(); await sync(A);
    let J = null; try { J = await open({ join: undated(link) }); await sync(J, A, J); } catch (e) { assert.ok(['NOT_PUBLISHED', 'NOT_VERIFIED', 'NO_ROUTE'].includes(e.code), e.code); }
    if (J) assert.equal(sees(J, 'old history'), false);
    await sync(M, A, M);
    assert.equal(M.report().share.removed, true, 'the one who was removed is told');
    assert.ok(sees(M, 'old history'), 'and keeps what it already had');
  });
}

test('a device that was away when the link ended follows the change', async () => {
  const url = await memory(), { A, link } = await room(url);
  const mb = B.memoryBackend(), bb = B.memoryBackend(); let M = await open({ join: link, backend: mb, blobBackend: bb }); await sync(M, A, M); M.close();
  offset = 30 * DAY; await A.sweepLeases(); await say(A, 'while away'); await sync(A);
  M = await open({ backend: mb, blobBackend: bb }); await sync(M, A, M, A);
  assert.ok(sees(M, 'while away'));
  assert.equal(M.report().share.removed, false);
});

test('a file link made before still opens after the space link has ended', async () => {
  const url = await memory(), { A } = await room(url);
  const bytes = new TextEncoder().encode('a shared file'), hash = createHash('sha256').update(bytes).digest('hex');
  A.blobs.put(hash, bytes, 'text/plain'); A.append('file+', { ws: 'w1', hash, name: 'n.txt', size: bytes.length, type: 'text/plain', at: 'now' }); await sync(A);
  const fl = N.parseFileShare(await A.shareFile(hash));
  const at = `${url}/o/${encodeURIComponent(N.placeNames(fl.names).wire(`blob/${fl.blob}`))}`;   // the name the relay knows it by
  assert.equal((await fetch(at)).status, 200, 'control: it opens by that name, with no pass');
  offset = 30 * DAY; await A.sweepLeases(); await say(A, 'after'); await sync(A);
  assert.equal((await fetch(at)).status, 200);
});

test('an erase that keeps files is refused without the claim, and lists none of them after', async () => {
  const url = await memory(), pass = 'a'.repeat(64), g = await I.provider.generate(), box = await BX.boxOf(pass), c = BX.claimFor(g.priv, g.pub, box), file = `blob/${'e'.repeat(64)}`;
  const h = { [BX.PASS_HEADER]: pass, [BX.KEEPER_PUB_HEADER]: c.pub, [BX.KEEPER_SIG_HEADER]: c.sig };
  for (const n of [file, 'seg']) await fetch(`${url}/o/${encodeURIComponent(n)}`, { method: 'PUT', headers: h, body: 'x' });
  assert.equal((await fetch(`${url}/o?files=keep`, { method: 'DELETE', headers: { [BX.PASS_HEADER]: pass } })).status, 403);
  assert.equal((await fetch(`${url}/o?files=keep`, { method: 'DELETE', headers: h })).status, 200);
  assert.deepEqual(await (await fetch(`${url}/o`, { headers: h })).json(), []);
  assert.equal((await fetch(`${url}/o/${encodeURIComponent(file)}`, { headers: h })).status, 404);
  assert.equal((await fetch(`${url}/o/${encodeURIComponent(file)}`)).status, 200);
});

test('the editing link a maker chooses to hand out: it lets people change things whatever the rules say, for a week, and is closed like the others', async () => {
  const url = await memory(), A = await open(); A.append('ws+', { id: 'w1', name: 'W' }); A.append('tb+', { id: 't1', ws: 'w1', name: 'T' });
  await RS.setRule(A, 'add', 'founder'); await RS.setRule(A, 'newDevice', 'write'); await A.settle();   // what a new Foldbase starts with
  const link = await A.share({ routes: [`relay:${url}`] }); await say(A, 'old history'); await sync(A);
  const edit = await A.share({ routes: [`relay:${url}`], edit: true }), days = (Date.parse(parseJoin(edit).ends) - Date.now()) / DAY;
  assert.ok(days > 6.9 && days <= 7 && edit !== link, 'a week, and not the plain link');
  assert.equal(await A.share({ routes: [`relay:${url}`], edit: true }), edit, 'asked for twice, one link');
  const plain = await open({ join: link }), ana = await open({ join: edit }); await sync(A, plain, ana);
  assert.equal(plain.mirror, true, 'control: the rules give a plain link reading only'); assert.ok(!ana.mirror);
  await say(ana, 'from Ana'); await sync(ana, A); assert.ok(sees(A, 'from Ana'));
  offset = 8 * DAY; await A.sweepLeases(); await sync(A, ana, A);
  const late = await open({ join: undated(edit) }).catch(() => null);
  if (late) { try { await say(late, 'from a stranger'); } catch { /* refused here */ } await sync(late, A); assert.ok(!sees(late, 'old history'), 'the ended link reads nothing'); }
  assert.ok(!sees(A, 'from a stranger')); await sync(ana, A); await say(ana, 'still here'); await sync(ana, A); assert.ok(sees(A, 'still here'), 'who came in stays');
});
