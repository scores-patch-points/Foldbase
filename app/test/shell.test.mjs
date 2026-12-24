// The list of files sw.js takes on the first visit, and what it does when the network is a hole (e2e/offline-start.mjs does the same in a browser).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { shell, written } from '../../tools/shell.mjs';

const SW = fs.readFileSync(new URL('../sw.js', import.meta.url), 'utf8');

test('the list in sw.js is the one the files give now (node tools/shell.mjs)', () => {
  assert.equal(written(SW), SW);
  const { core, later } = shell();
  for (const p of ['index.html', 'engine.mjs', 'searchpage.js', 'keeping.mjs', 'portable/open.mjs', 'vendor/pharos/cells.json', 'styles/00-tokens.css']) assert.ok(core.includes(p), p);
  for (const p of ['vendor/editors/docs.js', 'vendor/editors/sheets.js']) assert.ok(later.includes(p), p);
});

test('a server that never answers is waited for once: after that what is kept is given at once', async () => {
  const handlers = {}; let asked = 0;
  const self = { location: { origin: 'https://app.test' }, navigator: { onLine: true }, addEventListener: (type, f) => { handlers[type] = f; } };
  const caches = { open: async () => ({ match: async () => undefined, put: async () => {} }), match: async () => new Response('kept') };
  const hole = (r, o) => { asked++; return new Promise((_, no) => o.signal.addEventListener('abort', () => no(new Error('aborted')))); };
  vm.runInNewContext(SW, { self, caches, URL, Response, Headers, AbortController, setTimeout, clearTimeout, fetch: hole });
  const get = async (path) => { let answer; handlers.fetch({ clientId: '', waitUntil: () => {}, request: { method: 'GET', url: `https://app.test${path}`, mode: 'no-cors' }, respondWith: (p) => { answer = p; } }); const t = Date.now(); return [await (await answer).text(), Date.now() - t]; };
  const [first, waited] = await get('/engine.mjs'); assert.equal(first, 'kept'); assert.ok(waited >= 2000 && waited < 20000, String(waited));
  const [next, then] = await get('/net.mjs'); assert.equal(next, 'kept'); assert.ok(then < 1000, String(then)); assert.equal(asked, 1);
});
