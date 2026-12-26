// pass.mjs: passing bytes from one device to another through relays, in a window small enough that a relay asks for no work (relay-work.mjs).
//
// Pieces go one window at a time. The receiver keeps a piece, removes it, and says so in a small sealed, signed ACKNOWLEDGEMENT. That is the only sign that a piece arrived. A piece that is gone with no
// acknowledgement is "not known" (a restarted relay, one that hides or drops things) and is sent again. Removing only makes room.
//
// Both ends hold the same OFFER, which the caller sends inside a sealed, signed message of its own: its `id` is the secret the names here are made from. Pieces and acknowledgements are locks of reseal.mjs, each for one
// reader, signed, and bound to one name; nothing cryptographic is made here. A relay sees random names, sizes, the pace, and that both ends are awake.
//
// A route is { id, carrier, shared, every }: `carrier` as net.mjs makes it, `shared: false` for a place that is only the person's own, `every` its usual pace in ms. A route is used for pieces only if it lets us remove.
// WHAT IT DOES NOT DO. If the receiver stops for good before its last acknowledgement is read, the sender says "quiet": not known, never "not arrived". Two transfers at once in one box share its free room, so the relay
// may then ask for work: slower, not wrong. The daily allowance is a device's own restraint; a changed program can ignore it.
import { lockObject, openLocked, cardWhy, deviceWrap, cardBytes, cardFrom } from './reseal.mjs';
import { wrapKey, unwrapKey } from '../keys/con-figure/pq-wrap.mjs';
import { sha256 } from '../vendor/pharos/core.mjs';
import { DEFAULTS as WORK } from '../relay-work.mjs';
import { LANES } from '../limits.mjs';

const KB = 1024, AAD = 'hyphae-pass/1', te = new TextEncoder(), td = new TextDecoder();
/** typed gaps: every number is hand-set, but `window` (what a relay gives a box free, less room for acknowledgements) and `most` (the limit shared places already have) */
export const PASS = Object.freeze({
  piece: 480 * KB, window: WORK.freeBytes - 32 * KB, most: LANES.sharedFile,
  look: 250,            // ms between looks while pieces move; doubled each time nothing has, up to the route's own `every`
  every: 3000, slowest: 25_000,
  grace: 3000,          // a piece gone this long with no acknowledgement is sent again
  stall: 30_000,        // a piece nobody took for this long goes by another route, if there is one
  idle: 10 * 60_000,    // nothing has moved for this long: stop, and keep the journal
  linger: 60_000,       // how long the receiver stays to repeat its last acknowledgement
  lost: 3,              // so many pieces lost and a route is left, if there is another; so many puts refused, and it is tried more and more rarely
  days: 7, day: LANES.sharedSpace,
});
const hex = (u) => Array.from(u, (b) => b.toString(16).padStart(2, '0')).join('');
const isHex = (v, n) => typeof v === 'string' && v.length === n && Array.from(v).every((c) => '0123456789abcdef'.includes(c));
const random = (n) => hex(globalThis.crypto.getRandomValues(new Uint8Array(n)));
const native = globalThis.process?.getBuiltinModule?.('node:crypto');   // on Node, its own hash: many times faster for megabytes
const sha = (b) => (native ? native.createHash('sha256').update(b).digest('hex') : hex(sha256(b)));

