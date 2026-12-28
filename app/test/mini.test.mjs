// mini.test.mjs: a person's mini site: short links and answers kept while offline. Google is a stand-in; the build is run for real into a temporary folder.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as L from '../mini/links.mjs';
import { sendOrKeep, flush } from '../mini/outbox.mjs';

const form = { id: 'f', def: { title: 'Secret title', pages: [] }, look: { accent: '#000' }, pub: 'xw1.00', action: 'https://docs.google.com/forms/d/e/a/formResponse', entry: '1' };
const memory = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)) }; };
const offline = async () => { throw new TypeError('offline'); };

test('a short link opens its form, the record says nothing, and it opens again offline', async () => {
  let stored = null;
  const fetcher = async (url, init = {}) => { if (init.method === 'PATCH') stored = init.body; return new Response(stored); };
  const short = L.newShort();
  const link = await L.publishShort({ token: 't', site: 'https://x.web.app', project: 'my-project', short, form, fetcher });
  assert.equal(link, `https://x.web.app/f/${short.code}#${short.key}`);
  assert.ok(!stored.includes('Secret') && !stored.includes(short.key));
  const store = memory();
  assert.deepEqual(await L.openShort({ project: 'my-project', ...short, fetcher, store }), form);
  assert.deepEqual(await L.openShort({ project: 'my-project', ...short, fetcher: offline, store }), form);
  await assert.rejects(L.openShort({ project: 'my-project', ...short, fetcher: async () => new Response('', { status: 404 }), store }), /no longer here/);
});

test('an answer sent with no network is kept sealed and goes later', async () => {
  const store = memory(), sent = [];
  assert.equal(await sendOrKeep(form, new Uint8Array([1, 2, 3]), { store, fetcher: offline }), 'queued');
  assert.equal(await flush({ store, fetcher: offline }), 1);
  assert.equal(await flush({ store, fetcher: async (u, o) => { sent.push(String(o.body)); return new Response(''); } }), 0);
  assert.equal(sent.length, 1);
  assert.equal(await flush({ store, fetcher: offline }), 0);
});

test('a typed site is an address or nothing', () => {
  assert.equal(L.siteOf(' Forms.Example.com/path '), 'https://forms.example.com');
  assert.equal(L.siteOf('javascript:alert(1)'), '');
  assert.equal(L.siteOf('a b'), '');
});

test('the site holds only the form page and what it loads, and every import is there', () => {
  const app = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), out = fs.mkdtempSync(path.join(os.tmpdir(), 'mini-'));
  try {
    execFileSync(process.execPath, [path.join(app, 'mini/build.mjs'), out, 'my-project']);
    const site = path.join(out, 'public');
    assert.ok(!fs.existsSync(path.join(site, 'index.mjs')) && !fs.existsSync(path.join(site, 'forms-ui.js')));
    assert.ok(!fs.readFileSync(path.join(site, 'form.html'), 'utf8').includes('"./'));
    const listed = JSON.parse(/FILES = (\[.*?\]);/.exec(fs.readFileSync(path.join(site, 'sw.js'), 'utf8'))[1]);
    for (const f of listed) assert.ok(fs.existsSync(path.join(site, f)), f);
    execFileSync(process.execPath, ['--input-type=module', '-e', `await import(${JSON.stringify(path.join(site, 'forms.mjs'))}); await import(${JSON.stringify(path.join(site, 'mini/links.mjs'))})`]);
  } finally { fs.rmSync(out, { recursive: true, force: true }); }
});
