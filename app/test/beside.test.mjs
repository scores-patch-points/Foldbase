// Adding a device that is beside this one, with no relay and nothing synced before: one code shown by the device already in the network, one code shown back by the new device, and the two connect.
// What would show it wrong: a reply made without seeing the first code being accepted; a code for another network or another moment being taken; a new device that cannot write back until its grant
// has travelled; a connection kept for a device that never turns up. The browser's peer connection is stood in for (rtc-standin.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { install, wire } from './rtc-standin.mjs';
import { openSpace } from '../engine.mjs';
import { peerLinks } from '../peers.mjs';
import { pack, unpack } from '../media.mjs';
import { inviteText, readInvite, INVITE, MOST, sasOf, sameSas, fitsQR, assertFitsQR } from '../keys/ins-figure/beside.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';

install();
const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const mk = () => ({ backend: B.memoryBackend(), blobBackend: B.memoryBackend() });
const FAST = { pollMs: 30, listenMs: 0, answerMs: 3000, callMs: 1500, waits: [0, 100, 300] };
const opened = [];
const open = async (extra = {}, rtc = FAST) => { const sp = await openSpace({ holdEverything: true, name: 'eodb', ...mk(), cells, autosync: false, syncMs: 3_600_000, rtc, ...extra }); opened.push(sp); return sp; };
test.afterEach(() => { for (const sp of opened.splice(0)) sp.close(); });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const id = (s) => s.devicePub.slice(0, 8);
const add = (s, name) => s.append('ws+', { id: name.replace(/ /g, '-'), name });
const names = (s) => s.view().filter((e) => e.op === 'ws+').map((e) => e.body.name);
const linked = (a, b) => a.directPeers().includes(id(b));
const until = async (what, spaces, label, ms = 10000) => {
  const t = Date.now();
  for (;;) { if (what()) return; if (Date.now() - t > ms) assert.fail(`did not happen: ${label}`); for (const s of spaces) { await s.settle(); await s.syncOnce(); } await sleep(40); }
};
/** the founder shows a code; the new device opens the link in it and shows its own back; nothing else is carried. `joining` is the new device's open, which waits for the first meeting. */
async function beside(rtc = FAST, extra = {}) {
  const A = await open({}, rtc); add(A, 'before');
  const shown = await A.besideStart();
  let said; const code = new Promise((r) => { said = r; });
  const joining = open({ join: readInvite(shown.code).link, beside: { text: shown.code, shown: said, tries: 40, ...extra } }, rtc);
  joining.catch(() => {});
  return { A, shown, code, joining };
}
/** wait for a promise while the first device goes on syncing, as its timer would */
async function while_(promise, spaces) {
  let done = false, value, fault; promise.then((v) => { done = true; value = v; }, (e) => { done = true; fault = e; });
  while (!done) { for (const s of spaces) await s.syncOnce().catch(() => {}); await sleep(40); }
  if (fault) throw fault; return value;
}

test('1. a new device is added with two codes and no relay anywhere, and then they sync both ways', async () => {
  const { A, shown, code, joining } = await beside();
  assert.ok(shown.code.startsWith(INVITE) && shown.code.length <= MOST, 'the code fits a QR code');
  assert.ok(A.directOn, 'showing the code turned direct connections on, here');
  await shown.reply(await code);
  const N = await while_(joining, [A]);
  assert.equal(await shown.done, id(N));
  await until(() => linked(A, N) && linked(N, A), [A, N], 'both ends see the link');
  assert.ok(names(N).includes('before'), 'what was already there reached the new device when it opened');
  add(N, 'from the new one'); await until(() => names(A).includes('from the new one'), [N, A], 'what it writes reaches the first');
  add(A, 'from the first, later'); await until(() => names(N).includes('from the first, later'), [A, N], 'and back');
  assert.ok(A.view().every((e) => e.ok) && N.view().every((e) => e.ok), 'everything verifies on both sides');
  assert.ok(!A.routeList().some((r) => r.uri.startsWith('relay:')) && !N.routeList().some((r) => r.uri.startsWith('relay:')), 'there is no relay in this network');
  await until(() => A.networkSummary().members.some((m) => m.id === id(N)), [A, N], 'the first device learns the new one as a member, from what it wrote');
  assert.ok(A.directOn && N.directOn);
});

