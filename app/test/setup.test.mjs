// the one-command setup, against the stand-in for Cloudflare's API in cloudflare-standin.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { setUpInbox, solve, scriptName } from '../setup/cloudflare.mjs';
import { startWizard } from '../setup/wizard.mjs';
import { newInbox, inboxClient } from '../inbox/client.mjs';
import * as F from '../forms.mjs';
import { cloudflare as standin, skip } from './cloudflare-standin.mjs';

const closers = [];
test.after(async () => { for (const c of closers) await c(); });
const cloudflare = async (options) => { const cf = await standin(options); closers.push(cf.close); return cf; };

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
  walk('app/inbox-worker.mjs'); walk('app/setup/wizard.mjs');
  assert.deepEqual([...seen].filter((f) => !listed.some((l) => l === f || (l.endsWith('/') && f.startsWith(l)))), []);
});
