// doc-link.mjs: "anyone with the link", and it can be turned off. Against both relays as they are: relay.mjs and the Cloudflare Worker (its D1 played by SQLite).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { openSpace } from '../engine.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import { startRelay } from '../relay.mjs';
import worker from '../../cloudflare/src/index.js';
import * as BX from '../keys/def-ground/box.mjs';
import * as L from '../doc-link.mjs';
import { changed } from '../publish-site.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.join(here, '..', '..');
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const closers = [];
after(async () => { for (const c of closers) await c(); });

function d1() {
  const db = new DatabaseSync(':memory:'), dir = path.join(root, 'cloudflare', 'migrations');
  for (const f of fs.readdirSync(dir).sort()) db.exec(fs.readFileSync(path.join(dir, f), 'utf8'));
  const prepare = (sql, args = []) => ({
    bind: (...a) => prepare(sql, a.map((v) => (v instanceof ArrayBuffer ? new Uint8Array(v) : v))),
    first: async () => db.prepare(sql).get(...args) || null, all: async () => ({ results: db.prepare(sql).all(...args) }),
    run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...args).changes) } }),
  });
  return { db, prepare, batch: async (list) => { for (const s of list) await s.run(); } };
}
async function memory({ ownerKey = '' } = {}) {
  const r = await startRelay({ ownerKey });
  closers.push(() => r.close());
  return { url: r.url, held: () => [...r.store.values()] };
}
async function cloudflare({ ownerKey = '' } = {}) {
  const DB = d1(), server = http.createServer(async (req, res) => {
    const chunks = []; for await (const c of req) chunks.push(c);
    const headers = Object.entries(req.headers).filter(([k]) => !['host', 'connection', 'content-length', 'transfer-encoding'].includes(k));
    const a = await worker.fetch(new Request(`http://${req.headers.host}${req.url}`, { method: req.method, headers, body: req.method === 'PUT' ? Buffer.concat(chunks) : undefined }), { DB, ...(ownerKey ? { RELAY_KEY: ownerKey } : {}) });
    res.writeHead(a.status, Object.fromEntries(a.headers)); res.end(Buffer.from(await a.arrayBuffer()));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  closers.push(() => new Promise((r) => { server.closeAllConnections(); server.close(r); }));
  return { url: `http://127.0.0.1:${server.address().port}`, held: () => DB.db.prepare('SELECT value FROM boxed').all().map((r) => Buffer.from(r.value)) };
}
const RELAYS = { 'relay.mjs': memory, 'Cloudflare Worker': cloudflare };

const page = (words, title = 'Opening hours') => ({ title, blocks: [{ t: 'p', html: words }] });
const hashOf = (url) => `#${url.split('#')[1]}`;
const refused = (code) => (e) => e.code === code;

for (const [kind, start] of Object.entries(RELAYS)) {
  test(`${kind}: a link opens for a stranger, and not after it is turned off`, async () => {
    const relay = await start(), link = await L.newLink();
    await L.publishLink(link, relay.url, page('We open on <b>Saturdays</b>.'));
    const url = await L.linkUrl(link, relay.url, 'https://app.example/');
    assert.ok(url.startsWith('https://app.example/view.html#l='));
    assert.deepEqual(await L.openLink(hashOf(url)), page('We open on <b>Saturdays</b>.'));
    const held = Buffer.concat(relay.held().map((b) => Buffer.from(b))).toString('latin1');
    assert.ok(!held.includes('Saturdays') && !held.includes('Opening hours'), 'the relay holds only sealed bytes');
    assert.equal(await L.turnOff(link, relay.url), true);
    await assert.rejects(L.openLink(hashOf(url)), refused('off'));
    assert.equal(relay.held().length, 0, 'nothing is left there');
    assert.equal(await L.turnOff(link, relay.url), true, 'again is no error');
  });

  test(`${kind}: the same link shows the new words after they are sent again`, async () => {
    const relay = await start(), link = await L.newLink(), url = await L.linkUrl(link, relay.url, 'https://app.example/');
    await L.publishLink(link, relay.url, page('Saturdays'));
    const first = Buffer.from(relay.held()[0]);
    await L.publishLink(link, relay.url, page('Saturdays'));
    assert.ok(Buffer.from(relay.held()[0]).equals(first), 'saying the same thing again changes nothing');
    await L.publishLink(link, relay.url, page('Sundays'));
    assert.equal((await L.openLink(hashOf(url))).blocks[0].html, 'Sundays');
    assert.equal(relay.held().length, 1, 'the old copy is gone');
  });

  test(`${kind}: whoever has the link can read it and cannot change it or take it down`, async () => {
    const relay = await start(), link = await L.newLink(), url = await L.linkUrl(link, relay.url, 'https://app.example/');
    await L.publishLink(link, relay.url, page('the real words'));
    const { name } = await (async () => {   // what a reader can work out from the link: the name the copy is kept under
      const seen = [];
      await L.openLink(hashOf(url), { fetcher: (u, init) => { seen.push(u); return fetch(u, init); } });
      return { name: decodeURIComponent(seen[0].split('/o/')[1]) };
    })();
    const at = `${relay.url}/o/${encodeURIComponent(name)}`, stranger = { [BX.PASS_HEADER]: 'b'.repeat(64) };
    assert.equal((await fetch(`${relay.url}/o`, { method: 'DELETE' })).status, 401);
    await fetch(`${relay.url}/o`, { method: 'DELETE', headers: stranger });
    assert.equal((await fetch(at, { method: 'PUT', body: new Uint8Array(200) })).status, 401);
    await fetch(at, { method: 'PUT', body: new Uint8Array(200), headers: stranger });
    assert.equal((await L.openLink(hashOf(url))).blocks[0].html, 'the real words');

    const kept = new Uint8Array(await (await fetch(at)).arrayBuffer());
    await fetch(`${relay.url}/o`, { method: 'DELETE', headers: stranger });
    await L.turnOff(link, relay.url);
    const forged = kept.slice(); forged[forged.length - 1] ^= 1;
    await fetch(at, { method: 'PUT', body: forged, headers: stranger });
    await assert.rejects(L.openLink(hashOf(url)), refused('forged'), 'nothing its owner did not sign is shown');
    // the stated limit, pinned so that nobody takes it for solved: the very same old copy, put back by someone who kept it, opens
    await fetch(`${relay.url}/o`, { method: 'DELETE', headers: stranger });
    await fetch(at, { method: 'PUT', body: kept, headers: stranger });
    assert.equal((await L.openLink(hashOf(url))).blocks[0].html, 'the real words');
  });

  test(`${kind}: a relay that takes new things only from its owner`, async () => {
    const relay = await start({ ownerKey: 'k'.repeat(64) }), link = await L.newLink();
    await assert.rejects(L.publishLink(link, relay.url, page('x')), refused('owner-only'));
    await L.publishLink(link, relay.url, page('x'), { headers: { [BX.KEY_HEADER]: 'k'.repeat(64) } });
    assert.equal(relay.held().length, 1);
  });
}

test('a damaged or unsafe link is refused before anything is fetched', async () => {
  const relay = await memory(), link = await L.newLink(), url = await L.linkUrl(link, relay.url, 'https://app.example/');
  await L.publishLink(link, relay.url, page('x'));
  await assert.rejects(L.openLink('#l=abc'), refused('bad'));
  await assert.rejects(L.openLink(hashOf(url).slice(0, -8)), refused('bad'));
  const other = await L.linkUrl({ ...link, pub: (await L.newLink()).pub }, relay.url, 'https://app.example/');
  await assert.rejects(L.openLink(hashOf(other)), refused('forged'), 'a link naming another owner does not open this one');
  for (const bad of ['http://relay.example', 'file:///tmp', 'javascript:alert(1)']) assert.throws(() => L.relayOrigin(bad), refused('bad'), bad);
  await assert.rejects(L.openLink(hashOf(url), { fetcher: async () => { throw new TypeError('no network'); } }), refused('offline'));
});

/* ---- what the space says about its links ---- */
let n = 0;
async function space() {
  const s = await openSpace({ name: `link-${++n}`, backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, tab: 't1' });
  closers.push(() => s.close());
  s.append('ws+', { id: 'w1', name: 'My database' });
  s.append('doc+', { id: 'd1', ws: 'w1', title: 'Hours', kind: 'doc' });
  s.append('blk+', { doc: 'd1', id: 'b1', t: 'p', x: 'Saturdays' });
  s.append('cmt+', { doc: 'd1', id: 'c1', x: 'PRIVATE comment' });
  return s;
}
const doc = (id = 'd1', words = 'Saturdays') => ({ id, kind: 'doc', title: 'Hours', blocks: [{ t: 'p', x: words }] });
const RELAY = 'https://relay.example';

test('a link is on only while the space plainly says so', async () => {
  const s = await space(), link = await L.newLink();
  const on = async () => s.append('link=', await L.onMark(s.view(), doc(), link, RELAY, (t) => s.sealForOwners(t))), off = () => s.append('link=', L.offMark(s.view(), doc()));
  const state = () => { const f = L.foldLinks(s.view(), s.owner()); return { live: f.live.has('d1'), off: f.off.map((m) => m.reader) }; };
  const approval = await on();
  assert.deepEqual(state(), { live: true, off: [] });
  assert.ok(!JSON.stringify(approval.body).includes('PRIVATE'), 'the copy holds the title and words only');
  assert.equal(changed(L.foldLinks(s.view(), s.owner()).live.get('d1').page, doc()), false, 'a link just made is not called out of date');
  assert.equal(changed(L.foldLinks(s.view(), s.owner()).live.get('d1').page, doc('d1', 'Sundays')), true);
  off();
  assert.deepEqual(state(), { live: false, off: [link.reader] });
  const back = await on();
  assert.equal(state().live, true);
  s.append('retract', { of: back.id });
  assert.equal(state().live, false, 'undoing "copy link" turns it off');
  const stale = await L.onMark(s.view(), doc(), link, RELAY, (t) => s.sealForOwners(t), 7);
  off();
  s.append('link=', stale);
  assert.equal(state().live, false, 'a copy drawn up before "turn off" was heard of does not turn it on again');
  await on();
  s.append('retract', { of: s.view().find((e) => e.op === 'doc+').id });
  const f = L.foldLinks(s.view(), s.owner());
  assert.equal(f.live.size, 0, 'a deleted document has no link');
  assert.equal(f.off[0].deleted, true);
});

test('a document that has not arrived yet is not a deleted one, and a key is never linked', async () => {
  const s = await space(), link = await L.newLink();
  s.append('link=', await L.onMark(s.view(), doc('later'), link, RELAY, (t) => s.sealForOwners(t)));
  const f = L.foldLinks(s.view(), s.owner());
  assert.equal(f.live.size, 0);
  assert.deepEqual(f.off, [], 'so its copy is left where it is');
  await assert.rejects(L.onMark(s.view(), doc('d1', 'see https://foldbase.org/#join=eodb-join:abc'), link, RELAY, (t) => s.sealForOwners(t)), /opens your space/);
});
