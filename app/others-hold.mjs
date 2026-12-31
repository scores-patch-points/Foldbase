// others-hold.mjs: a device holds sealed pieces for people it does not know. What it has is apart from everything of the person's (a store of its own), and what it answers is only this: with the pass of a box, what
// is in that box. No name, no key, no space: a box is the hash of a pass that its owner made for this holder alone.
//
// LIMITS come before everything: the room the person gave and what the device can spare; one box's share; bytes a day; calls at once; a day on which each piece ends unless it is left again. When the room shrinks, the
// oldest go first: the person's own use wins. A new box costs its sender some computing (relay-work.mjs), so that many boxes are not free.
// GIVING BACK. A box that names a holder of its own is tried now and then: a piece is left there and read back. While that works, the box may hold GIVES times as much here. A device that holds for nobody has the small box.
// WHAT IT CANNOT KNOW: whether what it holds is good. It is random bytes to anyone without the key.
// TYPED GAPS: every number in LIMITS is hand-set and none was measured on real use. Tried only between browsers on one computer, with a stand-in relay (app/e2e/others.mjs), never between networks or on the public relays.
import { readAsk, solve, ask, paysFor } from './relay-work.mjs';
import { sha256 } from './vendor/noble-secp256k1/hashes/sha2.js';
import { hex, b64, unb64 } from './others-meet.mjs';

const MB = 1024 * 1024, DAY = 86_400_000, te = new TextEncoder();
export const LIMITS = Object.freeze({ piece: MB, box: 50 * MB, gives: 10, boxObjects: 20_000, days: 30, dayBytes: 2048 * MB, lines: 24, waiting: 64, waitingBytes: 8 * MB, page: 4000, idleMs: 180_000, hiMs: 20_000, startBits: 16 });
export const sha = (t) => hex(sha256(typeof t === 'string' ? te.encode(t) : t));
export const boxOf = (pass) => sha(`foldbase-others-box/1|${pass}`);
const isHex = (s) => typeof s === 'string' && /^[0-9a-f]{64}$/.test(s), NAME = /^[A-Za-z0-9_-]{1,240}$/;   // regex-ok: formats of a key and of a sealed name
const err = (code, message) => Object.assign(new Error(message), { code });

