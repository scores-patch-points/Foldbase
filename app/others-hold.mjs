// others-hold.mjs: a device holds sealed pieces for people it does not know. What it has is apart from everything of the person's (a store of its own), and what it answers is only this: with the pass of a box, what
// is in that box. No name, no key, no space: a box is the hash of a pass that its owner made for this holder alone, and of the key the holder was called by.
//
// LIMITS come before everything: the room the person gave and what the device can spare; one box's share; bytes a day; lines at once; a day on which each piece ends unless it is asked to stay. When the room shrinks,
// the oldest go first: the person's own use wins. A new box costs its sender some computing (relay-work.mjs). An answer is made only when the one before it has been taken, so a stranger who does not read costs nothing.
// PEOPLE THE PERSON KNOWS (others.mjs) call it by a key only they were told. They have the same limits as anyone, and what strangers left makes way for theirs, when the room shrinks and when it is full.
// WHO MAY DELETE. Only the device that left a piece: it left the hash of a word with it, and says the word. The others with the pass (every device of the space) read, add and ask it to stay, and cannot take it away.
// GIVING BACK. A box may name a key its owner holds for others under. Pieces are left there and read back, one more each time, and the box has room here for GIVES times what has been seen to be kept there.
// WHAT IT CANNOT KNOW: whether what it holds is good. It is random bytes to anyone without the key.
// TYPED GAPS: every number in LIMITS is hand-set and none was measured on real use. Many boxes from one person look like many people. app/test/others-attacks.test.mjs has the attacks this was changed for (31 Dec 2026).
import { readAsk, solve, ask, paysFor } from './relay-work.mjs';
import { sha256 } from './vendor/noble-secp256k1/hashes/sha2.js';
import { hex, b64, unb64 } from './others-meet.mjs';

const KB = 1024, MB = KB * KB, DAY = 86_400_000, te = new TextEncoder();
/** the only sizes a piece has */
export const SIZES = [16 * KB, 64 * KB, 256 * KB, MB];
export const LIMITS = Object.freeze({ sizes: SIZES, box: 50 * MB, gives: 16, probes: 12, boxObjects: 5000, objects: 50_000, days: 30, dayBytes: 2048 * MB, boxDay: 32 * MB, lists: 200, probeDay: 256 * MB, asks: 1000, lines: 24, waiting: 64, waitingBytes: 8 * MB, page: 2000, idleMs: 180_000, hiMs: 40_000, stallMs: 60_000, startBits: 16, backs: 200 });
export const sha = (t) => hex(sha256(typeof t === 'string' ? te.encode(t) : t));
/** the box a pass opens at the holder called by the key `at` */
export const boxOf = (pass, at = '') => sha(`foldbase-others-box/2|${at}|${pass}`);
/** what is left with a piece, so that only who knows the word can take it away */
export const markOf = (word) => sha(`foldbase-others-mark/1|${word}`);
const isHex = (s) => typeof s === 'string' && /^[0-9a-f]{64}$/.test(s), NAME = /^[A-Za-z0-9_-]{1,240}$/;   // regex-ok: formats of a key and of a sealed name
const err = (code, message) => Object.assign(new Error(message), { code });

