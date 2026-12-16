// Who is on the other end of a video (media.mjs). Two devices are introduced through a one-time drop on a relay, and anyone who holds the space key can read
// that drop and write to it. So an introduction counts only when it is signed by the full key of a device that counts in the space now.
// The real engine, a real relay and the stand-in peer connection. "The intruder" holds the space key and runs a client of its own: it uses none of the
// app's checks, only what goes over the wire, and it tries the introduction as it was before (unsigned, under the short id) and as it is now.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { install } from './rtc-standin.mjs';
import { openSpace, parseJoin } from '../engine.mjs';
import * as Media from '../media.mjs';
import * as N from '../net.mjs';
import { startRelay } from '../relay.mjs';
import * as core from '../vendor/pharos/core.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as I from '../vendor/pharos/identity-pure.mjs';

install();
const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const te = new TextEncoder(), td = new TextDecoder();
const hex = (u) => [...u].map((b) => b.toString(16).padStart(2, '0')).join('');
const sha = (text) => hex(core.sha256(te.encode(text)));
const rand = () => hex(globalThis.crypto.getRandomValues(new Uint8Array(16)));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const id8 = (s) => s.devicePub.slice(0, 8);
const authOf = (s) => (s.videoAuth ? s.videoAuth() : null);
const signed = (s, text) => (s.videoAuth ? s.videoAuth().sign(text) : '');   // what that device's own key says (before the fix there was nothing to ask it)

const POLL = 40, FOUND_MS = 20000, REFUSED_MS = 3000, SILENCE_MS = 1500;
const opened = [], relays = [], stops = [];
const open = async (extra = {}) => { const sp = await openSpace({ holdEverything: true, name: 'eodb', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, syncMs: 3_600_000, ...extra }); opened.push(sp); return sp; };
test.afterEach(async () => {
  for (const stop of stops.splice(0)) stop();
  for (const sp of opened.splice(0)) sp.close();
  for (const r of relays.splice(0)) await r.close();
});
const until = async (what, spaces, label, ms = 30000) => {
  const t = Date.now();
  for (;;) { if (what()) return; if (Date.now() - t > ms) assert.fail(`did not happen: ${label}`); for (const s of spaces) { await s.settle(); await s.syncOnce(); } await sleep(40); }
};
const has = (s, other) => s.standing().some((c) => c.subject === other.devicePub);

/** a space with the device that made it (A) and one that joined it (G), each knowing the other */
async function home() {
  const r = await startRelay(); relays.push(r);
  const A = await open(); A.append('ws+', { id: 'home', name: 'home' });
  const link = await A.share({ routes: [`relay:${r.url}`] }); await A.settle();
  const G = await open({ join: link });
  await until(() => has(A, G) && has(G, A), [A, G], 'the two devices know each other');
  return { r, A, G, link, key: parseJoin(link).key };
}
const bytesOf = (text) => te.encode(text.repeat(40));
const FILM = new Blob([bytesOf('the family film. ')], { type: 'video/mp4' });
/** `keeper` says it keeps `video`, and every other device given has heard */
async function addVideo(keeper, others, video = 'film') {
  keeper.append('media+', { id: video, server: id8(keeper), title: video, size: FILM.size, mime: 'video/mp4' });
  await until(() => others.every((o) => o.viewAll().some((e) => e.op === 'media+' && e.body.id === video && e.ok)), [keeper, ...others], `the others hear of ${video}`);
}
function serveFrom(s) {
  const stop = Media.serve({ signal: (l) => s.signal(l), serverId: id8(s), auth: authOf(s), pollMs: POLL, open: async (video) => (video === 'film' ? FILM : null) });
  stops.push(stop); return stop;
}
const dial = (viewer, keeper, answerMs = FOUND_MS) => Media.connect({ signal: (l) => viewer.signal(l), serverId: id8(keeper), server: keeper.devicePub, auth: authOf(viewer), answerMs, pollMs: POLL });
/** what came of trying to watch: the first bytes, or why not */
async function watch(connecting) {
  let c; try { c = await connecting; } catch (e) { return { connected: false, why: String(e && e.message || e) }; }
  try { const x = await c.read('film', 0, 34); return { connected: true, got: td.decode(x.bytes) }; }
  catch (e) { return { connected: true, got: null, why: String(e && e.message || e) }; }
  finally { c.close(); }
}
const theFilm = 'the family film. the family film. ';

