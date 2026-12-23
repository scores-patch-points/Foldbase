// the desktop Browser's kept sign-ins (desktop/signins.cjs): every tab has a jar of its own, and a sign-in the person keeps is held apart, one locked jar for each site, copied into a tab
// only when they say so. Electron is stood in for by jars that behave as its sessions do for cookies: a `__Host-` cookie with a domain is refused, and a jar with `persist:` outlives the app.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { createSignins } = require('../../desktop/signins.cjs');

function world() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'signins-')), jars = new Map();
  const jar = () => {
    let list = []; const id = (c) => `${c.name}|${c.domain}|${c.path}`;
    return { cookies: {
      get: async (f = {}) => list.filter((c) => !f.name || c.name === f.name).map((c) => ({ ...c })),
      set: async ({ url, ...c }) => { const u = new URL(url); if (c.name.startsWith('__Host-') && (c.domain || !c.secure)) throw new Error('refused'); const made = { ...c, hostOnly: !c.domain, domain: c.domain || u.hostname, path: c.path || '/' }; list = [...list.filter((x) => id(x) !== id(made)), made]; },
      remove: async (url, name) => { const u = new URL(url); list = list.filter((c) => !(c.name === name && c.domain.replace(/^\./, '') === u.hostname && c.path === u.pathname)); },   // regex-ok: a cookie's domain
      flushStore: async () => {},
    }, clearStorageData: async () => { list = []; }, clearCache: async () => {} };
  };
  const session = { fromPartition(name) { if (!jars.has(name)) { jars.set(name, jar()); if (name.startsWith('persist:')) fs.mkdirSync(path.join(dir, 'Partitions', name.slice(8).toLowerCase()), { recursive: true }); } return jars.get(name); } };
  const start = () => createSignins({ session, fs, path, dir });
  return { dir, jars, session, start, tab: jar, folders: () => fs.readdirSync(path.join(dir, 'Partitions')), quit: () => { for (const n of [...jars.keys()]) if (!n.startsWith('persist:')) jars.delete(n); } };
}
const c = (domain, name, value, o = {}) => ({ url: `http${o.secure ? 's' : ''}://${domain}/`, name, value, httpOnly: true, path: '/', expirationDate: 9e9, ...o });
const names = async (jar) => (await jar.cookies.get()).map((x) => `${x.domain}:${x.name}=${x.value}`).sort();

test('a kept sign-in is one site\'s cookies and nobody else\'s, host-only ones included, and it reaches another tab only by being lent', async () => {
  const w = world(), s = w.start(); await s.ready;
  const a = w.tab(), b = w.tab();
  await a.cookies.set(c('dropbox.com', 'sess', '1')); await a.cookies.set(c('www.dropbox.com', '__Host-auth', '2', { secure: true })); await a.cookies.set(c('tracker.test', 'uid', '9'));
  assert.equal(await s.has('dropbox.com', true), false, 'nothing is kept until the person says so');
  assert.equal(await s.keep('dropbox.com', a, true), 2);
  assert.deepEqual(await names(b), [], 'a second tab has nothing by itself');
  await s.lend('dropbox.com', b, true); assert.deepEqual(await names(b), ['dropbox.com:sess=1', 'www.dropbox.com:__Host-auth=2']);
  assert.deepEqual((await b.cookies.get({ name: '__Host-auth' }))[0].hostOnly, true, 'a cookie for one host is not widened to every host under it');
});

test('it outlives a restart; a sign-in kept with "keep" off does not, and leaves nothing on disk', async () => {
  const w = world(), s = w.start(); await s.ready; const a = w.tab(); await a.cookies.set(c('dropbox.com', 'sess', '1')); await a.cookies.set(c('bank.test', 'sess', '2'));
  await s.keep('dropbox.com', a, true); s.setAlways('dropbox.com', true, true); await s.keep('bank.test', a, false); s.setAlways('bank.test', true, false);
  assert.deepEqual(await s.list(false), [{ key: 'bank.test', always: true }]);
  w.quit(); const again = w.start(); await again.ready;
  assert.deepEqual(await again.list(true), [{ key: 'dropbox.com', always: true }]); assert.deepEqual(await again.list(false), []);
  assert.ok(!w.folders().some((f) => f.includes('bank')) && !fs.readFileSync(path.join(w.dir, 'signins.json'), 'utf8').includes('bank'));
});

