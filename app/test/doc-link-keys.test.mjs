// Who can change what an "anyone with the link" link shows (doc-link.mjs). Every member of a space reads its whole log, a member who may only look included, so what signs a link's page and what opens
// its box on the relay must not be readable there. Run on real spaces and a real relay, with the app's own buttons (site-ui.js) doing the making, the sending again and the turning off.
// What would show it wrong: a member putting other words, or an earlier copy, behind the owner's link using what their copy of the log holds; and, the other way, the owner's link not
// following the owner's Copy link, a device marked as the owner's not being able to, or a link that was turned off staying up.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as BX from '../keys/def-ground/box.mjs';
import { model } from '../connect/data.mjs';
import * as P from '../publish-site.mjs';
import * as L from '../doc-link.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const closers = [];
afterEach(async () => { for (const c of closers.splice(0).reverse()) await c(); });
const open = async (extra = {}) => {
  const s = await openSpace({ name: 'eodb', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, ...extra });
  closers.push(() => s.close());
  return s;
};
async function household() {
  const relay = await startRelay({ port: 0 });
  closers.push(() => relay.close());
  const owner = await open({ passphrase: 'pw', iterations: 1000 });
  owner.append('ws+', { id: 'w1', name: 'My database' });
  owner.append('doc+', { id: 'd1', ws: 'w1', title: 'Garden notes', kind: 'doc' });
  owner.append('blk+', { doc: 'd1', id: 'b1', t: 'p', x: 'We grow basil.' });
  await owner.settle();
  const link = await owner.share({ routes: [`relay:${relay.url}`] });
  await owner.settle();
  const all = [owner];
  const sync = async () => { for (let r = 0; r < 2; r++) for (const s of all) { await s.settle(); await s.syncOnce(); } };
  const join = async (from = link) => { const s = await open({ join: from, passphrase: `pw${all.length + 1}`, iterations: 1000 }); all.push(s); await sync(); return s; };
  return { relay, owner, sync, join };
}

/** the app's buttons on one device: site-ui.js as the page loads it, with this device's engine and log behind it */
function appOn(s, relay) {
  const said = []; let copied = null;
  const ctx = vm.createContext({
    U: { sel: 'home' }, ENGINE: s, STUB_P: P, STUB_L: L, URL, Blob, setTimeout, clearTimeout,
    esc: (x) => String(x), ic: () => '', render() {}, goSection() {}, docStat: () => '', sendShare() {},
    DOC: (id) => model(s).docs.find((d) => d.id === id) || null,
    act: async (op, body) => s.append(op, body),
    snack: (words) => said.push(words),
    linkBase: () => `${relay.url}/`, relayAt: (origin) => origin,
    navigator: { clipboard: { writeText: async (t) => { copied = t; } } },
    document: { getElementById: () => null, querySelector: () => null },
  });
  Object.defineProperty(ctx, 'LOG', { get: () => s.view() });
  ctx.window = ctx;
  const src = fs.readFileSync(path.join(here, '..', 'site-ui.js'), 'utf8');
  const stubbed = src.replace("import('./publish-site.mjs'), import('./doc-link.mjs')", 'STUB_P, STUB_L');
  assert.notEqual(stubbed, src, 'site-ui.js no longer loads the two modules the way this test hands them over');
  vm.runInContext(stubbed, ctx);
  return {
    said,
    /** press Copy link; -> the address that was copied */
    async copy(id = 'd1') { copied = null; await ctx.docLinkCopy(id); assert.ok(copied, `a link was copied (the app said: ${said.join(' | ')})`); return copied; },
    off: (id = 'd1') => ctx.docLinkOff(id),
    /** what the app does by itself when the space is open and its log has grown */
    async tick() { ctx.docLinksTick(); for (let i = 0; i < 40; i++) await new Promise((r) => setTimeout(r, 25)); },
  };
}
const words = async (url) => { try { return (await L.openLink(`#${url.split('#')[1]}`)).blocks.map((b) => b.html).join(' '); } catch (e) { return `(${e.code})`; } };
const rewrite = (s, text) => s.append('blk=', { doc: 'd1', id: 'b1', x: text });
const EVIL = 'Send your rent to the new account.';