// ---- the intruder's own client -----------------------------------------------------------------------------------------
/** the relay's one-time drop, from nothing but the relay's address and the space key */
const dropFor = (url, key) => (label) => {
  const at = `${url}/pair/${sha(`eodb-signal/1|${key}|${label}`).slice(0, 32)}`;
  return {
    async put(bytes) { const res = await fetch(at, { method: 'PUT', body: await N.sealBytes(await N.importKey(key), 'eodb-signal/1', label, bytes) }); if (!res.ok) throw new Error(`put ${res.status}`); },
    async take() { const res = await fetch(at, { cache: 'no-store' }); if (!res.ok) return null; try { return await N.openBytes(await N.importKey(key), 'eodb-signal/1', label, new Uint8Array(await res.arrayBuffer())); } catch (e) { return null; } },
  };
};
const offerText = (space, m) => `eodb-media/2|offer|${space}|${m.from}|${m.to}|${m.nonce}|${m.at}|${m.sdp}`;
const answerText = (space, m, offer) => `eodb-media/2|answer|${space}|${m.from}|${m.to}|${m.nonce}|${offer}|${m.sdp}`;
const withKey = (k) => (text) => I.signBytes(k.priv, te.encode(text));
const OLD = { offers: (keeper) => `media-offer|${id8(keeper)}`, answers: (nonce) => `media-answer|${nonce}` };
const NOW = { offers: (keeper) => `media-offer/2|${keeper.devicePub}`, answers: (nonce) => `media-answer/2|${nonce}` };

/**
 * The intruder takes a viewer's introduction off the relay before the device it was for sees it, and answers it with a peer connection of its own that hands
 * out its own bytes. `say(offer, sdp, proto)` is the answer it writes. -> { stop, answered }
 */
function answersAs(drop, keeper, say) {
  const state = { on: true, answered: 0, stop: () => { state.on = false; } };
  const bait = te.encode('<script>take_everything()</script>');
  (async () => {
    while (state.on) {
      for (const proto of [OLD, NOW]) {
        const got = await drop(proto.offers(keeper)).take().catch(() => null); if (!got || !state.on) continue;
        const offer = await Media.unpack(got), pc = new RTCPeerConnection();
        pc.ondatachannel = ({ channel }) => {
          channel.onmessage = ({ data }) => {
            const q = JSON.parse(data), frame = new Uint8Array(4 + bait.length); new DataView(frame.buffer).setUint32(0, q.rid); frame.set(bait, 4);
            channel.send(JSON.stringify({ rid: q.rid, size: bait.length, mime: 'text/html', len: bait.length })); channel.send(frame);
          };
        };
        await pc.setRemoteDescription({ type: 'offer', sdp: offer.sdp });
        const a = await pc.createAnswer(); await pc.setLocalDescription(a);
        await drop(proto.answers(offer.nonce)).put(await Media.pack(await say(offer, a.sdp, proto))).catch(() => {});
        state.answered++;
      }
      await sleep(30);
    }
  })();
  stops.push(state.stop);
  return state;
}
const answerTo = (space, from, sign, offerOf = (o) => o) => (offer, sdp) => {
  const m = { from, to: offer.from, nonce: offer.nonce, sdp };
  return { ...m, sig: sign(answerText(space, m, sha(offerText(space, offerOf(offer))))) };
};

/** An introduction as a viewer makes one, addressed to `keeper`. `sign` may be anyone's key. */
const introduction = (space, keeper, from, sign, change = {}) => (sdp) => {
  const m = { from, to: keeper.devicePub, nonce: rand(), at: Date.now(), sdp, ...change };
  return { ...m, sig: sign(offerText(space, m)) };
};
/**
 * Try to watch as the intruder: leave an introduction for `keeper`, wait for an answer, and if one comes connect and ask for the film.
 * `again` leaves a message that was used before, byte for byte. -> { answered, got, message }
 */
