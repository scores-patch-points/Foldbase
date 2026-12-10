// The Gmail route against a stand-in for Gmail's calls (the real service needs the person's own client id and sign-in): what is written, where it goes, how a big
// object is cut across messages, and that nothing readable is left in them.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { gmailCarrier, shardMessage, readShard, readSnippet, LABEL } from '../gmail.mjs';

/** a stand-in: labels, insert, threads.list (with snippets, paged), messages.get(raw), trash. `inbox` messages would carry INBOX; ours must not. */
function standIn({ page = 500, snippetLen = 100 } = {}) {
  const labels = [], messages = [], log = [], flaky = { fail429: 0, failShard0: 0 };
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x'), chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const json = (o, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
      if (req.headers.authorization !== 'Bearer ok') { res.writeHead(401); return res.end(); }
      if (flaky.fail429 > 0) { flaky.fail429--; return json({ error: 'rate' }, 429); }
      const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : null, p = u.pathname.replace('/gmail/v1/users/me', '');
      if (req.method === 'GET' && p === '/profile') return json({ emailAddress: 'person@example.invalid' });
      if (req.method === 'GET' && p === '/labels') return json({ labels: labels.map((l) => ({ id: l.id, name: l.name })) });
      if (req.method === 'POST' && p === '/labels') { const l = { id: `Label_${labels.length + 1}`, ...body }; labels.push(l); return json({ id: l.id, name: l.name }); }
      if (req.method === 'POST' && p === '/messages') {
        const raw = Buffer.from(body.raw.replaceAll('-', '+').replaceAll('_', '/'), 'base64').toString('latin1');
        const place = /X-Foldbase: 1 \S+ (\d+)\//.exec(raw);
        if (flaky.failShard0 > 0 && place && place[1] === '0') { flaky.failShard0--; return json({ error: 'down' }, 400); }
        const text = /Content-Type: text\/plain; charset=utf-8\r\n\r\n([\s\S]*?)\r\n\r\n/.exec(raw)[1].replace(/\r\n/g, ' ');
        const m = { id: `m${messages.length + 1}`, raw: body.raw, labelIds: body.labelIds, snippet: text.slice(0, snippetLen).replace(/&/g, '&amp;').replace(/'/g, '&#39;'), trashed: false, text };
        messages.push(m); log.push({ place: place && place[1], labelIds: body.labelIds }); return json({ id: m.id, threadId: m.id });
      }
      if (req.method === 'GET' && p === '/threads') {
        const mine = messages.filter((m) => !m.trashed && m.labelIds.includes(u.searchParams.get('labelIds'))), from = Number(u.searchParams.get('pageToken') || 0);
        const slice = mine.slice(from, from + page); return json({ threads: slice.map((m) => ({ id: m.id, snippet: m.snippet })), nextPageToken: from + page < mine.length ? String(from + page) : undefined });
      }
      const one = /^\/messages\/(\w+)(\/trash)?$/.exec(p);
      if (one && req.method === 'GET') { const m = messages.find((x) => x.id === one[1]); return m && !m.trashed ? json({ id: m.id, raw: m.raw }) : json({ error: 'gone' }, 404); }
      if (one && one[2] && req.method === 'POST') { const m = messages.find((x) => x.id === one[1]); if (m) m.trashed = true; return json({ id: one[1] }); }
      json({ error: 'unknown' }, 404);
    });
  });
  return { server, labels, messages, log, flaky };
}
const listen = (s) => new Promise((r) => s.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${s.address().port}`)));
const ID = '123-abc.apps.googleusercontent.com';
const servers = [];
after(() => { for (const s of servers) { s.closeAllConnections(); s.close(); } });
async function start(opts, cOpts = {}) { const g = standIn(opts); servers.push(g.server); const api = await listen(g.server); return { g, c: gmailCarrier(ID, { token: () => 'ok', api, fresh: 0, ...cOpts }) }; }
const random = (n) => crypto.getRandomValues(new Uint8Array(n));
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

test('a small object is one message in a hidden label, never in the inbox, and reads back whole', async () => {
  const { g, c } = await start(); const data = random(2000);
  await c.putNew('seg-one.seg', data);
  assert.equal(g.labels.length, 1); assert.equal(g.labels[0].name, LABEL); assert.equal(g.labels[0].labelListVisibility, 'labelHide'); assert.equal(g.labels[0].messageListVisibility, 'hide');
  assert.equal(g.messages.length, 1); assert.deepEqual(g.messages[0].labelIds, ['Label_1'], 'only our label: no INBOX, no UNREAD');
  assert.deepEqual(await c.list(), ['seg-one.seg']); assert.ok(same(await c.get('seg-one.seg'), data));
  assert.ok(!g.messages[0].text.includes('seg-one') === false, 'the text part names the object, which is how a listing finds it');
});

test('a big object is cut across messages, shard 0 is written last, and it reads back identical', async () => {
  const { g, c } = await start({}, { shard: 1000 }); const data = random(5300);
  await c.putNew('big.seg', data);
  assert.equal(g.messages.length, 6); assert.deepEqual(g.log.map((x) => x.place), ['1', '2', '3', '4', '5', '0'], 'the first shard goes in last');
  assert.deepEqual(await c.list(), ['big.seg'], 'six messages, one object');
  assert.ok(same(await c.get('big.seg'), data));
});

test('an object that was not finished does not exist, and writing it again finishes it', async () => {
  const { g, c } = await start({}, { shard: 1000, retries: 0 }); const data = random(3500);
  g.flaky.failShard0 = 1;
  await assert.rejects(c.putNew('half.seg', data), /would not save/);
  assert.ok(g.messages.length > 0, 'its other shards are there'); assert.deepEqual(await c.list(), [], 'but without shard 0 there is no object');
  assert.equal(await c.get('half.seg'), null);
  await c.putNew('half.seg', data); assert.ok(same(await c.get('half.seg'), data));
});

test('nothing in a message is readable: the bytes are only as sealed as they arrived, and the text names only the object', async () => {
  const { g, c } = await start(); const secret = new TextEncoder().encode('SECRET RECORD OF A GRANT'.repeat(20)), sealed = random(secret.length);
  await c.putNew('x.seg', sealed);
  const raw = Buffer.from(g.messages[0].raw.replaceAll('-', '+').replaceAll('_', '/'), 'base64').toString('latin1');
  assert.ok(!raw.includes('SECRET')); assert.match(raw, /Subject: Foldbase locked data/); assert.ok(!/From:.*@(gmail|google)/.test(raw));
});

test('a name too long for the snippet is still found, by reading the message', async () => {
  const { c } = await start({ snippetLen: 40 }); const name = `${'a'.repeat(100)}.seg`, data = random(500);
  await c.putNew(name, data); assert.deepEqual(await c.list(), [name]); assert.ok(same(await c.get(name), data));
});

test('a listing pages through everything Gmail holds', async () => {
  const { c } = await start({ page: 2 }); for (let i = 0; i < 7; i++) await c.putNew(`n${i}.seg`, random(100));
  assert.deepEqual((await c.list()).sort(), ['n0.seg', 'n1.seg', 'n2.seg', 'n3.seg', 'n4.seg', 'n5.seg', 'n6.seg']);
});

test('create-only: the same bytes again is fine, different bytes under the same name are refused', async () => {
  const { c } = await start(); const a = random(300); await c.putNew('same.seg', a); await c.putNew('same.seg', a);
  await assert.rejects(c.putNew('same.seg', random(300)), (e) => e.status === 409);
  await assert.rejects(c.putNew('has space.seg', a), /not a name/);
});

test('deleting moves every shard to the trash and the object is gone at once', async () => {
  const { g, c } = await start({}, { shard: 1000 }); await c.putNew('gone.seg', random(2500)); await c.putNew('stay.seg', random(100));
  await c.del('gone.seg'); assert.deepEqual(await c.list(), ['stay.seg']); assert.equal(g.messages.filter((m) => m.trashed).length, 3); assert.equal(await c.get('gone.seg'), null);
  await c.del('never-was.seg');
});

test('a changed message is caught by its checksum', async () => {
  const { g, c } = await start(); const data = random(400); await c.putNew('t.seg', data);
  const raw = Buffer.from(g.messages[0].raw.replaceAll('-', '+').replaceAll('_', '/'), 'base64').toString('latin1').replace('Content-Transfer-Encoding: base64\r\nContent-Disposition: attachment; filename="locked.bin"\r\n\r\n', (m) => `${m}AAAA`);
  g.messages[0].raw = Buffer.from(raw, 'latin1').toString('base64').replaceAll('+', '-').replaceAll('/', '_');
  await assert.rejects(c.get('t.seg'), /checksum/);
});

test('signed out says so; a rejected token is forgotten; a busy Gmail is retried', async () => {
  const { g } = await start(); const api = `http://127.0.0.1:${g.server.address().port}`;
  await assert.rejects(gmailCarrier(ID, { token: () => null, api }).list(), /sign in to Gmail/);
  await assert.rejects(gmailCarrier(ID, { token: () => 'wrong', api }).list(), /sign in to Gmail/);
  g.flaky.fail429 = 2; const c = gmailCarrier(ID, { token: () => 'ok', api, fresh: 0 }); assert.deepEqual(await c.list(), []);
});

