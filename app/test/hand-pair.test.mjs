// Pairing by hand: two devices that already hold each other's grants make a direct link with NO relay, by carrying two sealed codes between them. It is the same signed introduction as a relay's drop, so a
// device with no grant is refused, a code for another device or another space is refused, and what is carried shows nothing. The browser's peer connection is stood in for (rtc-standin.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { install } from './rtc-standin.mjs';
import { openSpace, parseJoin } from '../engine.mjs';
import { fits, tagKeyOf } from '../keys/ins-figure/envelope.mjs';
import { sasOf, sameSas } from '../keys/ins-figure/beside.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';

install();
const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const mk = () => ({ backend: B.memoryBackend(), blobBackend: B.memoryBackend() });
const FAST = { pollMs: 30, listenMs: 0, answerMs: 3000, callMs: 1500, waits: [0, 100, 300] };
const opened = [], relays = [];
const open = async (extra = {}) => { const sp = await openSpace({ holdEverything: true, name: 'eodb', ...mk(), cells, autosync: false, syncMs: 3_600_000, rtc: FAST, ...extra }); opened.push(sp); return sp; };
test.afterEach(async () => { for (const sp of opened.splice(0)) sp.close(); for (const r of relays.splice(0)) await r.close(); });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const id = (s) => s.devicePub.slice(0, 8);
const add = (s, name) => s.append('ws+', { id: name.replace(/ /g, '-'), name });
const names = (s) => s.view().filter((e) => e.op === 'ws+').map((e) => e.body.name);
const linked = (a, b) => a.directPeers().includes(id(b));
const until = async (what, spaces, label, ms = 10000) => {
  const t = Date.now();
  for (;;) { if (what()) return; if (Date.now() - t > ms) assert.fail(`did not happen: ${label}`); for (const s of spaces) { await s.settle(); await s.syncOnce(); } await sleep(40); }
};
/** devices that have synced through a relay once, so each holds the others' grants, and then the relay is gone */
async function met(count = 2) {
  const r = await startRelay(); relays.push(r);
  const A = await open(); add(A, 'start'); const link = await A.share({ routes: [`relay:${r.url}`] }); await A.settle();
  const rest = []; for (let i = 1; i < count; i++) rest.push(await open({ join: link }));
  const all = [A, ...rest]; all.key = parseJoin(link).key;
  for (let round = 0; round < 3; round++) for (const s of all) { await s.settle(); await s.syncOnce(); }
  await r.close(); relays.splice(relays.indexOf(r), 1);
  for (const s of all) await s.setDirect(true);
  return all;
}
/** carry the two codes, as a person would */
async function carry(from, to) {
  const offer = await from.pairByHandStart(id(to)), reply = await to.pairByHandAnswer(offer.code);
  await offer.reply(reply.code);
  return { offer, reply };
}

test('1. two devices with no relay connect by carrying two codes, and then sync both ways with nothing between them', async () => {
  const [A, G] = await met();
  await sleep(200); assert.ok(!linked(A, G) && !linked(G, A), 'with no relay the timed meeting does not connect them');
  const { offer, reply } = await carry(A, G);
  assert.equal(await offer.done, true); assert.equal(await reply.done, true);
  await until(() => linked(A, G) && linked(G, A), [], 'both ends see the link');
  assert.ok(A.routeList().some((x) => x.uri === 'webrtc:peers' && x.ok === true && x.peers === 1), 'the direct route is shown, relay or none');
  add(A, 'from the first, by hand'); await until(() => names(G).includes('from the first, by hand'), [A, G], 'A to G');
  add(G, 'from the second, by hand'); await until(() => names(A).includes('from the second, by hand'), [G, A], 'G to A');
  assert.ok(A.view().every((e) => e.ok) && G.view().every((e) => e.ok), 'everything verifies on both sides');
});

test('2. what is carried shows nothing: it is sealed, the offer cannot pass for an answer, and a code from another space is not a code here', async () => {
  const both = await met(), [A, G] = both; const [X, Y] = await met();
  const offer = await A.pairByHandStart(id(G));
  assert.ok(offer.code.startsWith('FBH1.') && offer.code.length > 100);
  const plain = Buffer.from(offer.code.slice(5), 'base64url').toString('latin1');
  assert.ok(fits(new Uint8Array(Buffer.from(offer.code.slice(5), 'base64url')), tagKeyOf(both.key)), 'and it is in the envelope, marked for the space key and for nobody else to see');
  for (const word of ['ice-ufrag', 'candidate', 'a=group', 'sha-256', 'v=0']) assert.ok(!plain.includes(word) && !offer.code.includes(word), `${word} is not readable in the code`);
  await assert.rejects(offer.reply(offer.code), /not the reply to this code/, 'the offer is not accepted as the reply');
  await assert.rejects(G.pairByHandAnswer('not a code at all'), /not a code made for this space/);
  await assert.rejects(G.pairByHandAnswer(offer.code.slice(0, -6) + 'AAAAAA'), /not a code made for this space/, 'a code with a byte changed does not open');
  await assert.rejects(Y.pairByHandAnswer(offer.code), /not a code made for this space/, 'another space cannot open it');
  const spaced = offer.code.replace(/(.{40})/g, '$1\n  ');   // a code that went through a message app, broken into lines
  const reply = await G.pairByHandAnswer(spaced); await offer.reply(reply.code.replace(/(.{30})/g, '$1 '));
  assert.equal(await offer.done, true, 'line breaks and spaces from carrying it do no harm'); assert.ok(X && Y);
});

