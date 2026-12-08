// the one-command setup, against a stand-in for Cloudflare's API that then runs the very Worker code that was uploaded, over a SQLite stand-in
// for D1. NOT Cloudflare: it shows the pieces fit each other, not that Cloudflare accepts them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { setUpInbox, solve, scriptName } from '../setup/cloudflare.mjs';
import { startWizard } from '../setup/wizard.mjs';
import { newInbox, inboxClient } from '../inbox/client.mjs';
import * as F from '../forms.mjs';

const sqlite = await import('node:sqlite').catch(() => null);
const skip = sqlite ? false : 'node:sqlite is not in this Node';
const closers = [], dirs = [];
test.after(async () => { for (const c of closers) await c(); for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });

function d1() {
  const db = new sqlite.DatabaseSync(':memory:');
  const statement = (sql, args = []) => ({
    bind: (...a) => statement(sql, a),
    run: async () => { db.prepare(sql).run(...args); return {}; },
    first: async () => db.prepare(sql).get(...args) || null,
    all: async () => ({ results: db.prepare(sql).all(...args) }),
  });
  return { prepare: (sql) => statement(sql), batch: async (list) => { for (const s of list) await s.run(); }, raw: db };
}
const listen = async (handler) => { const s = http.createServer(handler); await new Promise((r) => s.listen(0, '127.0.0.1', r)); closers.push(() => new Promise((r) => { s.close(r); s.closeAllConnections(); })); return `http://127.0.0.1:${s.address().port}`; };
const asRequest = async (req, base) => { const chunks = []; for await (const c of req) chunks.push(c); return new Request(base + req.url, { method: req.method, headers: req.headers, body: ['GET', 'HEAD', 'OPTIONS'].includes(req.method) ? undefined : Buffer.concat(chunks) }); };

async function cloudflare({ failAt } = {}) {
  const seen = { calls: [], metadata: null, db: null }, seed = crypto.randomBytes(32);
  let worker = null, env = null;
  const workerUrl = await listen(async (req, res) => { const r = await worker.fetch(await asRequest(req, 'http://worker.test'), env); res.writeHead(r.status, Object.fromEntries(r.headers)); res.end(Buffer.from(await r.arrayBuffer())); });
  const api = await listen(async (req, res) => {
    const request = await asRequest(req, 'http://api.test'), p = new URL(request.url).pathname;
    const ok = (result) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ success: true, result })); };
    const no = (code, message) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ success: false, errors: [{ message }] })); };
    seen.calls.push(`${request.method} ${p}`);
    if (failAt && p.endsWith(failAt)) return no(500, 'stand-in failure');
    if (p === '/provisioning/previews/challenge') return ok({ challengeToken: 'ct', seed: seed.toString('base64url'), k: 3, g: 5 });
    if (p === '/provisioning/previews') {
      const b = await request.json(), got = Buffer.from(b.solution.checkpoints, 'base64');
      const hash = (x) => crypto.createHash('sha256').update(x).digest();
      let h = hash(seed); const want = [h]; for (let s = 0; s < 3; s++) { for (let i = 0; i < 5; i++) h = hash(h); want.push(h); }
      if (!got.equals(Buffer.concat(want)) || b.acceptTermsOfService !== 'yes') return no(400, 'bad puzzle');
      return ok({ account: { id: 'acc', apiToken: 'TEMP-TOKEN' }, claim: { url: 'https://dash.cloudflare.com/claim-preview?claimToken=abc', expiresAt: '2026-12-07T20:00:00Z' } });
    }
    if (request.headers.get('authorization') !== 'Bearer TEMP-TOKEN') return no(401, 'no token');
    if (p === '/accounts/acc/d1/database') return ok({ uuid: 'db-1' });
    if (p === '/accounts/acc/workers/scripts/my-inbox' && request.method === 'PUT') {
      const form = await request.formData(), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wrk-')); dirs.push(dir);
      seen.metadata = JSON.parse(await form.get('metadata').text());
      for (const [name, part] of form) if (name !== 'metadata') { fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true }); fs.writeFileSync(path.join(dir, name), await part.text()); }
      worker = (await import(pathToFileURL(path.join(dir, seen.metadata.main_module)).href)).default;
      seen.db = d1(); env = { DB: seen.db, OPERATOR_TOKEN: seen.metadata.bindings.find((b) => b.name === 'OPERATOR_TOKEN').text };
      return ok({ id: 'my-inbox' });
    }
    if (p === '/accounts/acc/workers/scripts/my-inbox/subdomain') return ok({ enabled: true });
    if (p === '/accounts/acc/workers/scripts/my-inbox/schedules') return ok({ schedules: [] });
    if (p === '/accounts/acc/workers/subdomain') return ok({ subdomain: 'someone' });
    return no(404, 'no route');
  });
  return { api, workerUrl, seen, options: { api, urlFor: () => workerUrl, waitMs: 10 } };
}