test('shard messages and snippets read back the way they were written', async () => {
  const bytes = random(1234), whole = 'w'.repeat(64), part = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))).map((x) => x.toString(16).padStart(2, '0')).join('');
  const m = await readShard(shardMessage({ name: 'n.seg', index: 2, count: 5, total: 9999, whole, part, bytes }));
  assert.equal(m.name, 'n.seg'); assert.equal(m.index, 2); assert.equal(m.count, 5); assert.ok(same(m.bytes, bytes));
  assert.deepEqual(readSnippet('fb:n.seg 2/5 Locked Foldbase data. It'), { name: 'n.seg', index: 2, count: 5 });
  assert.equal(readSnippet('fb:n.seg'), null); assert.equal(readSnippet('hello 1/2'), null); assert.equal(readSnippet('fb:n 5/2'), null);
  assert.equal(await readShard('From: x\r\n\r\nhello'), null);
});

// ---- a whole space through Gmail ----
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import { vetRoute } from '../route-policy.mjs';
import { server } from '../serve.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
const cells = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const opened = [];
after(() => { for (const s of opened) s.close(); server.closeAllConnections(); server.close(); });

test('a space syncs through Gmail alone when its relay is gone, and Gmail holds only sealed messages in the hidden label', async () => {
  const { g, c } = await start({ page: 3 }, { shard: 4000 }); void c;
  const api = `http://127.0.0.1:${g.server.address().port}`, relay = await listen(server);
  const adapters = { gmail: () => gmailCarrier(ID, { token: () => 'ok', api, fresh: 0, shard: 4000 }) };
  const open = async (o = {}) => { const s = await openSpace({ name: 'home', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, adapters, ...o }); opened.push(s); return s; };
  const F = await open(); F.append('ws+', { id: 'a', name: 'SECRET-NAME one' });
  const link = await F.share({ routes: [`relay:${relay}`] }), G = await open({ join: link });
  await F.addRoute(`gmail:${ID}`); await G.syncOnce();
  assert.ok(G.routeList().some((r) => r.uri === `gmail:${ID}`), 'a linked device learns the route before it is needed');
  server.closeAllConnections(); await new Promise((r) => server.close(r));
  F.append('ws+', { id: 'b', name: 'SECRET-NAME two' }); await F.settle(); assert.equal((await F.syncOnce()).error, undefined);
  await G.syncOnce(); assert.ok(G.view().some((e) => e.body && e.body.name === 'SECRET-NAME two'));
  assert.ok(g.messages.length > 0); assert.ok(g.messages.every((m) => m.labelIds.length === 1 && m.labelIds[0] === 'Label_1'), 'every message is in the hidden label and nowhere else');
  assert.ok(!g.messages.map((m) => Buffer.from(m.raw.replaceAll('-', '+').replaceAll('_', '/'), 'base64').toString('latin1')).join('').includes('SECRET-NAME'), 'Gmail holds ciphertext only');
});

