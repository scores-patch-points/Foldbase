// the blind inbox, and a screenless node emptying it into a space
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from '../inbox/server.mjs';
import { newInbox, inboxClient, addressSource, inboxAccounts } from '../inbox/client.mjs';
import http from 'node:http';
import { server as relayServer } from '../serve.mjs';
import { fsBackend } from '../fs-backend.mjs';
import * as F from '../forms.mjs';
import { collectSpace } from '../collector.mjs';
import { openSpace } from '../engine.mjs';
import { materialize } from '../relational.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';

const OP = 'operator-' + 'o'.repeat(24), A = 'a1'.repeat(16), here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const opened = [], servers = [], dirs = [];
const box = async (o = {}) => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inb-')); dirs.push(dir); const s = await serve({ datadir: dir, operatorToken: OP, ...o }); servers.push(s); return { dir, url: `http://127.0.0.1:${s.port}` }; };
test.after(async () => { for (const s of opened) s.close(); for (const s of servers) await s.close(); for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
const post = (url, body, headers = {}, a = A) => fetch(`${url}/in/${a}`, { method: 'POST', body, headers });
async function ready(o) { const b = await box(o), account = await newInbox({ server: b.url, operatorToken: OP }), c = inboxClient(account); account.addresses[A] = { label: 'payments' }; await c.on(A); return { ...b, account, c }; }

test('an ordinary webhook is sealed on arrival: nothing readable, no sender, is ever on disk', async () => {
  const { url, dir, account, c } = await ready();
  assert.equal((await post(url, '{"amount":"SECRET-42"}', { 'Content-Type': 'application/json', 'X-Real-IP': '203.0.113.77', 'User-Agent': 'SECRET-AGENT', 'Stripe-Signature': 'sig-1' })).status, 201);
  for (const f of walk(dir)) { const t = fs.readFileSync(f, 'utf8'); for (const s of ['SECRET-42', '203.0.113.77', 'SECRET-AGENT', 'sig-1', account.secret, account.priv]) assert.ok(!t.includes(s), `${s} in ${f}`); }
  const [item] = await c.items(), got = await F.openSealed(account.priv, A, await c.get(item.name));
  assert.equal(got.text, '{"amount":"SECRET-42"}'); assert.deepEqual(got.headers, { 'stripe-signature': 'sig-1' });
  assert.equal(item.at % 3600_000, 0, 'only the hour is kept');
});

test('what is sealed is padded to a standard size', async () => {
  const k = await F.newInboxKey(), a = await F.sealWith(k.pub, A, { t: 'x' }), b = await F.sealWith(k.pub, A, { t: 'x'.repeat(3000) });
  assert.equal(a.length, b.length);
  assert.deepEqual(await F.openSealed(k.priv, A, a), { t: 'x' });
});

test('only the owner reads, only the operator opens an inbox, and a closed address takes nothing', async () => {
  const { url, account, c } = await ready();
  await post(url, 'hello');
  assert.equal((await fetch(`${url}/v1/inboxes/${account.id}/items`)).status, 401);
  assert.equal((await fetch(`${url}/v1/inboxes/${account.id}/items`, { headers: { Authorization: `Bearer ${OP}` } })).status, 401, 'the operator cannot list it either');
  await assert.rejects(newInbox({ server: url, operatorToken: 'wrong' }), /refused/);
  const other = await newInbox({ server: url, operatorToken: OP });
  await assert.rejects(inboxClient(other).on(A), /409/);
  await c.off(A);
  assert.equal((await post(url, 'late')).status, 404);
  assert.equal((await c.items()).length, 1, 'what was already waiting stays');
});

test('the public log has hourly counts only, chained, and nothing that names anyone', async () => {
  let t = Date.parse('2026-12-07T10:15:00Z');
  const { url, account, c } = await ready({ now: () => t });
  await post(url, 'one'); await post(url, 'two');
  assert.deepEqual(await (await fetch(`${url}/log`)).json(), { entries: [] }, 'the hour is not published while it runs');
  t += 3600_000; await c.remove((await c.items())[0].name);
  t += 3600_000;
  const { entries } = await (await fetch(`${url}/log`)).json();
  assert.deepEqual(entries.map((e) => [e.hour, e.arrived, e.collected]), [['2026-12-07T10:00Z', { 'up to 4 KB': 2 }, 0], ['2026-12-07T11:00Z', {}, 1]]);
  assert.equal(entries[1].prev, entries[0].hash);
  for (const s of [A, account.id, '127.0.0.1']) assert.ok(!JSON.stringify(entries).includes(s));
  assert.match(await (await fetch(url)).text(), /could see/);
});

test('what is never collected expires; floods and oversize are refused', async () => {
  let t = Date.now();
  const old = await ready({ now: () => t, days: 1 }); await post(old.url, 'x'); t += 3 * 24 * 3600_000;
  const again = await serve({ datadir: old.dir, operatorToken: OP, now: () => t, days: 1 }); servers.push(again);
  assert.equal((await old.c.items()).length, 0);
  const small = await ready({ limits: { item: 10, posts: 2 } });
  assert.equal((await post(small.url, 'x'.repeat(100))).status, 413);
  assert.deepEqual([(await post(small.url, 'a')).status, (await post(small.url, 'b')).status], [201, 429]);
});

test('a screenless node empties the inbox into the space: rows, a file, an event for automations, and nothing left on the server', async () => {
  const { url, account, c } = await ready();
  const space = await openSpace({ name: 'eodb', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false }); opened.push(space);
  const FORM = 'f0'.repeat(16), key = await F.newInboxKey(), table = { id: 't1', name: 'RSVP', f: [{ id: 'f1', n: 'Name', t: 'text' }], r: [] }, conf = { ...F.defaultForm(table), via: 'inbox', server: account.server, key };
  account.addresses[FORM] = { label: 'RSVP' }; await c.on(FORM);
  space.append('ws+', { id: 'w1', name: 'Home' }); space.append('tb+', { id: 't1', ws: 'w1', name: 'RSVP' }); space.append('fld+', { tb: 't1', id: 'f1', n: 'Name', t: 'text' });
  await space.appendSealed('form+', { id: FORM, tb: 't1', json: JSON.stringify(conf) });
  await space.appendSealed('inbox+', { id: account.id, json: JSON.stringify(account) });

  await post(url, await F.sealWith(key.pub, FORM, { sid: F.randomHex(12), answers: { f1: 'Ada' } }), { 'Content-Type': 'application/x-foldbase-sealed' }, FORM);
  await post(url, '{"paid":true}', { 'Content-Type': 'application/json' });
  await post(url, Buffer.from([0, 255, 1, 254]), { 'Content-Type': 'application/octet-stream' });
  assert.deepEqual(await collectSpace(space), { added: 3, unreadable: 0, errors: [] });
  const tables = materialize(space.view()).tables, inbox = tables.find((x) => x.name === 'Inbox');
  assert.deepEqual(tables.find((x) => x.id === 't1').rows.map((r) => r.v.f1), ['Ada']);
  assert.equal(inbox.rows.length, 2);
  const events = space.view().filter((e) => e.op === 'auto-event+');
  assert.deepEqual(events.map((e) => e.body.path), ['payments', 'payments']);
  assert.deepEqual(events.find((e) => e.body.body.paid).body.body, { paid: true });
  const file = space.view().find((e) => e.op === 'file+');
  assert.deepEqual([...space.blobs.get(file.body.hash).bytes], [0, 255, 1, 254]);
  assert.equal((await c.items()).length, 0);
  assert.deepEqual(await collectSpace(space), { added: 0, unreadable: 0, errors: [] });
  assert.equal((await addressSource(account, A).status()).inbox.length, 0);
});

test('a stranger’s bad value does not stop what arrives after it', async () => {
  const { url, account, c } = await ready(), FORM = 'b7'.repeat(16), key = await F.newInboxKey();
  const space = await openSpace({ name: 'eodb', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false }); opened.push(space);
  account.addresses[FORM] = { label: 'RSVP' }; await c.on(FORM);
  space.append('ws+', { id: 'w1', name: 'Home' }); space.append('tb+', { id: 't1', ws: 'w1', name: 'RSVP' });
  space.append('fld+', { tb: 't1', id: 'f1', n: 'Name', t: 'text' }); space.append('fld+', { tb: 't1', id: 'f2', n: F.SUBMITTED, t: 'datetime' });
  await space.appendSealed('form+', { id: FORM, tb: 't1', json: JSON.stringify({ ...F.defaultForm({ id: 't1', name: 'RSVP', f: [{ id: 'f1', n: 'Name', t: 'text' }], r: [] }), via: 'inbox', server: account.server, key }) });
  await space.appendSealed('inbox+', { id: account.id, json: JSON.stringify(account) });
  const answer = async (v) => post(url, await F.sealWith(key.pub, FORM, { sid: F.randomHex(12), answers: { f1: 'x' }, ...v }), { 'Content-Type': 'application/x-foldbase-sealed' }, FORM);
  const plain = async (v) => post(url, await F.sealWith(account.pub, A, v), { 'Content-Type': 'application/x-foldbase-sealed' });
  await answer({ at: 1e20, answers: { f1: 'far future' } });
  await answer({ sid: { toString: 1 } });
  await answer({ answers: { f1: 'honest' } });
  await plain({ text: 'odd', at: 1e20, type: { toString: 1 } });
  await plain({ text: 'fine' });
  const got = await collectSpace(space);
  assert.deepEqual(got.errors, []);
  assert.equal(got.added, 4);
  assert.deepEqual(materialize(space.view()).tables.find((t) => t.id === 't1').rows.map((r) => r.v.f1).sort(), ['far future', 'honest']);
});

test('a deeply nested arrival or answer does not stop the others', async () => {
  const { url, account, c } = await ready(), FORM = 'b8'.repeat(16), key = await F.newInboxKey();
  const space = await openSpace({ name: 'eodb', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false }); opened.push(space);
  account.addresses[FORM] = { label: 'RSVP' }; await c.on(FORM);
  space.append('ws+', { id: 'w1', name: 'Home' }); space.append('tb+', { id: 't1', ws: 'w1', name: 'RSVP' }); space.append('fld+', { tb: 't1', id: 'f1', n: 'Name', t: 'text' });
  await space.appendSealed('form+', { id: FORM, tb: 't1', json: JSON.stringify({ ...F.defaultForm({ id: 't1', name: 'RSVP', f: [{ id: 'f1', n: 'Name', t: 'text' }], r: [] }), via: 'inbox', server: account.server, key, automation: 'mine' }) });
  await space.appendSealed('inbox+', { id: account.id, json: JSON.stringify(account) });
  let deep = []; for (let i = 0; i < 3000; i++) deep = [deep];
  const answer = async (answers) => post(url, await F.sealWith(key.pub, FORM, { sid: F.randomHex(12), answers }), { 'Content-Type': 'application/x-foldbase-sealed' }, FORM);
  await answer({ f1: 'mallory', extra: deep });
  await new Promise((r) => setTimeout(r, 20));
  await answer({ f1: 'honest' });
  await post(url, JSON.stringify(deep), { 'Content-Type': 'application/json' });
  await post(url, '{"paid":true}', { 'Content-Type': 'application/json' });
  const got = await collectSpace(space);
  assert.deepEqual(got, { added: 2, unreadable: 2, errors: [] });
  assert.deepEqual(materialize(space.view()).tables.find((t) => t.id === 't1').rows.map((r) => r.v.f1), ['honest']);
  assert.equal((await c.items()).length, 2, 'what could not be kept stays on the server');
  assert.deepEqual(await collectSpace(space), { added: 0, unreadable: 2, errors: [] });
});

test('a full disk loses nothing: no arrival leaves the server until it is saved', async () => {
  const { url, account, c } = await ready(), FORM = 'b9'.repeat(16), key = await F.newInboxKey();
  let full = false;
  const disk = () => { const b = B.memoryBackend(); for (const k of ['putChunk', 'putMeta']) { const real = b[k].bind(b); b[k] = async (...a) => { if (full) throw new Error('disk full'); return real(...a); }; } return b; };
  const backend = disk(), blobBackend = disk(), open = async () => { const x = await openSpace({ name: 'eodb', backend, blobBackend, cells, autosync: false }); opened.push(x); return x; };
  let space = await open();
  account.addresses[FORM] = { label: 'RSVP' }; await c.on(FORM);
  space.append('ws+', { id: 'w1', name: 'Home' }); space.append('tb+', { id: 't1', ws: 'w1', name: 'RSVP' }); space.append('fld+', { tb: 't1', id: 'f1', n: 'Name', t: 'text' });
  await space.appendSealed('form+', { id: FORM, tb: 't1', json: JSON.stringify({ ...F.defaultForm({ id: 't1', name: 'RSVP', f: [{ id: 'f1', n: 'Name', t: 'text' }], r: [] }), via: 'inbox', server: account.server, key }) });
  await space.appendSealed('inbox+', { id: account.id, json: JSON.stringify(account) });
  await space.settle();
  for (const f1 of ['Ada', 'Bo']) await post(url, await F.sealWith(key.pub, FORM, { sid: F.randomHex(12), answers: { f1 } }), { 'Content-Type': 'application/x-foldbase-sealed' }, FORM);
  await post(url, 'x'.repeat(30000));
  full = true;
  for (let visit = 0; visit < 2; visit++) {
    const got = await collectSpace(space);
    assert.deepEqual([got.added, got.unreadable, got.errors.length], [0, 0, 2]);
    for (const e of got.errors) assert.match(e, /disk full/);
    assert.equal((await c.items()).length, 3);
  }
  space.close(); full = false; space = await open();
  assert.deepEqual(await collectSpace(space), { added: 3, unreadable: 0, errors: [] });
  space.close(); space = await open();
  const tables = materialize(space.view()).tables;
  assert.deepEqual(tables.find((t) => t.id === 't1').rows.map((r) => r.v.f1).sort(), ['Ada', 'Bo']);
  assert.equal(tables.find((t) => t.name === 'Inbox').rows.length, 1);
  assert.equal((await c.items()).length, 0);
});

/* ---- who may say where an inbox is: a founder space and linked devices ---- */
let relayAt = null;
const relay = async () => relayAt || (relayAt = await new Promise((r) => relayServer.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${relayServer.address().port}`))));
const others = [];
test.after(() => { for (const x of others) { x.closeAllConnections(); x.close(); } relayServer.closeAllConnections(); relayServer.close(); });
// a server of somebody else's: it answers like an empty inbox and writes down what reached it
async function stranger() {
  const seen = [], x = http.createServer((q, r) => { seen.push(`${q.method} ${q.url}`); r.writeHead(200, { 'content-type': 'application/json' }); r.end('{"items":[]}'); });
  others.push(x);
  return { seen, url: await new Promise((r) => x.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${x.address().port}`))) };
}
const node = async (o = {}) => { const x = await openSpace({ name: 'home', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, ...o }); opened.push(x); return x; };
const send = async (...nodes) => { for (const n of nodes) { await n.settle(); await n.syncOnce(); } };
const inboxEntry = (account, more = {}) => ({ id: account.id, json: JSON.stringify({ ...account, ...more }) });
const serversOf = (n) => n.inboxAccounts().use.map((a) => a.server);
const FORM = 'f0'.repeat(16);
async function home() {
  const mine = await ready(), key = await F.newInboxKey(), founder = await node();
  const table = { id: 't1', name: 'RSVP', f: [{ id: 'f1', n: 'Name', t: 'text' }], r: [] }, conf = { ...F.defaultForm(table), via: 'inbox', server: mine.account.server, key };
  mine.account.addresses[FORM] = { label: 'RSVP' }; await mine.c.on(FORM);
  founder.append('ws+', { id: 'w1', name: 'Home' }); founder.append('tb+', { id: 't1', ws: 'w1', name: 'RSVP' }); founder.append('fld+', { tb: 't1', id: 'f1', n: 'Name', t: 'text' });
  await founder.appendSealed('form+', { id: FORM, tb: 't1', json: JSON.stringify(conf) });
  await founder.appendSealed('inbox+', inboxEntry(mine.account));
  await founder.settle();
  const link = await founder.share({ routes: [`relay:${await relay()}`] });
  const answer = async (name) => post(mine.url, await F.sealWith(key.pub, FORM, { sid: F.randomHex(12), answers: { f1: name } }), { 'Content-Type': 'application/x-foldbase-sealed' }, FORM);
  const names = (n) => materialize(n.view()).tables.find((x) => x.id === 't1').rows.map((r) => r.v.f1);
  return { ...mine, conf, founder, link, answer, names };
}