test('2. a reply made without the first code on this screen is refused, even by a device that holds the network’s key', async () => {
  const A = await open({}); const shown = await A.besideStart(); const seen = readInvite(shown.code);
  // someone who has the link (which holds the key) but not the one-time secret: the same code with another secret
  const forged = inviteText({ link: seen.link, secret: 'ab'.repeat(16), offer: seen.offer });
  let said; const code = new Promise((r) => { said = r; });
  const joining = open({ join: seen.link, beside: { text: forged, shown: said, waitMs: 1500, tries: 2 } }); joining.catch(() => {});
  await assert.rejects(shown.reply(await code), /not made from the code on this screen/);
  await sleep(150); assert.deepEqual(A.directPeers(), [], 'nothing connected');
  await assert.rejects(joining);
});

test('3. a reply is for one code only: one made for an earlier code is refused, and so is one for another network, and one cannot be used twice', async () => {
  const { A, shown, code, joining } = await beside();
  const second = await A.besideStart();
  const mine = await code;
  await assert.rejects(second.reply(mine), /not the reply to this code/);
  const other = await open({}); const o2 = await other.besideStart(); let said; const wrong = new Promise((r) => { said = r; });
  const stranger = open({ join: readInvite(o2.code).link, beside: { text: o2.code, shown: said, waitMs: 800, tries: 2 } }); stranger.catch(() => {});
  await assert.rejects(shown.reply(await wrong), /another network/);
  await assert.rejects(shown.reply('FBH1.not-a-code'), /another network/); await assert.rejects(shown.reply(''), /another network/);
  await shown.reply(mine); const N = await while_(joining, [A]); assert.equal(await shown.done, id(N), 'the right one still works');
  await assert.rejects(shown.reply(mine), /already been answered/, 'and only once');
});

test('4. a reply that was changed on the way is refused', async () => {
  const { A, shown, code, joining } = await beside();
  const text = await code, bent = text.slice(0, -3) + (text.endsWith('AAA') ? 'BBB' : 'AAA');
  await assert.rejects(shown.reply(bent), /another network/);
  await shown.reply(text); const N = await while_(joining, [A]); assert.equal(await shown.done, id(N));
});

test('5. a code with something wrong in it says what', async () => {
  const A = await open({}); const shown = await A.besideStart(); const seen = readInvite(shown.code);
  assert.equal(readInvite('hello'), null); assert.equal(readInvite(INVITE + '!!!'), null); assert.equal(readInvite(''), null); assert.equal(readInvite(null), null);
  assert.deepEqual(Object.keys(seen).sort(), ['link', 'offer', 'secret']); assert.equal(seen.secret.length, 32);
  assert.equal(readInvite(`  ${shown.code.slice(0, 20)}\n${shown.code.slice(20)}  `).link, seen.link, 'a code pasted with line breaks in it still reads');
  assert.throws(() => inviteText({ link: 'not a link', secret: 'ab'.repeat(16), offer: new Uint8Array(1) }), /link/);
  assert.throws(() => inviteText({ link: seen.link, secret: 'zz', offer: new Uint8Array(1) }), /secret/);
  const long = inviteText({ link: seen.link, secret: 'ab'.repeat(16), offer: new Uint8Array(MOST) });
  assert.ok(long.length > MOST && readInvite(long).link === seen.link, 'a code too long to draw is still made: a short code or the moving one carries it');
  await assert.rejects(open({ join: seen.link, beside: { text: 'nonsense' } }), /not for the network in this link/);
  const another = await open({}); const o2 = await another.besideStart();
  await assert.rejects(open({ join: seen.link, beside: { text: o2.code } }), /not for the network in this link/, 'a code for one network with the link of another');
});

test('6. what travelled between the two devices shows no network key and no plain data', async () => {
  const { A, shown, code, joining } = await beside(); wire.length = 0;
  await shown.reply(await code); const N = await while_(joining, [A]); await shown.done;
  add(A, 'a secret note about lunch'); await until(() => names(N).includes('a secret note about lunch'), [A, N], 'travels');
  const link = readInvite(shown.code).link, key = link.slice(link.lastIndexOf(':') + 1), seen = wire.join('');
  assert.ok(!seen.includes('lunch'), 'nothing over the connection is plain'); assert.ok(!seen.includes(key.slice(0, 16)), 'the link is not sent over it');
});