// ---- one sealed, signed object for one reader -------------------------------------------------------------------------------------------------------------------------------
// A card names its signer, its reader and its network. None of that is for a relay to see, so card and object go out under one more cover, keyed from `context`, which only the two ends hold.
// `context` must therefore be a secret of theirs. The cover hides; it proves nothing: the card's signature does that.
const IV = 12;
const subtle = () => globalThis.crypto.subtle;
const coverKey = async (context) => subtle().importKey('raw', await subtle().digest('SHA-256', te.encode(`${AAD}|cover|${context}`)), 'AES-GCM', false, ['encrypt', 'decrypt']);
const coverOf = (name, iv) => ({ name: 'AES-GCM', iv, additionalData: te.encode(`${AAD}|${name}`) });
const labelOf = (context) => sha(te.encode(`${AAD}|label|${context}`));
/** me: { pub, priv }; them: { pub, box }. Bytes only `them` can open, that say they are from `me`, for `name` and `context` and nothing else. */
export async function sealTo(plain, { me, them, name, context }) {
  const wrap = deviceWrap({ sealFor: (box, h) => wrapKey(box, h, { aad: `${AAD}|${context}` }) });
  const { object, card } = await lockObject(plain, { space: labelOf(context), addr: them.pub, name, aad: AAD, readers: [wrap.to(them.box)], sign: me }), c = cardBytes(card);
  const inner = new Uint8Array(4 + c.length + object.length); new DataView(inner.buffer).setUint32(0, c.length); inner.set(c, 4); inner.set(object, 4 + c.length);
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(IV)), covered = new Uint8Array(await subtle().encrypt(coverOf(name, iv), await coverKey(context), inner));
  const out = new Uint8Array(IV + covered.length); out.set(iv); out.set(covered, IV);
  return out;
}
/** me: { pub, secret }; them: { pub }. The bytes, or null for anything not whole, not from `them`, not for `me`, or not under this name and context. */
export async function openFrom(covered, { me, them, name, context }) {
  try {
    const blob = new Uint8Array(await subtle().decrypt(coverOf(name, covered.subarray(0, IV)), await coverKey(context), covered.subarray(IV)));
    const n = new DataView(blob.buffer, blob.byteOffset, 4).getUint32(0); if (n > 16 * KB || blob.length < 4 + n) return null;
    const card = cardFrom(blob.subarray(4, 4 + n)), wrap = deviceWrap({ openSealed: (w) => unwrapKey(me.secret, w, { aad: `${AAD}|${context}` }) });
    if (card.name !== name || cardWhy(card, { space: labelOf(context), may: (pub, addr) => pub === them.pub && addr === me.pub }) !== null) return null;
    return await openLocked(new Uint8Array(blob.subarray(4 + n)), card, { unwrap: wrap.unwrap, aad: AAD, name });
  } catch { return null; }
}

// ---- the offer ---------------------------------------------------------------------------------------------------------------------------------------------------------------
/** what the receiver must be told, in a sealed and signed message: `id` makes the names and the cover, `release` (a secret of its own) lets an object go from a mailbox; `from` and `to` are the two devices' public keys, `until` (ms) is when both ends give up */
export function makeOffer(bytes, { from, to, until = Date.now() + 86_400_000, piece = PASS.piece }) {
  return { v: 1, id: random(32), release: random(32), from, to, size: bytes.length, sha: sha(bytes), piece, until };
}
const countOf = (o) => Math.max(1, Math.ceil(o.size / o.piece));
/** why an offer cannot be used, or null */
export function offerWhy(o, { now = Date.now() } = {}) {
  if (!o || o.v !== 1 || ![o.id, o.release, o.from, o.to, o.sha].every((x) => isHex(x, 64))) return 'not an offer';
  if (!Number.isSafeInteger(o.size) || o.size < 0 || !Number.isSafeInteger(o.piece) || o.piece < 1 || o.piece + 8 * KB > PASS.window || countOf(o) > 100_000) return 'not an offer';
  if (!Number.isSafeInteger(o.until) || o.until > now + PASS.days * 86_400_000) return 'it does not say when it ends';
  return o.until <= now ? 'expired' : null;
}
/** names are made from the offer's secret; the end of each is random, so a second try never meets what is left of the first */
const placeOf = (o, side, i) => `key/${sha(te.encode(`${AAD}|${o.id}|${side}|${i}`))}`;
const placesOf = (o, side) => new Map(Array.from({ length: countOf(o) }, (_, i) => [placeOf(o, side, i), i]));
const found = (names, places) => { const out = []; for (const n of new Set(Array.isArray(names) ? names : [])) { if (typeof n !== 'string') continue; const i = places.get(n.slice(0, n.lastIndexOf('/'))); if (i !== undefined) out.push([n, i]); } return out; };