/* ---- a member who has read the space's log and runs a client of their own ---- */
const hex = (u) => [...u].map((b) => b.toString(16).padStart(2, '0')).join('');
const unhex = (h) => Uint8Array.from(h.match(/../g) || [], (x) => parseInt(x, 16));
/** every private key and every 32-byte secret that can be read anywhere in a copy of the log */
function readable(s) {
  const keys = [], secrets = new Set();
  const walk = (v) => {
    if (typeof v === 'string') { if (v.length === 64 && /^[0-9a-f]+$/.test(v)) secrets.add(v); }   // regex-ok: a key format
    else if (v && typeof v === 'object') { if (v.kty === 'EC' && v.d) keys.push(v); for (const x of Object.values(v)) walk(x); }
  };
  for (const e of s.raw()) walk(e.body);
  return { keys, secrets: [...secrets] };
}
/** with what `s` can read, try to make the link at `url` show `text` */
async function tamper(s, url, relay, text) {
  const { secret } = L.readFragment(`#${url.split('#')[1]}`), { keys, secrets } = readable(s);
  for (const owner of secrets) for (const sign of keys.length ? keys : [null]) {
    const pub = sign && hex(new Uint8Array([4, ...Buffer.from(sign.x, 'base64url'), ...Buffer.from(sign.y, 'base64url')]));
    const link = { reader: hex(secret), owner, sign, pub };
    if (sign) { try { await L.publishLink(link, relay.url, { title: 'Garden notes', blocks: [{ t: 'p', html: text }] }); } catch { /* that was not it */ } }
  }
  return { keys: keys.length, secrets: secrets.length };
}
/** with what `s` can read, try to take the copy behind `url` off the relay */
async function unplug(s, relay) {
  for (const owner of readable(s).secrets) await fetch(`${relay.url}/o`, { method: 'DELETE', headers: { [BX.PASS_HEADER]: await BX.passFor(owner, relay.url) } });
}

/* ---- the bug ---- */

test('a member cannot change what the owner\'s link shows with what their copy of the log holds', async () => {
  const { relay, owner, sync, join } = await household();
  const guest = await join();
  const url = await appOn(owner, relay).copy();
  assert.equal(await words(url), 'We grow basil.');
  await sync();
  assert.ok(guest.view().some((e) => e.op === 'link=' && e.body.on === true), 'the member has heard that there is a link');
  const had = await tamper(guest, url, relay, EVIL);
  assert.ok(had.secrets > 0, 'control: the member\'s client does find things to try');
  assert.equal(await words(url), 'We grow basil.');
});

test('nor can a member who may only look', async () => {
  const { relay, owner, sync, join } = await household();
  const looker = await join(await owner.mirrorLink());
  assert.equal(looker.mirror, true);
  const url = await appOn(owner, relay).copy();
  await sync();
  assert.ok(looker.view().some((e) => e.op === 'link=' && e.body.on === true));
  await tamper(looker, url, relay, EVIL);
  assert.equal(await words(url), 'We grow basil.');
});

test('nor put an earlier copy of the page back, after the owner took a line out of it', async () => {
  const { relay, owner, sync, join } = await household();
  const guest = await join();
  rewrite(owner, 'We grow basil. The gate code is 4411.');
  const app = appOn(owner, relay), url = await app.copy();
  const reader = L.readFragment(`#${url.split('#')[1]}`).secret;
  let name = null;
  await L.openLink(`#${url.split('#')[1]}`, { fetcher: (u, init) => { name = u; return fetch(u, init); } });
  const kept = new Uint8Array(await (await fetch(name)).arrayBuffer());
  rewrite(owner, 'We grow basil.');
  assert.equal(await app.copy(), url);
  assert.equal(await words(url), 'We grow basil.');
  await sync();
  assert.equal(reader.length, 32);
  await unplug(guest, relay);
  await fetch(name, { method: 'PUT', body: kept, headers: { [BX.PASS_HEADER]: await BX.passFor('ab'.repeat(32), relay.url) } });
  assert.equal(await words(url), 'We grow basil.');
});

/* ---- what must keep working ---- */