test('a service has a jar with its own name: in memory it goes with the app, kept it stays, and "sign out and forget" leaves nothing of it', async () => {
  const w = world(), s = w.start(); await s.ready;
  const here = s.jarOf('dropbox.com', false); await here.cookies.set(c('dropbox.com', 'sess', '1'));   // signed in, not kept
  assert.equal(await s.has('dropbox.com', true), false); assert.ok(w.jars.has('foldbase-lane-dropbox.com') && !w.jars.has('persist:foldbase-lane-dropbox.com'), 'nothing persistent is even made');
  await s.keep('dropbox.com', here, true); assert.equal(await s.has('dropbox.com', true), true); assert.equal(await s.has('google', true), false, 'one service\'s jar is not another\'s');
  s.setAlways('dropbox.com', true, true); await s.forget('dropbox.com', true);
  assert.deepEqual(await names(s.jarOf('dropbox.com', true)), []); assert.equal(s.always('dropbox.com', true), false); assert.equal(await s.ended('dropbox.com', true), false, 'forgotten is not "ended"');
});

test('what the site changes while a tab uses the sign-in is written back: a renewed session, and a sign-out', async () => {
  const w = world(), s = w.start(); await s.ready; const a = w.tab(); await a.cookies.set(c('shop.test', 'sess', '1')); await s.keep('shop.test', a, true);
  await a.cookies.set(c('shop.test', 'sess', '2')); await s.follow('shop.test', a, { name: 'sess', domain: 'shop.test', path: '/' }, true);
  assert.deepEqual(await names(s.jarOf('shop.test', true)), ['shop.test:sess=2']);
  await a.cookies.remove('http://shop.test/', 'sess'); await s.follow('shop.test', a, { name: 'sess', domain: 'shop.test', path: '/' }, true);
  assert.equal(await s.has('shop.test', true), false); assert.equal(await s.ended('shop.test', true), false, 'signed out there on purpose');
});

test('sign-ins from the versions before survive: a lane is a kept sign-in as it is, one in the profile all tabs shared is copied out once, and that profile is left as it was', async () => {
  const w = world(); await w.session.fromPartition('persist:foldbase-lane-shop.test').cookies.set(c('shop.test', 'sess', 'lane'));
  const old = w.session.fromPartition('persist:foldbase-browser'), direct = w.session.fromPartition('persist:foldbase-browser-direct');
  await old.cookies.set(c('shop.test', 'sess', 'older')); await old.cookies.set(c('mail.test', 'sess', 'older')); await direct.cookies.set(c('mail.test', 'sess', 'newer')); await old.cookies.set(c('plain.test', 'theme', 'dark', { httpOnly: false }));
  const before = await names(old), s = w.start(); await s.ready;
  assert.deepEqual((await s.list(true)).map((x) => x.key), ['mail.test', 'shop.test']);
  assert.deepEqual(await names(s.jarOf('shop.test', true)), ['shop.test:sess=lane']); assert.deepEqual(await names(s.jarOf('mail.test', true)), ['mail.test:sess=newer']);
  assert.deepEqual(await names(old), before); assert.ok(!w.folders().some((f) => f.includes('plain')), 'a site with no sign-in leaves no folder with its name');
  await s.forget('mail.test', true); const again = w.start(); await again.ready; assert.equal(await again.has('mail.test', true), false, 'forgotten is not brought back from the old profile'); assert.ok(!(await names(old)).some((n) => n.startsWith('mail.test')));
  await again.clear({ cookies: true, cache: true }); assert.deepEqual(await again.list(true), []); assert.deepEqual(await names(old), [], 'Clear empties the old profile too');
});

test('asking about a site never leaves a trace of it: no folder, no line', async () => {
  const w = world(), s = w.start(); await s.ready; fs.mkdirSync(path.join(w.dir, 'Partitions'), { recursive: true });
  assert.equal(await s.has('visited.test', true), false); assert.equal(await s.ended('visited.test', true), false); assert.ok(!w.folders().some((f) => f.includes('visited')));
});

test('a write-back asked for before "forget" does not land after it', async () => {
  const w = world(), s = w.start(); await s.ready; const a = w.tab(); await a.cookies.set(c('shop.test', 'sess', '1')); await s.keep('shop.test', a, true);
  await Promise.all([s.follow('shop.test', a, { name: 'sess', domain: 'shop.test', path: '/' }, true), s.forget('shop.test', true)]);
  assert.deepEqual(await names(s.jarOf('shop.test', true)), []);
});

test('no password is read or kept here', () => {
  const src = fs.readFileSync(new URL('../../desktop/signins.cjs', import.meta.url), 'utf8'); assert.ok(!/password/i.test(src));   // regex-ok: our own source
});
