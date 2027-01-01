// few-bytes.mjs: a short message in as few bytes as we can. Both sides hold the same reader, taught by the same everyday writing. It guesses the next letter, bit by
// bit, from what came before; only what it did not expect is sent. A common word or phrase costs a few bits, and nothing is impossible: any text comes back exactly.
// Whole numbers only, so that every device guesses the same. No reader state is changed by a message: each stands alone, since on a radio any of them may be lost.
import * as R from './mesh-referents.mjs';
const squashT = [1, 2, 3, 6, 10, 16, 27, 45, 73, 120, 194, 310, 488, 747, 1101, 1546, 2047, 2549, 2994, 3348, 3607, 3785, 3901, 3975, 4022, 4050, 4068, 4079, 4085, 4089, 4092, 4093, 4094];
const squash = (d) => { if (d > 2047) return 4095; if (d < -2047) return 0; const w = d & 127, i = (d >> 7) + 16; return (squashT[i] * (128 - w) + squashT[i + 1] * w + 64) >> 7; };
const SQ = Int32Array.from({ length: 4096 }, (_, i) => squash(i - 2048)), ST = new Int32Array(4096);
{ let pi = 0; for (let x = -2047; x <= 2047; x++) { const v = squash(x); for (let i = pi; i <= v; i++) ST[i] = x; pi = v + 1; } for (let i = pi; i < 4096; i++) ST[i] = 2047; }
const mix = (a, b) => { let h = Math.imul((a + 0x9e3779b9) | 0, 0x2c1b3c6d) ^ Math.imul(b, 0x85ebca6b); h ^= h >>> 15; h = Math.imul(h, 0x297a2d39); return h ^ (h >>> 13); };
const N = 9, IN = N * 2 + 2;                 // the clues; each says how likely, and how sure it is
export function makeReader({ bits = 18, limit = 255 } = {}) {
  const size = 1 << bits, P = Array.from({ length: N }, () => new Uint16Array(size).fill(32768)), C = Array.from({ length: N }, () => new Uint8Array(size)), K = Array.from({ length: N }, () => new Uint8Array(size));
  const RATE = Int32Array.from({ length: 256 }, (_, i) => Math.floor(65536 / (i + 1.6)));
  const W1 = new Int32Array(8 * 256 * IN).fill(14000), W2 = new Int32Array(1024 * IN).fill(14000), A = new Uint16Array(65536 * 33), mt = new Int32Array(1 << 20), run = new Uint16Array(64).fill(50000);
  for (let i = 0; i < 65536; i++) for (let k = 0; k < 33; k++) A[i * 33 + k] = squash((k - 16) * 128) * 16;
  let hist = new Uint8Array(1 << 20), n = 0, undo = null;
  const at = new Int32Array(N), ctx = new Int32Array(N), s = new Int32Array(IN), slot = new Int32Array(N);
  let ml = 0, mp = 0, w1 = 0, w2 = 0, a1 = 0, wt = 0, mb = -1, t1 = 0, t2 = 0, pf = 0;
  const put = (arr, i, v) => { if (undo) undo.push(arr, i, arr[i]); arr[i] = v; };
  let start = 0, word = 0, prev = 0, prev2 = 0;
  function begin() { start = n; word = prev = prev2 = 0; ml = mp = 0; }
  function clues() {                         // before each letter
    const g = (k) => (n - k >= start ? hist[n - k] : 0), low = (c) => (c >= 65 && c <= 90 ? c + 32 : c), q1 = g(1), l4 = (low(q1) | low(g(2)) << 8 | low(g(3)) << 16 | low(g(4)) << 24), l8 = low(g(5)) | low(g(6)) << 8 | low(g(7)) << 16, first = n - start < 3 ? n - start : 3;
    ctx[0] = 0; ctx[1] = mix(q1, 11); ctx[2] = mix(q1 | g(2) << 8, 12); ctx[3] = mix(l4 & 0xffffff, 13); ctx[4] = mix(l4, 14); ctx[5] = mix(mix(l4, 15), l8 & 0xffff); ctx[6] = mix(word, 16 + first); ctx[7] = mix(mix(word, 17), prev); ctx[8] = mix(mix(mix(word, 18), prev), prev2);
    w1 = (ml > 15 ? 3 : ml > 7 ? 2 : ml ? 1 : 0) * 256 * IN;
  }
  function guess(c0, y) {
    let sure = 0;
    for (let j = 0; j < N; j++) {
      const h = mix(ctx[j], c0 + j * 977), i = h >>> (32 - bits), k = (h & 255) | 1, i2 = i ^ 1; let z = i;
      if (K[j][i] !== k) { if (K[j][i2] === k) z = i2; else { z = C[j][i] <= C[j][i2] ? i : i2; if (undo) { undo.push(K[j], z, K[j][z], C[j], z, C[j][z], P[j], z, P[j][z]); } K[j][z] = k; C[j][z] = 0; P[j][z] = 32768; } }
      slot[j] = z; const c = C[j][z], p = P[j][z] >> 4;
      if (c) { s[j * 2] = ST[p]; s[j * 2 + 1] = ((p - 2048) * (c > 30 ? 4 : c > 6 ? 3 : c > 1 ? 2 : 1)) >> 2; if (j > 2) sure++; } else s[j * 2] = s[j * 2 + 1] = 0;
    }
    mb = -1; s[N * 2] = 0; if (ml) { const e = hist[mp] | 256; if (e >> (y + 1) === c0) { mb = (e >> y) & 1; const v = ST[run[ml > 31 ? 31 : ml] >> 4]; s[N * 2] = mb ? v : -v; } else ml = 0; } s[N * 2 + 1] = 256;
    const a = w1 + c0 * IN, b = (sure * 8 + y) * IN; let d1 = 0, d2 = 0; for (let k = 0; k < IN; k++) { d1 += Math.imul(W1[a + k] >> 6, s[k]) >> 4; d2 += Math.imul(W2[b + k] >> 6, s[k]) >> 4; }
    t1 = d1 >> 6; t2 = d2 >> 6; t1 = t1 > 2047 ? 2047 : t1 < -2047 ? -2047 : t1; t2 = t2 > 2047 ? 2047 : t2 < -2047 ? -2047 : t2; w2 = b; a1 = a;
    const t = (t1 + t2) >> 1, v = (t + 2048) * 32, f = v & 4095, r = ((n > start ? hist[n - 1] : 0) << 8 | c0) * 33 + (v >> 12); wt = f > 2047 ? r + 1 : r;
    pf = (SQ[t + 2048] * 16 + ((A[r] * (4096 - f) + A[r + 1] * f) >> 12)) >> 1; pf = pf < 32 ? 32 : pf > 65503 ? 65503 : pf; return pf;
  }
  function told(bit) {
    const g1 = ((bit << 12) - SQ[t1 + 2048]), g2 = ((bit << 12) - SQ[t2 + 2048]);
    for (let k = 0; k < IN; k++) { put(W1, a1 + k, W1[a1 + k] + ((Math.imul(s[k], g1) + 8192) >> 14)); put(W2, w2 + k, W2[w2 + k] + ((Math.imul(s[k], g2) + 8192) >> 14)); }
    const goal = bit ? 65535 : 0; put(A, wt, A[wt] + Math.trunc((goal - A[wt]) / 64));
    for (let j = 0; j < N; j++) { const z = slot[j], c = C[j][z]; let p = P[j][z]; p += Math.floor(((goal - p) * RATE[c]) / 65536); put(P[j], z, p < 32 ? 32 : p > 65503 ? 65503 : p); if (c < limit) put(C[j], z, c + 1); }
    if (mb >= 0) { const l = ml > 31 ? 31 : ml, u = run[l]; if (mb === bit) put(run, l, u + ((65535 - u) >> 6)); else { put(run, l, u - (u >> 6)); ml = 0; } }
  }
  function letter(v) {                       // a whole letter is known
    if (n + 1 >= hist.length) { const h = new Uint8Array(hist.length * 2); h.set(hist); hist = h; } hist[n++] = v;
    const c = v >= 65 && v <= 90 ? v + 32 : v; if ((c >= 97 && c <= 122) || c > 127 || c === 39) word = mix(word, c); else if (word) { prev2 = prev; prev = word; word = 0; }
    if (ml) { mp++; if (ml < 60000) ml++; }
    if (n - start >= 5) { const k = mix(hist[n - 1] | hist[n - 2] << 8 | hist[n - 3] << 16 | hist[n - 4] << 24, hist[n - 5]) >>> 12, o = mt[k]; if (!ml && o) { mp = o; while (ml < 40 && ml < mp && hist[mp - 1 - ml] === hist[n - 1 - ml]) ml++; if (ml < 5) ml = 0; } put(mt, k, n); }
  }
  /** one text (bytes with no zero in them, then a zero): `code(p)` says or is told each bit */
  function each(bytes, code) { begin(); for (let i = 0; ; i++) { clues(); const v = bytes ? (i < bytes.length ? bytes[i] : 0) : -1; let c0 = 1; for (let y = 7; y >= 0; y--) { const p = guess(c0, y), bit = code(p, v < 0 ? -1 : (v >> y) & 1); told(bit); c0 = c0 * 2 + bit; } letter(c0 & 255); if (!(c0 & 255)) return n - start - 1; } }
  const alone = (f) => { const n0 = n; undo = []; try { return f(); } finally { for (let i = undo.length - 3; i >= 0; i -= 3) undo[i][undo[i + 1]] = undo[i + 2]; undo = null; n = n0; } };
  return {
    learn(bytes) { each(bytes, (p, bit) => bit); },
    /** what it would cost, in bits: exact to the coder's rounding */
    cost: (bytes) => alone(() => { let t = 0; each(bytes, (p, bit) => { t -= Math.log2((bit ? p : 65536 - p) / 65536); return bit; }); return t; }),
    pack: (bytes) => alone(() => {
      if (bytes.includes(0)) throw new Error('a zero byte'); let a = 0, b = 0xffffffff; const out = [];
      each(bytes, (p, bit) => { const r = b - a, m = a + (r >>> 16) * p + (((r & 65535) * p) >>> 16); if (bit) b = m; else a = m + 1; while (((a ^ b) & 0xff000000) === 0) { out.push(b >>> 24); a = (a << 8) >>> 0; b = ((b << 8) | 255) >>> 0; } return bit; });
      for (let k = 0; k <= 4; k++) { const m = k ? 2 ** (32 - 8 * k) - 1 : 0xffffffff, v = Math.ceil(a / (m + 1)) * (m + 1); if (v <= b) { for (let i = 0; i < k; i++) out.push(Math.floor(v / 2 ** (24 - 8 * i)) & 255); break; } }
      while (out.length && !out[out.length - 1]) out.pop(); return Uint8Array.from(out);
    }),
    open: (z, cap = 4096) => alone(() => {
      let a = 0, b = 0xffffffff, x = 0, i = 0, l = 0; for (; i < 4; i++) x = ((x << 8) | (z[i] || 0)) >>> 0;
      const n1 = n; let bitsRead = 0; each(null, (p) => { if (++bitsRead > cap * 8) throw new Error('not a message'); const r = b - a, m = a + (r >>> 16) * p + (((r & 65535) * p) >>> 16), bit = x <= m ? 1 : 0; if (bit) b = m; else a = m + 1; while (((a ^ b) & 0xff000000) === 0) { a = (a << 8) >>> 0; b = ((b << 8) | 255) >>> 0; x = ((x << 8) | (z[i++] || 0)) >>> 0; } return bit; }); l = n - n1 - 1; return hist.slice(n1, n1 + l);
    }),
  };
}

