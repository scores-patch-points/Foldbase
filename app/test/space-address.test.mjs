// Where a space is, in the address bar, and what a link does the second time it is opened.
// What would show it wrong: a space's name or a link left in the address; a second scan of a code, or a link tapped twice, joining again and making another copy of the space; a device that was
// unlinked and is invited again being sent back to the copy that no longer syncs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const storage = (m = new Map()) => ({ getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); }, removeItem: (k) => { m.delete(k); }, key: (i) => [...m.keys()][i] ?? null, get length() { return m.size; }, map: m });

function tab({ hash = '', search = '', local = storage(), session = storage() } = {}) {
  const location = { hash, search, pathname: '/' };
  const history = { state: null, replaceState(_s, _t, url) { const i = url.indexOf('#'); location.hash = i < 0 ? '' : url.slice(i); } };
  const window = { localStorage: local, sessionStorage: session, location };
  const ctx = vm.createContext({ window, location, history, crypto, URLSearchParams, TextEncoder, TextDecoder, btoa, atob });
  vm.runInContext(read('accounts.js'), ctx);
  return { AT: window.EODB_AT, location, local, session };
}

test('each space has an address of its own, the same every time, with nothing of its name in it', () => {
  const t = tab(), a = t.AT.tagOf('Divorce lawyer'), b = t.AT.tagOf('Work');
  assert.equal(t.AT.tagOf('Divorce lawyer'), a);
  assert.notEqual(a, b);
  assert.equal(a.length, 8);
  assert.ok([...a].every((c) => 'abcdefghijkmnpqrstuvwxyz23456789'.includes(c)));
  assert.equal(t.AT.nameOf(a), 'Divorce lawyer');
  for (const none of ['nope', '', '__proto__', 'constructor']) assert.equal(t.AT.nameOf(none), null, none);
});

test('another device gives the same space another address', () => {
  assert.notEqual(tab().AT.tagOf('Work'), tab().AT.tagOf('Work'));
});

test('opening a space’s address opens that space; one this device does not know changes nothing', () => {
  const local = storage(), tag = tab({ local }).AT.tagOf('Family');
  assert.equal(tab({ local, hash: `#s=${tag}` }).session.getItem('eodb-space'), 'Family');
  assert.equal(tab({ local, hash: '#s=zzzzzzzz' }).session.getItem('eodb-space'), null);
});

test('showing a space leaves only its address: nothing of the link that led here', () => {
  for (const was of ['', '#join=eodb-join:3:abc', '#join=eodb-join:3:abc&beside=FBQ1.x&via=code', '#p=AbCd', '#s=oldtag12']) {
    const t = tab({ hash: was }); t.AT.show('Family');
    assert.equal(t.location.hash, `#s=${t.AT.tagOf('Family')}`, was);
  }
  for (const other of ['#doc=d101', '#note=n7']) { const t = tab({ hash: other }); t.AT.show('Family'); assert.equal(t.location.hash, other, 'an address for something in the space stays'); }
  const framed = tab({ search: '?framed=Family' }); framed.AT.show('Family'); assert.equal(framed.location.hash, '', 'a space in a frame is not what the address bar is about');
});

const page = read('index.html');
const cut = (a, b) => { const i = page.indexOf(a), j = page.indexOf(b, i); assert.ok(i > 0 && j > i, `markers: ${a}`); return page.slice(i, j); };
function device({ spaces = new Set(['Home stuff']), framed = null } = {}) {
  const local = storage();
  const ctx = vm.createContext({ crypto, TextEncoder, localStorage: local, FRAMED: framed, UNSAVED: false, ENGINE: { rootPub: 'root-a' }, openingSpace: () => 'Home stuff' });
  vm.runInContext(cut('const printOf=async t=>', 'async function joinTarget('), ctx);
  const B = (invite, root = 'root-a') => ({ join: 'a link', rootOf: () => root, inviteOf: () => invite, keymodeFor: async (n) => (spaces.has(n) ? 'device' : null) });
  return { local, known: (invite, root) => vm.runInContext('joinKnown', ctx)(B(invite, root)), note: (k, v) => vm.runInContext('joinedNote', ctx)(k, v), now: () => vm.runInContext('joinedNow()', ctx) };
}