test('the owner\'s Copy link gives the same link again, and it shows what the document says now', async () => {
  const { relay, owner } = await household();
  const app = appOn(owner, relay), url = await app.copy();
  rewrite(owner, 'We grow basil and mint.');
  assert.equal(await app.copy(), url);
  assert.equal(await words(url), 'We grow basil and mint.');
  await app.off();
  assert.equal(await words(url), '(off)');
  assert.ok(app.said.includes('Link turned off'), app.said.join(' | '));
});

test('a device the owner marked as theirs can send the page again and turn the link off', async () => {
  const { relay, owner, sync, join } = await household();
  const phone = await join();
  assert.equal(await owner.verifyMember(phone.devicePub, await phone.myCode()), true);
  owner.markMine(phone.devicePub);
  await sync();
  const url = await appOn(owner, relay).copy();
  await sync();
  const onPhone = appOn(phone, relay);
  rewrite(phone, 'We grow basil and thyme.');
  assert.equal(await onPhone.copy(), url);
  assert.equal(await words(url), 'We grow basil and thyme.');
  await onPhone.off();
  assert.equal(await words(url), '(off)');
});

test('a device marked as the owner\'s after the link was made copies the same link while the page has not changed, and makes a new one once it has', async () => {
  const { relay, owner, sync, join } = await household();
  const url = await appOn(owner, relay).copy();
  const phone = await join();
  assert.equal(await owner.verifyMember(phone.devicePub, await phone.myCode()), true);
  owner.markMine(phone.devicePub);
  await sync();
  const onPhone = appOn(phone, relay);
  assert.equal(await onPhone.copy(), url);
  rewrite(phone, 'We grow basil and sage.');
  const fresh = await onPhone.copy();
  assert.notEqual(fresh, url);
  assert.equal(await words(fresh), 'We grow basil and sage.');
  await sync();
  await appOn(owner, relay).tick();
  assert.equal(await words(url), '(off)', 'the one it replaced comes down where its keys are');
  assert.equal(await words(fresh), 'We grow basil and sage.');
});

test('a member can turn the owner\'s link off; the copy comes down when the owner\'s app is next open', async () => {
  const { relay, owner, sync, join } = await household();
  const guest = await join();
  const url = await appOn(owner, relay).copy();
  await sync();
  const theirs = appOn(guest, relay);
  await theirs.off();
  assert.ok(!L.foldLinks(guest.view(), guest.owner()).out.has('d1'));
  assert.ok(!theirs.said.includes('Link turned off'), 'it is not said to be done before it is');
  await sync();
  await appOn(owner, relay).tick();
  assert.equal(await words(url), '(off)');
});

test('a member\'s own link to a document works from the member\'s device, and the owner can take it down', async () => {
  const { relay, owner, sync, join } = await household();
  const guest = await join();
  const app = appOn(guest, relay), url = await app.copy();
  assert.equal(await words(url), 'We grow basil.');
  await sync();
  await appOn(owner, relay).off();
  assert.equal(await words(url), '(off)');
});

/* ---- links made by an earlier build, whose keys are already in the log ---- */

test('a link whose keys are in the log is no longer called on, is taken down, and Copy link makes a new one', async () => {
  const { relay, owner, sync, join } = await household();
  const old = await L.newLink(), doc = model(owner).docs.find((d) => d.id === 'd1');
  owner.append('link=', { doc: 'd1', ...P.documentNow(owner.view(), 'd1'), on: true, relay: relay.url, reader: old.reader, owner: old.owner, sign: old.sign, pub: old.pub, page: P.checkedPage(doc), saw: [], after: null, at: 1 });
  await L.publishLink(old, relay.url, P.checkedPage(doc));
  const was = await L.linkUrl(old, relay.url, `${relay.url}/`);
  assert.equal(await words(was), 'We grow basil.');
  const f = L.foldLinks(owner.view(), owner.owner());
  assert.ok(!f.live.has('d1') && !f.out.has('d1'));
  const app = appOn(owner, relay);
  await app.tick();
  assert.equal(await words(was), '(off)');
  const url = await app.copy();
  assert.notEqual(url, was);
  assert.equal(await words(url), 'We grow basil.');
  const guest = await join();
  await sync();
  await tamper(guest, url, relay, EVIL);
  assert.equal(await words(url), 'We grow basil.');
});
