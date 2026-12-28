// What the extension's pages share (boot.js) and what the package says about itself. What would show it wrong: the browser panel's files left out of the package; a
// permission asked for that the panel does not use; a stamp that changes with the clock instead of the code; joining the person's space twice, or into a store that
// already has entries; the extension keeping its own space when the person said which one is theirs; a prompt to update when nothing is new.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildExtension, stampOf } from './package.mjs';
import { startRelay } from '../app/relay.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.join(here, '..', 'app');
const cells = JSON.parse(fs.readFileSync(path.join(appDir, 'vendor', 'pharos', 'cells.json'), 'utf8'));

// boot.js imports ./engine.mjs, which sits beside it only inside the package (as background.js does): so the modules under test are the PACKAGED ones, unpacked here
const unpacked = fs.mkdtempSync(path.join(os.tmpdir(), 'eodb-ext-pkg-'));
process.on('exit', () => fs.rmSync(unpacked, { recursive: true, force: true }));
function unzip(buf) {
  const entries = new Map();
  for (let at = 0; buf.readUInt32LE(at) === 0x04034b50;) {
    const size = buf.readUInt32LE(at + 18), name = buf.readUInt16LE(at + 26), start = at + 30 + name + buf.readUInt16LE(at + 28);
    entries.set(buf.toString('utf8', at + 30, at + 30 + name), buf.subarray(start, start + size)); at = start + size;
  }
  return entries;
}
const pkgOnce = (() => { const out = fs.mkdtempSync(path.join(os.tmpdir(), 'eodb-ext-')); const r = buildExtension(out); const entries = unzip(fs.readFileSync(r.file)); fs.rmSync(out, { recursive: true, force: true }); return entries; })();
for (const [name, data] of pkgOnce) { fs.mkdirSync(path.dirname(path.join(unpacked, name)), { recursive: true }); fs.writeFileSync(path.join(unpacked, name), data); }
fs.writeFileSync(path.join(unpacked, 'package.json'), '{"type":"module"}');   // what "type": "module" in the manifest says to the browser
const load = (f) => import(pathToFileURL(path.join(unpacked, f)).href);
const { openExtensionSpace, connect, joinedSpace, newerBuild } = await load('boot.js');
const { openSpace } = await load('engine.mjs');
const B = await load('vendor/pharos/browser-store.mjs');
const C = await load('browser-core.mjs');
const build = (opts) => { const out = fs.mkdtempSync(path.join(os.tmpdir(), 'eodb-ext-')); try { const r = buildExtension(out, opts); return { ...r, entries: unzip(fs.readFileSync(r.file)) }; } finally { fs.rmSync(out, { recursive: true, force: true }); } };

test('1. the package carries the browser the app carries: the screen, the rules, the host, and what they import', () => {
  const { entries } = build();
  for (const f of ['boot.js', 'mount.js', 'sidepanel.js', 'browser-ui.mjs', 'browser-core.mjs', 'browser-host-chrome.mjs', 'history.mjs', 'engine.mjs'])
    assert.ok(entries.has(f), `${f} is in the package`);
  // they are the app's own files, byte for byte: one source, not a copy that can drift
  for (const f of ['browser-ui.mjs', 'browser-core.mjs', 'browser-host-chrome.mjs']) assert.ok(entries.get(f).equals(fs.readFileSync(path.join(appDir, f))), `${f} is the app's file`);
});

test('2. the manifest asks for what the panel uses and no more, and the extension pages run no inline script', () => {
  const m = JSON.parse(fs.readFileSync(path.join(here, 'manifest.json'), 'utf8'));
  assert.deepEqual([...m.permissions].sort(), ['activeTab', 'declarativeNetRequestWithHostAccess', 'downloads', 'history', 'scripting', 'sidePanel', 'storage', 'unlimitedStorage', 'webNavigation']);
  assert.deepEqual(m.host_permissions, [], 'no site access until the person grants it');
  assert.deepEqual(m.optional_host_permissions, ['<all_urls>'], 'site access is requested only when the Browser or frames need it');
  assert.ok(!m.content_scripts.some((c) => c.js.includes('content.js')), 'no always-on script on every page');
  assert.ok(m.commands['open-browser'], 'a keyboard shortcut opens the panel');
  assert.ok(Number(m.minimum_chrome_version) >= 114, 'the side panel API needs Chrome 114');
  for (const page of ['sidepanel.html', 'popup.html']) assert.ok(!/<script(?![^>]*\bsrc=)[^>]*>/i.test(fs.readFileSync(path.join(here, page), 'utf8')), `${page} has no inline script`);   // regex-ok: markup
  assert.match(fs.readFileSync(path.join(here, 'sidepanel.html'), 'utf8'), /<script type="module" src="sidepanel\.js">/);
});