test('a link for a network this device is already in is that space, and needs no joining', async () => {
  const d = device(), first = await d.known('invite-1');
  assert.equal(first.name, null, 'the first time it is a join');
  d.note(first.k, { name: 'Home stuff', invite: first.invite, done: true });
  assert.deepEqual({ ...await d.known('invite-1') }, { k: first.k, invite: first.invite, name: 'Home stuff', done: true });
  assert.equal((await d.known('invite-1', 'root-b')).name, null, 'another network is another join');
});

test('a join that was cut off is carried on in the same space, not started again in a new one', async () => {
  const d = device(), first = await d.known('invite-1');
  d.note(first.k, { name: 'Home stuff', invite: first.invite, done: false });
  const again = await d.known('invite-1');
  assert.equal(again.name, 'Home stuff'); assert.equal(again.done, false);
});

test('a new invitation (this device was unlinked and asked back) is a new join, and so is a space that was removed from the device', async () => {
  const d = device(), first = await d.known('invite-1');
  d.note(first.k, { name: 'Home stuff', invite: first.invite, done: true });
  assert.equal((await d.known('invite-2')).name, null);
  d.note(first.k, { name: 'Gone', invite: first.invite, done: true });
  assert.equal((await d.known('invite-1')).name, null);
});

test('a space that was on the device before this was kept is recognised from the next time it opens', async () => {
  const d = device(); await d.now();
  const k = await d.known('any invitation');
  assert.equal(k.name, 'Home stuff'); assert.equal(k.done, true);
});

test('what is kept says nothing of the network or the invitation, and a space in a frame keeps nothing', async () => {
  const d = device(), first = await d.known('invite-SECRET');
  d.note(first.k, { name: 'Home stuff', invite: first.invite, done: true });
  const kept = d.local.getItem('eodb-joined');
  assert.ok(!kept.includes('invite-SECRET') && !kept.includes('root-a') && !kept.includes('a link'));
  assert.equal(await device({ framed: 'x' }).known('invite-1'), null);
});

test('a short code scanned a second time is the space it led to; another code is not, and neither is one whose space was removed', async () => {
  const spaces = new Set(['Home stuff']), local = storage();
  const ctx = vm.createContext({ crypto, TextEncoder, localStorage: local, FRAMED: null, EODB_BESIDE: { readInvite: (t) => (t.startsWith('FBQ1.') ? { link: t.slice(5) } : null) },
    waitBoot: async () => ({ rootOf: (link) => link, keymodeFor: async (n) => (spaces.has(n) ? 'device' : null) }) });
  vm.runInContext(cut('const printOf=async t=>', 'async function joinTarget('), ctx);
  const run = (code) => vm.runInContext(code, ctx);
  assert.equal(await run("codeKnown('scan-1')"), null, 'the first time it is just a code');
  await run("codeNote('scan-1', 'FBQ1.root-a')");
  assert.equal(await run("codeKnown('scan-1')"), null, 'collected, but nothing has been opened from it yet');
  run(`joinedNote(${JSON.stringify(await run("printOf('eodb-joined/1|root-a')"))}, { name: 'Home stuff', done: true })`);
  assert.equal((await run("codeKnown('scan-1')")).name, 'Home stuff');
  assert.equal(await run("codeKnown('scan-2')"), null);
  assert.ok(!local.getItem('eodb-joined').includes('scan-1') && !local.getItem('eodb-joined').includes('root-a'), 'kept as fingerprints');
  spaces.clear();
  assert.equal(await run("codeKnown('scan-1')"), null);
});