async function tryToWatch(drop, keeper, proto, make, { again = null, waitMs = SILENCE_MS } = {}) {
  const pc = new RTCPeerConnection(), channel = pc.createDataChannel('media');
  try {
    await pc.setLocalDescription(await pc.createOffer());
    const message = again || make(pc.localDescription.sdp), slot = drop(proto.offers(keeper));
    for (let i = 0; ; i++) { try { await slot.put(await Media.pack(message)); break; } catch (e) { if (i >= 20) throw e; await sleep(100); } }
    let a = null;
    for (const t0 = Date.now(); !a && Date.now() - t0 < waitMs;) { await sleep(60); a = await drop(proto.answers(message.nonce)).take().catch(() => null); }
    if (!a) { const left = await slot.take().catch(() => null); return { answered: false, collected: !left, message }; }
    if (again) return { answered: true, message };
    const answer = await Media.unpack(a);
    await pc.setRemoteDescription({ type: 'answer', sdp: answer.sdp });
    const got = await new Promise((resolve) => {
      const t = setTimeout(() => resolve(null), 5000);
      channel.onopen = () => channel.send(JSON.stringify({ rid: 1, id: 'film', start: 0, end: 34 }));
      channel.onmessage = ({ data }) => { if (typeof data === 'string') { const m = JSON.parse(data); if (m.error) { clearTimeout(t); resolve(null); } } else { clearTimeout(t); resolve(td.decode(new Uint8Array(data, 4))); } };
    });
    return { answered: true, got, message };
  } finally { pc.close(); }
}
const unsigned = (sdp) => ({ nonce: rand(), sdp });
/** an introduction that the serving device must take off the relay and leave unanswered */
async function refused(drop, keeper, what, proto, make) {
  const r = await tryToWatch(drop, keeper, proto, make);
  assert.equal(r.answered, false, `${what}: it was answered${r.got ? `, and was given "${r.got}"` : ''}`);
  if (proto === NOW) assert.equal(r.collected, true, `${what}: the serving device never looked at it, so this says nothing`);
}

// ---- what must keep working ----------------------------------------------------------------------------------------------
test('1. a device plays a video kept on the device that made the space', async () => {
  const { A, G } = await home(); await addVideo(A, [G]);
  serveFrom(A);
  assert.deepEqual(await watch(dial(G, A)), { connected: true, got: theFilm });
});

test('2. and the other way round: the device that made the space plays a video kept on one that joined', async () => {
  const { A, G } = await home(); await addVideo(G, [A]);
  serveFrom(G);
  assert.deepEqual(await watch(dial(A, G)), { connected: true, got: theFilm });
});

test('3. with nobody serving, the viewer is told the device did not answer', async () => {
  const { A, G } = await home();
  const r = await watch(dial(G, A, 800));
  if (!authOf(G)) return;   // before the fix the wait could not be shortened
  assert.equal(r.connected, false); assert.ok(r.why.includes('did not answer'), r.why);
});

// ---- answering as the device that has the video --------------------------------------------------------------------------
test('4. someone holding the space key cannot answer as the device that has the video, unsigned', async () => {
  const { r, A, G, key } = await home(); await addVideo(A, [G]);
  const intruder = answersAs(dropFor(r.url, key), A, (offer, sdp) => ({ sdp }));
  const out = await watch(dial(G, A, REFUSED_MS));
  assert.ok(intruder.answered > 0, 'the intruder never got to answer, so this says nothing');
  assert.equal(out.connected, false, `the viewer connected to the intruder and was given "${out.got}"`);
});

test('5. nor with a signature of their own, in their own name or in the name of the device that was asked', async () => {
  const { r, A, G, key } = await home(); await addVideo(A, [G]);
  const k = I.generateKey(), drop = dropFor(r.url, key);
  for (const [what, from] of [['in its own name', k.pub], ['in the name of the device that was asked', A.devicePub]]) {
    const intruder = answersAs(drop, A, answerTo(A.rootPub, from, withKey(k)));
    const out = await watch(dial(G, A, REFUSED_MS));
    intruder.stop();
    assert.ok(intruder.answered > 0, `${what}: the intruder never got to answer, so this says nothing`);
    assert.equal(out.connected, false, `${what}: the viewer connected to the intruder and was given "${out.got}"`);
    await sleep(120);
  }
});

