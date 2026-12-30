// locked-page.mjs: a page with codes, against both always-on servers (inbox/server.mjs, and inbox-worker.mjs over a stand-in for D1). The page in a real browser: e2e/locked-page.mjs.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { serve } from '../inbox/server.mjs';
import { newInbox, inboxClient } from '../inbox/client.mjs';
import worker from '../inbox-worker.mjs';
import * as X from '../locked-page.mjs';

const { DatabaseSync } = await import('node:sqlite');
function d1() { const db = new DatabaseSync(':memory:'), st = (sql, args = []) => ({ bind: (...a) => st(sql, a), run: async () => { db.prepare(sql).run(...args); return {}; }, first: async () => db.prepare(sql).get(...args) || null, all: async () => ({ results: db.prepare(sql).all(...args) }) }); return { prepare: (s) => st(s), batch: async (l) => { for (const x of l) await x.run(); }, all: (s) => db.prepare(s).all() }; }

const OP = 'operator-' + 'o'.repeat(24), ROUNDS = 1000, dirs = [], servers = []; after(async () => { for (const s of servers) await s.close(); for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
async function own() { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lock-')); dirs.push(dir); const s = await serve({ datadir: dir, operatorToken: OP }); servers.push(s); return { url: `http://127.0.0.1:${s.port}`, fetcher: (...a) => fetch(...a), dump: () => fs.readdirSync(path.join(dir, 'locks')).map((f) => fs.readFileSync(path.join(dir, 'locks', f), 'utf8')).join('') }; }
async function cloud() { const db = d1(), env = { DB: db, OPERATOR_TOKEN: OP }; return { url: 'http://localhost:1', fetcher: (u, i) => worker.fetch(new Request(u, i), env), dump: () => JSON.stringify(db.all('SELECT * FROM locks')) }; }
const page = { title: 'Plans', blocks: [{ t: 'p', html: 'the hidden words' }] };

for (const [name, make] of [['the Node server', own], ['the Cloudflare one', cloud]]) {
  const start = async () => {
    const b = await make(), account = await newInbox({ server: b.url, operatorToken: OP, fetcher: b.fetcher }), c = inboxClient(account, b.fetcher); let html = ''; const ipfs = { site: async () => assert.fail('IPFS was not asked for'), siteEnd: async () => assert.fail('nor to end') }, put = async (at, h) => { await c.on(at); await c.page(at, h); html = await (await b.fetcher(`${b.url}/f/${at}`)).text(); assert.equal(html, h); };
    const lock = X.newLock(), o = { ipfs, boxes: [{ server: b.url, lock: c.lock, unlock: c.unlock, off: c.off, put }], save: async () => {}, rounds: ROUNDS };
    /** what the page's own script does */
    const read = async (code, link = lock.link, from = html) => {
      const cfg = JSON.parse(/\)\((\{.*?\}), async function derive/s.exec(from)[1]), secret = Uint8Array.from(link.match(/../g), (h) => parseInt(h, 16)), k = await X.derive(code, secret, cfg.at, cfg.rounds, crypto.subtle), un = (s) => Uint8Array.from(atob(s), (x) => x.charCodeAt(0)), t = new TextEncoder();
      const r = await b.fetcher(`${cfg.servers[0]}/k/${cfg.at}`, { method: 'POST', body: JSON.stringify({ r: k.id, p: k.proof }) }); if (!r.ok) return r.status;
      const w = un((await r.json()).key), keys = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: w.slice(0, 12), additionalData: t.encode(cfg.at) }, k.lock, w.slice(12))), s = un(cfg.sealed);
      for (let i = 0; i < keys.length; i += 32) try { return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: s.slice(0, 12), additionalData: t.encode(cfg.at) }, await crypto.subtle.importKey('raw', keys.slice(i, i + 32), 'AES-GCM', false, ['decrypt']), s.slice(12)))).html; } catch { /* the other */ } return 'locked';
    };
    return { b, c, account, lock, o, read, html: () => html };
  };
  test(`${name}: a code opens the page, a withdrawn one does not, and the others go on`, async () => {
    const w = await start(), ann = await X.addReader(w.lock, 'Ann', w.o), bob = await X.addReader(w.lock, 'Bob', w.o); await X.putLocked(w.lock, page, w.o);
    assert.match(await w.read(ann.code), /the hidden words/); assert.match(await w.read(ann.code.toLowerCase().replace('-', ' ')), /the hidden words/); assert.equal(await w.read('22222-22222'), 403); assert.equal(await w.read(ann.code, 'ab'.repeat(32)), 403, 'the code without the link');
    await X.withdraw(w.lock, ann.code, w.o); assert.equal(await w.read(ann.code), 403); assert.match(await w.read(bob.code), /the hidden words/); assert.deepEqual(w.lock.readers.map((r) => r.name), ['Bob']);
    const old = w.html(); await X.putLocked(w.lock, { ...page, blocks: [{ t: 'p', html: 'newer words' }] }, w.o); assert.match(await w.read(bob.code), /newer/); assert.match(await w.read(bob.code, w.lock.link, old), /hidden/, 'while the new page spreads, the old one still opens');
    await X.endLocked(w.lock, w.o); assert.equal(await w.read(bob.code), 403); assert.equal((await w.b.fetcher(X.linkOf(w.lock).split('#')[0])).status, 404, 'the page is gone too');
  });
  test(`${name}: what is public, and what the server keeps, hold neither the writing nor a key, and name nobody`, async () => {
    const w = await start(), ann = await X.addReader(w.lock, 'Ann', w.o); await X.putLocked(w.lock, page, w.o); const out = w.html(), kept = w.b.dump(); assert.ok(kept.includes('proof'));
    for (const s of ['hidden words', 'Plans', 'Ann', ann.code, w.lock.link, w.lock.secret, ...w.lock.keys]) { assert.ok(!out.includes(s), `public: ${s}`); assert.ok(!kept.includes(s), `server: ${s}`); }
    assert.ok(!/foldbase|hyphae|ipfs/i.test(out), 'a reader is not told what it was made with');
  });
  test(`${name}: only the owner's key sets readers, guesses are stopped, and nonsense is refused`, async () => {
    const w = await start(); await X.addReader(w.lock, 'Ann', w.o); await X.putLocked(w.lock, page, w.o);
    const put = (k, body) => w.b.fetcher(`${w.b.url}/v1/inboxes/${w.account.id}/locks/${w.lock.at}`, { method: 'PUT', headers: { Authorization: `Bearer ${k}` }, body: JSON.stringify(body) }); assert.equal((await put(w.account.secret, { readers: {} })).status, 403); assert.equal((await put(w.account.ownerKey, { readers: { x: 1 } })).status, 400);
    let last = 0; for (let i = 0; i < 12; i++) last = await w.read('33333-33333'); assert.equal(last, 429);
  });
}
test('a server that does not hear keeps the reader listed as not withdrawn, and trying again finishes it', async () => {
  let up = true; const held = []; const box = { put: async () => {}, off: async () => {}, server: 'https://a.example', lock: async (_a, r) => { if (!up) throw new Error('no answer'); held.push(r); }, unlock: async () => { if (!up) throw new Error('no answer'); held.push({}); } }, o = { ipfs: { site: async () => ({ name: 'k51x' }) }, boxes: [box], save: async () => {}, rounds: ROUNDS };
  const l = X.newLock(), a = await X.addReader(l, 'Ann', o); await X.putLocked(l, page, o); up = false; await assert.rejects(X.withdraw(l, a.code, o), /Not done yet at a\.example/); assert.equal(l.readers[0].gone, true); up = true; await X.withdraw(l, a.code, o); assert.deepEqual(l.readers, []); assert.deepEqual(held.at(-1), {});
  await assert.rejects(X.putLocked(X.newLock(), page, { ...o, boxes: [] }), /always-on server/);
});
test('a copy on IPFS only where it was asked for, with an IPFS URL of its own', async () => {
  let text = ''; const box = { server: 'https://a.example', lock: async () => {}, unlock: async () => {}, off: async () => {}, put: async () => {} }, o = { ipfs: { site: async (_s, f) => { text = f[0].text; return { name: 'k51x' }; } }, boxes: [box], save: async () => {}, rounds: ROUNDS }, l = X.newLock(); await X.addReader(l, 'Ann', o);
  assert.match(await X.putLocked(l, page, o), /^https:\/\/a\.example\/f\/[0-9a-f]{32}#[A-Za-z0-9_-]{43}$/); assert.equal(text, ''); assert.equal(X.ipfsLinkOf(l), ''); l.ipfs = true; await X.putLocked(l, page, o); assert.ok(text && !text.includes('hidden words')); assert.match(X.ipfsLinkOf(l), /^ipns:\/\/k51x\/#/);
});
