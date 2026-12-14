// The Resealer on real devices (hyphae/reseal.mjs with the engine's own sealFor and openSealed, the box keys the devices already publish) and a real relay. What is attacked: whether a device that is withdrawn from ONE object
// but is still in the network, holding its key and reading everything else, opens the new lock; whether anything in the network changed (a key change, a removal, the device's standing); and whether the lock's key is in the
// log of any device. The card is not kept in the log or on the relay by the engine (that is the typed gap in hyphae/SCOPES.md), so these tests hold the object and its card in a map and say so.
// Typed gap: the engine does not let a device sign a lock card with its own key (signStatement signs a short fixed list of statements and no more), so the card here is signed by a key the test made.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace, parseJoin } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as core from '../vendor/pharos/core.mjs';
import * as I from '../vendor/pharos/identity-pure.mjs';
import * as E from '../keys/ins-figure/envelope.mjs';
import * as N from '../net.mjs';
import * as S from '../hyphae/reseal.mjs';

const cells = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const opened = [], relays = [];
after(async () => { for (const s of opened) s.close(); for (const r of relays) await r.close(); });
const names = (sp) => sp.view().filter((e) => e.op === 'ws+').map((e) => e.body.name).sort();
const sync = async (...s) => { for (let i = 0; i < 4; i++) for (const x of s) await x.syncOnce(); };
const open = async (x = {}) => { const s = await openSpace({ name: 'x', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, ...x }); opened.push(s); return s; };
const same = (a, b) => !!a && !!b && a.length === b.length && a.every((x, i) => x === b[i]);
const rnd = (n) => crypto.getRandomValues(new Uint8Array(n));
const hex = (u) => [...u].map((b) => b.toString(16).padStart(2, '0')).join('');
I.usePure();
const AAD = 'eodb-file/1', ctx = { aad: AAD }, signer = I.generateKey();

/** a network of four devices on a relay: Dana made it, Alice, Bob and Carol joined; every device has published its box key and sees the others' */
async function network() {
  const relay = await startRelay({ port: 0 }); relays.push(relay); const routes = [`relay:${relay.url}`];
  const dana = await open(), link = await dana.share({ routes });
  const [alice, bob, carol] = [await open({ join: link }), await open({ join: link }), await open({ join: link })];
  await sync(dana, alice, bob, carol, dana, alice, bob, carol);
  const all = { dana, alice, bob, carol }, boxOf = (who, s) => who.members().find((m) => m.pub === s.devicePub).box;
  /** a wrap to `s` made by `by`'s own device */
  const wrapTo = (by, s) => S.deviceWrap(by).to(boxOf(by, s));
  return { relay, routes, link, ...all, all, wrapTo };
}
const countKind = (s, kind) => core.entries(s._handle).filter((e) => e.kind === kind).length;