test('only a real client id can be added from the log', () => {
  assert.equal(vetRoute(`gmail:${ID}`).ok, true); assert.equal(vetRoute('gmail:https://evil.example').ok, false); assert.equal(vetRoute('gmail:').ok, false);
});

// ---- opening a space again on a new device, from Gmail ----
import * as Recovery from '../recovery.mjs';
const FAST = { iterations: 1000 };

test('a recovery key opens only with its passphrase, holds nothing readable, and a different one each time', async () => {
  const link = 'eodb-join:1:SECRETLINKSECRETLINK', a = await Recovery.wrapLink(link, 'correct horse battery', FAST), b = await Recovery.wrapLink(link, 'correct horse battery', FAST);
  assert.equal(await Recovery.unwrapLink(a, 'correct horse battery'), link); assert.notDeepEqual([...a], [...b]);
  assert.ok(!Buffer.from(a).includes('SECRETLINK'));
  await assert.rejects(Recovery.unwrapLink(a, 'wrong'), /did not open/);
  const t = new Uint8Array(a); t[t.length - 1] ^= 1; await assert.rejects(Recovery.unwrapLink(t, 'correct horse battery'), /did not open/);
  await assert.rejects(Recovery.unwrapLink(new Uint8Array(40), 'x'), /did not open/); await assert.rejects(Recovery.wrapLink(link, ''), /passphrase/);
});

