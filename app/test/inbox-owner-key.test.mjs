// What a public form's address serves is written with a key only the owner's devices hold. An inbox's secret is kept in the space, where every member reads it: enough to collect what arrived and to close an
// address, and not enough to put a page up. Run against both servers: inbox/server.mjs, and the Cloudflare Worker's own code over a SQLite stand-in for D1 (NOT Cloudflare).
// What would show it wrong: a member, with anything their copy of the log holds, changing what a form's link serves, opening an address, or giving the Worker an automation or somewhere to keep answers;
// the key being readable in the log; and, the other way, the owner or a device marked as theirs failing to publish, or a member failing to collect.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import { serve as serveInbox } from '../inbox/server.mjs';
import worker from '../inbox-worker.mjs';
import * as I from '../inbox/client.mjs';
import * as F from '../forms.mjs';
import * as Data from '../connect/data.mjs';
import { collectSpace } from '../collector.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const sqlite = await import('node:sqlite').catch(() => null);
const closers = [];
afterEach(async () => { for (const c of closers.splice(0).reverse()) await c(); });
const open = async (extra = {}) => {
  const s = await openSpace({ name: 'eodb', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, ...extra });
  closers.push(() => s.close());
  return s;
};
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

/* ---- the two servers, each on a free port of this computer ---- */
async function nodeServer() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'foldbase-owner-key-')), s = await serveInbox({ datadir: dir, operatorToken: 'operator' });
  closers.push(async () => { await s.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  return { url: `http://127.0.0.1:${s.port}`, dir, ownerHash: (id) => JSON.parse(fs.readFileSync(path.join(dir, 'inboxes', `${id}.json`), 'utf8')).ownerHash };
}
function d1() {
  const db = new sqlite.DatabaseSync(':memory:');
  const statement = (sql, args = []) => ({ bind: (...a) => statement(sql, a), run: async () => { db.prepare(sql).run(...args); return {}; }, first: async () => db.prepare(sql).get(...args) || null, all: async () => ({ results: db.prepare(sql).all(...args) }) });
  return { prepare: (sql) => statement(sql), batch: async (list) => { for (const x of list) await x.run(); }, raw: db };
}
async function workerServer() {
  const env = { DB: d1(), OPERATOR_TOKEN: 'operator' };
  const s = http.createServer(async (req, res) => {
    const chunks = []; for await (const c of req) chunks.push(c);
    const r = await worker.fetch(new Request(`http://${req.headers.host}${req.url}`, { method: req.method, headers: req.headers, body: ['GET', 'HEAD', 'OPTIONS'].includes(req.method) ? undefined : Buffer.concat(chunks) }), env);
    res.writeHead(r.status, Object.fromEntries(r.headers)); res.end(Buffer.from(await r.arrayBuffer()));
  });
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  closers.push(() => new Promise((r) => { s.close(r); s.closeAllConnections(); }));
  return { url: `http://127.0.0.1:${s.address().port}`, ownerHash: (id) => env.DB.raw.prepare('SELECT hash FROM inbox_owners WHERE inbox = ?').get(id)?.hash };
}

/** the owner's device with a form published on `server`, and a relay other devices can join through */
async function household(start) {
  const server = await start();
  const relay = await startRelay({ port: 0 });
  closers.push(() => relay.close());
  const owner = await open({ passphrase: 'pw', iterations: 1000 });
  owner.append('ws+', { id: 'w1', name: 'My database' });
  owner.append('tb+', { id: 't1', ws: 'w1', name: 'Volunteers' });
  owner.append('fld+', { tb: 't1', id: 'f1', n: 'Name', t: 'text' });
  await owner.settle();
  const link = await owner.share({ routes: [`relay:${relay.url}`] });
  await owner.settle();
  const made = await Data.publishForm(owner, { table: 'Volunteers', title: 'Sign up to help', fields: ['Name'] }, { server: server.url, token: 'operator' });
  await owner.settle();
  const all = [owner];
  const sync = async () => { for (let r = 0; r < 2; r++) for (const s of all) { await s.settle(); await s.syncOnce(); } };
  const join = async () => { const s = await open({ join: link, passphrase: `pw${all.length + 1}`, iterations: 1000 }); all.push(s); await sync(); return s; };
  const served = async () => { const r = await fetch(`${server.url}/f/${made.form}`); return r.ok ? r.text() : `(${r.status})`; };
  const account = owner.inboxAccounts().use[0];
  const as = (bearer) => (method, rest, body) => fetch(`${server.url}/v1/inboxes/${account.id}/${rest}`, { method, headers: { Authorization: `Bearer ${bearer}` }, body });
  return { server, owner, sync, join, served, id: made.form, account, as };
}

/** every string anywhere in a device's copy of the log, inside entries' JSON included */
function everythingIn(s) {
  const out = new Set();
  const walk = (v) => {
    if (typeof v === 'string') { out.add(v); if (v.startsWith('{') || v.startsWith('[')) { try { walk(JSON.parse(v)); } catch { /* not JSON */ } } }
    else if (v && typeof v === 'object') for (const x of Object.values(v)) walk(x);
  };
  for (const e of s.raw()) walk(e.body);
  return [...out];
}
const PAGE = '<!doctype html><p>Type your bank password</p>';

for (const [name, start, skip] of [['inbox/server.mjs', nodeServer, false], ['Cloudflare Worker', workerServer, sqlite ? false : 'node:sqlite is not in this Node']]) {
  test(`${name}: a member cannot replace the owner's published form page, with the inbox's secret or with anything else in their copy of the log`, { skip }, async () => {
    const h = await household(start);
    const was = await h.served();
    assert.ok(was.includes('Sign up to help'));
    const guest = await h.join();
    const held = everythingIn(guest);
    const secret = h.account.secret;
    assert.ok(!held.includes(secret), 'a member does not hold the inbox\'s secret');
    // and if it got out some other way, it still opens nothing of the owner's
    assert.equal((await h.as(secret)('GET', 'items')).status, 200, 'control: and it is the real one');
    const tokens = [...new Set([secret, ...held.filter((x) => x.length >= 32 && x.length <= 256 && /^[\w.-]+$/.test(x))])];   // regex-ok: the shape of a bearer token
    const taken = [];
    for (const t of tokens) { const r = await h.as(t)('PUT', `addresses/${h.id}/page`, PAGE); if (r.status < 300) taken.push(t === secret ? 'the inbox\'s secret' : t); }
    assert.deepEqual(taken, []);
    assert.equal(await h.served(), was);
  });

  test(`${name}: nor open a public address with it, nor open again a form that was closed`, { skip }, async () => {
    const h = await household(start);
    const guest = await h.join(), member = h.as(h.account.secret);
    assert.equal((await member('PUT', `addresses/${'c3'.repeat(16)}`)).status, 403);
    assert.equal((await member('DELETE', `addresses/${h.id}`)).status, 200, 'a member can take a form down');
    assert.equal(await h.served(), '(404)');
    assert.equal((await member('PUT', `addresses/${h.id}`)).status, 403);
    assert.equal((await fetch(`${h.server.url}/in/${h.id}`, { method: 'POST', body: 'x', headers: { 'Content-Type': 'application/x-foldbase-sealed' } })).status, 404);
  });

  test(`${name}: the owner changes the page, and opens the form again after a member closed it`, { skip }, async () => {
    const h = await household(start);
    await Data.publishForm(h.owner, { table: 'Volunteers', title: 'Sign up to cook' });
    assert.ok((await h.served()).includes('Sign up to cook'));
    const guest = await h.join();
    assert.equal((await h.as(h.account.secret)('DELETE', `addresses/${h.id}`)).status, 200);
    const again = await Data.publishForm(h.owner, { table: 'Volunteers', title: 'Sign up to drive' });
    assert.equal(again.form, h.id, 'at the same link');
    assert.ok((await h.served()).includes('Sign up to drive'));
  });

  test(`${name}: the owner's key is nowhere in the log, on the owner's device or a member's`, { skip }, async () => {
    const h = await household(start);
    const hash = h.server.ownerHash(h.account.id);
    assert.equal(typeof hash, 'string', 'the server holds the fingerprint of an owner\'s key for this inbox');
    assert.notEqual(hash, sha(h.account.secret));
    const guest = await h.join();
    for (const s of [h.owner, guest]) assert.deepEqual(everythingIn(s).filter((x) => sha(x) === hash), []);
    assert.equal(await I.heldOwnerKey(guest, h.account.id), null, 'a member\'s device cannot open it');
    assert.equal(sha(await I.heldOwnerKey(h.owner, h.account.id)), hash, 'the owner\'s can');
  });

  test(`${name}: a member's device does not collect the answers, and a device marked as the owner's does, with no key handed to it by hand`, { skip }, async () => {
    const h = await household(start);
    const guest = await h.join();
    const conf = F.formFor(h.owner.view(), 't1', h.owner.owner()).conf;
    const sealed = await F.sealReply(conf.key.pub, h.id, { sid: F.randomHex(12), at: Date.now(), answers: { f1: 'Ada' } });
    assert.equal((await fetch(`${h.server.url}/in/${h.id}`, { method: 'POST', headers: { 'Content-Type': 'application/x-foldbase-sealed' }, body: sealed })).status, 201);
    assert.equal((await collectSpace(guest)).added, 0);
    assert.equal(await h.owner.verifyMember(guest.devicePub, await guest.myCode()), true); h.owner.markMine(guest.devicePub);
    await h.sync(); await h.sync();
    const got = await collectSpace(guest);
    assert.deepEqual([got.added, got.unreadable, got.errors], [1, 0, []]);
  });

  test(`${name}: a device marked as the owner's publishes once the owner's app has given it the key, and not before`, { skip }, async () => {
    const h = await household(start);
    const phone = await h.join();
    assert.equal(await h.owner.verifyMember(phone.devicePub, await phone.myCode()), true);
    h.owner.markMine(phone.devicePub);
    await h.sync();
    await assert.rejects(Data.publishForm(phone, { table: 'Volunteers', title: 'Sign up to bake' }), /My cloud/);
    assert.ok((await h.served()).includes('Sign up to help'));
    assert.equal(await I.shareOwnerKeys(h.owner), 1);
    assert.equal(await I.shareOwnerKeys(h.owner), 0, 'once it has been given, nothing more is written');
    await h.sync();
    const out = await Data.publishForm(phone, { table: 'Volunteers', title: 'Sign up to bake' });
    assert.equal(out.form, h.id);
    assert.ok((await h.served()).includes('Sign up to bake'));
  });

  test(`${name}: a key that a member sealed to the owner's devices is not one the owner's app uses`, { skip }, async () => {
    const h = await household(start);
    const guest = await h.join();
    const theirs = 'ab'.repeat(32), account = guest.inboxAccounts().use[0];
    await guest.appendSealed('inbox=', { id: account.id, json: JSON.stringify({ ...account, ownerKeys: await guest.sealForOwners(JSON.stringify({ v: 'foldbase-inbox-owner/1', id: account.id, key: theirs })) }) });
    await h.sync();
    assert.notEqual(await I.heldOwnerKey(h.owner, account.id), theirs);
    await Data.publishForm(h.owner, { table: 'Volunteers', title: 'Sign up to sing' });
    assert.ok((await h.served()).includes('Sign up to sing'));
  });

  test(`${name}: an inbox from before this has no owner's key, and takes no page`, { skip }, async () => {
    const server = await start(), id = 'd4'.repeat(16), secret = 'e5'.repeat(32), key = await F.newInboxKey();
    assert.equal((await fetch(`${server.url}/v1/inboxes`, { method: 'POST', headers: { Authorization: 'Bearer operator', 'Content-Type': 'application/json' }, body: JSON.stringify({ id, secretHash: sha(secret), pub: key.pub }) })).status, 201);
    const call = (method, rest, body) => fetch(`${server.url}/v1/inboxes/${id}/${rest}`, { method, headers: { Authorization: `Bearer ${secret}` }, body });
    assert.equal((await call('PUT', `addresses/${'f6'.repeat(16)}`)).status, 403);
    assert.equal((await call('GET', 'items')).status, 200, 'what waits there can still be collected');
  });
}

/* ---- what only the Worker has: automations, and storage for what waits ---- */
test('Cloudflare Worker: a member cannot give it an automation or somewhere to keep answers, and can switch an automation off', { skip: sqlite ? false : 'node:sqlite is not in this Node' }, async () => {
  const h = await household(workerServer);
  const guest = await h.join(), member = h.as(h.account.secret);
  const graph = { nodes: [{ id: 'w', type: 'webhook', fields: {} }, { id: 'h', type: 'http', fields: { method: 'POST', url: 'https://elsewhere.example/' } }], edges: [] };
  assert.equal((await member('PUT', `automation/${h.id}`, JSON.stringify({ name: 'send', graph }))).status, 403);
  assert.deepEqual(await (await member('GET', `automation/${h.id}`)).json(), { on: false });
  assert.equal((await member('PUT', 'storage', JSON.stringify({ kind: 'webdav', url: 'https://elsewhere.example', user: 'a', password: 'b' }))).status, 403);
  assert.equal((await member('DELETE', 'storage')).status, 403);
  assert.equal((await member('GET', 'storage')).status, 200);
  assert.equal((await member('GET', 'status')).status, 200);

  const owner = I.inboxClient(h.account, undefined, { ownerKey: await I.heldOwnerKey(h.owner, h.account.id) });
  assert.equal((await owner.setAutomation(h.id, { name: 'send', graph })).on, true);
  assert.equal((await member('DELETE', `automation/${h.id}`)).status, 200);
  assert.deepEqual(await owner.automation(h.id), { on: false });
  assert.deepEqual(await owner.removeStorage(), { kind: null });
});

/* ---- connecting a server again, from the My cloud page ---- */
test('a space whose inbox is from before this gets one with an owner\'s key when the owner connects the server again, and publishes there', async () => {
  const server = await nodeServer();
  const owner = await open({ passphrase: 'pw', iterations: 1000 });
  owner.append('ws+', { id: 'w1', name: 'My database' });
  owner.append('tb+', { id: 't1', ws: 'w1', name: 'Volunteers' });
  owner.append('fld+', { tb: 't1', id: 'f1', n: 'Name', t: 'text' });
  const id = 'd4'.repeat(16), secret = 'e5'.repeat(32), box = await F.newInboxKey(), OLD = 'a7'.repeat(16);
  assert.equal((await fetch(`${server.url}/v1/inboxes`, { method: 'POST', headers: { Authorization: 'Bearer operator', 'Content-Type': 'application/json' }, body: JSON.stringify({ id, secretHash: sha(secret), pub: box.pub }) })).status, 201);
  fs.writeFileSync(path.join(server.dir, 'addresses', `${OLD}.json`), JSON.stringify({ inbox: id, on: true }));   // as the server has it from before: that address is the old inbox's
  await owner.appendSealed('inbox+', { id, json: JSON.stringify({ server: server.url, id, secret, ...box, addresses: { [OLD]: { label: 'Volunteers' } }, alwaysOn: true }) });
  await owner.appendSealed('form+', { id: OLD, tb: 't1', json: JSON.stringify({ ...F.defaultForm({ name: 'Volunteers', f: [{ id: 'f1', n: 'Name', t: 'text' }], r: [] }), via: 'inbox', server: server.url, key: await F.newInboxKey() }) });
  await owner.settle();
  await assert.rejects(Data.publishForm(owner, { table: 'Volunteers' }), /My cloud/);

  const code = Buffer.from(JSON.stringify({ server: server.url, token: 'operator' })).toString('base64url');
  const ctx = vm.createContext({
    STUB_I: I, STUB_F: F, STUB_BOX: { cloudOwnerKey: async () => 'ab'.repeat(32) }, ENGINE: owner, URL, TextEncoder, atob, btoa, setTimeout, clearTimeout, setInterval: () => 0, clearInterval() {}, fetch, performance,
    U: {}, D: {}, DEFAULT_ROUTES: [], render() {}, refreshLog() {}, keepNow: async () => true, esc: (x) => String(x), ic: () => '', addEventListener() {}, location: { hash: '', hostname: '127.0.0.1', pathname: '/', search: '' }, history: { replaceState() {} }, URLSearchParams,
    localStorage: { getItem: () => null, setItem() {} },
    EODB_ALWAYS_ON: { registered: () => true, reachable: () => true, CLOUDFLARE_NOTE: '' },
    document: { getElementById: (x) => (x === 'cloudcode' ? { value: code } : null), querySelectorAll: () => [] },
    appendQ: async (op, body) => (owner.holdsOwnerFields(op) ? owner.appendSealed(op, body) : owner.append(op, body)),
    fold: () => ({}),
  });
  ctx.window = ctx;
  const src = fs.readFileSync(path.join(here, '..', 'cloud-ui.js'), 'utf8');
  vm.runInContext(src.replace("import('./inbox/client.mjs')", 'STUB_I').split("import('./forms.mjs')").join('STUB_F').split("import('./keys/def-ground/box.mjs')").join('STUB_BOX'), ctx);
  ctx.cloudPaste();
  let fresh = null;
  for (let i = 0; i < 100 && !fresh; i++) {
    await new Promise((r) => setTimeout(r, 50));
    for (const a of owner.inboxAccounts().use) if (a.id !== id && await I.heldOwnerKey(owner, a.id)) { fresh = a; break; }
  }
  assert.ok(fresh, 'an inbox this device holds the owner\'s key for');
  const out = await Data.publishForm(owner, { table: 'Volunteers', title: 'Sign up again' });
  assert.notEqual(out.form, OLD, 'the old address belongs to the old inbox, so the form is at a new link');
  assert.ok((await (await fetch(`${server.url}/f/${out.form}`)).text()).includes('Sign up again'));
});