test('1. ON REAL DEVICES: Carol is withdrawn from one object. She is still in the network with its key and cannot open the new lock; Dana, Alice and Bob can; there was no key change and no removal', async () => {
  const { dana, alice, bob, carol, link, routes, wrapTo, all } = await network(), key0 = parseJoin(link).key, plain = rnd(4000), route = new Map();
  assert.equal(dana.members().length, 4, 'control: four devices, each with a box key to be written to');
  const probe = await wrapTo(dana, alice)(new Uint8Array(32)); assert.equal(probe.length, 1215, 'a hybrid device\'s wrap is 1215 bytes: "XW1" 3, a KEM ciphertext 1120, an IV 12, and the key as text with its tag 80 (an older device\'s is 157: pq-wired.test.mjs)');
  const g1 = await S.lockObject(plain, { space: 'net', addr: 'docs/plan', name: 'blob/0002', from: 'blob/0001', ...ctx, readers: [dana, alice, bob, carol].map((s) => wrapTo(dana, s)), sign: signer, at: new Date().toISOString() });
  route.set(g1.card.name, g1.object);
  for (const [n, s] of Object.entries(all)) assert.ok(same(await S.openLocked(g1.object, g1.card, { unwrap: S.deviceWrap(s).unwrap, ...ctx }), plain), `control: ${n}'s own device opens the first lock with its own key`);

  const g2 = await S.relock(g1.object, g1.card, { unwrap: S.deviceWrap(alice).unwrap, ...ctx, next: { name: 'blob/0003' }, readers: [dana, alice, bob].map((s) => wrapTo(alice, s)), sign: signer, at: new Date().toISOString() });
  assert.ok(g2, 'Alice, a reader of the first lock, locks it again, for Dana, Alice and Bob'); route.set(g2.card.name, g2.object);
  for (const n of ['dana', 'alice', 'bob']) assert.ok(same(await S.openLocked(g2.object, g2.card, { unwrap: S.deviceWrap(all[n]).unwrap, ...ctx }), plain), `${n} opens the new lock`);
  assert.equal(await S.openLocked(g2.object, g2.card, { unwrap: S.deviceWrap(carol).unwrap, ...ctx }), null, 'Carol does not');
  assert.ok(same(await S.openLocked(g1.object, g1.card, { unwrap: S.deviceWrap(carol).unwrap, ...ctx }), plain), 'and she still opens the first lock she was given: a re-lock takes nothing back');

  dana.append('ws+', { id: 'after', name: 'WRITTEN-AFTER-THE-RELOCK' }); await dana.settle(); await sync(dana, alice, bob, carol, dana, alice, bob, carol);
  assert.ok(names(carol).includes('WRITTEN-AFTER-THE-RELOCK'), 'Carol is still in the network, holds its key and reads what is written next');
  assert.equal(carol.report().share.removed, false, 'she was not removed');
  carol.append('ws+', { id: 'carol', name: 'WRITTEN-BY-CAROL' }); await carol.settle(); await sync(carol, dana, alice, bob, carol, dana);
  assert.ok(names(dana).includes('WRITTEN-BY-CAROL') && names(bob).includes('WRITTEN-BY-CAROL'), 'and what she writes after it reaches the others: she is a member in every way but this one object');
  for (const [n, s] of Object.entries(all)) assert.equal(countKind(s, 'rekey'), 0, `${n} has no key change in its log`);
  assert.equal(parseJoin(await dana.share({ routes })).key, key0, 'the network\'s key is the one it was');
  assert.equal(route.size, 2, 'control: two locks were made');
});

test('the ENGINE builds a lock ring from the lock= entries in its log and opens a locked object with the ring key', async () => {
  const { dana, alice, wrapTo } = await network(), plain = rnd(400);
  const g1 = await S.lockObject(plain, { space: 'net', addr: 'docs/plan', name: 'blob/0002', from: null, ...ctx, readers: [dana, alice].map((s) => wrapTo(dana, s)), sign: signer, at: new Date().toISOString() });
  dana.append('lock=', g1.card); await dana.settle(); await sync(alice, dana);
  assert.ok(core.entries(alice._handle).some((e) => e.kind === 'lock'), 'control: the card travelled as a log entry and alice has it');
  const ring = await alice.lockRing();
  assert.ok(ring instanceof Map && ring.has(g1.card.lock), 'the engine maps the lock id this device can open');
  assert.ok(same(await E.open(g1.object, { key: ring.get(g1.card.lock), ...ctx, name: 'blob/0002' }), plain), 'and the ring key opens the object');
});

test('the ENGINE reads a locked object off a route by its card name and opens it with the lock ring', async () => {
  const { dana, alice, wrapTo, relay, link } = await network(), plain = rnd(400);
  const g1 = await S.lockObject(plain, { space: 'net', addr: 'docs/plan', name: 'blob/0002', from: null, ...ctx, readers: [dana, alice].map((s) => wrapTo(dana, s)), sign: signer, at: new Date().toISOString() });
  dana.append('lock=', g1.card); await dana.settle(); await sync(alice, dana);
  await N.httpCarrier(relay.url, { spaceKey: parseJoin(link).key }).putNew(g1.card.name, g1.object);
  const got = await alice.readLocked(g1.card.name);
  assert.ok(same(got, plain), 'the engine fetches the locked object from the route and opens it with the lock it holds');
});