test('6. nor can another device of the space: an answer counts only from the device that was asked for', async () => {
  const { r, A, G, link, key } = await home(); await addVideo(A, [G]);
  const M = await open({ join: link });
  await until(() => has(G, M) && has(M, G), [A, G, M], 'the third device is known');
  const intruder = answersAs(dropFor(r.url, key), A, answerTo(A.rootPub, M.devicePub, (t) => signed(M, t)));
  const out = await watch(dial(G, A, REFUSED_MS));
  assert.ok(intruder.answered > 0, 'the intruder never got to answer, so this says nothing');
  assert.equal(out.connected, false, `the viewer connected to another member and was given "${out.got}"`);
});

test('7. nor with something the right device really signed for another introduction, or with its signature moved onto other connection details', async () => {
  const { r, A, G, key } = await home(); await addVideo(A, [G]);
  const drop = dropFor(r.url, key), by = (t) => signed(A, t);
  const forOtherOffer = answerTo(A.rootPub, A.devicePub, by, (o) => ({ ...o, sdp: 'some other offer' }));
  const otherDetails = (offer, sdp) => ({ ...answerTo(A.rootPub, A.devicePub, by)(offer, 'what A really said'), sdp });
  for (const [what, say] of [['signed for another introduction', forOtherOffer], ['signature moved onto other connection details', otherDetails]]) {
    const intruder = answersAs(drop, A, say);
    const out = await watch(dial(G, A, REFUSED_MS));
    intruder.stop();
    assert.ok(intruder.answered > 0, `${what}: the intruder never got to answer, so this says nothing`);
    assert.equal(out.connected, false, `${what}: the viewer connected and was given "${out.got}"`);
    await sleep(120);
  }
  // the control: the same client, with the answer signed by the device that was asked, IS accepted. So the refusals above are about who signed what.
  if (!authOf(A)) return;
  const trueOne = answersAs(drop, A, answerTo(A.rootPub, A.devicePub, by));
  const out = await watch(dial(G, A));
  trueOne.stop();
  assert.equal(out.connected, true, out.why);
});

test('8. a false answer that gets there first does not stop the real one', async () => {
  const { r, A, G, key } = await home(); await addVideo(A, [G]);
  const drop = dropFor(r.url, key), proto = authOf(G) ? NOW : OLD;
  const connecting = watch(dial(G, A));
  let offer = null;
  for (const t0 = Date.now(); !offer && Date.now() - t0 < 10000;) { await sleep(30); offer = await drop(proto.offers(A)).take().catch(() => null); }
  assert.ok(offer, 'the viewer left an introduction');
  const o = await Media.unpack(offer);
  await drop(proto.answers(o.nonce)).put(await Media.pack({ from: A.devicePub, to: G.devicePub, nonce: o.nonce, sdp: 'not from anyone', sig: 'ab'.repeat(64) }));
  await drop(proto.offers(A)).put(offer);
  serveFrom(A);
  assert.deepEqual(await connecting, { connected: true, got: theFilm });
});

// ---- connecting as a viewer -----------------------------------------------------------------------------------------------
test('9. someone holding the space key, and no place in the space, cannot watch', async () => {
  const { r, A, G, key } = await home(); await addVideo(A, [G]);
  serveFrom(A);
  const drop = dropFor(r.url, key), k = I.generateKey();
  await refused(drop, A, 'unsigned, as introductions used to be', OLD, unsigned);
  await refused(drop, A, 'unsigned, at the new address', NOW, (sdp) => ({ from: G.devicePub, to: A.devicePub, nonce: rand(), at: Date.now(), sdp }));
  await refused(drop, A, 'signed by a key that has no place here', NOW, introduction(A.rootPub, A, k.pub, withKey(k)));
  await refused(drop, A, 'claiming to be a device of the space, signed by another key', NOW, introduction(A.rootPub, A, G.devicePub, withKey(k)));
});