/** the store. `backend`: as browser-store.mjs gives one, for this alone. `room()`: the most it may hold now, in bytes */
export async function makeShelf({ backend, room, limits = {}, now = Date.now, kin = () => [] } = {}) {
  const L = { ...LIMITS, ...limits }, boxes = new Map(), busy = new Map(); let held = 0, count = 0, day = 0, moved = 0, movedNew = 0, probed = 0; const today = new Map();   // boxes: box -> { bytes, since, at: name -> { s, at, k } }
  const key = (box, n) => `${box}.${n}`, stream = (k) => sha(k).slice(0, 40);
  const add = (box, n, x) => { const u = boxes.get(box) || { bytes: 0, since: x.at, at: new Map() }; u.at.set(n, x); u.bytes += x.s; u.since = Math.min(u.since, x.at); u.names = null; boxes.set(box, u); held += x.s; count++; };
  const lose = (box, n) => { const u = boxes.get(box), x = u && u.at.get(n); if (!x) return false; u.at.delete(n); u.names = null; u.bytes -= x.s; held -= x.s; count--; if (!u.at.size) boxes.delete(box); return true; };
  /** one thing at a time for one piece: a removal waits for the write it would otherwise overtake */
  const alone = (k, f) => { const p = (busy.get(k) || Promise.resolve()).then(f, f), done = p.then(() => {}, () => {}); busy.set(k, done); done.then(() => { if (busy.get(k) === done) busy.delete(k); }); return p; };
  const known = new Set();
  for (const k of await backend.metaKeys()) if (k.startsWith('o|')) { const x = await backend.getMeta(k); if (x && Number.isFinite(x.s)) { add(k.slice(2, 66), k.slice(67), x); known.add(stream(k.slice(2))); } }
  for (const s of await backend.streams()) if (!known.has(s)) await backend.deleteStream(s);   // bytes nothing counts: a write that was cut off
  const backs = new Map(Object.entries((await backend.getMeta('backs')) || {})), vouched = new Map(Object.entries((await backend.getMeta('vouched')) || {}));   // box -> { id, kept: [{ n, h, s }], fails, skip }; and key of this device -> the one box, elsewhere, it was made for
  const near = new Map(((await backend.getMeta('near')) || []).filter(Array.isArray));   // box -> the key it came by: of people the person knows, for as long as that key is one of `kin()`, the keys they are told now
  const isKnown = (box) => near.has(box) && kin().includes(near.get(box));
  const saveBacks = () => backend.putMeta('backs', Object.fromEntries(backs));
  const drop = (box, n) => alone(key(box, n), async () => { const was = lose(box, n), k = key(box, n); await backend.deleteStream(stream(k)); await backend.deleteMeta(`o|${k}`); return was; });
  const most = (box) => L.box + L.gives * (backs.get(box)?.kept || []).reduce((a, x) => a + x.s, 0);
  const newDay = (d = Math.floor(now() / DAY)) => { if (d !== day) { day = d; moved = 0; movedNew = 0; probed = 0; today.clear(); } }, probe = (n) => { newDay(); if (probed + n > L.probeDay) return false; probed += n; return true; };
  const shelf = {
    limits: L, held: () => held, count: () => count, boxes: () => boxes.size, isNew: (box) => !boxes.has(box), dump: () => [...boxes].flatMap(([box, u]) => [...u.at].map(([n, x]) => ({ box, n, size: x.s }))),
    async known(box, at) { if (near.get(box) === at) return; near.set(box, at); await backend.putMeta('near', [...near].slice(-5000)); }, isKnown,
    async free() { return count >= L.objects ? 0 : Math.max(0, await room() - held); },
    /** may `n` more bytes be moved today for this box? Those who have been here less than a day have half of the day between them, so that newcomers cannot use up what the others need; and no box has more than its share: three times what it holds, for what comes and for what goes apart, and `lists` readings of its names. The count is of this run and this day */
    spend(n, box, kind = 'get') {
      const d = Math.floor(now() / DAY), u = boxes.get(box), young = !u || now() - u.since < DAY; newDay(d); const of = `${kind}|${box}`, own = (today.get(of) || 0) + n;
      if (n && own > (kind === 'list' ? Math.max(MB, L.lists * 200 * (u?.at.size || 0)) : Math.max(L.boxDay, 3 * (u?.bytes || 0)))) return false;
      if (moved + n > L.dayBytes || (young && movedNew + n > L.dayBytes / 2)) return false; moved += n; if (young) movedNew += n; if (n) today.set(of, own); return true;
    },
    /** names in order, from the one after `after`, and the days each has left */
    list(box, after = '', many = Infinity) {
      const u = boxes.get(box); if (!u) return []; const all = (u.names ||= [...u.at.keys()].sort()); let a = 0, b = all.length; while (a < b) { const m = (a + b) >> 1; if (all[m] > after) b = m; else a = m + 1; }
      return all.slice(a, a + many).map((n) => [n, Math.max(0, Math.ceil((u.at.get(n).at + L.days * DAY - now()) / DAY))]);
    },
    async get(box, n) { if (!boxes.get(box)?.at.has(n)) return null; const [c] = await backend.chunks(stream(key(box, n))); if (!c) return null; const out = new Uint8Array(c.record.iv.length + c.record.ct.length); out.set(c.record.iv); out.set(c.record.ct, c.record.iv.length); return out; },
    put: (box, n, bytes, mark = '') => alone(key(box, n), async () => {
      if (L.sizes ? !L.sizes.includes(bytes.length) : bytes.length < 32 || bytes.length > MB) throw err('SIZE', 'that is not a size a piece has');
      let top = await room();
      // for someone the person knows, what strangers left makes way, the oldest first, and no more of it than is needed
      if (isKnown(box) && !boxes.get(box)?.at.has(n) && (boxes.get(box)?.bytes || 0) + bytes.length <= most(box) && bytes.length <= top) { for (const x of held + bytes.length > top || count >= L.objects ? [...boxes].filter(([b]) => !isKnown(b)).flatMap(([b, u]) => [...u.at].map(([m, o]) => ({ b, m, at: o.at }))).sort((a, b) => a.at - b.at) : []) { if (held + bytes.length <= top && count < L.objects) break; await drop(x.b, x.m); } top = await room(); }
      const u = boxes.get(box);   // nothing is waited for from here until it is counted
      if (u?.at.has(n)) throw err('EXISTS', 'that is here already'); if ((u?.bytes || 0) + bytes.length > most(box) || (u?.at.size || 0) >= L.boxObjects) throw err('FULL', 'this box is full'); if (held + bytes.length > top || count >= L.objects) throw err('FULL', 'there is no more room here');
      const k = key(box, n), x = { s: bytes.length, at: now(), k: mark }; add(box, n, x);
      try { await backend.putMeta(`o|${k}`, x); await backend.putChunk(stream(k), 1, { iv: bytes.slice(0, 12), ct: bytes.slice(12) }, { replace: true }); } catch (e) { lose(box, n); await backend.deleteStream(stream(k)).catch(() => {}); await backend.deleteMeta(`o|${k}`).catch(() => {}); throw err('FULL', 'it could not be kept here'); }
    }),
    /** taken away by who left it. '' | 'none' | 'not yours' */
    async del(box, n, word) { const x = boxes.get(box)?.at.get(n); if (!x) return 'none'; if (!x.k || markOf(word) !== x.k) return 'not yours'; await drop(box, n); return ''; },
    /** its days begin again */
    stay: (box, n) => alone(key(box, n), async () => { const x = boxes.get(box)?.at.get(n); if (!x) return false; if (now() - x.at > DAY) { x.at = now(); await backend.putMeta(`o|${key(box, n)}`, x); } return true; }),
    /** what has had its days ends; and while more is held than there is room for, the oldest */
    async sweep() {
      const all = [...boxes].flatMap(([box, u]) => [...u.at].map(([n, x]) => ({ box, n, at: x.at }))).sort((a, b) => isKnown(a.box) - isKnown(b.box) || a.at - b.at), top = await room();
      for (const x of all) if (x.at + L.days * DAY <= now() || held > top) await drop(x.box, x.n);
      for (const b of backs.keys()) if (!boxes.has(b)) backs.delete(b);
      const gone = [...near.keys()].filter((b) => !boxes.has(b)); if (gone.length) { for (const b of gone) near.delete(b); await backend.putMeta('near', [...near]); }
    },
    /** everything held for others is let go */
    async clear() { for (const x of shelf.dump()) await drop(x.box, x.n); await Promise.all(busy.values()); backs.clear(); await saveBacks(); },
    /** the key `at` was made for this box alone: under it, and under no other, this device says the box is its own */
    vouch: async (at, box) => { if (vouched.get(at) === box) return; vouched.delete(at); vouched.set(at, box); while (vouched.size > 200) vouched.delete(vouched.keys().next().value); await backend.putMeta('vouched', Object.fromEntries(vouched)); }, vouches: (at, box) => vouched.get(at) === box, vouchedFor: () => [...vouched.values()],
    claim(box, id) { const c = backs.get(box); if (!isHex(id) || !boxes.has(box) || (c && c.id === id) || [...backs.values()].some((x) => x.id === id)) return;
      if (!c && backs.size >= L.backs) { const [worst] = [...backs].sort((a, b) => (b[1].fails || 0) - (a[1].fails || 0)); if (!((worst[1].fails || 0) >= 3)) return; backs.delete(worst[0]); }   // one that never answers makes way
      backs.set(box, { id, kept: [] }); saveBacks().catch(() => {}); },
    /** one round of trying those who say they hold too: one piece is read back, and then one more left. `call(id)` as makeMeet's; `mine`: this holder's own id; `ok()`: may it go on */
    async tryBacks(call, mine, many = 8, ok = () => true) {
      const list = [...backs].filter(([b, c]) => c.id !== mine && boxes.has(b) && !(c.skip > 0 && c.skip--)).sort((a, b) => (a[1].tried || 0) - (b[1].tried || 0)).slice(0, many);
      const off = (c) => { c.fails = Math.min(8, (c.fails || 0) + 1); c.skip = 2 ** c.fails - 1; };
      for (const [box, c] of list) {
        if (!ok()) break; c.tried = now(); let line = null; c.kept ||= [];
        try {
          line = holderClient(await call(c.id)); await line.hi(sha(`foldbase-others-back/1|${box}|${c.id}|${mine}`));
          if (!(await line.vouches(box))) { c.kept = []; off(c); continue; }
          const x = c.kept[Math.floor(Math.random() * c.kept.length)];
          if (x && !probe(x.s)) break;
          if (x) { const got = await line.get(x.n).catch((e) => { if (e.code === 'GONE' || e.code === 'LATER') throw e; return null; }); if (!got || sha(got) !== x.h) { c.kept = []; off(c); continue; } }
          if (c.kept.length < L.probes && ok() && probe(MB)) { const bytes = new Uint8Array(MB); for (let i = 0; i < MB; i += 65536) crypto.getRandomValues(bytes.subarray(i, i + 65536)); const h = sha(bytes), n = `p${h.slice(0, 40)}`; await line.put(n, bytes, h); c.next = { n, h, s: MB }; }
          if (c.was) c.kept.push(c.was); c.was = c.next; delete c.next;   // counted from the round after, when it has been kept for a while
          c.fails = 0; c.up = now();
        } catch (e) { if (!ok()) break; if (e.code === 'LATER') c.skip = 6; else off(c); if (now() - (c.up || 0) > 7 * DAY) c.kept = []; }   // off for a while is not refusing: it counts for a week more
        finally { line?.close(); }
      }
      await saveBacks();
    },
  };
  return shelf;
}

