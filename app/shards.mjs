// shards.mjs: one locked piece made into `n` shards, any `k` of which give it back, and fewer than `k` give nothing, ALSO TO SOMEBODY WHO HAS THE SPACE'S KEY. That last part is the point (the owner, 1 Jan 2027): a key may leak
// long after a holder kept what it was asked to delete. Plain splitting would not do it: a part of a piece locked with AES-GCM can be read with the key. So the piece is first locked again, all or nothing (AONT-RS, Resch and Plank, FAST 2011):
//   K = a hash of the space's key and the whole piece;  C = the piece under K;  the word split is C followed by K xor SHA-256(C). Without all of C there is no K, and without K no part of C can be read.
// K comes from the piece itself, so every device of the space makes the same shards of the same piece, and a lost one can be made again by any of them. A piece has random bytes in it, so K cannot be guessed from the key alone.
// WHAT IT DOES NOT DO: with the key AND `k` shards everything is there. It does not hide whose a shard is. A holder gets one shard of a piece at most: who places them sees to that (others-place.mjs).
import { sha256 } from './vendor/noble-secp256k1/hashes/sha2.js';
import { hmac } from './vendor/noble-secp256k1/hashes/hmac.js';

const te = new TextEncoder(), HEAD = 40, TAG = 16;   // HEAD: kind 1, k, n, which one, length of the piece 4, SHA-256 of the whole word 32
// numbers of the field with 256 elements (polynomial 0x11d, as offline/rs.mjs; that one mends unknown mistakes, this one fills known holes)
const EXP = new Uint8Array(512), LOG = new Uint8Array(256); for (let i = 0, x = 1; i < 255; i++) { EXP[i] = EXP[i + 255] = x; LOG[x] = i; x <<= 1; if (x & 256) x ^= 0x11d; }
const mul = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0), inv = (a) => EXP[255 - LOG[a]];
const addTimes = (out, src, c) => { if (!c) return; const l = LOG[c]; for (let i = 0; i < out.length; i++) { const v = src[i]; if (v) out[i] ^= EXP[LOG[v] + l]; } };
/** what shard `i` is made of: the first k are the word itself, the others a Cauchy row, so that any k rows can be solved */
const row = (i, k) => Uint8Array.from({ length: k }, (_, j) => (i < k ? +(i === j) : inv(i ^ j)));
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]), fits = (k, n) => Number.isInteger(k) && Number.isInteger(n) && k >= 2 && n > k && n <= 32;
const aes = (raw, use) => crypto.subtle.importKey('raw', raw, 'AES-GCM', false, [use]), IV = new Uint8Array(12);   // K is for this one piece and no other, so the number used once may be fixed

/** the word: the same for the same piece and key */
async function wordOf(secret, piece) {
  const K = hmac(sha256, te.encode(`foldbase-shards/1|${secret}`), piece), C = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: IV }, await aes(K, 'encrypt'), piece)), h = sha256(C), w = new Uint8Array(C.length + 32);
  w.set(C); for (let i = 0; i < 32; i++) w[C.length + i] = K[i] ^ h[i]; return w;
}
/** -> the shards asked for (`which`: their numbers; all when left out), each { i, bytes } */
export async function split(secret, piece, k, n, which = null) {
  if (!fits(k, n)) throw new Error('at least 2 must be needed, and more made than needed'); const w = await wordOf(secret, piece), size = Math.ceil(w.length / k), data = Array.from({ length: k }, (_, j) => { const d = new Uint8Array(size); d.set(w.subarray(j * size, (j + 1) * size)); return d; }), id = sha256(w);
  return (which || [...Array(n).keys()]).map((i) => { if (!(i >= 0 && i < n)) throw new Error('no such shard'); const b = new Uint8Array(HEAD + size), body = b.subarray(HEAD); b.set([1, k, n, i]); new DataView(b.buffer).setUint32(4, piece.length); b.set(id, 8); if (i < k) body.set(data[i]); else row(i, k).forEach((c, j) => addTimes(body, data[j], c)); return { i, bytes: b }; });
}
/** what a shard says of itself, or null when it is none */
export function readShard(b) {
  if (!(b instanceof Uint8Array) || b.length <= HEAD || b[0] !== 1 || !fits(b[1], b[2]) || b[3] >= b[2]) return null; const length = new DataView(b.buffer, b.byteOffset).getUint32(4);
  return b.length - HEAD === Math.ceil((length + TAG + 32) / b[1]) ? { k: b[1], n: b[2], i: b[3], length, id: b.slice(8, HEAD), body: b.subarray(HEAD) } : null;
}
/** the piece, or null when there are too few that fit together. One that is false is found out by the hash, and left out when there are others to do without it */
export async function join(shards) {
  const sets = new Map(); for (const s of shards.map(readShard)) if (s) { const key = `${s.k}|${s.n}|${s.length}|${s.id}`, l = sets.get(key) || []; l.push(s); sets.set(key, l); }   // two that say the same number are both tried
  for (const l of sets.values()) { let tries = 0; for (const pick of choose(l, l[0].k)) { if (tries++ > 500) break; const piece = await solve(pick).catch(() => null); if (piece) return piece; } }   // 500: typed gap, hand-set; all ways of 4 from 12 are 495
  return null;
}
function* choose(l, k, from = 0, had = []) { if (had.length === k) { yield had; return; } for (let i = from; i <= l.length - (k - had.length); i++) if (!had.some((x) => x.i === l[i].i)) yield* choose(l, k, i + 1, [...had, l[i]]); }
async function solve(pick) {
  const { k, length, id } = pick[0], m = pick.map((s) => row(s.i, k)), v = pick.map((s) => Uint8Array.from(s.body));
  for (let c = 0; c < k; c++) {
    const p = m.findIndex((r, i) => i >= c && r[c]); if (p < 0) return null; [m[c], m[p]] = [m[p], m[c]]; [v[c], v[p]] = [v[p], v[c]];
    const d = inv(m[c][c]); if (d !== 1) { m[c] = m[c].map((x) => mul(x, d)); const o = new Uint8Array(v[c].length); addTimes(o, v[c], d); v[c] = o; }
    for (let r = 0; r < k; r++) if (r !== c && m[r][c]) { const f = m[r][c]; addTimes(v[r], v[c], f); addTimes(m[r], m[c], f); }
  }
  const size = v[0].length, all = new Uint8Array(size * k); v.forEach((x, j) => all.set(x, j * size)); const w = all.subarray(0, length + TAG + 32); if (!same(sha256(w), id)) return null;
  const C = w.subarray(0, length + TAG), h = sha256(C), K = w.slice(length + TAG).map((x, i) => x ^ h[i]); return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: IV }, await aes(K, 'decrypt'), C));
}