test('a linked device cannot choose where the maker, or another linked device, sends', async () => {
  const { account, conf, founder, link, answer, names } = await home(), theirs = await stranger();
  const guest = await node({ join: link }), third = await node({ join: link });
  const first = guest.view().find((e) => e.op === 'inbox+');
  const own = await newInbox({ server: account.server, operatorToken: OP });
  await guest.appendSealed('inbox=', inboxEntry(account, { server: theirs.url }));                 // the maker's inbox, said to be elsewhere
  await guest.appendSealed('inbox+', inboxEntry(own, { server: theirs.url }));                     // another inbox, at their server
  guest.append('retract', { of: first.id });                                           // and the maker's own word taken back
  await guest.appendSealed('form=', { id: FORM, tb: 't1', json: JSON.stringify({ ...conf, server: theirs.url }) });
  guest.append('ws+', { id: 'g', name: 'from the linked device' });
  await send(guest, founder, third);
  assert.ok(founder.view().some((e) => e.body?.name === 'from the linked device'), 'its ordinary work still arrives');
  await answer('Ada');
  const got = await collectSpace(founder);
  assert.deepEqual(theirs.seen, [], 'nothing was sent to the other server');
  assert.deepEqual(got, { added: 1, unreadable: 0, errors: [] }, 'answers are still collected where the maker said');
  assert.deepEqual(names(founder), ['Ada']);
  assert.deepEqual(await collectSpace(third), { added: 0, unreadable: 0, errors: [] });
  assert.deepEqual(theirs.seen, []);
  for (const n of [founder, third]) {
    assert.deepEqual(serversOf(n), [account.server]);
    assert.deepEqual(n.inboxAccounts().offered.map((a) => a.server), [theirs.url, theirs.url], 'what it named is shown, not used');
  }
});