test('3. a code is for one device: another device of the space is told so, and a device with no grant here is refused with the reason', async () => {
  const [A, G, H] = await met(3);
  const offer = await A.pairByHandStart(id(G));
  await assert.rejects(H.pairByHandAnswer(offer.code), /for another device/, 'H was not the one asked');
  offer.cancel(); await assert.rejects(offer.done, /cancelled/);
  await assert.rejects(A.pairByHandStart('00000000'), /does not hold a grant/, 'a device this one has never heard of');
  // NOT YET: a brand-new member cannot join with no relay at all (a joined space needs one route to open), so pairing is for devices that have synced once.
});

test('3b. short fingerprints: compared codes connect, a code changed on the way does not', async () => {
  const [A, G] = await met();
  const offer = await A.pairByHandStart(id(G));
  assert.ok(sameSas(await sasOf(offer.code), offer.sas), 'the shown code carries its fingerprint');
  assert.ok(sameSas(offer.sas.toUpperCase(), offer.sas), 'compared case-blind, as spoken');
  await assert.rejects(G.pairByHandAnswer(offer.code, { expect: 'aaaa-aaaa-aaaa-aaaa' }), /does not match the code shown/, 'a code that is not the one spoken of is refused before it is opened');
  const reply = await G.pairByHandAnswer(offer.code, { expect: offer.sas });
  const tampered = reply.code.slice(0, -5) + (reply.code.endsWith('AAAAA') ? 'BBBBB' : 'AAAAA');
  await assert.rejects(offer.reply(tampered, { expect: reply.sas }), /does not match the code shown/, 'a reply changed on the way fails the spoken check');
  await assert.rejects(offer.reply(tampered), /not the reply to this code/, 'and without the check it fails at the seal instead');
  await offer.reply(reply.code, { expect: reply.sas });
  assert.equal(await offer.done, true); assert.equal(await reply.done, true);
});

test('4. it needs direct connections turned on, says so, and does not turn them on for the person', async () => {
  const [A, G] = await met(); await A.setDirect(false);
  await assert.rejects(A.pairByHandStart(id(G)), (e) => e.code === 'DIRECT_OFF' && /turn direct connections on first/.test(e.message));
  assert.equal(A.directOn, false, 'and it stays off');
});

test('5. a pairing nobody answers ends, tells the person, and leaves the device free to try again', async () => {
  const [A, G] = await met();
  const first = await A.pairByHandStart(id(G)); first.cancel(); await assert.rejects(first.done, /cancelled/);
  const second = await A.pairByHandStart(id(G)); assert.ok(second.code.startsWith('FBH1.'), 'another code can be made at once');
  const reply = await G.pairByHandAnswer(second.code); await second.reply(reply.code);
  assert.equal(await second.done, true);
  await assert.rejects(A.pairByHandStart(id(G)), /already connected/, 'and once connected there is nothing to pair');
});

test('6. the same pairing works with a relay too, and the timed meeting is not disturbed: it connects by itself when a relay is there', async () => {
  const r = await startRelay(); relays.push(r);
  const A = await open(); add(A, 'start'); const link = await A.share({ routes: [`relay:${r.url}`] }); await A.settle();
  const G = await open({ join: link }); await A.setDirect(true); await G.setDirect(true);
  await until(() => linked(A, G) && linked(G, A), [A, G], 'the timed meeting through the relay');
  add(A, 'through the relay'); await until(() => names(G).includes('through the relay'), [A, G], 'sync');
});

// ---- what a failed attempt says (directLog) ----
test('7. a meeting that works says what it did, and a call nobody answers says so and why', async () => {
  const r = await startRelay(); relays.push(r);
  const A = await open(); add(A, 'start'); const link = await A.share({ routes: [`relay:${r.url}`] }); await A.settle(); const G = await open({ join: link });
  for (let i = 0; i < 3; i++) for (const s of [A, G]) { await s.settle(); await s.syncOnce(); }
  await A.setDirect(true);   // G has it off: it will not answer
  const text = () => A.directLog().map((e) => e.text);
  await until(() => text().some((t) => /ended: no answer/.test(t)), [A, G], 'the unanswered call is said to have ended', 8000);
  assert.ok(text().some((t) => t === `calling ${id(G)}`) && text().some((t) => /left a note for .* \(on a relay of the space\)/.test(t)), text().join(' | '));
  const before = text().length; await G.setDirect(true);
  await until(() => linked(A, G) && linked(G, A), [A, G], 'then it connects'); assert.ok(text().length > before && text().some((t) => t === `link open with ${id(G)}`), 'and the log says it opened');
  for (const e of A.directLog()) { assert.ok(!/candidate|ice-ufrag|v=0|[0-9a-f]{40}/.test(e.text), `no address, key or offer in the log: ${e.text}`); assert.ok(Number.isInteger(e.at)); }
  assert.ok(A.directLog().length <= 60, 'kept short');
});

test('8. with direct connections off there is nothing to say, and the log is never written into the space', async () => {
  const [A, G] = await met(); await A.setDirect(false); assert.deepEqual(A.directLog(), []);
  assert.ok(!JSON.stringify(A.view()).includes('left a note'), 'the log stays on this device'); assert.ok(G);
});