test('names are made safe for a Worker', () => {
  assert.deepEqual([scriptName('My Inbox!'), scriptName('  --  '), scriptName('a/../b')], ['my-inbox', 'foldbase-inbox', 'a-b']);
});

test('nothing is asked of Cloudflare until its terms are accepted', async () => {
  let called = false;
  await assert.rejects(setUpInbox({ name: 'x', fetcher: async () => { called = true; } }), /accepted first/);
  assert.equal(called, false);
});

test('a puzzle over the documented size is refused', async () => {
  await assert.rejects(solve({ seed: crypto.randomBytes(32).toString('base64url'), k: 10000, g: 10000 }), /does not understand/);
});

test('setup puts a working inbox in the new account, and the account key is not handed back', { skip }, async () => {
  const cf = await cloudflare();
  const out = await setUpInbox({ acceptTerms: true, name: 'My Inbox', ...cf.options });
  assert.equal(out.url, cf.workerUrl); assert.equal(out.answering, true); assert.match(out.claimUrl, /claim-preview/);
  assert.ok(!JSON.stringify(out).includes('TEMP-TOKEN'));
  assert.deepEqual(cf.seen.metadata.observability, { enabled: false, logs: { enabled: false } });

  // the app's own client against the uploaded Worker
  const account = await newInbox({ server: out.url, operatorToken: out.operatorToken }), c = inboxClient(account), A = 'a1'.repeat(16);
  await c.on(A); await c.page(A, 'P'.repeat(3_000_000));
  assert.equal((await (await fetch(c.pageUrl(A))).text()).length, 3_000_000, 'a page bigger than one database row comes back whole');
  assert.equal((await fetch(c.sendUrl(A), { method: 'POST', body: '{"n":"SECRET-VALUE"}', headers: { 'Content-Type': 'application/json' } })).status, 201);
  const sealed = await F.sealReply(account.pub, A, { text: 'y'.repeat(2_000_000) });
  assert.equal((await fetch(c.sendUrl(A), { method: 'POST', body: sealed, headers: { 'Content-Type': 'application/x-foldbase-sealed' } })).status, 201);
  for (const row of cf.seen.db.raw.prepare('SELECT data FROM pieces').all()) { assert.ok(!Buffer.from(row.data).includes('SECRET-VALUE')); assert.ok(row.data.length <= 2_000_000); }
  const items = await c.items(); assert.equal(items.length, 2);
  const opened = await Promise.all(items.map(async (i) => F.openSealed(account.priv, A, await c.get(i.name))));
  assert.deepEqual(opened.map((o) => o.text.length).sort((a, b) => a - b), [20, 2_000_000]);
  for (const i of items) await c.remove(i.name);
  assert.equal((await c.items()).length, 0);
  assert.equal(cf.seen.db.raw.prepare("SELECT COUNT(*) AS n FROM pieces WHERE owner NOT LIKE 'page:%'").get().n, 0);
  assert.equal((await fetch(`${out.url}/v1/inboxes/${account.id}/items`)).status, 401);
  await assert.rejects(newInbox({ server: out.url, operatorToken: 'wrong' }), /refused/);
  await c.off(A); assert.equal((await fetch(c.pageUrl(A))).status, 404);
});