/** the store. `backend`: as browser-store.mjs gives one, for this alone. `room()`: the most it may hold now, in bytes */
export async function makeShelf({ backend, room, limits = {}, now = Date.now } = {}) {
  const L = { ...LIMITS, ...limits }, at = new Map(), boxes = new Map(); let held = 0, coming = 0, day = 0, moved = 0;
  const key = (box, n) => `${box}.${n}`, stream = (k) => sha(k).slice(0, 40), boxOfKey = (k) => k.slice(0, 64);
  const count = (k, x) => { at.set(k, x); held += x.s; const b = boxOfKey(k), u = boxes.get(b) || { bytes: 0, n: 0 }; u.bytes += x.s; u.n++; boxes.set(b, u); };
  const uncount = (k) => { const x = at.get(k); if (!x) return; at.delete(k); held -= x.s; const b = boxOfKey(k), u = boxes.get(b); u.bytes -= x.s; if (!--u.n) boxes.delete(b); };
  for (const k of await backend.metaKeys()) if (k.startsWith('o|')) { const x = await backend.getMeta(k); if (x && Number.isFinite(x.s)) count(k.slice(2), x); }
  const backs = new Map(Object.entries((await backend.getMeta('backs')) || {})), vouched = new Set((await backend.getMeta('vouched')) || []);   // box -> { id, ok, n, hash, fails }; and the boxes, elsewhere, that this holder's owner says are theirs
  const saveBacks = () => backend.putMeta('backs', Object.fromEntries(backs));
  const drop = async (k) => { uncount(k); await backend.deleteStream(stream(k)); await backend.deleteMeta(`o|${k}`); };
  const most = (box) => L.box * (backs.get(box)?.ok ? L.gives : 1);
  const shelf = {
    limits: L, held: () => held, dump: () => [...at].map(([k, x]) => ({ box: boxOfKey(k), n: k.slice(65), size: x.s })), boxes: () => boxes.size, isNew: (box) => !boxes.has(box),
    async free() { return Math.max(0, await room() - held); },
    /** may `n` more bytes be moved today? The count is of this run and this day */
    spend(n) { const d = Math.floor(now() / DAY); if (d !== day) { day = d; moved = 0; } if (moved + n > L.dayBytes) return false; moved += n; return true; },
    list: (box) => [...at].filter(([k]) => boxOfKey(k) === box).map(([k, x]) => [k.slice(65), Math.max(0, Math.ceil((x.at + L.days * DAY - now()) / DAY))]),
    async get(box, n) { const k = key(box, n); if (!at.has(k)) return null; const [c] = await backend.chunks(stream(k)); if (!c) return null; const out = new Uint8Array(c.record.iv.length + c.record.ct.length); out.set(c.record.iv); out.set(c.record.ct, c.record.iv.length); return out; },
    async put(box, n, bytes) {
      const k = key(box, n), u = boxes.get(box) || { bytes: 0, n: 0 };
      if (bytes.length < 32 || bytes.length > L.piece) throw err('SIZE', 'a piece is 32 bytes to 1 MB'); if (at.has(k)) throw err('EXISTS', 'that is here already');
      if (u.bytes + bytes.length > most(box) || u.n >= L.boxObjects) throw err('FULL', 'this box is full');
      coming += bytes.length;
      try {
        if (held + coming > await room()) throw err('FULL', 'there is no more room here'); if (at.has(k)) throw err('EXISTS', 'that is here already');
        const x = { s: bytes.length, at: now() }; count(k, x);
        try { await backend.putMeta(`o|${k}`, x); await backend.putChunk(stream(k), 1, { iv: bytes.slice(0, 12), ct: bytes.slice(12) }, { replace: true }); } catch (e) { await drop(k).catch(() => {}); throw err('FULL', 'it could not be kept here'); }
      } finally { coming -= bytes.length; }
    },
    async del(box, n) { const k = key(box, n); if (!at.has(k)) return false; await drop(k); return true; },
    /** what has had its days ends; and while more is held than there is room for, the oldest */
    async sweep() {
      const all = [...at].sort((a, b) => a[1].at - b[1].at), top = await room();
      for (const [k, x] of all) if (x.at + L.days * DAY <= now() || held > top) await drop(k);
    },
    /** everything held for others is let go */
    async clear() { for (const k of [...at.keys()]) await drop(k); backs.clear(); await saveBacks(); },
    vouch: async (box) => { if (!isHex(box) || vouched.has(box)) return; vouched.add(box); await backend.putMeta('vouched', [...vouched].slice(-500)); }, vouches: (box) => vouched.has(box), vouchedFor: () => [...vouched],
    claim(box, id) { if (!isHex(id) || backs.get(box)?.id === id || (!backs.has(box) && backs.size >= 1000)) return; backs.set(box, { id, ok: false }); saveBacks().catch(() => {}); },
    /** one round of trying those who say they hold too. `call(id)` as makeMeet's; `mine`: this holder's own id, which vouches for nobody */
    async tryBacks(call, mine, most_ = 8) {
      const list = [...backs].filter(([b, c]) => c.id !== mine && boxes.has(b) && !(c.skip > 0 && c.skip--)).sort((a, b) => (a[1].tried || 0) - (b[1].tried || 0)).slice(0, most_);
      for (const [b] of backs) if (!boxes.has(b)) backs.delete(b);
      for (const [box, c] of list) {
        c.tried = now(); let line = null;
        try {
          line = holderClient(await call(c.id)); await line.hi(sha(`foldbase-others-back/1|${box}|${c.id}|${mine}`));
          if (!(await line.vouches(box))) { c.ok = false; delete c.n; } else if (!c.n) { const bytes = crypto.getRandomValues(new Uint8Array(16384)), n = `back-${sha(bytes).slice(0, 24)}`; await line.put(n, bytes); c.n = n; c.hash = sha(bytes); }   // counted from the next round, when it has been kept for a while
          else { const got = await line.get(c.n); c.ok = !!got && sha(got) === c.hash; if (!c.ok) delete c.n; }
          c.fails = 0; c.up = now();
        } catch { c.fails = Math.min(8, (c.fails || 0) + 1); c.skip = 2 ** c.fails - 1; if (now() - (c.up || 0) > 7 * DAY) c.ok = false; }   // off for a while is not refusing: it counts for a week more
        finally { line?.close(); }
      }
      await saveBacks();
    },
  };
  return shelf;
}