// ---- journals and the allowance ----------------------------------------------------------------------------------------------------------------------------------------------------
/** what survives a break: { get, put, del, keys }. This one survives nothing; pass-disk.mjs keeps one in a folder. */
export function memoryJournal(map = new Map()) {
  return { get: async (k) => map.get(k) ?? null, put: async (k, v) => { map.set(k, v); }, del: async (k) => { map.delete(k); }, keys: async () => [...map.keys()] };
}
const readJson = async (j, k) => { const b = await j.get(k); try { return b ? JSON.parse(td.decode(b)) : null; } catch { return null; } };
const writeJson = (j, k, v) => j.put(k, te.encode(JSON.stringify(v)));
/** at most `most` bytes a day (UTC) through shared relays, over all transfers that spend from this one, counting what is sent twice */
export function dailyAllowance({ journal = memoryJournal(), most = PASS.day, now = Date.now } = {}) {
  let line = Promise.resolve();
  const spend = async (n) => {
    const day = Math.floor(now() / 86_400_000), was = await readJson(journal, 'allowance'), used = was && was.day === day ? was.used : 0;
    if (used + n > most) return false;
    await writeJson(journal, 'allowance', { day, used: used + n }); return true;
  };
  return { spend: (n) => { const r = line.then(() => spend(n)); line = r.catch(() => {}); return r; } };
}

// A limit that starts again at every call is no limit. Not told otherwise, a transfer spends from the one its journal carries (pass-disk.mjs: kept on disk, shared by the folder), else from one for the whole program,
// which a restart forgets (typed gap: a place with its own lasting journal hands in `allowance`).
export const programAllowance = dailyAllowance();

// ---- routes --------------------------------------------------------------------------------------------------------------------------------------------------------------------------
// whatever a carrier is, no call to it holds a transfer past its own limits. (What was asked may still go on underneath until the carrier's own limit.)
const within = (carrier, ms) => {
  const bound = (f) => (...a) => new Promise((ok, no) => { const t = setTimeout(() => no(new Error('the route did not answer in time')), ms()); Promise.resolve(f.apply(carrier, a)).then(ok, no).finally(() => clearTimeout(t)); });
  return Object.fromEntries(['list', 'get', 'putNew', 'del', 'release', 'releases'].filter((k) => carrier[k]).map((k) => [k, bound(carrier[k])]));
};
/** how this transfer puts and removes on a route. A mailbox removes for whoever shows an object's release word (box.mjs); a relay for the box's keeper. */
function handsOn(route, offer) {
  const c = route.carrier;
  return c.release ? { put: (n, b, again) => c.putNew(n, b, { release: offer.release, again }), del: (n) => c.release(n, offer.release) } : { put: (n, b, again) => c.putNew(n, b, { again }), del: (n) => c.del(n) };
}
/** does this route let us remove what we put? Asked first with a name that is not there, so that a place that never lets us is left with nothing. Throws if it does not answer. */
async function canRemove(route, hands) {
  const c = route.carrier, n = `key/${random(32)}/${random(8)}`, refused = (e) => { if (e.status >= 400 && e.status < 500) return true; throw e; };
  if (c.releases) return await c.releases();
  try { await c.del(n); await hands.put(n, globalThis.crypto.getRandomValues(new Uint8Array(16))); await c.del(n); } catch (e) { return !refused(e); }
  return (await c.get(n)) === null;
}
const newLane = (given, offer, S, now) => {
  const route = { ...given, carrier: within(given.carrier, () => Math.max(1, Math.min(S.idle, offer.until - now()))) };
  return { route, hands: handsOn(route, offer), next: 0, wait: 0, fails: 0, lost: 0, refused: 0, since: 0, hold: 0, bad: new Set(), out: false, lying: new Map() };
};
/** what goes out again (a relay asking work) is counted again */
const counted = (route, allowance, size) => async () => { if (route.shared !== false && !(await allowance.spend(size))) throw Object.assign(new Error('the day\'s allowance is spent'), { status: 507 }); };
const defaults = (o) => ({ now: Date.now, sleep: (ms) => new Promise((r) => setTimeout(r, ms)), ...o, set: { ...PASS, ...(o.set || {}) } });
const quick = (lane, S, t) => { lane.wait = S.look; lane.next = t + S.look; };
const slower = (lane, S, t) => { lane.wait = Math.min(Math.max(S.look, lane.wait * 2), lane.route.every || S.every); lane.next = t + lane.wait; };
const failed = (lane, S, t) => { lane.fails++; lane.next = t + Math.min(S.slowest, S.look * 2 ** Math.min(lane.fails, 10)); };