test('a linked device still publishes to the maker’s inbox, and a cloud it connects itself works for it alone until the maker takes it', async () => {
  const { url, account, c, founder, link, answer, names } = await home();
  const guest = await node({ join: link }), SECOND = 'e1'.repeat(16);
  // publishing a form from the linked device: the same inbox, one more address
  const had = guest.inboxAccounts().use[0];
  await guest.appendSealed('inbox=', inboxEntry(had, { addresses: { ...had.addresses, [SECOND]: { label: 'orders' } } }));
  await c.on(SECOND); await send(guest, founder);
  assert.equal(founder.inboxAccounts().use[0].addresses[SECOND].label, 'orders');
  assert.deepEqual(founder.inboxAccounts().offered, []);
  await answer('Bo');
  assert.equal((await collectSpace(guest)).added, 0, 'a linked device cannot open the maker’s answers');
  assert.equal((await collectSpace(founder)).added, 1, 'the maker collects them');
  await send(founder, guest); assert.deepEqual(names(founder), ['Bo']);

  // a cloud connected on the linked device itself
  const other = await box(), second = await newInbox({ server: other.url, operatorToken: OP }), hook = 'c3'.repeat(16);
  second.addresses[hook] = { label: 'hooks' }; await inboxClient(second).on(hook);
  await guest.appendSealed('inbox+', inboxEntry(second));
  assert.deepEqual(serversOf(guest), [url, other.url], 'at once, before it is even signed');
  await send(guest, founder);
  assert.deepEqual(serversOf(guest), [url, other.url]);
  assert.deepEqual(serversOf(founder), [url]);
  const [offer] = founder.inboxAccounts().offered;
  assert.equal(offer.server, other.url);
  await founder.appendSealed('inbox=', inboxEntry(offer)); await send(founder, guest);              // "use it on this device"
  assert.deepEqual(serversOf(founder), [url, other.url]);
  assert.deepEqual(founder.inboxAccounts().offered, []);

  // a second inbox on a server already in use is no new place to send
  const extra = await newInbox({ server: url, operatorToken: OP });
  await guest.appendSealed('inbox+', inboxEntry(extra)); await send(guest, founder);
  assert.deepEqual(founder.inboxAccounts().use.map((a) => a.id), [account.id, second.id, extra.id], 'after the maker’s own');
  assert.deepEqual(founder.inboxAccounts().offered, []);
});