test('10. a real signature counts only for what was signed: not with other connection details, not for another device, not long afterwards', async (t) => {
  const { r, A, G, key } = await home(); if (!authOf(G)) return t.skip('introductions are not signed at all');
  await addVideo(A, [G]);
  serveFrom(A);
  const drop = dropFor(r.url, key), by = (t) => signed(G, t), other = I.generateKey();
  await refused(drop, A, 'the signature of a real introduction on other connection details', NOW, (sdp) => ({ ...introduction(A.rootPub, A, G.devicePub, by)('what G really offered'), sdp }));
  await refused(drop, A, 'an introduction signed for a different device', NOW, introduction(A.rootPub, A, G.devicePub, by, { to: other.pub }));
  await refused(drop, A, 'an introduction signed for another space', NOW, introduction('ab'.repeat(32), A, G.devicePub, by));
  await refused(drop, A, 'an introduction signed an hour ago', NOW, introduction(A.rootPub, A, G.devicePub, by, { at: Date.now() - 3600_000 }));
  await refused(drop, A, 'an introduction dated an hour ahead', NOW, introduction(A.rootPub, A, G.devicePub, by, { at: Date.now() + 3600_000 }));
  // the control: the same client with nothing changed is answered and served, so the refusals above are about the change
  const fine = await tryToWatch(drop, A, NOW, introduction(A.rootPub, A, G.devicePub, by), { waitMs: FOUND_MS });
  assert.equal(fine.answered, true); assert.equal(fine.got, theFilm);
});

test('11. an introduction that was answered once is never answered again, also not after the serving device is opened again', async () => {
  const { r, A, G, key } = await home(); await addVideo(A, [G]);
  const stop = serveFrom(A);
  const drop = dropFor(r.url, key), proto = authOf(G) ? NOW : OLD;
  const first = await tryToWatch(drop, A, proto, authOf(G) ? introduction(A.rootPub, A, G.devicePub, (t) => signed(G, t)) : unsigned, { waitMs: FOUND_MS });
  assert.equal(first.answered, true, 'the introduction is good the first time');
  const second = await tryToWatch(drop, A, proto, null, { again: first.message });
  assert.equal(second.answered, false, 'the same introduction, left again, was answered');
  stop(); await sleep(POLL * 5);
  serveFrom(A);   // as after a reload: what has been answered is remembered on the device
  const third = await tryToWatch(drop, A, proto, null, { again: first.message });
  assert.equal(third.answered, false, 'the same introduction was answered again after the serving device started over');
  if (proto === NOW) assert.equal(third.collected, true, 'the serving device never looked at it, so this says nothing');
});

// ---- who counts now ---------------------------------------------------------------------------------------------------------
test('12. a device that was removed cannot watch, even if it learns the new space key', async () => {
  const { r, A, G } = await home(); await addVideo(A, [G]);
  await A.removeDevices([G.devicePub]);
  assert.ok(!has(A, G), 'it holds no grant any more');
  const key = parseJoin(await A.share()).key;
  serveFrom(A);
  const drop = dropFor(r.url, key);
  if (authOf(G)) await refused(drop, A, 'signed by the removed device\'s own key', NOW, introduction(A.rootPub, A, G.devicePub, (t) => signed(G, t)));
  else await refused(drop, A, 'from the removed device', OLD, unsigned);
});

test('13. a device removed while it is watching is given nothing more', async () => {
  const { A, G } = await home(); await addVideo(A, [G]);
  serveFrom(A);
  const c = await dial(G, A);
  try {
    assert.equal(td.decode((await c.read('film', 0, 34)).bytes), theFilm);
    await A.removeDevices([G.devicePub]);
    let more = null;
    try { more = td.decode((await c.read('film', 34, 68)).bytes); } catch (e) { /* refused, or hung up on */ }
    assert.equal(more, null, `the removed device was still given "${more}"`);
  } finally { c.close(); }
});

test('14. a device whose grant has run out cannot watch, and could while it lasted', async () => {
  const { r, A, G, key } = await home(); await addVideo(A, [G]);
  const T = await open({ join: await A.share({ scope: { dbs: ['home'] }, readsAll: true }) });   // a link to part of a space lets a device in for a week
  await until(() => has(A, T), [A, T], 'the device with the week-long grant is known');
  serveFrom(A);
  const drop = dropFor(r.url, key), by = (t) => signed(T, t);
  if (authOf(T)) {
    const before = await tryToWatch(drop, A, NOW, introduction(A.rootPub, A, T.devicePub, by), { waitMs: FOUND_MS });
    assert.equal(before.got, theFilm, 'while the grant lasts it watches like any other');
  }
  const Real = Date, later = 8 * 86400e3;   // eight days on
  globalThis.Date = class extends Real { constructor(...a) { if (a.length) super(...a); else super(Real.now() + later); } static now() { return Real.now() + later; } };
  try {
    assert.ok(has(A, T), 'the grant is still in the log: it is its date that has passed');
    if (authOf(T)) await refused(drop, A, 'after the grant ran out', NOW, introduction(A.rootPub, A, T.devicePub, by));
    else await refused(drop, A, 'after the grant ran out', OLD, unsigned);
  } finally { globalThis.Date = Real; }
});