// ---- sending -------------------------------------------------------------------------------------------------------------------------------------------------------------------------
/**
 * Pass `bytes` to `them` ({ pub, box }). me: { pub, priv, secret }. Resolves to { done: true, ... } only when the receiver has said, sealed and signed, that it holds every piece and the whole; else { done: false, why }:
 * 'quiet' (not known: call again with the same offer and journal to go on), 'no-route', 'allowance', 'expired', 'too-large', or what is wrong with the offer.
 */
export async function send(options) {
  const { offer, bytes, me, them, routes, journal = memoryJournal(), allowance = journal.allowance || programAllowance, now, sleep, set: S } = defaults(options);
  const no = offerWhy(offer, { now: now() }); if (no) return { done: false, why: no };
  if (offer.from !== me.pub || offer.to !== them.pub || bytes.length !== offer.size || sha(bytes) !== offer.sha) return { done: false, why: 'the offer is not for these bytes and these devices' };
  const allowed = routes.filter((r) => r.shared === false || offer.size <= S.most); if (!allowed.length) return { done: false, why: routes.length ? 'too-large' : 'no-route' };
  const n = countOf(offer), pieceOf = (i) => bytes.subarray(i * offer.piece, (i + 1) * offer.piece), acks = placesOf(offer, 'back'), mine = placesOf(offer, 'to');
  const acked = new Set(((await readJson(journal, 'acked')) || []).filter((i) => Number.isInteger(i) && i >= 0 && i < n));
  const lanes = allowed.map((r) => newLane(r, offer, S, now)), tidy = [], stats = { sent: 0, bytes: 0, by: {} };
  let whole = false, moved = now(), wake = () => {};
  const putting = new Set(), nap = (ms) => new Promise((r) => { wake = r; sleep(ms).then(r); });
  const away = (lane, name) => tidy.push(lane.hands.del(name).catch(() => {}));
  const leave = (lane) => { lane.out = true; for (const m of lane.lying.keys()) away(lane, m); lane.lying.clear(); };
  const flying = (i) => lanes.some((l) => [...l.lying.values()].some((e) => e.i === i));
  const nextPiece = () => { for (let i = 0; i < n; i++) if (!acked.has(i) && !flying(i)) return i; return acked.size === n && !whole && !flying(n - 1) ? n - 1 : -1; };   // every piece is there but nobody said the whole is: ask by sending the last again
  const end = async (r) => { await Promise.all(putting); await Promise.all(tidy); return { ...r, pieces: n, ...stats }; };

  async function look(lane) {
    let names; try { names = await lane.route.carrier.list(); lane.fails = 0; } catch {
      failed(lane, S, now());
      if (lane.fails >= S.lost && lanes.some((l) => l !== lane && !l.out)) lane.lying.clear();   // its pieces go another way; what lies there is removed if it comes back
      return;
    }
    let news = false;
    const said = await Promise.all(found(names, acks).filter(([name]) => !lane.bad.has(name)).slice(0, 16).map(async ([name, i]) => [name, i, await lane.route.carrier.get(name).catch(() => null)]));
    for (const [name, i, blob] of said) {
      if (!blob) continue;
      const plain = await openFrom(blob, { me, them, name, context: offer.id });
      let a = null; try { a = plain && JSON.parse(td.decode(plain)); } catch { a = null; }
      if (!a || a.i !== i || a.sha !== sha(pieceOf(i))) { lane.bad.add(name); continue; }   // that name only: anybody with the box's pass can plant one
      if (a.all === offer.sha) whole = true;
      if (acked.size === n && !whole && Array.isArray(a.lacks)) { for (const k of a.lacks) acked.delete(k); await writeJson(journal, 'acked', [...acked]); }   // its journal lost some
      if (!acked.has(i)) { acked.add(i); await writeJson(journal, 'acked', [...acked]); }
      lane.lost = 0; lane.stalled = false; news = true; away(lane, name);
      for (const l of lanes) for (const [m, e] of l.lying) if (e.i === i) { if (l !== lane || names.includes(m)) away(l, m); l.lying.delete(m); }
    }
    const there = new Set(Array.isArray(names) ? names : []), t = now(); let lost = false;
    for (const [name] of found(names, mine)) if (!lane.lying.has(name)) away(lane, name);   // left by an earlier try of this same transfer
    for (const [name, e] of lane.lying) {
      if (e.putting) continue;
      if (there.has(name)) { e.gone = 0; if (t - e.at > S.stall && lanes.some((l) => l !== lane && !l.out && !l.stalled)) { lane.stalled = true; lane.lying.delete(name); away(lane, name); } continue; }
      if (!e.sure) { lane.lying.delete(name); continue; }   // that put failed, and nothing of it is there
      e.gone ||= t; if (t - e.gone >= S.grace) { lane.lying.delete(name); lost = true; }
    }
    if (lost && ++lane.lost >= S.lost && lanes.some((l) => l !== lane && !l.out)) return leave(lane);   // counted once a look: a restart loses everything at once, and is one fault
    if (news) { moved = now(); quick(lane, S, moved); } else slower(lane, S, now());
  }
  /** the route to put on now: the first that is not left alone and not resting, tried for removing before its first piece */
  async function best() {
    for (const lane of [...lanes].sort((a, b) => !!a.stalled - !!b.stalled || a.refused - b.refused)) {
      if (lane.out || lane.hold > now() || (lane.fails && lane.next > now())) continue;
      if (!lane.open) { try { if (!(lane.open = await canRemove(lane.route, lane.hands))) { lane.out = true; continue; } } catch { failed(lane, S, now()); continue; } }
      return lane;
    }
    return null;
  }

  for (;;) {
    if (whole) { for (const l of lanes) for (const m of l.lying.keys()) away(l, m); for (const k of await journal.keys()) await journal.del(k); return end({ done: true }); }
    if (now() >= offer.until) { for (const l of lanes) for (const m of l.lying.keys()) away(l, m); return end({ done: false, why: 'expired' }); }
    if (now() - moved >= S.idle) return end({ done: false, why: 'quiet' });
    const shut = (l) => l.refused >= S.lost && !l.lying.size && now() - l.since >= S.stall;   // refused over a while, not in one blink
    if (lanes.every((l) => l.out || shut(l))) return end({ done: false, why: 'no-route' });   // one that takes nothing more is still listened to for what lies there
    for (let i; (i = nextPiece()) >= 0;) {
      const lane = await best(); if (!lane) break;
      const size = Math.min(offer.piece, offer.size) + 8 * KB, used = [...lane.lying.values()].reduce((s, e) => s + e.size, 0); if (used + size > S.window) break;
      const name = `${placeOf(offer, 'to', i)}/${random(8)}`, blob = await sealTo(pieceOf(i), { me, them, name, context: offer.id });
      if (lane.route.shared !== false && !(await allowance.spend(blob.length))) return end({ done: false, why: 'allowance' });
      const e = { i, size: blob.length, at: now(), gone: 0, sure: false, putting: true }; lane.lying.set(name, e);
      const job = lane.hands.put(name, blob, counted(lane.route, allowance, blob.length)).then(() => { e.sure = true; e.at = now(); lane.refused = 0; if (!lane.lying.has(name)) away(lane, name); stats.sent++; stats.bytes += blob.length; stats.by[lane.route.id] = (stats.by[lane.route.id] || 0) + 1; quick(lane, S, now()); },
        () => { failed(lane, S, now()); if (!lane.refused++) lane.since = now(); lane.hold = now() + Math.min(S.slowest, S.look * 2 ** Math.min(lane.refused, 10)); })   // it may have arrived all the same: the next look tells
        .then(() => { e.putting = false; putting.delete(job); wake(); });
      putting.add(job);
    }
    const open = lanes.filter((l) => !l.out && l.open), due = open.filter((l) => l.next <= now());
    if (due.length) await Promise.all(due.map(look));
    else await nap(Math.max(5, Math.min(S.every, ...lanes.filter((l) => !l.out && (l.open || l.next > now())).map((l) => Math.max(l.next, l.hold) - now()))));
  }
}

