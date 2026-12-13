// one account's settings, tokens and extra databases are not another's (accounts.js run against a stand-in browser)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';

const code = fs.readFileSync(new URL('../accounts.js', import.meta.url), 'utf8');
const store = (m = new Map()) => ({ m, getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), key: (i) => [...m.keys()][i] ?? null, get length() { return m.size; } });
function browser(device, framed) {
  const window = {};
  Object.defineProperties(window, { localStorage: { configurable: true, get: () => device.local }, sessionStorage: { configurable: true, get: () => device.session }, indexedDB: { configurable: true, get: () => device.idb } });
  vm.runInNewContext(code, { window, location: { search: framed ? `?framed=${framed}` : '' }, URLSearchParams, Object, JSON, String, Map, Set, Promise, Uint8Array, TextEncoder, TextDecoder, btoa, atob, crypto: webcrypto });
  return window;
}
function device() {
  const dbs = new Set(), idb = { open: (n) => { dbs.add(n); return {}; }, deleteDatabase: (n) => { dbs.delete(n); return {}; }, databases: async () => [...dbs].map((name) => ({ name })), cmp: () => 0 };
  const d = { local: store(), session: store(), idb, dbs };
  d.local.setItem('eodb-spaces', '["Work","Home"]'); d.local.setItem('eodb-space', 'Work'); d.local.setItem('eodb-nicks', '{"a":"saved before"}');
  return d;
}

test('what one account saves, the other does not see; device settings are shared', () => {
  const d = device(), work = browser(d), home = browser(d, 'Home');
  assert.equal(work.localStorage.getItem('eodb-nicks'), '{"a":"saved before"}', 'the first account keeps what it had');
  assert.equal(home.localStorage.getItem('eodb-nicks'), null);
  home.localStorage.setItem('eodb-opencode', 'HOME-PASSWORD'); home.sessionStorage.setItem('eodb-gdrive-x', 'HOME-TOKEN');
  assert.equal(work.localStorage.getItem('eodb-opencode'), null);
  assert.equal(work.sessionStorage.getItem('eodb-gdrive-x'), null);
  work.localStorage.setItem('anything-a-vendored-editor-writes', 'w');
  assert.equal(home.localStorage.getItem('anything-a-vendored-editor-writes'), null);
  work.localStorage.setItem('eodb-theme', 'light'); assert.equal(home.localStorage.getItem('eodb-theme'), 'light');
  for (let i = 0; i < home.localStorage.length; i++) assert.notEqual(home.localStorage.getItem(home.localStorage.key(i)), 'w');
});

test('a saved login lists on every account, while account keys stay apart', () => {
  const d = device(), work = browser(d), home = browser(d, 'Home');
  work.localStorage.setItem('eodb-conn:google', '{"id":"google","kind":"app_password"}');
  work.localStorage.setItem('mine-only', 'w');
  for (const b of [work, home]) {
    const keys = [];
    for (let i = 0; i < b.localStorage.length; i++) keys.push(b.localStorage.key(i));
    assert.ok(keys.includes('eodb-conn:google'), 'a saved login lists so the connections page shows it as saved');
    assert.equal(b.localStorage.getItem('eodb-conn:google'), '{"id":"google","kind":"app_password"}');
  }
  const homeKeys = [];
  for (let i = 0; i < home.localStorage.length; i++) homeKeys.push(home.localStorage.key(i));
  assert.ok(!homeKeys.includes('mine-only'), 'an account key still lists nowhere else');
  const workKeys = [];
  for (let i = 0; i < work.localStorage.length; i++) workKeys.push(work.localStorage.key(i));
  assert.ok(workKeys.includes('mine-only'), 'and still lists where it was saved');
});

test('a closed "no lifeguard on duty" strip is remembered for the device, so it is still closed before any account opens and in every account', () => {
  const d = device(), work = browser(d), home = browser(d, 'Home');
  home.localStorage.setItem('eodb-nlgd', 'passkey,direct');
  assert.equal(d.local.getItem('eodb-nlgd'), 'passkey,direct', 'it is kept as the browser keeps it, not in an account\'s own store');
  assert.equal(work.localStorage.getItem('eodb-nlgd'), 'passkey,direct');
  assert.equal(browser(d).localStorage.getItem('eodb-nlgd'), 'passkey,direct', 'and a fresh page sees it at once, before an account is unlocked');
});

