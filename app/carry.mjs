// carry.mjs: THE COMMON CARRY. Every node, on one beat, posts the same number of sealed cells of one size to a place and takes the same number back, whether it has anything to say or not.
//
// WHAT A TICK CARRIES, in order: this node's own cells (never all the slots: one is always kept for the rest), then cells it picked up elsewhere and passes on to a place it did not take them from, then
// dummies (random bytes: a sealed cell is random bytes to anyone without its key, envelope.mjs, so no holder, this node included, can tell a stranger's piece from a dummy). One POST and one GET a tick.
//
// WHAT A HOLDER OF A CELL LEARNS: its size (always CELL) and the hour it lapses. No name, no key id, no writer, no recipient. Only a device with the space's key can tell a cell is for it.
// WHAT THIS NODE HOLDS OF OTHERS: cells in memory, at most `hold`, gone at their hour. Never written to disk, never part of a log, never listed.
// THE SCHEDULE is wall-clock beats that everyone shares (commons-cover.mjs BASE_MS), a slip of up to JITTER_MS, a place drawn evenly at random each tick. Nothing about it follows what this device did or what a
// place answered. No new cryptography: the envelope (envelope.mjs), sha256 and the relay's work (relay-work.mjs).
import { BASE_MS, JITTER_MS } from './commons-cover.mjs';
import { seal, open, fits, OVERHEAD } from './keys/ins-figure/envelope.mjs';
import { importKey, handleOf } from './net.mjs';
import { sha256 } from './vendor/pharos/core.mjs';
import { CELL, RECORD, QUANTUM, TAKE_MOST, hourAt, hex, random } from './carry-store.mjs';
import { readAsk, solve } from './relay-work.mjs';

/** the most a device may use in a day for this, whoever else takes part (the owner's figure, 23 Dec 2026). The profiles are made to fit under it by their beat and their `read`, never by stopping when it
 *  is reached or by looking at what this device did: either would show on the wire. */
export const DAY_MOST = 50_000_000;
/** what a person may choose. Typed gaps: none is measured on real traffic. `beat` in ms; `send` and `read` are cells a tick. */
export const PROFILES = Object.freeze({
  normal: Object.freeze({ beat: 5 * BASE_MS, send: 2, read: 32 }),
  metered: Object.freeze({ beat: 15 * BASE_MS, send: 2, read: 16 }),
  off: Object.freeze({ beat: 0, send: 0, read: 0 }),
});
const HTTP = 1500;   // typed gap: about what one request and its answer add around the cells
/** a day of it, per device, open all day. What is read follows how many devices post, up to `read` a turn: `devices` says for how many. */
export function perDay(p, devices = 4) {
  if (!p.beat) return { ticks: 0, requests: 0, up: 0, down: 0, bytes: 0 };
  const ticks = Math.floor(86_400_000 / p.beat), got = Math.min(p.read, Math.max(QUANTUM, devices * p.send)), up = ticks * p.send * RECORD, down = ticks * (8 + got * RECORD);
  const requests = ticks * (1 + Math.ceil(got / TAKE_MOST));
  return { ticks, requests, up, down, bytes: up + down + requests * HTTP };
}
const PLAIN = CELL - OVERHEAD, AAD = 'eodb-carry/1', TTL_HOURS = 2;
const FIRST_WAIT = 8, MOST_WAIT = 60, GIVE_UP_HOURS = 24;   // typed gaps: turns before a piece nobody has answered for is sealed and sent again (doubling up to MOST_WAIT), and for how long
const MOST_PIECES = 48, PENDING_MOST = 256, KEPT_OBJECTS = 1024, SEEN_MOST = 20000, HOLD = 512;   // typed gaps: hand-set ceilings
const te = new TextEncoder(), td = new TextDecoder();
const trim = (m, most) => { while (m.size > most) m.delete(m.keys().next().value); };