test('6b. short fingerprints: one code, one short code; another session differs; typing is forgiving, swapping is not', async () => {
  const A = await open({}); const s1 = await A.besideStart(); s1.done.catch(() => {});
  const f1 = await sasOf(s1.code);
  assert.match(f1, /^[a-z2-7]{4}-[a-z2-7]{4}-[a-z2-7]{4}-[a-z2-7]{4}$/);
  assert.equal(await sasOf(s1.code), f1, 'the same text, the same fingerprint');
  assert.ok(sameSas(f1.toUpperCase().replace(/-/g, '  '), f1), 'case- and gap-blind');
  s1.cancel(); const s2 = await A.besideStart(); s2.done.catch(() => {});
  assert.notEqual(await sasOf(s2.code), f1, 'another session seals differently, so its fingerprint differs');
  assert.ok(!sameSas(f1, await sasOf(s2.code)) && !sameSas('', f1) && !sameSas('zzz', f1));
  assert.equal(s2.sas, await sasOf(s2.code), 'the shown code carries its fingerprint');
  s2.cancel();
});

test('6c. the first device checks the reply against the new device\u2019s spoken fingerprint', async () => {
  const { A, shown, code, joining } = await beside(); joining.catch(() => {});
  const replyText = await code;
  await assert.rejects(shown.reply(replyText, { expect: 'aaaa-aaaa-aaaa-aaaa' }), /does not match the code shown/, 'a reply that is not the one spoken of is refused before it is opened');
  await shown.reply(replyText, { expect: await sasOf(replyText) });
  const N = await while_(joining, [A]);
  assert.equal(await shown.done, id(N));
});

test('6d. a code that would not fit one QR code says so in plain words', () => {
  assert.ok(fitsQR('FBQ1.short'));
  assert.ok(!fitsQR('x'.repeat(MOST + 1)));
  assert.equal(assertFitsQR('short'), 'short');
  assert.throws(() => assertFitsQR('x'.repeat(MOST + 1), 'the reply'), /too long to show as one code/);
});

// ---- the connection kept for a device whose grant is not here yet ----
const pubA = 'a'.repeat(64), pubB = 'b'.repeat(64), idOf = (p) => p.slice(0, 8);
const selfOf = (pub) => ({ pub, tab: 'tab1', sign: (t) => `${pub.slice(0, 4)}.${t.length}` });
const verify = (pub, t, sig) => sig === `${pub.slice(0, 4)}.${t.length}`;
const hub = (pub, members, limits = {}) => peerLinks({ self: selfOf(pub), members, verify, holds: async () => [], ice: () => [], pollMs: 10, limits });

test('7. a device met beside this one is not let go while its grant is on its way, is once it is here, and is when none ever comes', async () => {
  let granted = [];
  const first = hub(pubA, () => granted, { pendingMs: 250 }), newer = hub(pubB, () => []);
  const secret = '12'.repeat(16), inv = first.inviteBeside(secret), j = await newer.joinBeside(await inv.offer, secret);
  await inv.reply(await j.answer); await inv.done; await j.done;
  assert.equal(first.links().length, 1); first.tick(false); assert.equal(first.links().length, 1, 'a pass that finds no grant for it does not close it');
  granted = [{ id: idOf(pubB), pub: pubB }]; first.tick(false); await sleep(300); first.tick(false); assert.equal(first.links().length, 1, 'once its grant is here it is an ordinary device: kept past the wait');
  granted = []; first.tick(false); assert.equal(first.links().length, 0, 'and if the grant is taken away it is let go, as any device is');
  // one that is never granted
  const f2 = hub(pubA, () => [], { pendingMs: 120 }), n2 = hub(pubB, () => []), s2 = '34'.repeat(16), i2 = f2.inviteBeside(s2), j2 = await n2.joinBeside(await i2.offer, s2);
  await i2.reply(await j2.answer); await i2.done; await sleep(200); f2.tick(false); assert.equal(f2.links().length, 0, 'a device that never gets a grant is let go after the wait');
  for (const h of [first, newer, f2, n2]) h.close();
});