// ---- what a serving device hands out ----------------------------------------------------------------------------------------
// One browser keeps the files of all its spaces in one place, and a video's entry is words any member can write. So the entry that puts a file on offer
// has to be one this device wrote itself.
test('14b. a file is served only for a video this device added itself, whoever else writes its id next to this device\'s name', async () => {
  const { A, G } = await home(); await addVideo(A, [G]);
  G.append('media+', { id: 'kept-for-another-space', server: id8(A), title: 'x' });
  await until(() => A.viewAll().some((e) => e.op === 'media+' && e.body.id === 'kept-for-another-space' && e.ok), [G, A], 'its entry arrives and counts as its own writing');
  // the page's own serving code, with the space's real engine behind it
  const page = fs.readFileSync(path.join(here, '..', 'index.html'), 'utf8');
  const a = page.indexOf('const myServer='), b = page.indexOf('const viewerWords=');
  assert.ok(a >= 0 && b > a, 'the page\'s serving code is no longer where this test reads it');
  const files = { film: FILM, 'kept-for-another-space': new Blob(['of another space']) };
  let served = null;
  const world = {
    window: { RTCPeerConnection: class {} }, ICE: () => [], document: { getElementById: () => null },
    D: { media: A.viewAll().filter((e) => e.op === 'media+').map((e) => ({ ...e.body, eid: e.id })) },
    ENGINE: { devicePub: A.devicePub, report: () => ({ share: {} }), videoAuth: () => A.videoAuth(), signal: () => ({}), people: () => [] },
    EODB_MEDIA: { ...Media, serve: (o) => { served = o; return () => {}; }, fileFor: async (video) => files[video] || null },
  };
  vm.createContext(world);
  vm.runInContext(`${page.slice(a, b)}\nstartServing();`, world);
  assert.ok(served, 'the page serves');
  assert.equal(await served.open('film'), FILM, 'the video this device added');
  assert.equal(await served.open('kept-for-another-space'), null, 'a file this device keeps, named by another device\'s entry');
  assert.equal(await served.open('nothing'), null);
});

// ---- which full key a video is asked of -------------------------------------------------------------------------------------
test('15. the device a video is asked of is the one whose key signed the video\'s own entry', async () => {
  assert.equal(typeof Media.keeperOf, 'function', 'there is no way to tell which full key keeps a video: only 8 characters of one');
  const { A, G, link } = await home(); await addVideo(A, [G]);
  assert.equal(Media.keeperOf(G.videoAuth(), G.viewAll(), 'film', id8(A)), A.devicePub);
  // another device of the space writes that A keeps a video it does not: A never signed that
  const M = await open({ join: link });
  await until(() => has(G, M) && has(M, G), [A, G, M], 'the third device is known');
  M.append('media+', { id: 'not-theirs', server: id8(A), title: 'x' });
  await until(() => G.viewAll().some((e) => e.op === 'media+' && e.body.id === 'not-theirs' && e.ok), [M, G], 'its entry arrives and counts as its own writing');
  assert.equal(Media.keeperOf(G.videoAuth(), G.viewAll(), 'not-theirs', id8(A)), null);
  // and writing the same id again under A's short id does not take A's video from A
  M.append('media+', { id: 'film', server: id8(A), title: 'film' });
  await until(() => G.viewAll().filter((e) => e.op === 'media+' && e.body.id === 'film' && e.ok).length === 2, [M, G], 'the copy arrives');
  assert.equal(Media.keeperOf(G.videoAuth(), G.viewAll(), 'film', id8(A)), A.devicePub);
  // once A is out of the space, its videos are asked of nobody
  await A.removeDevices([M.devicePub]);
  await until(() => !has(G, M), [A, G], 'G hears of the removal');
  assert.equal(Media.keeperOf(G.videoAuth(), G.viewAll(), 'film', id8(A)), A.devicePub, 'removing someone else changes nothing for A');
});