test('a dead route does not stop a read: the same locked object on two routes opens from the one that answers, with no manual step', async () => {
  const r1 = await startRelay({ port: 0 }); relays.push(r1);
  const r2 = await startRelay({ port: 0 }); relays.push(r2);
  const A = await open(), link = await A.share({ routes: [`relay:${r1.url}`, `relay:${r2.url}`] });
  await A.settle(); await A.syncOnce();
  const G = await open({ join: link }); await sync(A, G);
  const boxOf = (who, s) => who.members().find((m) => m.pub === s.devicePub).box;
  const wrapTo = (by, s) => S.deviceWrap(by).to(boxOf(by, s));
  const plain = rnd(400);
  const g1 = await S.lockObject(plain, { space: 'net', addr: 'docs/plan', name: 'blob/0002', from: null, ...ctx, readers: [A, G].map((s) => wrapTo(A, s)), sign: signer, at: new Date().toISOString() });
  A.append('lock=', g1.card); await A.settle(); await sync(G, A);
  const key = parseJoin(link).key;
  await N.httpCarrier(r1.url, { spaceKey: key }).putNew(g1.card.name, g1.object);
  await N.httpCarrier(r2.url, { spaceKey: key }).putNew(g1.card.name, g1.object);
  await r1.close(); relays.splice(relays.indexOf(r1), 1);
  const got = await G.readLocked(g1.card.name);
  assert.ok(same(got, plain), 'r1 dead, r2 answers: no manual step, no new code — the loop tries each route');
});

test('2. the object and the card made with real devices\' keys hold no key (nor does the log of the device that made them: nothing writes them there, which is the typed gap), and a card signed by another key does not count', async () => {
  const { dana, alice, carol, wrapTo } = await network(), plain = rnd(1500);
  const g1 = await S.lockObject(plain, { space: 'net', addr: 'docs/plan', name: 'blob/0002', from: null, ...ctx, readers: [dana, alice, carol].map((s) => wrapTo(dana, s)), sign: signer, at: new Date().toISOString() });
  const L = await (async () => { for (const w of S.wrapsOf(g1.card)) { try { const k = await S.deviceWrap(carol).unwrap(w); if (k) return k; } catch (e) { /* not hers */ } } return null; })();
  assert.equal(L && L.length, 32, 'control: Carol gets a 32-byte key out of her own wrap, so there is a key to look for');
  const everything = new TextEncoder().encode(JSON.stringify(g1.card) + hex(g1.object) + JSON.stringify(dana.raw()) + JSON.stringify(dana.view()));
  const has = (hay, n) => { outer: for (let i = 0; i + n.length <= hay.length; i++) { for (let j = 0; j < n.length; j++) if (hay[i + j] !== n[j]) continue outer; return true; } return false; };
  const forms = [L, new TextEncoder().encode(hex(L)), new TextEncoder().encode(btoa(String.fromCharCode(...L)))];
  assert.equal(forms.some((f) => has(everything, f)), false, 'the key is not in the card, the object, or the log of the device that made it');
  assert.ok(has(new TextEncoder().encode('xx' + hex(L)), forms[1]), 'control: the same search finds the key where it is put');
  const may = (pub) => pub === signer.pub;
  assert.equal(S.cardWhy(g1.card, { space: 'net', may }), null, 'control: the card counts when its signer may lock');
  assert.notEqual(S.cardWhy(g1.card, { space: 'net', may: () => false }), null, 'it does not when the signer may not');
  assert.notEqual(S.cardWhy({ ...g1.card, by: I.generateKey().pub }, { space: 'net', may: () => true }), null, 'nor when another key is named as the signer');
});