/* ---- as text ---- A MeshCore radio throws away, without a word, a message that is not well-formed text (its UTF8Helpers.h: no control letters but tab and the line ends). So the bytes go as
   text: every text of a length can be numbered, and the text sent is the one whose number the bytes are. 160 bytes of text carry 138 of ours; base64 would carry 120. */
const KINDS = [[1, 99], [2, 1920], [3, 61440], [4, 1048576]], COUNT = [1n];     // letters by their length in UTF-8: how many there are
const count = (n) => { while (COUNT.length <= n) COUNT.push(KINDS.reduce((t, [l, k]) => (COUNT.length >= l ? t + BigInt(k) * COUNT[COUNT.length - l] : t), 0n)); return COUNT[n]; };
const nth = (l, i) => (l === 1 ? (i < 3 ? [9, 10, 13][i] : i + 29) : l === 2 ? i + 128 : l === 3 ? (i + 2048 < 0xd800 ? i + 2048 : i + 4096) : i + 65536);
const which = (c) => (c < 32 ? [1, [9, 10, 13].indexOf(c)] : c < 128 ? [1, c - 29] : c < 2048 ? [2, c - 128] : c < 65536 ? [3, c < 0xd800 ? c - 2048 : c - 4096] : [4, c - 65536]);
/** any bytes, with numbers before them ([value, of how many], read back in this order) -> the shortest text that names them */
export function toText(bytes, first = []) {
  let v = 0n; for (const b of bytes) v = v * 256n + BigInt(b) + 1n;      // no two rows of bytes have one number, whatever their length
  for (const [d, of] of [...first].reverse()) v = v * BigInt(of) + BigInt(d);   let n = 0; while (v >= count(n)) v -= count(n++);
  const out = []; while (n) for (const [l, k] of KINDS) { if (l > n) continue; const rest = count(n - l), all = BigInt(k) * rest; if (v < all) { out.push(nth(l, Number(v / rest))); v %= rest; n -= l; break; } v -= all; }
  return String.fromCodePoint(...out);
}
/** take(of how many): the next number; bytes(): what is left */
export function fromText(text) {
  const cs = [...text].map((c) => which(c.codePointAt(0))); let n = cs.reduce((t, [l]) => t + l, 0), v = 0n; for (let i = 0; i < n; i++) v += count(i);
  for (const [l, i] of cs) { if (i < 0) throw new Error('not one of ours'); for (const [m, k] of KINDS) if (m < l && m <= n) v += BigInt(k) * count(n - m); v += BigInt(i) * count(n - l); n -= l; }
  return { take: (of) => { const d = Number(v % BigInt(of)); v /= BigInt(of); return d; }, bytes: () => { const out = []; while (v > 0n) { v -= 1n; out.push(Number(v % 256n)); v /= 256n; } return Uint8Array.from(out.reverse()); } };
}

