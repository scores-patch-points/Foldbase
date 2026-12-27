// The Devices page lists the founder's mirrors, which of them are marked always-on, and the Cloudflare relays among its routes.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
// imported by path, so that whatever the Worker itself imports still resolves
const worker = (await import('../../cloudflare/src/index.js')).default;
const mk = () => ({ name: 'home', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false });
const opened = [], servers = [];
after(async () => { for (const s of opened) s.close(); for (const s of servers) await s.close(); });
const open = async (o) => { const s = await openSpace(o); opened.push(s); return s; };
const round = async (...all) => { for (let i = 0; i < 3; i++) for (const s of all) { await s.settle(); await s.syncOnce(); } };

async function family() {
  const relay = await startRelay(); servers.push(relay);
  const kept = mk(), owner = await open(kept);
  const mirrorLink = await owner.mirrorLink({ routes: [`relay:${relay.url}`] });
  const mirror = await open({ ...mk(), join: mirrorLink });
  const editor = await open({ ...mk(), join: await owner.share() });
  await round(mirror, editor, owner);
  const m = () => owner.devices().find((d) => d.mirror), e = () => owner.devices().find((d) => !d.mirror);
  return { relay, kept, owner, mirror, editor, m, e };
}

test('a mirror is listed, unmarked until the founder marks it, and the mark can be taken back', async () => {
  const { owner, m } = await family();
  assert.equal(m().alwaysOn, false);
  const entry = owner.markAlwaysOn(m().pub, true);
  assert.equal(m().alwaysOn, true);
  owner.markAlwaysOn(m().pub, false);
  assert.equal(m().alwaysOn, false);
  owner.markAlwaysOn(m().pub, true);
  assert.equal(m().alwaysOn, true);
  await entry; assert.ok(!owner.view().some((e) => e.op === 'dev='), 'the mark is under seal, not in the clear');
});

test('a retract of the sealed mark by somebody else changes nothing: only the maker takes it back', async () => {
  const { owner, editor, m } = await family();
  await owner.markAlwaysOn(m().pub, true); await round(owner, editor);
  for (const e of editor.raw().filter((x) => x.kind === 'own')) editor.append('retract', { of: e.id, why: 'undo' });
  await round(editor, owner); assert.equal(m().alwaysOn, true);
  await owner.markAlwaysOn(m().pub, false); assert.equal(m().alwaysOn, false);
});

test('the mark is still there when the founder opens the space again', async () => {
  const { owner, kept, m } = await family();
  owner.markAlwaysOn(m().pub, true);
  await owner.settle();
  owner.close();
  const again = await open(kept);
  assert.equal(again.devices().find((d) => d.mirror).alwaysOn, true);
});

test('only a mirror can be marked, only by the founder, and another device\'s mark is not counted', async () => {
  const { owner, mirror, editor, m, e } = await family();
  assert.throws(() => owner.markAlwaysOn(e().pub, true), /not a linked mirror/);
  assert.throws(() => editor.markAlwaysOn(m().pub, true), /made the space/);
  assert.throws(() => mirror.markAlwaysOn(m().pub, true), /made the space/);
  editor.append('dev=', { device: m().pub, alwaysOn: true });
  await round(editor, owner);
  assert.equal(m().alwaysOn, false);
});

test('the Worker says what it is, without being asked for anything', async () => {
  const res = await worker.fetch(new Request('https://relay.test/about'), {});
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('access-control-allow-origin'), '*');
  assert.deepEqual(await res.json(), { relay: 'foldbase', runs: 'cloudflare-worker' });
});

test('My cloud says the same, so it is listed as a Cloudflare instance on any address', async () => {
  const inbox = (await import('../inbox-worker.mjs')).default;
  const DB = { prepare: (sql) => sql, batch: async () => [] };   // it makes its tables before answering anything
  const res = await inbox.fetch(new Request('https://cloud.test/about'), { DB });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('access-control-allow-origin'), '*');
  assert.equal((await res.json()).runs, 'cloudflare-worker');
});

test('a relay that says it is a Cloudflare Worker is listed as one; a plain relay is not', async () => {
  const { relay, owner } = await family();
  // a second relay that answers /about with the Worker's own code and passes everything else to a plain relay
  const behind = await startRelay(); servers.push(behind);
  const front = http.createServer(async (req, res) => {
    if (req.url === '/about') { const w = await worker.fetch(new Request('https://relay.test/about'), {}); res.writeHead(w.status, Object.fromEntries(w.headers)); return res.end(await w.text()); }
    const chunks = []; for await (const c of req) chunks.push(c);
    const pass = req.headers['x-relay-pass'];   // a relay that asks for one must receive it through this proxy too
    const r = await fetch(behind.url + req.url, { method: req.method, headers: pass ? { 'x-relay-pass': pass } : {}, body: chunks.length ? Buffer.concat(chunks) : undefined });
    res.writeHead(r.status); res.end(Buffer.from(await r.arrayBuffer()));
  });
  await new Promise((r) => front.listen(0, '127.0.0.1', r));
  servers.push({ close: () => new Promise((r) => { front.closeAllConnections(); front.close(r); }) });
  const url = `http://127.0.0.1:${front.address().port}`;
  await owner.addRoute(`relay:${url}`);
  assert.deepEqual(owner.relays().map((r) => r.cloudflare), [false, false], 'nothing is claimed before a relay has said');
  assert.equal(await owner.identifyRelays(), true);
  const got = Object.fromEntries(owner.relays().map((r) => [r.uri, r]));
  assert.equal(got[`relay:${url}`].cloudflare, true);
  assert.equal(got[`relay:${relay.url}`].cloudflare, false);
  assert.equal(got[`relay:${url}`].ok, true);
  assert.ok(got[`relay:${url}`].at > 0);
  assert.equal(await owner.identifyRelays(), false, 'nothing new the second time');
});