test('if installing fails, the claim link is still handed over', { skip }, async () => {
  const cf = await cloudflare({ failAt: '/d1/database' });
  await assert.rejects(setUpInbox({ acceptTerms: true, name: 'x', ...cf.options }), (e) => /stand-in failure/.test(e.message) && /claim-preview/.test(e.claimUrl));
});

test('the setup page answers only the window the command opened, and makes one account however often Set up is pressed', async () => {
  let runs = 0;
  const w = await startWizard({ setUp: async () => { runs++; await new Promise((r) => setTimeout(r, 30)); return { url: 'https://x.y.workers.dev', operatorToken: 't', claimUrl: 'https://c', answering: true }; } });
  closers.push(w.close);
  const u = new URL(w.url), key = new URLSearchParams(u.hash.slice(1)).get('k'), base = u.origin;
  const page = await fetch(base + '/'); const html = await page.text();
  assert.ok(!html.includes(key), 'the page itself does not carry the key');
  assert.match(page.headers.get('content-security-policy'), /default-src 'none'/);
  const start = (headers, body = { accept: true }) => fetch(base + '/api/start', { method: 'POST', headers, body: JSON.stringify(body) });
  assert.equal((await start({})).status, 403);
  assert.equal((await start({ 'X-Setup-Key': key, Origin: 'https://evil.example' })).status, 403);
  assert.equal((await start({ 'X-Setup-Key': key }, { accept: false })).status, 400);
  await start({ 'X-Setup-Key': key }); await start({ 'X-Setup-Key': key });
  await new Promise((r) => setTimeout(r, 80));
  const status = await (await fetch(base + '/api/status', { headers: { 'X-Setup-Key': key } })).json();
  assert.equal(status.state, 'done'); assert.equal(runs, 1);
});

test('a refusal names its step; a key refused at first is tried again; the web-address switch may fail', { skip }, async () => {
  const cf = await cloudflare();
  let refusals = 2;
  const fetcher = async (url, init) => {
    if (url.endsWith('/d1/database') && refusals-- > 0) return new Response(JSON.stringify({ success: false, errors: [{ code: 10000, message: 'Authentication error' }] }), { status: 403 });
    if (url.endsWith('/my-inbox/subdomain')) return new Response(JSON.stringify({ success: false, errors: [{ code: 10000, message: 'Authentication error' }] }), { status: 403 });
    return fetch(url, init);
  };
  const out = await setUpInbox({ acceptTerms: true, name: 'My Inbox', ...cf.options, fetcher });
  assert.equal(out.switched, false); assert.equal(out.url, cf.workerUrl);
  await assert.rejects(setUpInbox({ acceptTerms: true, name: 'x', ...(await cloudflare({ failAt: '/d1/database' })).options }), /refused to make the database: stand-in failure \[HTTP 500\]/);
});

test('everything the one-command setup uploads is in the package it is run from', async () => {
  const fs = await import('node:fs'), path = await import('node:path');
  const root = new URL('../../', import.meta.url), listed = JSON.parse(fs.readFileSync(new URL('package.json', root), 'utf8')).files;
  const seen = new Set(), walk = (file) => {
    if (seen.has(file)) return;
    seen.add(file);
    const code = fs.readFileSync(new URL(file, root), 'utf8');
    for (const m of code.matchAll(/^(?:import|export)[^'\n]*from '(\.[^']+)'/gm)) walk(path.posix.join(path.posix.dirname(file), m[1]));   // regex-ok: JavaScript's import lines, not language
  };
  walk('app/inbox-worker.mjs'); walk('app/setup/wizard.mjs'); walk('app/setup/google.mjs');
  assert.deepEqual([...seen].filter((f) => !listed.some((l) => l === f || (l.endsWith('/') && f.startsWith(l)))), []);
});