/** answer one stranger over one line, until it goes, is quiet for too long, or asks for too much */
export function serveStranger(channel, shelf, { now = Date.now } = {}) {
  const L = shelf.limits; let box = null, paid = false, waiting = 0, bytes = 0, work = Promise.resolve(), idle = setTimeout(() => channel.close(), L.hiMs); idle.unref?.();
  const stay = () => { clearTimeout(idle); idle = setTimeout(() => channel.close(), L.idleMs); idle.unref?.(); };
  async function answer(m) {
    if (m.t === 'hi') {
      if (box || !isHex(m.pass)) throw err('BAD', 'say it once'); box = boxOf(m.pass); stay(); if (m.back) shelf.claim(box, m.back);
      return { days: L.days, piece: L.piece, ...(shelf.isNew(box) ? { work: ask(L.startBits, now()) } : {}) };
    }
    if (!box) throw err('BAD', 'say hi first'); stay();
    if (m.t === 'list') { const all = shelf.list(box).sort((a, b) => (a[0] < b[0] ? -1 : 1)), from = typeof m.after === 'string' ? all.filter(([n]) => n > m.after) : all, v = from.slice(0, L.page); if (!shelf.spend(v.length * 200)) throw err('LATER', 'this device has moved all it may today'); return { v, more: from.length > v.length }; }   // in parts: a whole box's names are longer than one message may be
    if (m.t === 'vouch') return { v: shelf.vouches(String(m.box)) };
    if (m.t === 'pay') { paid ||= paysFor(m.w, { box, name: 'start', size: 0, bits: L.startBits, now: now() }); return { v: paid }; }
    if (typeof m.n !== 'string' || !NAME.test(m.n)) throw err('BAD', 'that is no name');
    if (m.t === 'get') { const b = await shelf.get(box, m.n); if (b && !shelf.spend(b.length)) throw err('LATER', 'this device has moved all it may today'); return { b: b ? b64(b) : null }; }
    if (m.t === 'del') return { v: await shelf.del(box, m.n) };
    if (m.t === 'put') {
      if (shelf.isNew(box) && !paid) throw err('WORK', 'a new box costs some work'); let b; try { b = unb64(m.b); } catch { throw err('BAD', 'that is no piece'); }
      if (!shelf.spend(b.length)) throw err('LATER', 'this device has moved all it may today'); await shelf.put(box, m.n, b); return {};
    }
    throw err('BAD', 'not understood');
  }
  channel.onMessage((text) => {
    let m; try { m = JSON.parse(text); } catch { return channel.close(); }
    if (!m || typeof m !== 'object' || !Number.isSafeInteger(m.i) || ++waiting > L.waiting || (bytes += text.length) > L.waitingBytes) return channel.close();
    work = work.then(async () => { let r; try { r = await answer(m); } catch (e) { r = { e: e.code || 'FAIL', m: e.code ? e.message : 'it did not work here' }; } waiting--; bytes -= text.length; channel.send(JSON.stringify({ i: m.i, ...r })); });   // one at a time
  });
  channel.onClose?.(() => clearTimeout(idle));
}

/** the other end: what a device asks of one that holds for it. No answer in `waitMs` ends the line */
export function holderClient(channel, { waitMs = 45_000 } = {}) {
  let n = 0, over = false; const pending = new Map(); let box = '', work = null;
  const end = () => { over = true; for (const p of pending.values()) p.no(err('GONE', 'the line went')); pending.clear(); };
  channel.onMessage((t) => { let m; try { m = JSON.parse(t); } catch { return; } const p = m && pending.get(m.i); if (!p) return; pending.delete(m.i); clearTimeout(p.t); if (m.e) p.no(err(String(m.e), String(m.m).slice(0, 200))); else p.ok(m); });
  channel.onClose?.(end);
  const say = (o) => new Promise((ok, no) => { if (over) return no(err('GONE', 'the line went')); const i = ++n, t = setTimeout(() => { pending.delete(i); no(err('GONE', 'no answer')); channel.close(); }, waitMs); t.unref?.(); pending.set(i, { ok, no, t }); channel.send(JSON.stringify({ i, ...o })); });
  return {
    get open() { return !over; }, close: () => { channel.close(); end(); },
    async hi(pass, back) { box = boxOf(pass); const r = await say({ t: 'hi', pass, ...(back ? { back } : {}) }); work = r.work ? readAsk(r.work) : null; return { days: Number(r.days) || 0 }; },
    async list() {
      const out = new Map(); let after;
      for (let i = 0; i < 8; i++) { const r = await say({ t: 'list', ...(after ? { after } : {}) }); for (const x of Array.isArray(r.v) ? r.v : []) if (Array.isArray(x) && typeof x[0] === 'string' && NAME.test(x[0]) && Number.isFinite(x[1])) { out.set(x[0], x[1]); after = x[0]; } if (!r.more) break; }
      return out;
    },
    async get(name) { const b = (await say({ t: 'get', n: name })).b; return typeof b === 'string' ? unb64(b) : null; },
    async put(name, bytes) {
      if (work) { const w = await solve({ box, name: 'start', size: 0, ...work, most: 20 }); if (!w || !(await say({ t: 'pay', w })).v) throw err('WORK', 'it asks for more work than this device will do'); work = null; }
      await say({ t: 'put', n: name, b: b64(bytes) });
    },
    del: async (name) => (await say({ t: 'del', n: name })).v === true,
    vouches: async (b) => (await say({ t: 'vouch', box: b })).v === true,
  };
}
