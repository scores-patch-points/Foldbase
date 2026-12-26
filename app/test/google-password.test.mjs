// Google alone neither opens nor keeps a Foldbase (CONNECT-MERGE-2026-12-26.md, part f): the page's own google-ui.js, run with stand-ins for what it asks. What would show it wrong: a way in written with no password, one opened
// with a wrong one, a way in from before that stays open after the person locked it, or an open way in put in the mailbox by someone else that is chosen over the locked one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { accountWay } from '../google-one.mjs';

const src = fs.readFileSync(new URL('../google-ui.js', import.meta.url), 'utf8');
const store = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), m }; };
/** the page: `typed` is what the person answers when asked for a password, `fold` what foldbasePassword() gives */
function page({ typed = null, fold = null, kept = null, root = 'mm', role = 'founder', mailbox = {} } = {}) {
  const said = [], did = [], w = {};
  const ctx = vm.createContext({ window: w, localStorage: store(), sessionStorage: store(), setTimeout, console, addEventListener() {}, removeEventListener() {}, alert: (t) => said.push(t), confirm: () => true, snack() {}, render() {}, turnCheck: async () => {},
    askSecret: async (t) => { did.push('asked: ' + t); return typed; }, foldbasePassword: async () => fold, listSpaces: () => [], currentSpace: () => 'home', DEFAULT_ROUTES: [], D: { name: 'Home' }, UNSAVED: false, FRAMED: false, googleKeyPickup() {}, gmailForget() {},
    location: { reload() {} }, U: {}, LOCKING: false,
    ENGINE: { rootPub: root, role, google: () => ({ address: 'me@gmail.com', id: 'g1', pass: 'p' }), keptGoogle: async () => kept, ownLink: async () => 'link-' + root, setGoogle: async () => {}, rememberKept: async (k) => { did.push('remember ' + k.lock); kept = { ...k }; }, rotateKeys: async () => did.push('rotate') } });
  Object.assign(w, { ENGINE: ctx.ENGINE, __EODB_BOOT: { rootOf: (l) => l.replace('link-', ''), keymodeFor: async () => null }, EODB_GOOGLE_ONE: { accountWay }, EODB_RECOVERY: { normalizeRecoveryKey: () => null }, EODB_KEYLOGIN: {},
    EODB_GOOGLE: { sameAddress: (a) => a, newGmailId: () => 'new', googleShelf: () => ({ close() {} }), waysIn: async () => ({ open: [...(mailbox.open || [])], locked: [...(mailbox.locked || [])] }),
      unlockWays: async (L, pw) => L.filter((x) => x.word === pw).map((x) => ({ link: x.link, place: 'p' })), saveWay: async (car, entry, o) => { did.push('saved under ' + o.lock); return { name: 'way', left: '' }; } } });
  vm.runInContext(src, ctx); const run = (code) => vm.runInContext(code, ctx); ctx.opened = []; run('googleOpenAccount = async (way) => { opened.push(way.link); return true; }');
  return { run, said, did, opened: ctx.opened };
}
const LOCKED = [{ link: 'link-mm', word: 'right words here' }];

test('nothing is kept in Google without a Foldbase password', async () => {
  const p = page(); await assert.rejects(p.run('googleKeep({ address: "me@gmail.com", pass: "x" })'), /only under your Foldbase password/); assert.deepEqual(p.did, []);
  const q = page({ fold: 'right words here' }); await q.run('googleKeep({ address: "me@gmail.com", pass: "x" })'); assert.deepEqual(q.did, ['saved under right words here', 'remember right words here']);
});
test('signed in with Google, the password is asked; a wrong one or none opens nothing', async () => {
  for (const typed of [null, 'wrong words here']) { const p = page({ typed }); p.run('var S = { ways: { open: [], locked: ' + JSON.stringify(LOCKED) + ' } }'); assert.equal(await p.run('googleWayOf(S)'), null); assert.equal(p.did.length, 1); assert.match(p.did[0], /Google alone does not open it/); }
  const p = page({ typed: 'right words here' }); p.run('var S = { ways: { open: [], locked: ' + JSON.stringify(LOCKED) + ' } }'); assert.equal((await p.run('googleWayOf(S)')).way.link, 'link-mm');
});
test('an open way in that somebody else put in the mailbox is never chosen over the one the password opened', async () => {
  const p = page({ typed: 'right words here' }); p.run('var S = { ways: { open: [{ link: "link-aa", made: true }], locked: ' + JSON.stringify(LOCKED) + ' } }'); assert.equal((await p.run('googleWayOf(S)')).way.link, 'link-mm');
  const q = page({ kept: { google: 'way', lock: 'right words here' }, mailbox: { open: [{ link: 'link-aa', made: true }], locked: LOCKED } }); await q.run('googleSettle({ address: "me@gmail.com" })'); assert.deepEqual(q.opened, [], 'and an open Foldbase does not move to it');
});
test('two of a person\'s devices that kept theirs at once under one password still settle on one', async () => {
  const q = page({ kept: { google: 'way', lock: 'right words here' }, mailbox: { locked: [...LOCKED, { link: 'link-aa', word: 'right words here' }] } }); await q.run('googleSettle({ address: "me@gmail.com" })'); assert.deepEqual(q.opened, ['link-aa']);
});
test('a way in from before is locked with the new password, and the key is changed so that the old one is no use', async () => {
  const p = page({ kept: { google: 'old', lock: '' }, fold: 'right words here' }); await p.run('googleRelock("right words here")'); assert.deepEqual(p.did, ['saved under right words here', 'remember right words here', 'rotate']);
  const g = page({ kept: { google: 'old', lock: '' }, role: 'guest' }); await g.run('googleRelock("right words here")'); assert.deepEqual(g.did, [], 'only by the device that made it');
});