test('extra databases are per account; the spaces’ own are left as they are', () => {
  const d = device(), work = browser(d), home = browser(d, 'Home');
  work.indexedDB.open('foldbase-media', 1); home.indexedDB.open('foldbase-media', 1); home.indexedDB.open('eodb-log-Home');
  assert.deepEqual([...d.dbs].sort(), ['acct:Home:foldbase-media', 'eodb-log-Home', 'foldbase-media']);
});

test('removing an account removes only what was its own, and nobody inherits the first one’s names', async () => {
  const d = device(), work = browser(d), home = browser(d, 'Home');
  await home.EODB_VAULT.open(new Uint8Array(32).fill(2)); home.localStorage.setItem('eodb-nicks', 'h'); await home.EODB_VAULT.settled(); home.indexedDB.open('foldbase-media', 1); work.indexedDB.open('foldbase-media', 1);
  await work.EODB_PURGE('Home');
  assert.equal(browser(d, 'Home').localStorage.getItem('eodb-nicks'), null); assert.ok(work.localStorage.getItem('eodb-nicks'));
  assert.deepEqual([...d.dbs], ['foldbase-media']);
  await work.EODB_PURGE('Work');
  d.local.setItem('eodb-spaces', '["New"]'); d.local.setItem('eodb-space', 'New');
  assert.equal(browser(d).localStorage.getItem('eodb-nicks'), null);
});

const KEY = (n) => new Uint8Array(32).fill(n);
test('once unlocked, what an account saves is ciphertext on disk and comes back only with its own key', async () => {
  const d = device(), home = browser(d, 'Home');
  await home.EODB_VAULT.open(KEY(2));
  home.localStorage.setItem('eodb-opencode', 'HOME-PASSWORD'); home.sessionStorage.setItem('eodb-gdrive-x', 'HOME-TOKEN');
  await home.EODB_VAULT.settled();
  const disk = JSON.stringify([[...d.local.m], [...d.session.m]]);
  assert.ok(!disk.includes('HOME-PASSWORD') && !disk.includes('HOME-TOKEN'));
  assert.equal(browser(d, 'Home').localStorage.getItem('eodb-opencode'), null, 'locked: nothing to read');
  const wrong = browser(d, 'Home'); await wrong.EODB_VAULT.open(KEY(9)); assert.equal(wrong.localStorage.getItem('eodb-opencode'), null);
  const again = browser(d, 'Home'); await again.EODB_VAULT.open(KEY(2)); assert.equal(again.localStorage.getItem('eodb-opencode'), 'HOME-PASSWORD');
});

test('what an older version left in the clear is sealed at the first unlock, and the clear copy removed', async () => {
  const d = device(), work = browser(d);
  assert.equal(work.localStorage.getItem('eodb-nicks'), '{"a":"saved before"}');
  await work.EODB_VAULT.open(KEY(1));
  assert.equal(d.local.getItem('eodb-nicks'), null);
  assert.ok(!JSON.stringify([...d.local.m]).includes('saved before'));
  assert.equal(work.localStorage.getItem('eodb-nicks'), '{"a":"saved before"}');
});

// the launch decides whether to ask for the password BEFORE anything is unlocked: a lock setting sealed with the account would read as unset there
test('every setting that decides whether to ask for a password can be read before unlock, in every account', async () => {
  for (const [space, framed] of [['Work', undefined], ['Home', 'Home']]) {
    const d = device(), open = browser(d, framed);
    await open.EODB_VAULT.open(new Uint8Array(32).fill(3));
    const switches = ['eodb-lock', 'eodb-askpw', `eodb-seal:${space}`, `eodb-locked:${space}`];
    for (const k of switches) open.localStorage.setItem(k, 'on');
    await open.EODB_VAULT.settled();
    const next = browser(d, framed);   // the page loaded again, still locked
    for (const k of switches) assert.equal(next.localStorage.getItem(k), 'on', `${k} in ${space}`);
  }
});
