// Portals: the person as a node, their data in the provider's log under a key they can take back. Real engine for the provider, both real relays.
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
import { materialize } from '../relational.mjs';
import * as P from '../portal.mjs';
import * as Node from '../portal-node.mjs';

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
async function memory() {
  const r = await startRelay({ port: 0 });
  closers.push(() => r.close());
  return { url: r.url, held: () => [...r.store.values()].map((b) => Buffer.from(b)) };
}
async function cloudflare() {
  const DB = d1(), server = http.createServer(async (req, res) => {
    const chunks = []; for await (const c of req) chunks.push(c);
    const headers = Object.entries(req.headers).filter(([k]) => !['host', 'connection', 'content-length', 'transfer-encoding'].includes(k));
    const a = await worker.fetch(new Request(`http://${req.headers.host}${req.url}`, { method: req.method, headers, body: req.method === 'PUT' ? Buffer.concat(chunks) : undefined }), { DB });
    res.writeHead(a.status, Object.fromEntries(a.headers)); res.end(Buffer.from(await a.arrayBuffer()));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  closers.push(() => new Promise((r) => { server.closeAllConnections(); server.close(r); }));
  return { url: `http://127.0.0.1:${server.address().port}`, held: () => DB.db.prepare('SELECT value FROM boxed').all().map((r) => Buffer.from(r.value)) };
}

let n = 0;
/** a provider: its own space (its pharos), an example portal in it, and what it does for one seat */
async function provider(relay, kind = 'patients') {
  const space = await openSpace({ name: `prov-${++n}`, backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false });
  closers.push(() => space.close());
  for (const [op, body] of P.exampleEntries(kind)) space.append(op, body);
  const state = () => P.foldPortals(space.view(), space.owner());
  const portal = [...state().portals.values()][0];
  const rows = materialize(space.view()).tables.find((t) => t.id === portal.people.table).rows;
  const seat = async (row) => ({ invite: await P.newInvite({ relay: relay.url, business: portal.from }), row, node: null, grant: null });
  const link = (s) => P.readInvite(`#${P.inviteUrl(s.invite, 'https://app.example/').split('#')[1]}`);
  /** look for the grant, and keep what the person has there, still sealed, in the provider's own log */
  const collect = async (s) => {
    s.grant = await P.readGrant(s.invite, { known: s.node });
    if (!s.grant) return null;
    s.node ||= { sign: s.grant.sign, box: s.grant.box };
    const object = await P.readTheirs(s.invite, s.grant);
    if (object) space.append('pdata=', { id: s.invite.id, sealed: P.b64(object), at: Date.now() });
    return s.grant;
  };
  const records = (s) => P.recordsFor(materialize(space.view()), portal, s.row, state().ties);
  const send = (s, messages = []) => P.publishView(s.invite, s.node, { from: portal.from, records: records(s), messages });
  /** what the provider can read of the person from what it has kept */
  const readKept = async (s, grant = s.grant) => { const kept = state().theirs.get(s.invite.id); return kept && grant ? P.openTheirs(grant, P.unb64(kept.sealed)) : null; };
  return { space, portal, rows, seat, link, collect, send, records, readKept, state };
}
const texts = (view) => JSON.stringify(view);
const sameBytes = (list, needle) => list.some((b) => b.includes(needle));

for (const [kind, start] of Object.entries({ 'relay.mjs': memory, 'Cloudflare Worker': cloudflare })) {
  test(`${kind}: joining, records one way, the person's writing the other, sealed in the provider's log`, async () => {
    const relay = await start(), biz = await provider(relay);
    const s = await biz.seat(biz.rows[0].id), invite = biz.link(s);
    const secret = crypto.getRandomValues(new Uint8Array(32)), me = await Node.newAccount();
    const mine = await Node.accept(relay.url, secret, me, invite);
    const grant = await biz.collect(s);
    assert.equal(grant.code, await Node.codeOf(me, mine), 'both sides see the same code');
    await biz.send(s);
    const view = await Node.readView(me, mine);
    assert.equal(view.from, 'Elm Street Clinic');
    assert.ok(texts(view).includes('Sam Reyes') && texts(view).includes('Annual check'));
    for (const no of ['Noor', 'Blood test', 'Anxious about needles']) assert.ok(!texts(view).includes(no), no);

    await Node.say(relay.url, secret, me, mine, 'PRIVATE7f3a I am allergic to penicillin');
    await biz.collect(s);
    assert.equal((await biz.readKept(s)).messages[0].text, 'PRIVATE7f3a I am allergic to penicillin');
    const log = JSON.stringify(biz.space.view());
    assert.ok(!log.includes('PRIVATE7f3a') && !log.includes('penicillin'), 'the provider\'s log holds it only sealed');
    assert.ok(!log.includes(mine.k), 'and never holds the key');
    for (const needle of ['PRIVATE7f3a', 'Sam Reyes', mine.k]) assert.ok(!sameBytes(relay.held(), needle), `the server never sees ${needle}`);
  });

  test(`${kind}: the person takes the key back, and the provider is left with what it cannot open; then gives it back`, async () => {
    const relay = await start(), biz = await provider(relay);
    const s = await biz.seat(biz.rows[0].id), secret = crypto.getRandomValues(new Uint8Array(32)), me = await Node.newAccount();
    const mine = await Node.accept(relay.url, secret, me, biz.link(s));
    await biz.collect(s);
    await Node.say(relay.url, secret, me, mine, 'PRIVATE7f3a before');
    await biz.collect(s);
    const oldGrant = s.grant;   // the worst case: a provider that held on to the key it had
    await Node.takeBack(relay.url, secret, me, mine);
    await Node.say(relay.url, secret, me, mine, 'PRIVATE9b2c after taking it back');
    assert.equal(await biz.collect(s), null, 'there is no grant');
    // everything an honest provider kept: its log, and its invitation keys. No key to the person's data is in any of it.
    assert.equal(await biz.readKept(s), null);
    const kept = JSON.stringify([biz.space.view(), s.invite]);
    for (const key of [oldGrant.k, mine.k]) assert.ok(!kept.includes(key));
    const stored = P.unb64(biz.state().theirs.get(s.invite.id).sealed);
    assert.equal((await P.openTheirs(oldGrant, stored)).messages.length, 1, 'the copy kept is the one from before');
    const tries = [...new Set(kept.match(/[0-9a-f]{64}/g) || [])];
    assert.ok(tries.length > 0);
    for (const k of tries) assert.equal(await P.openTheirs({ ...oldGrant, k }, await P.readObject(relay.url, oldGrant.data)), null, 'nothing the provider kept opens what is there now');
    const now = await P.readObject(relay.url, oldGrant.data);
    assert.equal(await P.openTheirs(oldGrant, now), null, 'even a provider that kept the old key cannot open what is written afterwards');
    assert.equal((await P.openTheirs(oldGrant, stored)).messages[0].text, 'PRIVATE7f3a before', 'the limit, said plainly: an old key kept opens the old copy');

    await Node.giveBack(relay.url, secret, me, mine);
    await biz.collect(s);
    assert.deepEqual((await biz.readKept(s)).messages.map((m) => m.text), ['PRIVATE7f3a before', 'PRIVATE9b2c after taking it back']);
  });

  test(`${kind}: a lost browser loses nothing: the same secret, the same node, no new invitation`, async () => {
    const relay = await start(), biz = await provider(relay);
    const s = await biz.seat(biz.rows[0].id), secret = crypto.getRandomValues(new Uint8Array(32)), me = await Node.newAccount();
    const mine = await Node.accept(relay.url, secret, me, biz.link(s));
    await biz.collect(s); await biz.send(s);
    await Node.say(relay.url, secret, me, mine, 'first');
    await Node.say(relay.url, secret, me, mine, 'second');
    // a new device, with nothing but the secret and the server's address
    const back = await Node.loadAccount(relay.url, secret.slice());
    assert.equal(back.sign.pub.x, me.sign.pub.x, 'the same node');
    const again = back.portals[0];
    assert.deepEqual(again.messages.map((m) => m.text), ['first', 'second']);
    assert.ok(texts(await Node.readView(back, again)).includes('Sam Reyes'));
    await Node.say(relay.url, secret, back, again, 'from the new device');
    assert.ok(await biz.collect(s), 'the provider accepts it as the same person');
    assert.equal((await biz.readKept(s)).messages.at(-1).text, 'from the new device');
    assert.equal(await Node.loadAccount(relay.url, crypto.getRandomValues(new Uint8Array(32))), null, 'another secret finds nothing');
    assert.ok(!sameBytes(relay.held(), 'from the new device'));
  });

  test(`${kind}: someone holding the invitation cannot stand in for the person, or for the provider`, async () => {
    const relay = await start(), biz = await provider(relay);
    const s = await biz.seat(biz.rows[0].id), invite = biz.link(s), secret = crypto.getRandomValues(new Uint8Array(32)), me = await Node.newAccount();
    const mine = await Node.accept(relay.url, secret, me, invite);
    await biz.collect(s);
    const stranger = crypto.getRandomValues(new Uint8Array(32)), them = await Node.newAccount();
    await assert.rejects(Node.accept(relay.url, stranger, them, invite), /already used/);
    await Node.takeBack(relay.url, secret, me, mine);   // the invitation's name is free again
    await Node.accept(relay.url, stranger, them, invite);
    assert.equal(await biz.collect(s), null, 'a grant from another node is not this person\'s');
    await Node.giveBack(relay.url, secret, me, mine);
    assert.ok(await biz.collect(s), 'and sitting on the invitation\'s name does not stop the person giving their key back');
    await Node.takeBack(relay.url, secret, me, mine);
    const forged = await P.signed((await P.newSignKeys()).priv, await P.viewName(invite, { sign: me.sign.pub }), new Uint8Array(100));
    await P.putObject(relay.url, P.random(32), await P.viewName(invite, { sign: me.sign.pub }), forged);
    await assert.rejects(Node.readView(me, mine), /not put there by them/);
  });

  test(`${kind}: deleting takes the person's copies off the server; a provider can end its side`, async () => {
    const relay = await start(), biz = await provider(relay);
    const a = await biz.seat(biz.rows[0].id), b = await biz.seat(biz.rows[1].id);
    const sa = crypto.getRandomValues(new Uint8Array(32)), sb = crypto.getRandomValues(new Uint8Array(32)), ma = await Node.newAccount(), mb = await Node.newAccount();
    const pa = await Node.accept(relay.url, sa, ma, biz.link(a)), pb = await Node.accept(relay.url, sb, mb, biz.link(b));
    await biz.collect(a); await biz.collect(b); await biz.send(a); await biz.send(b);
    assert.ok(!texts(await Node.readView(ma, pa)).includes('Noor'));
    assert.equal(await P.openWith(ma.box.priv, pb.invite.id, (await P.readObject(relay.url, await P.viewName(pb.invite, { sign: mb.sign.pub }))).subarray(64)), null, 'one person cannot open another\'s');
    const before = relay.held().length;
    await Node.destroy(relay.url, sa, ma);
    assert.equal(await Node.loadAccount(relay.url, sa), null);
    assert.equal(await biz.collect(a), null);
    assert.ok(relay.held().length < before - 2, 'their account, data and grant are gone');
    assert.ok(await Node.loadAccount(relay.url, sb), 'the other person is untouched');
    await P.endView(b.invite);
    assert.equal(await Node.readView(mb, pb), null);
  });
}

test('the invite link holds no private key', async () => {
  const invite = await P.newInvite({ relay: 'https://relay.example', business: 'Elm Street Clinic' });
  const url = P.inviteUrl(invite, 'https://app.example/x/index.html');
  assert.ok(url.startsWith('https://app.example/x/portal.html#j='));
  const inside = Buffer.from(url.split('#j=')[1], 'base64url').toString();
  for (const secret of [invite.box.priv.d, invite.sign.priv.d, invite.viewBox]) assert.ok(!inside.includes(secret));
  assert.deepEqual(P.readInvite(`#${url.split('#')[1]}`).box.pub, invite.box.pub);
  assert.throws(() => P.readInvite('#j=abc'), /not complete/);
});

test('two people with one name do not see each other\'s records', async () => {
  const relay = await memory(), biz = await provider(relay);
  const [sam] = biz.rows.map((r) => r.id);
  const nameField = materialize(biz.space.view()).tables.find((t) => t.id === biz.portal.people.table).columns[0].id;
  biz.space.append('row+', { tb: biz.portal.people.table, id: 'other-sam', v: { [nameField]: 'Sam Reyes' } });
  const recs = materialize(biz.space.view()).tables.find((t) => t.name === 'Appointments');
  const patient = recs.columns.find((c) => c.name === 'Patient').id, what = recs.columns.find((c) => c.name === 'For').id;
  biz.space.append('row+', { tb: recs.id, id: 'typed-in', v: { [patient]: 'Sam Reyes', [what]: 'PRIVATE7f3a typed by hand' } });
  for (const row of [sam, 'other-sam']) assert.ok(!texts(biz.records({ row })).includes('PRIVATE7f3a'), 'a row nobody tied to a person goes to nobody');
  assert.ok(!texts(biz.records({ row: 'other-sam' })).includes('Annual check'));
  const offered = P.untiedFor(materialize(biz.space.view()), biz.portal, sam, biz.state().ties);
  assert.deepEqual(offered.map((o) => o.rid), ['typed-in'], 'it is offered, not sent');
  const tie = biz.space.append('tie=', { portal: biz.portal.id, tb: recs.id, rid: 'typed-in', person: sam, on: true });
  assert.ok(texts(biz.records({ row: sam })).includes('PRIVATE7f3a'));
  biz.space.append('retract', { of: tie.id });
  assert.ok(!texts(biz.records({ row: sam })).includes('PRIVATE7f3a'), 'undoing a tie takes it back');
});