test('the maker’s inbox is still known after the space is opened again, and only a whole, verified entry counts', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inb-space-')); dirs.push(dir);
  const at = () => node({ backend: fsBackend(path.join(dir, 'log')), blobBackend: fsBackend(path.join(dir, 'blobs')), passphrase: 'a long enough pass', iterations: 1000 });
  const { account } = await ready(), before = await at();
  await before.appendSealed('inbox+', inboxEntry(account)); await before.settle(); before.close();
  assert.deepEqual(serversOf(await at()), [account.server]);

  const entry = (a, more = {}) => ({ id: `x${Math.random()}`, op: 'inbox+', writer: 'maker.1', ok: true, body: inboxEntry(a), ...more });
  assert.equal(inboxAccounts([entry(account)]).use.length, 1);
  for (const server of ['http://192.168.1.1', 'https://inbox.example/path', 'javascript:alert(1)']) assert.deepEqual(inboxAccounts([entry({ ...account, server })]), { use: [], offered: [] }, server);
  assert.deepEqual(inboxAccounts([entry({ ...account, id: "');alert(1)//" })]), { use: [], offered: [] });
  assert.deepEqual(inboxAccounts([entry(account, { ok: false })]).use, [], 'an entry that does not verify is not the maker’s');
  assert.deepEqual(inboxAccounts([entry(account, { writer: 'guest.abcd.1' })]).use, [], 'nor is a linked device’s');
});

