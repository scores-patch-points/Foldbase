// the blind inbox, and a screenless node emptying it into a space
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from '../inbox/server.mjs';
import { newInbox, inboxClient, addressSource } from '../inbox/client.mjs';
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
  for (const f of walk(dir)) { const t = fs.readFileSync(f, 'utf8'); for (const s of ['SECRET-42', '203.0.113.77', 'SECRET-AGENT', 'sig-1', account.secret, account.priv.d]) assert.ok(!t.includes(s), `${s} in ${f}`); }
  const [item] = await c.items(), got = await F.openSealed(account.priv, A, await c.get(item.name));
  assert.equal(got.text, '{"amount":"SECRET-42"}'); assert.deepEqual(got.headers, { 'stripe-signature': 'sig-1' });
  assert.equal(item.at % 3600_000, 0, 'only the hour is kept');
});

test('what is sealed is padded to a standard size', async () => {
  const k = await F.newInboxKey(), a = await F.sealReply(k.pub, A, { t: 'x' }), b = await F.sealReply(k.pub, A, { t: 'x'.repeat(3000) });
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
  space.append('form+', { id: FORM, tb: 't1', json: JSON.stringify(conf) });
  space.append('inbox+', { id: account.id, json: JSON.stringify(account) });

  await post(url, await F.sealReply(key.pub, FORM, { sid: F.randomHex(12), answers: { f1: 'Ada' } }), { 'Content-Type': 'application/x-foldbase-sealed' }, FORM);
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
