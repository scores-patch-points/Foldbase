// others-place.mjs: other people's devices as a place for a space's sealed pieces (`others:devices`): list / get / putNew / del, as any place. Each piece is kept by WANT of them, and put with another when one is gone.
//
// WHAT A HOLDER SEES: that some box holds so many pieces, each one of four sizes, when they came, how many devices use the box, and the network address of each. The box, every name and every seal are made for that
// holder alone, so nothing two holders have is alike. WHAT TWO HOLDERS TOGETHER COULD STILL DO: put side by side the addresses and the times, and so guess that two boxes are one person's. Never what is in them.
// FINDING THEM AGAIN needs the space's key and nothing else: it gives the box and the names at each holder. Which holders there are is told in a sealed piece at every one of them (BOOK), and any device of the space
// that finds one finds all. A holder chosen by one device is likely chosen by the next, too: they are ranked by the secret.
// NOTHING A HOLDER SAYS IS BELIEVED: a copy counts when that very piece has been read back from that holder, and the holder has given back something it was asked for within PROOF_MS. What waits here is let go only then,
// at WANT of them. One that refuses, or has lost what it took, is left. A holder that gives a piece back once and throws it away later is found out by chance, a piece at each look.
// TAKING BACK. The device that left a piece can take it away; the space's others only stop asking it to stay, and it ends by itself within 30 days. Anyone who still has the pass, one who was taken out too, can ask it to stay longer: typed gap, there is no greatest age. When the key changes, what this device left under the old one is taken
// away in the same manner, and is asked again until the holder answers or the days are over. A holder that is not honest keeps what it likes: locked, and of no use without the key.
// What was taken back is told to the space's other devices in the same sealed piece, so that they do not place it again from a holder that kept it, and take away the copies they made of it. It is believed only with proof:
// inside its seal each piece has the hash of a word (HEAD) that only the device it came from can say. Another that has the key cannot make the others let it go.
// WHAT IT CANNOT PROMISE: holders are strangers' devices and go, and one person can pretend to be many. Copies go to different networks first, which makes that dearer and no more.
// SHARDS (`shards`, for the devices of people the person knows; the owner, 1 Jan 2027). Nobody gets a whole piece: each device gets one shard of it, and only K_OF that many of them give it back (shards.mjs), so that what one of them kept is
// of no use even if the space's key leaks later. Every shard of a piece has the piece's own name, and a holder has one thing by a name: so never two shards of one. Which one it is, is in the shard. Two that answer from one network are
// counted as one, and so are two that are known to be one person's (`meet.who`). FRIENDS OF FRIENDS (the owner, 1 Jan 2027) are used only where at least 3 are needed, and of those that came through one friend no more than k-2: with the friend's own
// that is k-1, so one false friend, with everyone they bring, can never put a piece together. Two false friends can. THE McCAULEY RULE (commons-escape.mjs): nothing is left with somebody without knowing where it goes next. So a piece counts as safe only when
// any one friend could go, with all who came through them, and enough would be left; and when somebody has not answered for a day while others did, another shard goes to one who has none, if there is one. With fewer than FEWEST nothing is placed, and the place says so: there is no safe way to split between two. In front of each shard stands the piece's HEAD, so taking back is the same as for whole pieces; the HEAD
// says nothing of what is in the piece. A piece keeps the number it needs while the network grows, and is made anew when there are fewer devices than that and this device has it. Typed gap: two devices of one person in two networks are two.
// Whole pieces left by the version before are asked back: the shards are under a key of their own, so the older ones are what was left under an earlier key.
// The engine never waits for a stranger: what is put is kept here until it is placed, and what is listed is what was last seen.
// Typed gaps, hand-set: the numbers below.
import { holderClient, sha, boxOf, markOf, SIZES } from './others-hold.mjs';
import { hex } from './others-meet.mjs';
import { split, join, readShard } from './shards.mjs';
import { sha256 } from './vendor/noble-secp256k1/hashes/sha2.js';
import { nameSealer } from './net.mjs';

const KB = 1024, DAY = 86_400_000, te = new TextEncoder(), td = new TextDecoder();
export { SIZES };
export const OVER = 32, HEAD = 40, MOST = SIZES.at(-1) - OVER - HEAD;   // OVER: iv 12, tag 16, length 4. HEAD: a number of its own 8, the hash of the word that proves it was taken back 32
const WANT = 3, HOLDERS = 6, LOOK_MS = 60_000, REST_MS = 30 * 60_000, AUDIT_MS = 12 * 3600_000, SOON_MS = 1500, GONE_MS = 3 * DAY, RENEW_DAYS = 10, SOONER_MS = 8000, PROOF_MS = 3 * DAY, NAMES = 20_000, OUTBOX = 256 * KB * KB, GET_MS = 15_000, FIRST_MS = 40_000, AT_ONCE = 4, A_LOOK = 200, EACH_MS = 120_000, WIPE_MS = 60_000, UP_DAY = 1024 * KB * KB, GONE_TOLD = 4000, GONE_MOST = 20_000;
const BOOK = '~holders-', PAD = 128, MADE = 32;   // MADE: shards are numbered under this
export const FEWEST = 3;
/** with so many devices, so many shards are needed; and a piece that needs so many is spread over so many at most. Typed gaps, hand-set: app/test/shards.test.mjs has what they come to */
const SPREAD = { 2: 5, 3: 11, 4: 12 }, LEAST = { 2: FEWEST, 3: 6, 4: 12 };
const err = (status, message) => Object.assign(new Error(message), { status });
const isId = (s) => typeof s === 'string' && /^[0-9a-f]{64}$/.test(s);   // regex-ok: a key's hex format