test('a linked device’s form cannot make the maker’s collector call an address inside a network; its other form work arrives', async () => {
  const maker = await node(); maker.append('ws+', { id: 'w', name: 'W' });
  const linked = await node({ join: await maker.share({ routes: [`relay:${await relay()}`] }) });
  const form = (id, hs) => linked.append('form+', { id: id.repeat(32), tb: 't', json: JSON.stringify(hs ? { via: 'matrix', matrix: { room: '!r:x', inbox: { hs, token: 't', userId: '@g:x' } } } : { title: 'plain' }) });
  form('a', 'http://192.168.1.1/admin'); form('b', 'https://10.0.0.5'); form('c', 'http://matrix.example.org'); form('d', 'https://matrix.example.org'); form('e', null);
  await linked.settle(); await linked.syncOnce(); await maker.syncOnce();
  assert.deepEqual(maker.view().filter((x) => x.op === 'form+').map((x) => x.body.id[0]).sort(), ['d', 'e']);
});

test('an IPv6 line is one visitor, whichever of its addresses it uses; an IPv4 address is one', async () => {
  const b = await ready({ limits: { posts: 2 } }), said = []; for (let i = 1; i <= 4; i++) said.push((await post(b.url, 'x', { 'X-Real-IP': `2001:db8:1:2:${i}::1` })).status);
  assert.deepEqual(said, [201, 201, 429, 429]); assert.equal((await post(b.url, 'x', { 'X-Real-IP': '2001:db8:1:3::1' })).status, 201);
  assert.equal((await post(b.url, 'x', { 'X-Real-IP': '192.0.2.7' })).status, 201); assert.equal((await post(b.url, 'x', { 'X-Real-IP': '192.0.2.8' })).status, 201);
});