/** answer one stranger over one line, until it goes, is quiet for too long, or asks for too much. `at`: the key it called; `known`: that key is the one people the person knows were told. -> { last(), holds() }: when it last asked, and whether it has anything here */
export function serveStranger(channel, shelf, { at = '', known = false, now = Date.now } = {}) {
  const L = shelf.limits; let box = null, back = null, paid = false, waiting = 0, bytes = 0, work = Promise.resolve(), over = false, last = now(), idle = null, minute = 0, asked = 0;
  const close = () => { over = true; clearTimeout(idle); channel.close(); }, holds = () => !!box && !shelf.isNew(box);
  const until = (ms) => { clearTimeout(idle); idle = setTimeout(close, ms); idle.unref?.(); }; until(L.hiMs);
  const stay = () => { last = now(); if (paid || holds()) until(L.idleMs); };   // one that has nothing here and has paid nothing has only its first time
  const moves = (n, kind) => { if (!shelf.spend(n, box, kind)) throw err('LATER', 'this device has moved all it may today'); };
  async function answer(m) {
    if (m.t === 'hi') {
      if (box || !isHex(m.pass)) throw err('BAD', 'say it once'); box = boxOf(m.pass, at); if (isHex(m.back)) back = m.back; stay(); if (back && holds()) shelf.claim(box, back);
      return { days: L.days, ...(shelf.isNew(box) ? { work: ask(L.startBits, now()) } : {}) };
    }
    if (!box) throw err('BAD', 'say hi first'); stay();
    if (m.t === 'list') { const got = shelf.list(box, typeof m.after === 'string' ? m.after : '', L.page + 1), v = got.slice(0, L.page); moves(v.length * 200, 'list'); return { v, more: got.length > v.length }; }   // in parts: a whole box's names are longer than one message may be
    if (m.t === 'vouch') return { v: typeof m.box === 'string' && shelf.vouches(at, m.box) };
    if (m.t === 'pay') { paid ||= paysFor(m.w, { box, name: 'start', size: 0, bits: L.startBits, now: now() }); stay(); return { v: paid }; }
    if (typeof m.n !== 'string' || !NAME.test(m.n)) throw err('BAD', 'that is no name');
    if (m.t === 'get') { const b = await shelf.get(box, m.n); if (b) moves(b.length); return { b: b ? b64(b) : null }; }
    if (m.t === 'del') return { v: await shelf.del(box, m.n, typeof m.w === 'string' ? m.w : '') };
    if (m.t === 'stay') return { v: await shelf.stay(box, m.n) };
    if (m.t === 'put') {
      if (shelf.isNew(box) && !paid) throw err('WORK', 'a new box costs some work'); if (!isHex(m.k) || typeof m.b !== 'string') throw err('BAD', 'that is no piece'); let b; try { b = unb64(m.b); } catch { throw err('BAD', 'that is no piece'); }
      moves(b.length, 'put'); if (known) await shelf.known(box, at); await shelf.put(box, m.n, b, m.k); if (back) shelf.claim(box, back); return {};
    }
    throw err('BAD', 'not understood');
  }
  channel.onMessage((text) => {
    if (over) return; let m; try { m = JSON.parse(text); } catch { return close(); }
    if (!m || typeof m !== 'object' || !Number.isSafeInteger(m.i) || ++waiting > L.waiting || (bytes += text.length) > L.waitingBytes) return close();
    work = work.then(async () => {
      const at = Math.floor(Date.now() / 60_000); if (at !== minute) { minute = at; asked = 0; } if (++asked > L.asks) await new Promise((r) => setTimeout(r, 50));   // many questions in one minute: answered, and slowly
      if (over) return; let r; try { r = await answer(m); } catch (e) { r = { e: e.code || 'FAIL', m: e.code ? e.message : 'it did not work here' }; } if (over) return;
      // the next is begun only when this one has been taken; a line on which nothing moves is closed
      let t; const stalled = new Promise((ok) => { t = setTimeout(() => ok(true), L.stallMs); t.unref?.(); }); const stuck = await Promise.race([Promise.resolve(channel.send(JSON.stringify({ i: m.i, ...r }))).then(() => false), stalled]); clearTimeout(t); if (stuck) close();
      waiting--; bytes -= text.length;
    });
  });
  channel.onClose?.(() => { over = true; clearTimeout(idle); });
  return { last: () => last, holds };
}