export function makeCarry(o = {}) {
  const relays = [...(o.relays || [])].map((r) => r.replace(/\/+$/, ''));
  const P = o.profile ? (typeof o.profile === 'string' ? PROFILES[o.profile] : o.profile) : PROFILES.normal;
  const send = o.send ?? P.send, read = o.read ?? P.read, beat = o.beat ?? P.beat, jitter = o.jitter ?? Math.min(JITTER_MS, beat / 2), holdMost = o.hold ?? HOLD;
  const wire = o.fetch || ((u, x) => fetch(u, { ...x, signal: AbortSignal.timeout(15000) })), now = o.now || Date.now, rand = o.rand || (() => globalThis.crypto.getRandomValues(new Uint32Array(1))[0] / 4294967296);
  const where = o.placeRand || rand, pick = (list) => list[Math.floor(where() * list.length)];   // the place has its own draw, so what is waiting cannot move the schedule of places
  const spaces = new Map();   // space key hex -> { key: Promise<handle>, got: name -> bytes, parts, sent: name -> hour, carrier }
  const held = new Map();     // hash -> { record, exp, from: Set(place), passed }   (other people's, or nobody's: cannot be told)
  const seen = new Map();     // hash -> hour
  const queue = [];           // own records waiting: { record, hash, exp }
  const cursors = new Map();
  const count = { ticks: 0, own: 0, carried: 0, dummies: 0, errors: 0, opened: 0, tooBig: 0 };
  let timer = null, running = false;

  const space = (keyHex) => {
    let s = spaces.get(keyHex);
    if (s) return s;
    s = { key: importKey(hex(sha256(te.encode(`eodb-carry-key/1|${keyHex}`)))).then(handleOf), got: new Map(), parts: new Map(), pending: new Map(), done: new Map(), acks: new Set() };
    s.carrier = {
      maxFile: 1,   // files do not go this way: a cell is 4 KiB and a turn carries one of one's own
      async list() { return [...new Set([...s.got.keys(), ...s.done.keys(), ...s.pending.keys()])]; },
      async get(n) { const b = s.got.get(n) || s.pending.get(n)?.bytes; return b ? Uint8Array.from(b) : null; },
      async putNew(n, bytes) {
        if (s.got.has(n) || s.done.has(n) || s.pending.has(n)) return;
        if (pieces(n, bytes.length) > MOST_PIECES) { count.tooBig++; s.done.set(n, 1); trim(s.done, KEPT_OBJECTS); return; }   // too large for this way: it goes by the others, and is not offered again each pass
        if (s.pending.size >= PENDING_MOST) throw Object.assign(new Error('the carry has as much waiting as it takes'), { status: 507 });
        s.pending.set(n, { bytes: Uint8Array.from(bytes), next: 0, wait: FIRST_WAIT, until: hourAt(now()) + GIVE_UP_HOURS });
      },
    };
    spaces.set(keyHex, s);
    return s;
  };

  const headOf = (n, i, of, len) => te.encode(JSON.stringify({ o: n, i, n: of, s: len }));
  const roomFor = (n, len) => PLAIN - 2 - headOf(n, 9999, 9999, len).length;
  const pieces = (n, len) => (roomFor(n, len) < 1 ? Infinity : Math.max(1, Math.ceil(len / roomFor(n, len))));
  const idOf = (n) => hex(sha256(te.encode(n))).slice(0, 24);
  /** a sealed record holding `head` and `data` */
  async function sealed(s, head, data) {
    const k = await s.key, exp = hourAt(now()) + TTL_HOURS, plain = new Uint8Array(PLAIN);
    new DataView(plain.buffer).setUint16(0, head.length); plain.set(head, 2); plain.set(data, 2 + head.length);
    const record = new Uint8Array(RECORD); new DataView(record.buffer).setUint32(0, exp); record.set(await seal(plain, { key: k.key, tag: k.tag, aad: AAD, name: String(exp) }), 4);
    return { record, exp, hash: hex(sha256(record.subarray(4))) };
  }
  /** what goes out as one's own next: first what has been received (so that its sender stops), then the piece longest due that nobody has answered for. SENT UNTIL ANSWERED: a fresh seal each time. */
  async function refill() {
    if (queue.length) return;
    for (const s of spaces.values()) {
      if (s.acks.size) { const ids = [...s.acks].slice(0, 100); for (const i of ids) s.acks.delete(i); queue.push(await sealed(s, te.encode(JSON.stringify({ a: ids })), new Uint8Array(0))); return; }
    }
    let due = null;
    for (const s of spaces.values()) for (const [n, p] of s.pending) {
      if (p.until <= hourAt(now())) { s.pending.delete(n); continue; }
      if (p.next <= count.ticks && (!due || p.next < due.p.next)) due = { s, n, p };
    }
    if (!due) return;
    const { s, n, p } = due, of = pieces(n, p.bytes.length), room = roomFor(n, p.bytes.length);
    for (let i = 0; i < of; i++) queue.push(await sealed(s, headOf(n, i, of, p.bytes.length), p.bytes.subarray(i * room, (i + 1) * room)));
    p.next = count.ticks + of + p.wait; p.wait = Math.min(MOST_WAIT, p.wait * 2);
  }

  async function take(record, exp) {
    const cell = record.subarray(4);
    for (const s of spaces.values()) {
      const k = await s.key; if (!fits(cell, k.tag)) continue;
      const plain = await open(cell, { key: k.key, tag: k.tag, aad: AAD, name: String(exp) }); if (!plain) continue;
      const len = new DataView(plain.buffer, plain.byteOffset).getUint16(0);
      let h; try { h = JSON.parse(td.decode(plain.subarray(2, 2 + len))); } catch (e) { return; }
      if (Array.isArray(h.a)) {   // somebody else holding this key has these: stop sending them
        const ids = new Set(h.a);
        for (const n of [...s.pending.keys()]) if (ids.has(idOf(n))) { s.pending.delete(n); s.done.set(n, 1); }
        trim(s.done, KEPT_OBJECTS); return;
      }
      if (typeof h.o !== 'string' || !Number.isInteger(h.n) || h.n < 1 || h.n > MOST_PIECES || !Number.isInteger(h.i) || h.i < 0 || h.i >= h.n || !Number.isInteger(h.s) || h.s < 0 || h.s > h.n * PLAIN) return;
      count.opened++;
      if (s.got.has(h.o)) { if (h.i === 0) s.acks.add(idOf(h.o)); return; }   // sent again: the answer did not get there, so it is said again
      const room = roomFor(h.o, h.s);
      const p = s.parts.get(h.o) || s.parts.set(h.o, { pieces: new Map() }).get(h.o); trim(s.parts, 256);
      p.pieces.set(h.i, plain.slice(2 + len, 2 + len + Math.min(room, Math.max(0, h.s - h.i * room))));
      if (p.pieces.size === h.n) {
        const whole = new Uint8Array(h.s); let at = 0;
        for (let i = 0; i < h.n; i++) { const b = p.pieces.get(i); if (at + b.length > h.s) return; whole.set(b, at); at += b.length; }
        s.parts.delete(h.o); if (at === h.s) { s.got.set(h.o, whole); trim(s.got, KEPT_OBJECTS); s.acks.add(idOf(h.o)); if (s.pending.delete(h.o)) s.done.set(h.o, 1); }
      }
      return;
    }
  }

  /** the records this tick posts to `place`: own, then passed on, then dummies, shuffled */
  function load(place) {
    const h = hourAt(now()), out = [];
    for (let i = queue.length - 1; i >= 0; i--) if (queue[i].exp <= h) queue.splice(i, 1);
    for (const [k, c] of held) if (c.exp <= h) held.delete(k);
    const mine = queue.splice(0, Math.max(1, send - 1));
    for (const m of mine) { out.push(m); seen.set(m.hash, m.exp); count.own++; }
    // UPKEEP (dream.mjs), when given: a spare slot may carry again a cell this node first posted. Same slot, same size, same place as anything else
    if (o.upkeep && out.length < send) { const u = o.upkeep.pick(place, h); if (u) out.push({ ...u, again: true }); }
    const can = [...held].filter(([, c]) => !c.passed && !c.from.has(place));
    while (out.length < send && can.length) { const [[k, c]] = can.splice(Math.floor(rand() * can.length), 1); c.passed = true; out.push({ record: c.record, hash: k, exp: c.exp, carried: true }); count.carried++; }
    while (out.length < send) { const record = random(RECORD); new DataView(record.buffer).setUint32(0, h + TTL_HOURS); const hash = hex(sha256(record.subarray(4))); seen.set(hash, h + TTL_HOURS); out.push({ record, hash, exp: h + TTL_HOURS, dummy: true }); count.dummies++; }
    for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [out[i], out[j]] = [out[j], out[i]]; }
    return { out, mine };
  }

  async function post(place, out) {
    const body = new Uint8Array(out.length * RECORD); out.forEach((x, i) => body.set(x.record, i * RECORD));
    let r = await wire(`${place}/carry`, { method: 'POST', body });
    if (r.status === 428) {   // the place asks for work (relay-work.mjs): the price of not being flooded
      const a = readAsk(await r.text()), w = a && await solve({ box: 'carry', name: hex(sha256(body)), size: body.length, ...a });
      if (w) r = await wire(`${place}/carry?w=${encodeURIComponent(w)}`, { method: 'POST', body });
    }
    if (!r.ok) throw Object.assign(new Error(`carry post ${r.status}`), { status: r.status });
  }

  async function tick() {
    if (!relays.length || !send) return;
    count.ticks++;
    await refill();
    const place = pick(relays), { out, mine } = load(place);
    try { await post(place, out); o.sent?.(place, out); o.upkeep?.sent(place, out); }
    catch (e) { count.errors++; queue.unshift(...mine); }
    // READ EVERYTHING posted to this place since it was last read, in pages: every reader is given the same, so how much is read says nothing about who reads. `read` is the most a turn takes (the person's
    // budget); past it the oldest are left, and what was one's own is sent again by its sender until answered.
    try {
      for (let got = 0; got < read;) {
        const n = Math.min(TAKE_MOST, read - got);
        const r = await wire(`${place}/carry?after=${cursors.get(place) || 0}&n=${n}`, { method: 'GET' });
        if (!r.ok) throw new Error(`carry take ${r.status}`);
        const b = new Uint8Array(await r.arrayBuffer()), v = new DataView(b.buffer), next = v.getUint32(0), head = v.getUint32(4), h = hourAt(now());
        got += (b.length - 8) / RECORD;
        const behind = head - next > read - got;
        cursors.set(place, behind && got >= read ? Math.max(next, head - read) : next);
        for (let at = 8; at + RECORD <= b.length; at += RECORD) {
          const record = b.slice(at, at + RECORD), exp = new DataView(record.buffer).getUint32(0), hash = hex(sha256(record.subarray(4)));
          if (exp <= h || exp > h + 3) continue;
          const had = held.get(hash); if (had) had.from.add(place);
          o.saw?.(place, hash, exp); o.upkeep?.saw(place, hash);
          if (seen.has(hash)) continue;
          seen.set(hash, exp); held.set(hash, { record, exp, from: new Set([place]), passed: false }); trim(held, holdMost);
          await take(record, exp);
        }
        if (next >= head) break;
      }
      trim(seen, SEEN_MOST);
    } catch (e) { count.errors++; }
  }

  const arm = () => { const t = now(), at = (Math.floor(t / beat) + 1) * beat + Math.floor(rand() * jitter); timer = setTimeout(() => { if (!running) return; arm(); tick().catch(() => {}); }, at - t); timer.unref?.(); };
  return {
    tick,
    start() { if (!running && beat) { running = true; arm(); } },
    stop() { running = false; clearTimeout(timer); },
    carrier: (keyHex) => space(keyHex).carrier,
    state: () => ({ ...count, holding: held.size, waiting: queue.length, unanswered: [...spaces.values()].reduce((n, s) => n + s.pending.size, 0), places: relays.length }),
  };
}