test('8. a reply with the right secret but not signed by the device it names is refused', async () => {
  const first = hub(pubA, () => []), newer = hub(pubB, () => []), secret = '56'.repeat(16);
  const inv = first.inviteBeside(secret), j = await newer.joinBeside(await inv.offer, secret);
  const a = await unpack(await j.answer);
  const mac = async (m) => { const k = await crypto.subtle.importKey('raw', Uint8Array.from(secret.match(/../g), (x) => parseInt(x, 16)), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']); return [...new Uint8Array(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(`eodb-beside/1|answer|${m.from}|${m.to}|${m.nonce}|${m.tab}||${m.sdp}`)))].slice(0, 16).map((x) => x.toString(16).padStart(2, '0')).join(''); };
  const bad = { ...a, sig: 'cccc.1' }; bad.mac = await mac({ ...a, mac: '' });   // the secret is right; the signature is not B's
  await assert.rejects(inv.reply(await pack(bad)), /not signed by the device it names/);
  const swapped = { ...a, sdp: a.sdp + '\na=candidate:1 1 udp 1 6.6.6.6 9 typ host' };   // the offered addresses changed: the secret no longer covers them
  await assert.rejects(inv.reply(await pack(swapped)), /not made from the code on this screen/);
  await inv.reply(await pack(a)); assert.equal(await inv.done, idOf(pubB));
  for (const h of [first, newer]) h.close();
});

/* THE STRAIGHT WAY IS BLOCKED: a VPN, two networks. The code is taken and the two agree, and then no connection ever opens. */
test('9. when the two cannot connect straight, the new device comes in through the network’s relay, and the first device says it is in', async () => {
  const { startRelay } = await import('../relay.mjs');
  const { failOpen } = await import('./rtc-standin.mjs');
  const relay = await startRelay({}), uri = `relay:${relay.url || `http://127.0.0.1:${(relay.server || relay).address().port}`}`;
  failOpen(100000);
  try {
    const A = await open({}); add(A, 'before');
    const shown = await A.besideStart({ routes: [uri] });
    assert.ok(A.routeList().some((r) => r.uri === uri), 'a network that had nowhere else to meet is given one');
    let said; const code = new Promise((r) => { said = r; });
    const joining = open({ join: readInvite(shown.code).link, beside: { text: shown.code, shown: said, headStartMs: 300, waitMs: 25000, tries: 40 } });
    joining.catch(() => {});
    await shown.reply(await code);
    const N = await while_(joining, [A]);
    assert.ok(!linked(A, N) && !linked(N, A), 'control: they never connected straight');
    assert.ok(names(N).includes('before'), 'what was already there reached the new device');
    assert.equal(await Promise.race([shown.done, sleep(15000).then(() => 'still waiting')]), id(N));
    shown.cancel();
  } finally { failOpen(0); await (relay.close ? relay.close() : relay.server.close()); }
});

test('10. a network that already has a place of its own is not given another, and a code that is taken away stops waiting', async () => {
  const { startRelay } = await import('../relay.mjs');
  const one = await startRelay({}), at = (r) => `relay:${r.url || `http://127.0.0.1:${(r.server || r).address().port}`}`;
  try {
    const A = await open({}); await A.share({ routes: [at(one)] });
    const shown = await A.besideStart({ routes: ['relay:https://elsewhere.invalid'] });
    assert.ok(!A.routeList().some((r) => r.uri.includes('elsewhere.invalid')));
    shown.cancel();
    await assert.rejects(Promise.race([shown.done, sleep(8000).then(() => 'still waiting')]));
  } finally { await (one.close ? one.close() : one.server.close()); }
});

/* A NEW SPACE'S OWN RULES say a link for other people reads only. A device added beside this one is not that: it was a mirror, "View only", and nothing written on it went anywhere. */
test('a device added beside this one can write, even where a link for other people reads only', async () => {
  const RS = await import('../rules-space.mjs');
  const A = await open({}); add(A, 'before'); await RS.setRule(A, 'add', 'founder'); await RS.setRule(A, 'newDevice', 'write');
  const shown = await A.besideStart();
  let said; const code = new Promise((r) => { said = r; });
  const joining = open({ join: readInvite(shown.code).link, beside: { text: shown.code, shown: said, tries: 40 } }); joining.catch(() => {});
  await shown.reply(await code);
  const N = await while_(joining, [A]);
  await until(() => linked(A, N) && linked(N, A), [A, N], 'both ends see the link');
  assert.equal(N.mirror, false, 'not a mirror');
  await until(() => N.report().share.pin?.state !== 'waiting' && N.report().share.pin?.state !== 'unverified', [N, A], 'the invitation is confirmed');
  add(N, 'from the new one'); await until(() => names(A).includes('from the new one'), [N, A], 'what it writes reaches the first');
});