test('a new device signs in to Gmail, finds the recovery key, and the passphrase gives it the space link', async () => {
  const { g, c } = await start(); const api = `http://127.0.0.1:${g.server.address().port}`;
  const link = 'eodb-join:1:THE-WHOLE-SPACE-KEY-IS-IN-HERE';
  const name = await Recovery.save(c, link, 'a long private passphrase', FAST); assert.match(name, /^recovery-[0-9a-f]{16}\.fbk$/);
  const fresh = gmailCarrier(ID, { token: () => 'ok', api, fresh: 0 });   // another device: nothing remembered
  assert.deepEqual(await Recovery.find(fresh), [name]);
  assert.equal(await Recovery.restore(fresh, 'a long private passphrase'), link);
  await assert.rejects(Recovery.restore(fresh, 'not it'), /did not open/);
  const raw = g.messages.map((m) => Buffer.from(m.raw.replaceAll('-', '+').replaceAll('_', '/'), 'base64').toString('latin1')).join('');
  assert.ok(!raw.includes('THE-WHOLE-SPACE-KEY'), 'Gmail never holds the link in the clear');
  const none = await start(); await assert.rejects(Recovery.restore(none.c, 'x'), /No recovery key/);
});

// ---- the keyring: several spaces under one account ----
test('a keyring holds several spaces, opens the ones its passphrase opens, and keeps their labels inside the lock', async () => {
  const { g, c } = await start(), pass = 'a long private passphrase';
  await Recovery.saveEntry(c, { link: 'eodb-join:1:ALPHA', label: 'Parks Department', role: 'Administrator' }, pass, FAST);
  await Recovery.saveEntry(c, { link: 'eodb-join:1:BETA', label: 'Eastside Youth Center', role: 'Recipient' }, pass, FAST);
  await Recovery.saveEntry(c, { link: 'eodb-join:1:OTHER', label: 'Saved under another passphrase' }, 'some other passphrase', FAST);
  await Recovery.save(c, 'eodb-join:1:OLD-STYLE', pass, FAST);   // a key from before the keyring held a bare link
  const r = await Recovery.openAll(c, pass);
  assert.deepEqual(r.entries.map((e) => e.link).sort(), ['eodb-join:1:ALPHA', 'eodb-join:1:BETA', 'eodb-join:1:OLD-STYLE']); assert.equal(r.locked, 1);
  assert.deepEqual(r.entries.find((e) => e.link.endsWith('BETA')).label, 'Eastside Youth Center'); assert.equal(r.entries.find((e) => e.link.endsWith('BETA')).role, 'Recipient');
  const raw = g.messages.map((m) => Buffer.from(m.raw.replaceAll('-', '+').replaceAll('_', '/'), 'base64').toString('latin1')).join('');
  assert.ok(!raw.includes('Parks Department') && !raw.includes('Eastside') && !raw.includes('Recipient'), 'the mailbox cannot read which spaces there are');
  assert.equal((await Recovery.openAll(c, 'wrong')).entries.length, 0);
  assert.equal(await Recovery.restore(c, 'some other passphrase'), 'eodb-join:1:OTHER', 'restore still works for one space');
});