// ---- receiving ------------------------------------------------------------------------------------------------------------------------------------------------------------------------
/**
 * Take what `them` ({ pub, box }) offered. Resolves to { done: true, data, finish } once every piece is in the journal and the whole is what the offer says. Store `data`, then `await finish()`: it stays a little
 * to repeat the last acknowledgement, and lets the pieces go. Until then a break loses nothing. Else { done: false, why }: 'quiet' (call again to go on), 'no-route', 'expired', 'taken' (it was finished before; what the
 * sender still asks was answered), 'wrong' (the whole is not what was offered).
 * The journal holds pieces as they came, still sealed.
 */
export async function take(options) {
  const { offer, me, them, routes, journal = memoryJournal(), allowance = journal.allowance || programAllowance, now, sleep, set: S } = defaults(options);
  const no = offerWhy(offer, { now: now() }); if (no) return { done: false, why: no };
  if (offer.from !== them.pub || offer.to !== me.pub) return { done: false, why: 'the offer is not between these devices' };
  if (offer.size > S.most && !routes.some((r) => r.shared === false)) return { done: false, why: 'too-large' };
  const n = countOf(offer), pieces = placesOf(offer, 'to'), hashes = new Map(), lanes = routes.map((r) => newLane(r, offer, S, now)), answered = new Set();
  const before = await readJson(journal, 'taken'), lengthOf = (i) => (i < n - 1 ? offer.piece : offer.size - offer.piece * (n - 1));
  const kept = async (i) => { const b = await journal.get(`piece-${i}`); if (!b || b.length < 2) return null; const cut = new DataView(b.buffer, b.byteOffset, 2).getUint16(0); return openFrom(b.subarray(2 + cut), { me, them, name: td.decode(b.subarray(2, 2 + cut)), context: offer.id }); };
  if (before) before.hashes.forEach((h, i) => hashes.set(i, h));
  else for (let i = 0; i < n; i++) { const p = await kept(i); if (p && p.length === lengthOf(i)) hashes.set(i, sha(p)); }   // one half written, or spoiled, is asked for again
  let data = null, wrong = false, stopped = false, moved = now(), last = null, tell, wake = new Set();
  const told = new Promise((r) => { tell = r; });
  const nap = (ms) => new Promise((r) => { const go = () => { wake.delete(go); r(); }; wake.add(go); sleep(ms).then(go); });
  const stop = () => { stopped = true; for (const go of [...wake]) go(); };
  let joining = Promise.resolve(), broken = null;
  const join = () => (joining = joining.then(async () => {
    if (data || before || hashes.size !== n) return;
    const all = new Uint8Array(offer.size);
    for (let i = 0; i < n; i++) { const p = await kept(i); if (!p) { hashes.delete(i); return; } all.set(p, i * offer.piece); }
    if (sha(all) !== offer.sha) { wrong = true; return; }
    data = all;
  }));
  const say = async (lane, i, again) => {
    const name = `${placeOf(offer, 'back', i)}/${random(8)}`, note = { i, sha: hashes.get(i), all: data || before ? offer.sha : null };
    if (again && !note.all) note.lacks = Array.from({ length: n }, (_, k) => k).filter((k) => !hashes.has(k)).slice(0, 200);
    const blob = await sealTo(te.encode(JSON.stringify(note)), { me, them, name, context: offer.id }), spend = counted(lane.route, allowance, blob.length);
    await spend();
    await lane.hands.put(name, blob, spend);
    if (note.all) last = { lane, name, gone: 0 };
  };
  async function look(lane) {
    const names = await lane.route.carrier.list(); let news = false;
    if (last && last.lane === lane && !(Array.isArray(names) && names.includes(last.name))) last.gone ||= now();
    await Promise.all(found(names, pieces).filter(([name]) => !lane.bad.has(name) && !answered.has(name)).slice(0, 16).map(async ([name, i]) => {   // the window holds only a few
      if (stopped || broken) return;
      const again = hashes.has(i);
      // opened and checked whether or not it is held already: an answer goes only to what the sender itself put there, and once
      const blob = await lane.route.carrier.get(name); if (!blob) return;
      const plain = await openFrom(blob, { me, them, name, context: offer.id });
      if (!plain || plain.length !== lengthOf(i) || (again && sha(plain) !== hashes.get(i))) { lane.bad.add(name); return; }   // left where it is: it may be nobody's of ours
      if (!again) {
        const head = te.encode(name), rec = new Uint8Array(2 + head.length + blob.length); new DataView(rec.buffer).setUint16(0, head.length); rec.set(head, 2); rec.set(blob, 2 + head.length);
        try { await journal.put(`piece-${i}`, rec); } catch (e) { broken = e; tell(); return; }   // no room, say: nothing is acknowledged
        hashes.set(i, sha(plain)); news = true; moved = now();
        await join();
      }
      if (wrong) return;
      await say(lane, i, again); answered.add(name); news = true;   // for a piece held already too: the sender did not hear it
      await lane.hands.del(name).catch(() => {});   // only once answered: a piece taken away with no answer would be sent, and paid for, again
    }));
    if (news) quick(lane, S, now()); else slower(lane, S, now());
  }
  const run = async (lane) => {
    while (!stopped && !lane.out && now() < offer.until && now() - moved < S.idle) {   // ends by itself, also if nobody calls finish()
      if (lane.next > now()) { await nap(Math.max(5, lane.next - now())); continue; }
      try { await look(lane); lane.fails = 0; } catch { failed(lane, S, now()); }
      if (data || wrong) tell();
    }
  };
  await join();
  const runs = Promise.all(lanes.map(run)).then(tell);   // every route left alone ends it too
  const close = async () => { stop(); await runs; };
  /** stay until the last acknowledgement has been collected and nothing was asked again, or `linger` has passed */
  const settle = async () => { const from = now(); while (!lanes.every((l) => l.out) && now() < offer.until && now() - from < S.linger && !(last && last.gone && now() - last.gone > S.grace + 2 * S.look)) await sleep(Math.min(S.look, 100)); await close(); };
  if (before) { await settle(); return { done: false, why: 'taken' }; }
  if (data) tell();
  (async () => { while (!stopped && !data && !wrong && !broken) { if (now() >= offer.until || now() - moved >= S.idle) return tell(); await nap(Math.min(1000, S.idle / 4)); } })();
  await told;
  if (broken) { await close(); throw broken; }
  if (!data) { await close(); return { done: false, why: wrong ? 'wrong' : now() >= offer.until ? 'expired' : lanes.every((l) => l.out) ? 'no-route' : 'quiet', have: hashes.size, pieces: n }; }
  let finishing = null;
  return { done: true, data, pieces: n, finish: () => (finishing ||= (async () => {
    await writeJson(journal, 'taken', { until: offer.until, hashes: Array.from({ length: n }, (_, i) => hashes.get(i)) });   // remembered until the offer ends, so that it is never taken twice
    for (const k of await journal.keys()) if (k.startsWith('piece-')) await journal.del(k);
    await settle();
  })()) };
}