/** what goes to one holder: seals and names of its own */
export function sealsFor(secret, id) {
  const names = nameSealer(sha(`foldbase-others/1|names|${secret}`)); let key = null;
  const aes = () => (key ||= crypto.subtle.importKey('raw', sha256(te.encode(`foldbase-others/1|seal|${secret}|${id}`)), 'AES-GCM', false, ['encrypt', 'decrypt']));
  return {
    pass: sha(`foldbase-others/1|pass|${secret}|${id}`),
    name: async (n) => (await names.seal('seg', id, n.padEnd(PAD))).slice(3),
    plain: async (w) => { const n = await names.open('seg', id, `s1/${w}`); return n === null ? null : n.trimEnd(); },
    async seal(w, bytes) {
      const size = SIZES.find((s) => s - OVER >= bytes.length); if (!size) throw err(413, 'too large for one piece');
      const p = new Uint8Array(size - 28), iv = crypto.getRandomValues(new Uint8Array(12)), out = new Uint8Array(size); new DataView(p.buffer).setUint32(0, bytes.length); p.set(bytes, 4);
      out.set(iv); out.set(new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: te.encode(w) }, await aes(), p)), 12); return out;
    },
    async open(w, u) { try { const p = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: u.subarray(0, 12), additionalData: te.encode(w) }, await aes(), u.subarray(12))), n = new DataView(p.buffer).getUint32(0); return n <= p.length - 4 ? p.slice(4, 4 + n) : null; } catch { return null; } },
  };
}