test('3. the stamp is of the code alone: the same files give the same stamp wherever and whenever built, and any changed byte changes it', () => {
  const a = build({ origin: 'http://one.test' }), b = build({ origin: 'http://two.test' });
  assert.equal(a.stamp, b.stamp, 'where it was built from is not part of what it is');
  assert.equal(a.stamp, stampOf());
  assert.deepEqual(JSON.parse(a.entries.get('build.json')), { stamp: a.stamp, origin: 'http://one.test' });
  assert.deepEqual(JSON.parse(build().entries.get('build.json')), { stamp: a.stamp }, 'a package built by hand names no origin');
  const files = [...a.entries].filter(([n]) => n !== 'build.json').map(([name, data]) => ({ name, data }));
  const changed = files.map((f) => (f.name === 'browser-core.mjs' ? { ...f, data: Buffer.concat([f.data, Buffer.from('\n')]) } : f));
  assert.notEqual(stampOf(changed), a.stamp);
  assert.equal(stampOf([...files].reverse()), a.stamp, 'the order files are listed in does not matter');
});

const fakeChrome = (store = {}) => ({
  storage: { local: { get: async (k) => Object.fromEntries([].concat(k).filter((x) => x in store).map((x) => [x, store[x]])), set: async (o) => { Object.assign(store, o); } } },
  runtime: { getURL: (p) => pathToUrl(path.join(unpacked, p)) },
});
const pathToUrl = (p) => `file://${p}`;
globalThis.fetch = new Proxy(globalThis.fetch, { apply: (target, self, [u, ...rest]) => (String(u).startsWith('file://') ? Promise.resolve(new Response(fs.readFileSync(new URL(u)))) : Reflect.apply(target, self, [u, ...rest])) });

// stands in for IndexedDB: one backend per name, kept between opens, as the browser keeps them
const backends = () => { const m = new Map(); return (n) => { if (!m.has(n)) m.set(n, { backend: B.memoryBackend(), kind: 'memory' }); return Promise.resolve(m.get(n)); }; };
const opened = [];
const open = async (o) => { const sp = await openSpace({ holdEverything: true, autosync: false, retryMs: 20, ...o }); opened.push(sp); return sp; };
test.after(() => { for (const sp of opened) try { sp.close(); } catch {} });

test('4. on its own the extension holds a space of its own; it is not joined to anything', async () => {
  const api = fakeChrome(), make = backends();
  const sp = await openExtensionSpace(api, { open, make });
  assert.equal(sp.role, 'solo');
  assert.equal(await joinedSpace(api), null);
});

test('5. given a link from the app, the extension joins that space once, and every later start opens it without the link', async () => {
  const relay = await startRelay({ port: 0 });
  try {
    const mk = () => ({ backend: B.memoryBackend(), blobBackend: B.memoryBackend() });
    const A = await open({ name: 'Work', ...mk(), cells });
    A.append('ws+', { id: 'w1', name: 'Mine' });
    const bm = C.write.bookmark({ url: 'https://tides.test/', title: 'Tides' }); A.append(bm.op, bm.body);
    const link = await A.share({ routes: [`relay:${relay.url}`] }); await A.settle();

    const api = fakeChrome(), make = backends();
    const r = await connect(link, api, { open, make });
    assert.deepEqual([r.name, r.role], ['Work', 'guest']);
    assert.equal(await joinedSpace(api), 'Work');

    const sp = await openExtensionSpace(api, { open, make });   // a later start: no link, the joined space
    assert.equal(sp.role, 'guest');
    await sp.syncOnce();
    assert.deepEqual(C.fold(sp.view()).bookmarks.map((b) => b.url), ['https://tides.test/'], 'the extension shows the app\'s bookmark');

    const mine = C.write.bookmark({ url: 'https://harbour.test/', title: 'Harbour' }); sp.append(mine.op, mine.body);
    await sp.settle(); await sp.syncOnce(); await A.syncOnce();
    assert.deepEqual(C.fold(A.view()).bookmarks.map((b) => b.url).sort(), ['https://harbour.test/', 'https://tides.test/'], 'and the app shows the extension\'s');
  } finally { await relay.close(); }
});

test('6. a link that is not one is refused and nothing is remembered', async () => {
  const api = fakeChrome(), make = backends();
  await assert.rejects(connect('https://example.com/not-a-link', api, { open, make }), /share link/);
  assert.equal(await joinedSpace(api), null);
});

test('7. a newer build is offered only when the app says its stamp differs, and only when the package says where it came from', async () => {
  const mine = { stamp: 'aaaaaaaaaaaa', origin: 'http://app.test:8852' };
  const api = { runtime: { getURL: (p) => `ext://${p}` } };
  const get = (theirs) => async (u) => { const s = String(u); if (s === 'ext://build.json') return { json: async () => mine }; if (s === 'http://app.test:8852/extension.json') { if (!theirs) throw new Error('offline'); return { json: async () => theirs }; } throw new Error(`unexpected ${s}`); };
  assert.equal(await newerBuild(api, get({ stamp: 'aaaaaaaaaaaa' })), null, 'the same build is not news');
  assert.deepEqual(await newerBuild(api, get({ stamp: 'bbbbbbbbbbbb' })), { stamp: 'bbbbbbbbbbbb', download: 'http://app.test:8852/extension.zip' });
  assert.equal(await newerBuild(api, get(null)), null, 'an app that cannot be reached says nothing');
  assert.equal(await newerBuild(api, async (u) => { if (String(u) === 'ext://build.json') return { json: async () => ({ stamp: 'x' }) }; throw new Error('must not ask'); }), null, 'a package built by hand has no one to ask');
});