/** the reader both sides hold, taught by 5,858 spoken lines of 26 books in the public domain (Project Gutenberg); no mail, no chat and nothing anybody wrote privately. What it is taught, and every number above, IS the form of the message: a change to either needs a new first letter (MARK) */
export const LESSONS = 'few-bytes-en1.json';
export const MARK = '\r', MARK2 = '\t';     // a packed message begins with MARK. A plain one ends with it, to say "I can read packed ones", or with MARK2: "and I have the model". Nobody types them, and nothing shows them
/* a packed one begins with who packed it: 0 the reader, 1 the same by someone who has the model, 2 the model; 4 the model after a talk both sides hold, whose sum follows; or 3, then that number, and what more it says:
   0 "I lack something you pointed at: point at nothing older than this", 1 it names a message of yours that came, 2 it points at things said before (mesh-referents.mjs), 3 both */
const headOf = (f) => { const by = f.take(5); if (by < 3) return { by }; if (by === 4) return { by: 2, talk: f.take(4096) }; const who = f.take(3), more = f.take(4); return { by: who, lost: more === 0, ...(more & 1 ? { name: f.take(256) } : {}), ...(more & 2 ? { points: R.read(f.take) } : {}) }; };
/** what a message says of its sender: 0 nothing, 1 reads packed ones, 2 has the model (small-lm.mjs) too */
export const levelOf = (wire) => (wire[0] === MARK ? (headOf(fromText(wire.slice(1))).by ? 2 : 1) : wire.endsWith(MARK2) ? 2 : wire.endsWith(MARK) ? 1 : 0);
/** what a wire says besides its text: { talk, name, points, lost } */
export const saysOf = (wire) => (wire[0] === MARK ? headOf(fromText(wire.slice(1))) : {});
const PROBE = 'Are you home? I am at the church on Main St, 12:45';      // any words would do
export const GONE = 'what it points at is not here';
export function taught(lessons) { const r = makeReader(), e = new TextEncoder(), d = new TextDecoder('utf-8', { ignoreBOM: true }), long = (s) => e.encode(s).length; let model = null, printed = null; for (const l of lessons) r.learn(e.encode(l));
  const by = (bytes, who, more) => MARK + toText(bytes, more ? [[3, 5], [who, 3], ...more] : [[who, 5]]);
  /** as short as the other side (`level`) can read. more(text): the numbers that go before it */
  const small = (text, level, more) => { const a = by(r.pack(e.encode(text)), model ? 1 : 0, more); if (model && level > 1) try { const z = by(model.pack(text), 2, more); if (long(z) < long(a)) return z; } catch { /* longer than the model takes, or odd letters: the reader has it */ } return a; };
  const self = {
    use(m) { model = m; printed = null; }, get level() { return model ? 2 : 1; },
    /** what this device packs with, for the handshake (mesh-shake.mjs): a sum of what comes out of it, not a number somebody must remember to raise. model: 0 for none */
    engines() { const sum = (b) => (R.link(R.START, toText(b)) >>> 0) % 65535 + 1; return printed || (printed = { reader: sum(r.pack(e.encode(PROBE))), model: model ? sum(model.pack(PROBE)) : 0 }); },
    /** shared: texts the other side is known to hold; name: a text of theirs to say it came; talk: the texts the model may read first, newest last, all held by both; lost: to say that something they pointed at is not here */
    pack(text, level = 1, { shared = [], name = null, lost = false, talk = null } = {}) {
      const more = (points) => (lost ? [[0, 4]] : name === null && !points.length ? null : [[(name === null ? 0 : 1) + (points.length ? 2 : 0), 4], ...(name === null ? [] : [[R.tagOf(name), 256]]), ...(points.length ? R.write(text, points) : [])]);
      let points = [], rest = text, best = small(text, level, more(points)); if (lost) return best;
      while (points.length < R.MOST) {      // the reader says which thing to point at, as it is quick; then the best packer says whether that is shorter
        let top = null; for (const t of R.things(rest, shared).slice(0, 6)) { const p = [t.digits, ...points], n = long(by(r.pack(e.encode(t.rest)), 0, more(p))); if ((!top || n < top.n) && R.whole(t.rest, { ...R.read(taker(R.write(text, p))) }, shared)?.text === text) top = { n, p, rest: t.rest }; }
        if (!top) break; const z = small(top.rest, level, more(top.p)); if (long(z) >= long(best)) break; best = z; points = top.p; rest = top.rest;
      }
      if (model && level > 1 && !lost && talk && talk.length) try { const z = MARK + toText(model.pack(text, talk), [[4, 5], [R.talkSum(talk), 4096]]); if (long(z) <= long(best)) best = z; } catch { /* as above */ }
      return best;
    },
    /** held: { mine, theirs }, texts; talks: the talks this message may come after, null for one that is no longer whole here. named: the places in `mine` that the other side has, as this message shows; on: the place in `talks` */
    read(wire, { mine = [], theirs = [], talks = [] } = {}) {
      if (wire[0] !== MARK) throw new Error('not packed'); const f = fromText(wire.slice(1)), h = headOf(f), bytes = f.bytes(); if (h.by === 2 && !model) throw new Error('the model is not here');
      if (h.talk !== undefined) {      // a talk that is not the same one gives a message that reads well and is wrong: so one that fits, or none
        const fit = talks.flatMap((t, i) => (t.sum === h.talk ? [i] : [])), one = new Set(fit.map((i) => (talks[i].texts || []).join('\n\n'))); if (one.size !== 1 || fit.some((i) => !talks[i].texts)) throw new Error(GONE);
        const on = fit.at(-1); return { text: model.open(bytes, talks[on].texts), named: [], lost: false, on };
      }
      const rest = h.by === 2 ? model.open(bytes) : d.decode(r.open(bytes)), named = new Set();
      if (h.name !== undefined) { const i = mine.findLastIndex((x) => R.tagOf(x) === h.name); if (i >= 0) named.add(i); } if (!h.points) return { text: rest, named: [...named], lost: !!h.lost };
      const w = R.whole(rest, h.points, [...mine, ...theirs]); if (!w) throw new Error(GONE); for (const i of w.used) if (i < mine.length && !theirs.includes(mine[i])) named.add(i); return { text: w.text, named: [...named], lost: false };
    },
    open: (wire) => self.read(wire).text,
  };
  return self; }
const taker = (l) => { let i = 0; return () => l[i++][0]; };