/** `secret()`: the space's, 64 hex characters, or null while there is none. `meet`: others-meet.mjs. `backend`: a store of this place's own. `own()`: this device's own holding, { id, back(box) }, or null; `back` gives the key it answers under for that box alone. `allowed()`: may a stranger be called now. `meet.may(id)`, where there is one: may this holder be used (others.mjs: only devices of people the person knows); `wants()`: how many copies, when that depends on how many there are */
export function othersPlace({ secret, meet, backend, own = () => null, want = WANT, wants = null, shards = false, most = shards ? 12 : HOLDERS, lookMs = LOOK_MS, restMs = REST_MS, soonMs = SOON_MS, soonerMs = SOONER_MS, goneMs = GONE_MS, eachMs = EACH_MS, auditMs = AUDIT_MS, upDay = UP_DAY, allowed = () => true, now = Date.now, log = () => {} } = {}) {
  let S = null, loading = null, saving = Promise.resolve(), looking = null, timer = null, over = false, foundAt = -Infinity, boxed = 0, said = '', paused = false, wiping = false, olding = null, idle = 0;
  const loose = new Set(), spent = new Map();   // lines that are not kept in `lines`; and holder -> how long this look has waited for it
  const calling = new Map(), lines = new Map();   // holder -> { line, seals } being held open
  const hash = (n) => sha(`foldbase-others-outbox/1|${n}`).slice(0, 40);
  // a holder: { has: name -> days left, by its word; put: name -> when this device left it there; ok: name -> when that piece was read back; seen, proved, since, tries, lost, bad, full, dropped, net }
  const save = () => { const v = { mark: S.mark, read: S.read, sent: S.sent, org: Object.fromEntries(S.org), holders: Object.fromEntries([...S.holders].map(([id, h]) => [id, { ...h, has: Object.fromEntries(h.has), put: Object.fromEntries(h.put), ok: Object.fromEntries(h.ok), ix: Object.fromEntries(h.ix || []), stay: undefined }])) }; return (saving = saving.catch(() => {}).then(() => backend.putMeta('state', v))); };
  const bye = (from) => [...from].filter(([, h]) => h.put.size || h.has.size).map(([id]) => id);
  /** the state under the secret there is now. A new secret (a device was removed) begins again, and what this device left under the old one is taken away */
  async function ready() {
    let s = await secret(); if (!isId(s)) throw err(503, 'not ready yet'); if (shards) s = sha(`foldbase-others/1|shards|${s}`); if (!allowed()) throw err(503, 'stopped'); paused = false; if (S && S.secret === s) return S;
    return (loading ||= (async () => {
      const mark = sha(`foldbase-others-mark/1|${s}`), had = await backend.getMeta('state'), same = !!had && had.mark === mark; let word = await backend.getMeta('word'); if (!isId(word)) await backend.putMeta('word', word = sha(crypto.getRandomValues(new Uint8Array(32))));
      const holders = new Map(had ? Object.entries(had.holders).map(([id, h]) => [id, { ...h, has: new Map(Object.entries(h.has)), put: new Map(Object.entries(h.put || {})), ok: new Map(Object.entries(h.ok || {})), ix: new Map(Object.entries(h.ix || {})) }]) : []), old = (await backend.getMeta('old')) || [], was = await backend.getMeta('passes') || {};
      if (had && !same) { for (const id of bye(holders)) if (isId(was[id])) old.push({ id, pass: was[id], until: now() + 31 * DAY }); await backend.putMeta('old', old.slice(-200)); await backend.putMeta('passes', {}); }
      const out = new Map(), gone = new Map();
      for (const k of await backend.metaKeys()) if (k.startsWith('out|') || k.startsWith('gone|')) { if (!same) await backend.deleteMeta(k); else if (k[0] === 'o') out.set(k.slice(4), await backend.getMeta(k)); else gone.set(k.slice(5), await backend.getMeta(k)); }
      if (had && !same) for (const x of await backend.streams()) await backend.deleteStream(x);
      for (const l of lines.values()) l.line.close(); lines.clear(); calling.clear();
      S = { secret: s, mark, word, old, passes: same ? was : {}, holders: same ? holders : new Map(), out, gone, read: same ? had.read || [] : [], org: new Map(same ? Object.entries(had.org || {}) : []), sent: (had && had.sent) || { day: 0, n: 0 } };
      for (const n of S.out.keys()) if (!S.org.has(n)) { const b = await outGet(n); if (b) S.org.set(n, headOf(b)); }
      boxed = [...S.out.values()].reduce((a, b) => a + b, 0); if (!same) { foundAt = -Infinity; await save(); } return S;
    })().finally(() => { loading = null; }));
  }
  /** the word that takes a piece away again: this device's alone */
  const wordFor = (id, w) => sha(`foldbase-others-word/1|${S.word}|${id}|${w}`);
  const alive = () => [...S.holders].filter(([, h]) => !h.dropped), having = (n) => alive().filter(([, h]) => h.has.has(n)).map(([id]) => id);
  /** where it is seen to be kept: this holder gave back this piece, and something it was asked for not long ago */
  const kept = (n) => alive().filter(([, h]) => h.has.has(n) && h.ok.has(n) && now() - h.proved < PROOF_MS).map(([id]) => id);
  const outGet = async (n) => { if (!S.out.has(n)) return null; const [c] = await backend.chunks(hash(n)); if (!c) return null; return new Uint8Array(c.record.ct); };
  const outDrop = async (n) => { if (!S.out.has(n)) return; if (S.other?.has(n)) { S.org.set(n, S.other.get(n)); S.other.delete(n); } boxed -= S.out.get(n); S.out.delete(n); await backend.deleteMeta(`out|${n}`); await backend.deleteStream(hash(n)); };
  const outPut = async (n, bytes) => { const u = new Uint8Array(12 + bytes.length); u.set(bytes, 12); await backend.putChunk(hash(n), 1, { iv: u.slice(0, 12), ct: u.slice(12) }, { replace: true }); await backend.putMeta(`out|${n}`, bytes.length); S.out.set(n, bytes.length); boxed += bytes.length; };   // a record there has an iv; these are sealed already, so it is zeros
  // taken back: name and mark -> { ids: who may still have it, no: who will not let this device take it away, at, word: the proof, own: by this device }. With no mark (this device never read it): whatever is there by that name
  const goneSet = (k, g) => { S.gone.set(k, g); return backend.putMeta(`gone|${k}`, g); }, goneDrop = (k) => { S.gone.delete(k); return backend.deleteMeta(`gone|${k}`); }, isGone = (n) => S.gone.has(`${n}|`) || (S.org.has(n) && S.gone.has(`${n}|${S.org.get(n).slice(16)}`)), waiting = () => S.out.size + [...S.gone.values()].filter((g) => g.ids.length).length;
  const headOf = (b) => (b && b.length >= HEAD ? hex(b.subarray(0, HEAD)) : ''), bare = (b) => (b ? b.slice(HEAD) : b), dead = (n, b) => S.gone.has(`${n}|${headOf(b).slice(16)}`), proof = (n, head) => sha(`foldbase-others-gone/1|${S.word}|${head.slice(0, 16)}|${n}`);
  /** which piece it is that has this name. What waits here is this device's own, and stays so until it is let go: then it is the one that was seen to be kept. One that was taken back does not take the place of one that was not */
  const learn = (n, b) => { if (S.out.has(n) && S.org.has(n)) { if (headOf(b) !== S.org.get(n)) (S.other ||= new Map()).set(n, headOf(b)); return b; } if (!S.org.has(n) || !dead(n, b) || isGone(n)) S.org.set(n, headOf(b)); return b; };
  // ---- shards ---- a holder's `ix`: name -> { i, k, h }: which shard it has, how many are needed, and the HEAD of the piece it is of
  let same1 = null;   // holder -> the person it is counted under; worked out anew at every look, and when a network is learnt
  const whoOf = (id) => (meet.who ? meet.who(id) : null), personOf = (id) => {
    if (!same1) { const up = new Map(), find = (x) => { while (up.has(x) && up.get(x) !== x) x = up.get(x); return x; }, one = (a, b) => { const x = find(a), y = find(b); if (x !== y) up.set(x, y); }; for (const [o, h] of S.holders) { const w = whoOf(o); if (h.net) one(o, `net|${h.net}`); for (const t of w?.t || []) one(o, `is|${t}`); for (const f of w?.by || []) for (const t of whoOf(f)?.t || []) one(f, `is|${t}`); } same1 = { find, by: new Map([...S.holders.keys()].map((o) => [o, whoOf(o)?.by || null])) }; }
    return same1.find(id);
  };
  const friendsOf = (id) => { personOf(id); const by = same1.by.get(id); return by ? [...new Set(by.map(personOf))] : null; };   // those it came through, or null for one the person shares with
  /** of these, the ones that count when `k` are needed: one for each person, and through one friend no more than k-2 */
  const fit = (ids, k) => { const had = new Set(), through = new Map(), out = []; for (const far of [false, true]) for (const id of ids) { const by = friendsOf(id), p = personOf(id); if (!!by !== far || had.has(p) || (by && by.some((f) => (through.get(f) || 0) >= k - 2))) continue; had.add(p); for (const f of by || []) through.set(f, (through.get(f) || 0) + 1); out.push(id); } return out; };
  const found = () => alive().filter(([, h]) => h.seen).map(([id]) => id).sort(), sizeFor = (k) => fit(found(), k).length, now1 = () => [4, 3, 2].find((k) => sizeFor(k) >= LEAST[k]) || 0, devices = (k = now1() || 2) => sizeFor(k), ixOf = (id, n) => S.holders.get(id)?.ix.get(n);
  const most1 = (l) => { const c = new Map(); for (const x of l) c.set(x, (c.get(x) || 0) + 1); return [...c].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0]?.[0]; };
  /** how many shards of the piece that counts are needed; 0 when none has been read yet */
  const kOf = (n) => Number(most1(having(n).map((id) => ixOf(id, n)).filter((x) => x && (!S.org.has(n) || x.h === S.org.get(n)) && !(S.out.has(n) && x.k > devices(x.k))).map((x) => x.k))) || 0;
  /** how many different ones of it there are among these holders: one not read yet counts as another */
  const differ = (n, ids, k = kOf(n)) => { const have = new Set(); let blind = 0; for (const id of ids) { const x = ixOf(id, n); if (!x) blind++; else if (x.k === k && (!S.org.has(n) || x.h === S.org.get(n))) have.add(x.i); } return have.size + blind; };
  const enough = (n, ids) => differ(n, ids) >= (kOf(n) || 2), wantOf = (n) => { if (!shards) return want; const k = kOf(n) || now1() || 2; return Math.min(Math.max(devices(k), FEWEST), SPREAD[k]); }, copies = (n, ids) => (shards ? differ(n, fit(ids, kOf(n) || 2)) : ids.length);
  /** could any one friend go, with all who came only through them, and enough be left */
  const escapes = (n, ids) => { const k = kOf(n); if (!k) return false; return [...new Set(ids.flatMap((id) => friendsOf(id) || [personOf(id)]))].every((f) => differ(n, ids.filter((id) => { const by = friendsOf(id); return by ? by.some((x) => x !== f) : personOf(id) !== f; }), k) >= k); };
  /** those that answered within a day of the last one that did */
  const firm = (ids) => { const last = Math.max(0, ...alive().map(([, h]) => h.seen)); return ids.filter((id) => last - S.holders.get(id).seen < DAY); };
  /** a shard was read: which it is. Of two pieces by one name the one that more holders have is the one, unless this device has it here */
  const note = (id, n, b) => {
    const x = b && readShard(b.subarray(HEAD)), h = S.holders.get(id); if (!x || !h) return false; h.ix.set(n, { i: x.i, k: x.k, h: headOf(b) });
    if (S.out.has(n) || !S.org.has(n)) learn(n, b); else { const l = having(n).map((o) => ixOf(o, n)?.h).filter((o) => o && !S.gone.has(`${n}|${o.slice(16)}`)), top = most1(l); if (top && !isGone(n)) S.org.set(n, top); } return true;
  };
  /** the whole piece with its HEAD, out of as many shards as it takes; null when there are too few */
  const gather = async (n, ids = having(n)) => {
    const got = new Map(); let done = null; const from = [...ids].sort(() => Math.random() - 0.5);
    const one = async (id) => { const b = await timed(id, () => readAt(id, n)); if (!b) { S.holders.get(id)?.has.delete(n); return; } if (!note(id, n, b)) return; const o = headOf(b); if (dead(n, b)) return; const l = got.get(o) || []; l.push(b.slice(HEAD)); got.set(o, l); if (!done && l.length >= readShard(l[0]).k) { const p = await join(l); if (p && !done) { done = new Uint8Array(HEAD + p.length); done.set(b.subarray(0, HEAD)); done.set(p, HEAD); } } };
    await Promise.all(Array.from({ length: AT_ONCE }, async () => { while (from.length && !done) await quiet(one(from.shift())); })); return done;
  };
  const shardFor = async (whole, k, i) => { const [s] = await split(S.secret, whole.subarray(HEAD), k, MADE, [i]), u = new Uint8Array(HEAD + s.bytes.length); u.set(whole.subarray(0, HEAD)); u.set(s.bytes, HEAD); return u; };
  /** nobody holds a look up: what one holder may take of it is so long and no more, and then its line is closed */
  const slow = (id, part = 1) => (spent.get(id) || 0) >= eachMs * part, timed = async (id, f) => {
    if (slow(id)) throw err(503, 'too slow'); const t0 = Date.now(), t = setTimeout(() => { lines.get(id)?.line.close(); }, eachMs - (spent.get(id) || 0)); t.unref?.();
    try { return await f(); } finally { clearTimeout(t); spent.set(id, (spent.get(id) || 0) + Date.now() - t0); }
  };
  const turns = new Map(), inTurn = (id, f) => { const p = (turns.get(id) || Promise.resolve()).then(f, f); turns.set(id, p.catch(() => {})); return p; };   // one piece at a time goes to one holder: a slow line is not shared out among four
  const halt = () => over || paused || !allowed();

  const lineTo = (id, last = false) => { if (halt() || (wiping && !last)) return Promise.reject(err(503, 'stopped')); const had = lines.get(id); if (had && had.line.open) return Promise.resolve(had); lines.delete(id); if (!calling.has(id)) calling.set(id, reach(id).finally(() => calling.delete(id))); return calling.get(id); };   // one line to one holder
  async function reach(id) {
    const st = S, seals = sealsFor(st.secret, id), mine = own(), back = mine ? await mine.back(boxOf(seals.pass, id)) : undefined;
    if (st.passes[id] !== seals.pass) { st.passes[id] = seals.pass; await backend.putMeta('passes', st.passes); }   // what a change of key needs to take away what is there
    const line = holderClient(await meet.call(id)); if (halt()) { line.close(); throw err(503, 'stopped'); } loose.add(line); try { await line.hi(seals.pass, back); } catch (e) { line.close(); throw e; } finally { loose.delete(line); }
    if (halt() || S !== st) { line.close(); throw err(503, 'closed'); } const x = { line, seals }; lines.set(id, x); const h = S.holders.get(id); if (h) { const was = h.net; h.net = await line.net().catch(() => '') || h.net || ''; if (h.net !== was) same1 = null; } return x;
  }
  const bad = (h) => { h.bad = (h.bad || 0) + 1; h.badAt = now(); h.proved = 0; h.auditAt = 0; if (h.bad >= 2) { h.dropped = now(); h.has.clear(); } };
  /** what one holder has now, in the space's own names; and whether it gives back what it says it has */
  async function ask(id) {
    const h = S.holders.get(id), { line, seals } = await lineTo(id), has = new Map(); let left = NAMES;
    for (const [w, days] of await line.list()) { if (!left--) break; const n = await seals.plain(w); if (n) has.set(n, days); }
    const T = now(); for (const [n, at] of [...h.put]) if (!has.has(n) && T - at < DAY && T !== at) { h.full = T; h.lostOne = (h.lostOne || 0) + 1; }   // took it, and has it no more within a day: not one to give more to for a while
    if ((h.lostOne || 0) > 20) { h.lostOne = 0; bad(h); }
    for (const n of [...h.put.keys()]) if (!has.has(n) && T - h.put.get(n) >= DAY) h.put.delete(n);
    h.has = has; h.seen = T; h.tries = 0;
    for (const l of [h.ok, h.ix]) for (const n of [...l.keys()]) if (!has.has(n)) l.delete(n);
    // read back: each piece that waits here for it, or that this device left there; and now and then, at no set time, one of all and one that this device never saw. A holder has only so much of a day for a box, and the person may need it
    const any = (l) => l[Math.floor(Math.random() * l.length)], names = [...has.keys()], fresh = names.filter((n) => !h.ok.has(n) && !n.startsWith(BOOK)), audit = !(T < (h.auditAt || 0));
    if (audit) h.auditAt = T + auditMs * (0.5 + Math.random());
    const again = names.filter((n) => isGone(n) && !(T - ((S.again ||= new Map()).get(`${id}|${n}`) ?? -Infinity) < DAY)).slice(0, 20); for (const n of again) S.again.set(`${id}|${n}`, T);   // it may have been left again since
    for (const n of new Set([...again, ...(audit ? [any(names), any(fresh)] : []), ...fresh.filter((x) => S.out.has(x) || h.put.has(x)).slice(0, A_LOOK)])) { if (n === undefined) continue; if (slow(id, 0.5) || !await proves(id, h, n, line, seals)) break; }
  }
  async function proves(id, h, n, line, seals) {
    const w = await seals.name(n); let u = null; try { u = await line.get(w); } catch (e) { if (e.code === 'GONE') throw e; if (e.code === 'LATER') return false; }   // one that has done its day's work is not bad, and proves nothing today
    const b = u && await seals.open(w, u); if (!b) {
      h.has.delete(n); h.ok.delete(n); if (!u && !(await line.list()).has(w)) { if ((h.lostOne = (h.lostOne || 0) + 1) > 20) { h.lostOne = 0; bad(h); } return true; }   // taken away meanwhile by the one that left it, it may be
      bad(h); return false;
    }
    if (!n.startsWith(BOOK)) { if (!shards) learn(n, b); else if (!note(id, n, b)) { bad(h); return false; } if (dead(n, b)) { if (!isGone(n)) await takeBack(id, n); return true; } }   // an earlier one of that name, which makes way
    h.proved = now(); if (now() - (h.badAt || 0) > 7 * DAY) h.bad = 0; const here = await outGet(n); if (!here || (shards && !n.startsWith(BOOK) && headOf(here) === headOf(b)) || (here.length === b.length && here.every((x, i) => i < HEAD || x === b[i]))) h.ok.set(n, now()); return true;
  }
  const maySend = (n) => { const d = Math.floor(now() / DAY), s = S.sent; if (s.day !== d) { s.day = d; s.n = 0; } if (s.n + n > upDay) return false; s.n += n; return true; };
  /** true when it says it took it; false when it says it had it: that is looked at the next time, and does not count before */
  async function putAt(id, n, bytes) {
    const { line, seals } = await lineTo(id), w = await seals.name(n), h = S.holders.get(id), sealed = await seals.seal(w, bytes); if (!maySend(sealed.length)) throw err(503, 'as much was sent as may be in a day'); if (halt() || wiping) throw err(503, 'stopped');
    try { await line.put(w, sealed, markOf(wordFor(id, w))); } catch (e) { if (e.code === 'EXISTS') { h.put.set(n, now()); return false; } if (['FULL', 'LATER', 'WORK'].includes(e.code)) h.full = now(); throw e; }
    h.has.set(n, 99); h.ok.delete(n); h.ix.delete(n); h.put.set(n, now()); if (shards && !n.startsWith(BOOK)) note(id, n, bytes); return true;
  }
  /** '' when this device could take it away, or it was not there */
  const takeBack = async (id, n) => { const { line, seals } = await lineTo(id), w = await seals.name(n), r = await line.del(w, wordFor(id, w)), h = S.holders.get(id); if (h && !r) { h.has.delete(n); h.put.delete(n); h.ok.delete(n); h.ix.delete(n); } return r; };
  const readAt = async (id, n) => { const { line, seals } = await lineTo(id), w = await seals.name(n), u = await line.get(w); return u && seals.open(w, u); };
  const bytesOf = async (n) => { const here = await outGet(n); if (here) return here; if (shards) return gather(n); for (const id of having(n)) { try { const b = await timed(id, () => readAt(id, n)); if (b) { learn(n, b); if (dead(n, b) && !isGone(n)) continue; return b; } S.holders.get(id).has.delete(n); } catch (e) { log(e.message); } } return null; };
  const add = (id) => {
    if (meet.may && !meet.may(id)) return;
    const h = S.holders.get(id); if (h && h.dropped && h.seen && !(h.bad >= 2)) { h.dropped = 0; h.lost = 0; return; }   // one that was away and is back
    if (isId(id) && id !== own()?.id && !S.holders.has(id)) (same1 = null, S.holders).set(id, { has: new Map(), put: new Map(), ok: new Map(), ix: new Map(), seen: 0, tries: 0, since: now() });
  };
  const each = async (list, f) => { const q = [...list]; await Promise.all(Array.from({ length: AT_ONCE }, async () => { while (q.length && !over) await f(q.shift()); })); };
  const quiet = (p) => p.catch((e) => { said = e.message; log(e.message); });
  const askAll = (ids) => each(ids, (id) => quiet(timed(id, () => ask(id)).catch((e) => { const h = S.holders.get(id); if (h) h.tries++; throw e; })));

  async function look() {
    if (wiping) return null; await ready(); spent.clear(); same1 = null; const st = S, T = now(), same = () => { if (S !== st || halt() || wiping) throw err(503, 'the key changed meanwhile'); };
    if (meet.may) for (const [id, h] of alive()) if (!meet.may(id)) { h.dropped = T; h.has.clear(); lines.get(id)?.line.close(); lines.delete(id); }   // no longer one to be used: what is there ends by itself
    let heard = false; for (const [id, h] of S.holders) if (h.dropped && T - h.dropped > 30 * DAY) S.holders.delete(id);
    if (alive().length < most && T - foundAt >= Math.min(restMs, lookMs * 5)) {
      foundAt = T; const got = await meet.find().catch((e) => { said = e.message; return []; }); same(); heard = got.length > 0;
      for (const x of got.map((o) => ({ id: o.id, r: sha(`${S.secret}|${o.id}`) })).sort((a, b) => (a.r < b.r ? -1 : 1))) { if (alive().length >= most) break; add(x.id); }
    }
    await askAll(alive().map(([id]) => id)); same();
    // one that does not answer while others do is counted from then; after days of it, it is gone. Never when nobody answers: then it is this device that is cut off, or was off itself
    if (heard || alive().some(([, h]) => h.seen >= T)) for (const [, h] of alive()) if (h.seen >= T) h.lost = 0; else { h.lost ||= T; if (T - h.lost > goneMs || (!h.seen && h.tries >= 3)) { h.dropped = T; h.has.clear(); } }
    // the books of the space's other devices: holders this one did not know. No more than twice as many as are wanted, whatever a book says
    for (const [id, h] of alive()) if (h.seen >= T) for (const n of [...h.has.keys()].filter((x) => x.startsWith(BOOK) && !S.read.includes(x)).slice(0, 5)) { try { const o = JSON.parse(td.decode(await timed(id, () => readAt(id, n)) || te.encode('{}'))), l = o && o.h, g = o && o.g; await hearGone(Array.isArray(g) ? g.slice(0, GONE_TOLD) : []); for (const x of Array.isArray(l) ? l.slice(0, 2 * most) : []) if (alive().length < 2 * most) add(x); S.read = [...S.read, n].slice(-50); } catch (e) { log(e.message); } }
    await askAll(alive().filter(([, h]) => !h.seen && !h.tries).map(([id]) => id)); same();
    // what was left under an earlier key: every piece there that is this device's
    if (S.old.length) oldRun();
    const up = () => alive().filter(([id, h]) => !slow(id) && h.seen >= T && !(h.full && now() - h.full < 3600_000)).map(([id]) => id), net = (id) => S.holders.get(id)?.net || id;
    if (shards) want = Math.min(Math.max(devices(), FEWEST), SPREAD[now1() || 2]); else if (wants) want = Math.max(1, Math.min(wants(), new Set(alive().map(([id]) => net(id))).size));   // one device may be met by several keys, one for each space: two that answer from one network are one copy
    // this device's book, where it is not yet: who holds, and what was taken back. The same words make the same book on every device.
    // It comes before anything is taken away: a device that looked in between would see copies gone, not know why, and place them again
    const ids = alive().filter(([, h]) => h.seen).map(([id]) => id).sort(), told = [...S.gone].filter(([, g]) => g.word).sort((a, b) => !!b[1].own - !!a[1].own || b[1].at - a[1].at).slice(0, GONE_TOLD).map(([k, g]) => [k.slice(0, k.lastIndexOf('|')), g.at, g.word]).sort((a, b) => (a[0] + a[2] < b[0] + b[2] ? -1 : 1)), text = JSON.stringify({ h: ids, g: told }), book = `${BOOK}${sha(text).slice(0, 16)}`;
    if (ids.length) for (const id of up()) {
      const h = S.holders.get(id); if (!h.has.has(book) && !(now() - (h.put.get(book) ?? -Infinity) < DAY)) await quiet(timed(id, () => putAt(id, book, te.encode(text))));
      if (h.has.has(book)) for (const n of [...h.has.keys()]) if (n.startsWith(BOOK) && n !== book && h.put.has(n)) await quiet(timed(id, () => takeBack(id, n)));   // its own earlier ones: the new one says all they said
    }
    same();
    // taken back. It is remembered for good: a holder that was off, or hid it, and comes back with it is asked then, and it is not placed again from there. What another device took back is looked at once, to see that the word is right
    let ask1 = 20;
    for (const [k, g] of [...S.gone]) {
      const n = k.slice(0, k.lastIndexOf('|')), at = having(n); if (!at.length && !g.ids.length) continue; if (!S.org.has(n) && ask1-- > 0) { if (shards) { for (const id of at) { await quiet(timed(id, async () => note(id, n, await readAt(id, n)))); if (S.org.has(n)) break; } } else await bytesOf(n); }
      if (k.endsWith('|') && S.org.has(n)) { await goneDrop(k); await goneSet(`${n}|${S.org.get(n).slice(16)}`, g); continue; }   // which piece it was is known now: another that is left by that name is another
      if (!isGone(n) || !(k.endsWith('|') || S.org.get(n)?.slice(16) === k.slice(-64))) continue;
      if (!g.own && S.out.has(n)) await outDrop(n);
      const no = g.no || [], ids = [...new Set([...g.ids, ...at])].filter((id) => !no.includes(id)), left = []; if (!ids.length) continue;
      await each(ids, async (id) => { const h = S.holders.get(id); if (!h || h.dropped) return; try { if (await timed(id, () => takeBack(id, n))) no.push(id); } catch { left.push(id); } }); if (S.gone.get(k) === g) await goneSet(k, { ...g, ids: left, no });
    } same();
    // placed, and placed again where a copy has gone; a network that has none of it yet first
    const names = new Set([...S.out.keys(), ...alive().flatMap(([, h]) => [...h.has.keys()])]); let left = A_LOOK, more = false, placed = 0;
    await each([...names].filter((n) => !n.startsWith(BOOK) && !isGone(n)), async (n) => {
      if (shards && unmet(n, up)) { if (left <= 0) { more = true; return; } left--; placed += await quiet(spread(n, up, () => S !== st || halt() || wiping)) || 0; }
      const has = having(n); if (!shards && has.length < want) {
        const to = up().filter((id) => !has.includes(id) && !(now() - (S.holders.get(id).put.get(n) ?? -Infinity) < DAY)).map((id) => ({ id, r: sha(`${id}|${n}`) })).sort((a, b) => (a.r < b.r ? -1 : 1));
        if (to.length) {
          if (left-- <= 0) { more = true; return; } const b = await bytesOf(n);
          while (b && to.length && having(n).length < want && !isGone(n) && S === st && !halt() && !wiping) { const used = having(n).map(net), found = to.findIndex((x) => !used.includes(net(x.id))); if (wants && found < 0) break; const i = Math.max(0, found), [{ id }] = to.splice(i, 1); if (up().includes(id)) await quiet(inTurn(id, () => timed(id, () => putAt(id, n, b))).then((took) => { if (took) placed++; })); }
        }
      }
      if (shards ? S.out.has(n) && kOf(n) && copies(n, kept(n)) >= wantOf(n) && escapes(n, fit(kept(n), kOf(n))) : kept(n).length >= want) await outDrop(n);   // only when they have been seen to keep it is what waits here let go
      // near its end: asked to stay, once a day. No piece moves for it, so a holder that always says "today" costs nothing
      for (const id of having(n)) { const h = S.holders.get(id); if (h.seen >= T && h.has.get(n) <= RENEW_DAYS && left > 0) { const k = `${id}|${n}`, last = (S.stay ||= new Map()).get(k); if (last && now() - last < DAY) continue; left--; S.stay.set(k, now()); await quiet(timed(id, async () => { const { line, seals } = await lineTo(id); if (await line.stay(await seals.name(n))) h.has.set(n, 30); })); } }
    }); same();
    same(); await save(); if (!waiting()) said = ''; return { more: more && placed > 0, placed };
  }
  /** is there something to do for it, that can be done now: a shard of this device's that fits no more, or one missing and somebody who could take it */
  const unmet = (n, up) => { const k = kOf(n), l = having(n), ready = up(); if (l.some((id) => { const x = ixOf(id, n); return x && S.holders.get(id).put.has(n) && ready.includes(id) && (x.h !== S.org.get(n) || (k && !fit(l, k).includes(id)) || (k && x.k !== k) || l.some((o) => o < id && ixOf(o, n)?.i === x.i && ixOf(o, n).k === x.k && ixOf(o, n).h === x.h)); })) return true; const t = k || now1(); return !!t && devices(t) >= FEWEST && (!!k || S.out.has(n)) && (copies(n, firm(l)) < wantOf(n)) && ready.some((id) => !l.includes(id) && !(now() - (S.holders.get(id).put.get(n) ?? -Infinity) < DAY) && fit([...l, id], t).length > fit(l, t).length); };
  /** the shards of one piece: those that fit no more are taken away, those that are missing are made and placed. -> how many */
  async function spread(n, up, stopped) {
    for (const id of having(n)) if (!ixOf(id, n) && up().includes(id)) await quiet(timed(id, async () => note(id, n, await readAt(id, n))));
    let k = kOf(n); if (S.out.has(n) && !k) k = now1(); const m = k ? devices(k) : 0; if (!k || m < FEWEST || k > m) return 0;
    const org = S.org.get(n), used = new Set(), good = fit(having(n).sort(), k); let mine = 0;
    for (const id of having(n).sort()) { const x = ixOf(id, n); if (!x) continue; if (x.k === k && x.h === org && !used.has(x.i) && good.includes(id)) used.add(x.i); else if (S.holders.get(id).put.has(n) && up().includes(id)) await quiet(timed(id, () => takeBack(id, n))); }   // of another piece or another splitting, a second of the same, or a second with one person: only this device's own can go
    const goal = Math.min(m, SPREAD[k]), is = () => differ(n, fit(firm(having(n)), k), k); if (is() >= goal) return 0;
    const to = up().filter((id) => !having(n).includes(id) && !(now() - (S.holders.get(id).put.get(n) ?? -Infinity) < DAY)).map((id) => ({ id, r: sha(`${id}|${n}`) })).sort((a, b) => (a.r < b.r ? -1 : 1)); if (!to.length) return 0;
    const whole = await bytesOf(n); if (!whole || headOf(whole) !== S.org.get(n)) return 0;
    for (const { id } of to) {
      if (stopped() || isGone(n) || is() >= goal) break; const l = having(n); if (!up().includes(id) || fit([...l, id], k).length <= fit(l, k).length) continue;
      const free = Array.from({ length: MADE }, (_, i) => i).filter((i) => !used.has(i)), i = free[Math.floor(Math.random() * free.length)], b = await shardFor(whole, k, i);   // by chance: two devices of the space that place at once seldom make the same one
      if (await quiet(inTurn(id, () => timed(id, () => putAt(id, n, b))))) { used.add(i); mine++; }
    } return mine;
  }
  /** what the space's other devices took back: a name, when, and the word. It does something only to a piece that has the hash of that word in it */
  async function hearGone(g) {
    for (const x of g) {
      if (!Array.isArray(x) || typeof x[0] !== 'string' || x[0].length > PAD || !Number.isFinite(x[1]) || !isId(x[2]) || x[0].startsWith(BOOK)) continue;
      const k = `${x[0]}|${markOf(x[2])}`; if (S.gone.has(k)) continue; if (S.gone.size >= GONE_MOST) { const old = [...S.gone].find(([, g]) => !g.own); if (!old) return; await goneDrop(old[0]); }
      await goneSet(k, { ids: [], no: [], at: x[1], word: x[2] });
    }
  }
  /** what this device left under an earlier key is taken away, beside the looks and never in their way. What is not done is asked again, less and less often, until the holder answers or its days are over */
  const oldRun = () => (olding ||= (async () => {
    const st = S;
    await each([...st.old], async (o) => {
      if (halt() || S !== st) return; let all = o.until <= now(), line = null; if (!all && o.next > now()) return;
      if (!all) {
        const end = Date.now() + eachMs; let t = null; all = true;
        try { line = holderClient(await meet.call(o.id)); if (halt()) throw err(503, 'stopped'); loose.add(line); t = setTimeout(() => line.close(), eachMs); t.unref?.(); await line.hi(o.pass); for (const w of (await line.list()).keys()) { if (Date.now() > end) throw err(503, 'too slow'); if (await line.del(w, wordFor(o.id, w))) all = false; } } catch { all = false; } finally { clearTimeout(t); loose.delete(line); line?.close(); }
      }
      if (S !== st) return; if (all) st.old.splice(st.old.indexOf(o), 1); else if (!halt()) { o.tries = (o.tries || 0) + 1; o.next = o.tries < 4 ? 0 : now() + Math.min(3600_000, 60_000 * 2 ** o.tries); }
      await backend.putMeta('old', st.old);
    });
  })().catch((e) => log(e.message)).finally(() => { olding = null; }));
  const run = () => (looking ||= look().catch((e) => { said = e.message; log(e.message); }).then((r) => { looking = null; if (r?.more || r?.placed) idle = 0; next(r?.more || r?.placed ? soonerMs : S && waiting() ? Math.max(lookMs, Math.min(restMs, lookMs * 2 ** idle++)) : restMs); }));
  function next(ms) { if (over) return; clearTimeout(timer); timer = setTimeout(run, ms); timer.unref?.(); }
  const soon = () => { idle = 0; if (!looking) next(soonMs); else looking.then(() => next(soonMs)); };
  const listed = () => [...new Set([...S.out.keys(), ...alive().flatMap(([, h]) => [...h.has.keys()])])].filter((n) => !n.startsWith(BOOK) && !isGone(n) && (!shards || S.out.has(n) || enough(n, having(n))));
  next(soonMs);
  return {
    maxFile: 4 * KB * KB,   // a larger file does not go to strangers: it goes by the other places
    async list() {
      await ready();
      // a device that has the key and nothing else yet (a new one, or one after a loss) waits for the first look: to say "nothing is there" before anyone was asked would be untrue
      const none = () => !S.out.size && !alive().some(([, h]) => h.seen); if (none()) { let t; await Promise.race([run(), new Promise((r) => { t = setTimeout(r, FIRST_MS); })]); clearTimeout(t); if (none()) throw err(503, 'no device that holds has answered yet'); }
      const l = listed(); if (shards && !l.length && devices() < FEWEST) throw err(503, `this needs ${FEWEST} different people in your network`); return l;
    },
    async get(name) {
      await ready(); const here = await outGet(name); const gone = isGone(name); if (here || S.gone.has(`${name}|`)) return bare(here); const ids = having(name); if (!ids.length || (shards && !enough(name, ids))) return null;
      let t; const late = new Promise((_, no) => { t = setTimeout(() => no(err(503, 'the devices that hold it do not answer')), GET_MS); });
      try { if (shards) { const b = await Promise.race([gather(name), late]); if (b) return bare(b); if (gone) return null; throw new Error('too few of the devices that hold it answer'); } return await Promise.race([Promise.any(ids.map(async (id) => { const b = await readAt(id, name); if (!b || (learn(name, b), dead(name, b))) throw new Error('not there'); return bare(b); })), late]); } catch (e) { if (gone) return null; throw err(503, e.errors ? 'the devices that hold it do not answer' : e.message); } finally { clearTimeout(t); }
    },
    async putNew(name, bytes) {
      await ready(); if (bytes.length > MOST) throw err(413, 'too large for one piece'); if (name.length > PAD) throw err(400, 'that name is too long');
      if (shards && devices() < FEWEST) throw err(503, `this needs ${FEWEST} different people in your network`);
      const had = bare(await outGet(name)); if (had) { if (had.length === bytes.length && had.every((x, i) => x === bytes[i])) return; throw err(409, 'exists'); } if (having(name).length && !isGone(name) && (!shards || enough(name, having(name)))) throw err(409, 'exists');
      if (boxed + bytes.length > OUTBOX) throw err(507, 'what waits to be placed with others is as much as this device keeps'); await goneDrop(`${name}|`); const n8 = hex(crypto.getRandomValues(new Uint8Array(8))), head = n8 + markOf(proof(name, n8)), full = new Uint8Array(HEAD + bytes.length); for (let i = 0; i < HEAD; i++) full[i] = parseInt(head.slice(2 * i, 2 * i + 2), 16); full.set(bytes, HEAD); S.org.set(name, head); await outPut(name, full); soon();
    },
    async del(name) {
      await ready(); const ids = having(name), was = S.out.has(name); await outDrop(name); if (!ids.length && !was) return;
      const head = S.org.get(name), word = head && proof(name, head), can = word && markOf(word) === head.slice(16); await goneSet(`${name}|${head ? head.slice(16) : ''}`, { ids, no: [], at: now(), own: true, ...(can ? { word } : {}) }); soon();
    },
    /** for the person to see: holders found and answering, pieces, and those kept in all their copies */
    async state() {
      await ready(); const names = listed(), seen = (n) => copies(n, S.out.has(n) ? kept(n) : alive().filter(([, h]) => h.has.has(n) && now() - (h.proved || 0) < PROOF_MS).map(([id]) => id));   // what does not wait here was read back by the device that left it: for it, the word of holders that give back what they are asked for
      return { holders: alive().filter(([, h]) => h.seen).length, pieces: names.length, safe: names.filter((n) => seen(n) >= wantOf(n) && (!shards || escapes(n, fit(S.out.has(n) ? kept(n) : having(n), kOf(n))))).length, once: names.filter((n) => (shards ? seen(n) >= (kOf(n) || Infinity) : seen(n))).length, want, ...(shards ? { devices: devices(), fewest: FEWEST, need: now1(), far: fit(found(), now1() || 2).filter(friendsOf).length } : {}), old: S.old.length, said }; },
    /** look now, and wait for it (tests) */
    look: async () => { if (looking) await looking; const r = await run(); await olding; return r; },
    /** everything this device left is asked back from every holder, for so long and no longer: what is not taken away by then ends by itself */
    async wipe(ms = WIPE_MS) {
      await ready(); wiping = true; const end = Date.now() + ms, t = setTimeout(() => { for (const l of [...loose, ...[...lines.values()].map((x) => x.line)]) l.close(); }, ms); t.unref?.();
      try {
        for (const [n] of [...S.out]) await outDrop(n);
        await each(alive().map(([id]) => id), (id) => (Date.now() > end ? null : quiet((async () => { const { line } = await lineTo(id, true), h = S.holders.get(id); for (const w of (await line.list()).keys()) { if (Date.now() > end) return; await line.del(w, wordFor(id, w)); } h.has.clear(); h.put.clear(); h.ok.clear(); })())));
        await save();
      } finally { clearTimeout(t); wiping = false; }
    },
    /** every line is let go; the next look opens its own */
    rest() { paused = true; for (const l of [...loose]) l.close(); for (const l of lines.values()) l.line.close(); lines.clear(); },
    close() { over = true; clearTimeout(timer); for (const l of [...loose]) l.close(); for (const l of lines.values()) l.line.close(); lines.clear(); },
  };
}