/** the other end: what a device asks of one that holds for it, and believes nothing about the form of the answer. No answer in `waitMs` ends the line */
export function holderClient(channel, { waitMs = 45_000 } = {}) {
  let n = 0, over = false; const pending = new Map(); let box = '', work = null, refused = false; const at = channel.calledAt || '';
  const end = () => { over = true; for (const p of pending.values()) { clearTimeout(p.t); p.no(err('GONE', 'the line went')); } pending.clear(); };
  channel.onMessage((t) => {
    let m; try { m = JSON.parse(t); } catch { return; } const p = m && typeof m === 'object' && pending.get(m.i); if (!p) return; pending.delete(m.i); clearTimeout(p.t);
    if (m.e !== undefined && m.e !== null) p.no(err(typeof m.e === 'string' ? m.e.slice(0, 20) : 'FAIL', typeof m.m === 'string' ? m.m.slice(0, 200) : 'refused')); else p.ok(m);
  });
  channel.onClose?.(end);
  const say = (o) => new Promise((ok, no) => { if (over) return no(err('GONE', 'the line went')); const i = ++n, t = setTimeout(() => { pending.delete(i); no(err('GONE', 'no answer')); channel.close(); }, waitMs); t.unref?.(); pending.set(i, { ok, no, t }); channel.send(JSON.stringify({ i, ...o })); });
  return {
    get open() { return !over; }, close: () => { channel.close(); end(); }, net: channel.net || (async () => ''),
    async hi(pass, back) { box = boxOf(pass, at); const r = await say({ t: 'hi', pass, ...(back ? { back } : {}) }); work = r.work ? readAsk(r.work) : null; },
    async list() {
      const out = new Map(); let after;
      for (let i = 0; i < 4 && out.size < 5000; i++) { const r = await say({ t: 'list', ...(after ? { after } : {}) }); for (const x of (Array.isArray(r.v) ? r.v : []).slice(0, 5000)) if (Array.isArray(x) && typeof x[0] === 'string' && NAME.test(x[0]) && Number.isFinite(x[1])) { out.set(x[0], x[1]); after = x[0]; } if (r.more !== true) break; }
      return out;
    },
    async get(name) { const b = (await say({ t: 'get', n: name })).b; if (typeof b !== 'string') return null; try { return unb64(b); } catch { return null; } },
    /** `mark`: markOf the word that takes it away again */
    async put(name, bytes, mark) {
      if (refused) throw err('WORK', 'it takes no work'); if (work) { const w = await solve({ box, name: 'start', size: 0, ...work, most: 18 }); if (!w || (await say({ t: 'pay', w })).v !== true) { refused = true; throw err('WORK', 'it asks for more work than this device will do'); } work = null; }
      await say({ t: 'put', n: name, b: b64(bytes), k: mark });
    },
    /** '' when it is gone (or never was there), else why not */
    del: async (name, word) => { const v = (await say({ t: 'del', n: name, w: word })).v; return v === '' || v === 'none' ? '' : 'not yours'; },
    stay: async (name) => (await say({ t: 'stay', n: name })).v === true,
    vouches: async (b) => (await say({ t: 'vouch', box: b })).v === true,
  };
}