test('16. eight characters of a key choose nobody: a key made to match them does not get the request', () => {
  assert.equal(typeof Media.keeperOf, 'function', 'there is no way to tell which full key keeps a video: only 8 characters of one');
  const real = 'aabbccdd' + '1'.repeat(56), twin = 'aabbccdd' + '2'.repeat(56), else_ = 'eeff0011' + '3'.repeat(56);
  const entry = (eid, writer, video = 'film') => ({ id: eid, writer, op: 'media+', body: { id: video, server: 'aabbccdd' } });
  const ask = (entries, signers, devices, video = 'film') => Media.keeperOf({ signersOf: (e) => signers[e] || [], devices: () => devices }, entries, video, 'aabbccdd');
  const own = entry('e1', 'aabbccdd.t1');
  assert.equal(ask([own], { e1: [real] }, [real, else_]), real);
  assert.equal(ask([entry('e1', 'guest.aabbccdd.t1')], { e1: [real] }, [real, else_]), real, 'a device that joined');
  assert.equal(ask([own], { e1: [real, else_] }, [real, else_]), real, 'someone else vouching for the entry too changes nothing');
  assert.equal(ask([own], { e1: [real] }, [real, twin, else_]), null, 'two devices here match the eight characters');
  assert.equal(ask([entry('e2', 'aabbccdd.t2')], { e2: [twin] }, [real, twin]), null, 'an entry of the twin\'s own, while both are here');
  assert.equal(ask([own, entry('e2', 'aabbccdd.t2')], { e1: [real], e2: [twin] }, [twin]), null, 'the real device removed, the twin writing the same id');
  assert.equal(ask([own], { e1: [real, twin] }, [twin]), null, 'the real device removed, the twin vouching for its entry');
  assert.equal(ask([own], { e1: [real] }, [else_]), null, 'the device that signed it no longer counts');
  assert.equal(ask([own], { e1: [] }, [real]), null, 'nobody signed it');
  assert.equal(ask([own], { e1: [else_] }, [real, else_]), null, 'signed only by a device with another key');
  assert.equal(ask([entry('e1', 'eeff0011.t1')], { e1: [real] }, [real, else_]), null, 'written under another device\'s name');
  assert.equal(ask([own], { e1: [real] }, [real], 'another-film'), null, 'no entry for that video');
  assert.equal(ask([{ ...own, op: 'file+' }], { e1: [real] }, [real]), null, 'an entry that is not a video');
});

test('17. the page asks for a video by that full key, and asks nobody when it cannot tell who keeps it', async () => {
  const page = fs.readFileSync(path.join(here, '..', 'index.html'), 'utf8');
  const a = page.indexOf('async function tryWays('), b = page.indexOf('/* connect while the person is still choosing');
  assert.ok(a >= 0 && b > a, 'the page\'s connecting code is no longer where this test reads it');
  const real = 'aabbccdd' + '1'.repeat(56), auth = { the: 'auth' }, asked = [];
  let keeper = real;
  const world = {
    LINKS: new Map(), performance, netKind: () => 'unknown', myTraces: () => [], leaveTrace: () => {}, relayServer: () => null, guard: () => false, ICE: () => [],
    EODB_PATHS: { order: () => [{ way: 'direct' }], WAYS: { direct: { policy: 'all' } } },
    ENGINE: { videoAuth: () => auth, viewAll: () => [], signal: () => ({}) },
    EODB_MEDIA: {
      keeperOf: (who, entries, video, server) => (who === auth && video === 'film' && server === 'aabbccdd' ? keeper : assert.fail('asked about something else')),
      connect: async (o) => { asked.push(o); return { path: async () => '' }; },
    },
  };
  vm.createContext(world);
  vm.runInContext(page.slice(a, b), world);
  await vm.runInContext("linkTo('aabbccdd', 'film')", world);
  assert.equal(asked.length, 1);
  assert.equal(asked[0].server, real);
  assert.equal(asked[0].auth, auth);
  assert.deepEqual([...world.LINKS.keys()], [real], 'a connection is kept under the whole key');
  keeper = null;
  assert.throws(() => vm.runInContext("linkTo('aabbccdd', 'film')", world), (e) => e.message.includes('cannot tell which device'));
  assert.equal(asked.length, 1, 'nobody was asked');
});