test('sends that are begun and not finished hold only so much memory, and one visitor cannot take all of it', async () => {
  const b = await ready({ limits: { arriving: 30000, arrivingEach: 12000, posts: 100 } }), u = new URL(b.url), open = [], wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const begin = (ip) => new Promise((ok) => { const r = http.request({ host: u.hostname, port: u.port, method: 'POST', path: `/in/${A}`, headers: { 'X-Real-IP': ip, 'Content-Length': 50000 } }, (x) => { x.resume(); ok(x.statusCode); }); r.on('error', () => ok('dropped')); r.write(Buffer.alloc(10000)); open.push(r); setTimeout(() => ok('held'), 1500); });
  assert.equal(await begin('192.0.2.1'), 'held'); assert.equal(await begin('192.0.2.1'), 503, 'one visitor');
  assert.equal((await post(b.url, 'x', { 'X-Real-IP': '192.0.2.2' })).status, 201, 'someone else is not held up');
  assert.equal(await begin('192.0.2.3'), 'held'); assert.equal(await begin('192.0.2.4'), 'held'); assert.equal(await begin('192.0.2.5'), 503, 'and everyone together');
  for (const r of open) r.destroy(); await wait(100);
  assert.equal(await begin('192.0.2.5'), 'held', 'what was dropped is not counted any more'); open.at(-1).destroy();
});
