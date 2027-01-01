// small-lm.mjs: a small language model (SmolLM2-135M, Hugging Face, Apache 2.0) as the guesser for short messages: it knows how people write, so less has to be sent
// than with the reader in few-bytes.mjs. Both sides must guess the same in every bit, on every device. So the heavy sums are WebAssembly (written here by hand, no
// binary), whose arithmetic is fixed by its standard; the rest is JavaScript rounded to single precision after every step; and no function is used whose answer a
// browser may choose (exp, sin, cos, pow). The model is not part of Foldbase: a person fetches it once (few-bytes-worker.mjs), and its sum is checked.
export const MODEL = { url: 'https://huggingface.co/ggml-org/SmolLM2-135M-GGUF/resolve/1076b85d135017971845b19b8d07df1479155988/SmolLM2-135M-Q8_0.gguf', size: 144810560, sha256: '813966e2b5e5aba261f6f198849a13b815db3c77bf4e389e72aa1e0f35a0d455' };
/** what the model is told first, so that it expects text messages. Made up; part of the form, like the lessons: a change needs a new form */
const PRIME = ['hey are you home yet', 'Almost, stopped for gas. Need anything?', 'milk and bread please', 'ok be there in 20', 'Power is out on our street. Is yours on?', "yes we're fine, come over if you need to", "Can you call me when you get a chance? It's about Saturday.", 'lol no way', "I'm running late, start without me", 'Thanks for the help today, we really appreciate it.', 'where r u', 'Just got here, parking now'];
const D = 576, H = 9, KV = 3, HD = 64, F = 1536, L = 30, V = 49152, CTX = 512, fr = Math.fround, KW = KV * HD;
const leb = (n) => { const o = []; do { let b = n & 127; n >>>= 7; if (n) b |= 128; o.push(b); } while (n); return o; }, sl = (n) => { const o = []; for (;;) { const b = n & 127; n >>= 7; if ((n === 0 && !(b & 64)) || (n === -1 && (b & 64))) { o.push(b); return o; } o.push(b | 128); } };
/** mul(w, ws, b, s, B, rows, out): rows of whole numbers against one, block by block of 32, each block's sum times its scales, added in order */
export function kernel(memory) {
  const g = (i) => [0x20, i], set = (i) => [0x21, i], c = (n) => [0x41, ...sl(n)], add = 0x6a, si = (op, ...x) => [0xfd, ...leb(op), ...x], [w, ws, b, s, B, rows, out, i, bp, sp, t, acc, x, y] = Array.from({ length: 14 }, (_, k) => k), bump = (v, n) => [...g(v), ...c(n), add, ...set(v)];
  const half = (off) => [...g(w), ...si(0, 0, off), ...set(x), ...g(bp), ...si(0, 0, off), ...set(y), ...[0x87, 0x88].flatMap((ext) => [...g(acc), ...g(x), ...si(ext), ...g(y), ...si(ext), ...si(0xba), ...si(0xae), ...set(acc)])];
  const lane = (n) => [...g(acc), ...si(0x1b, n)];
  const code = [0x03, 0x40, 0x43, 0, 0, 0, 0, ...set(t), ...g(B), ...set(i), ...g(b), ...set(bp), ...g(s), ...set(sp),
    0x03, 0x40, ...si(12, ...Array(16).fill(0)), ...set(acc), ...half(0), ...half(16), ...g(t), ...lane(0), ...lane(1), add, ...lane(2), add, ...lane(3), add, 0xb2, ...g(ws), 0x2a, 2, 0, ...g(sp), 0x2a, 2, 0, 0x94, 0x94, 0x92, ...set(t),
    ...bump(w, 32), ...bump(bp, 32), ...bump(ws, 4), ...bump(sp, 4), ...g(i), ...c(1), 0x6b, 0x22, i, 0x0d, 0, 0x0b,
    ...g(out), ...g(t), 0x38, 2, 0, ...bump(out, 4), ...g(rows), ...c(1), 0x6b, 0x22, rows, 0x0d, 0, 0x0b, 0x0b];
  const locals = [3, 3, 0x7f, 1, 0x7d, 3, 0x7b], body = [...locals, ...code], sec = (id, x) => [id, ...leb(x.length), ...x];
  const bytes = Uint8Array.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0, ...sec(1, [1, 0x60, 7, ...Array(7).fill(0x7f), 0]), ...sec(2, [1, 1, 0x65, 1, 0x6d, 2, 0, 1]), ...sec(3, [1, 0]), ...sec(7, [1, 1, 0x66, 0, 0]), ...sec(10, [1, ...leb(body.length), ...body])]);
  return new WebAssembly.Instance(new WebAssembly.Module(bytes), { e: { m: memory } }).exports.f;
}
const half = (h) => { const e = (h >> 10) & 31, m = h & 1023, s = h >> 15 ? -1 : 1; return e ? s * 2 ** (e - 15) * (1 + m / 1024) : s * 2 ** -24 * m; };
/** the published file (a Blob) -> its numbers in memory, block scales apart from the whole numbers, and its word pieces */
async function readFile(blob) {
  const head = new Uint8Array(await blob.slice(0, 8 << 20).arrayBuffer()), dv = new DataView(head.buffer), td = new TextDecoder(); let p = 8;
  const u32 = () => { p += 4; return dv.getUint32(p - 4, true); }, u64 = () => { p += 8; return Number(dv.getBigUint64(p - 8, true)); }, str = () => { const n = u64(); p += n; return td.decode(head.subarray(p - n, p)); };
  const val = (t) => { if (t === 8) return str(); if (t === 9) { const e = u32(), n = u64(), o = []; for (let i = 0; i < n; i++) o.push(val(e)); return o; } const n = { 0: 1, 1: 1, 2: 2, 3: 2, 4: 4, 5: 4, 6: 4, 7: 1, 10: 8, 11: 8, 12: 8 }[t]; if (!n) throw new Error('not a model file'); p += n; return n === 4 ? dv.getUint32(p - 4, true) : 0; };
  if (td.decode(head.subarray(0, 4)) !== 'GGUF') throw new Error('not a model file');
  const nt = u64(), nk = u64(), meta = {}, T = {}; for (let i = 0; i < nk; i++) { const k = str(); meta[k] = val(u32()); }
  for (let i = 0; i < nt; i++) { const n = str(), nd = u32(); let N = 1; for (let k = 0; k < nd; k++) N *= u64(); T[n] = { N, type: u32(), off: u64() }; }
  const base = Math.ceil(p / 32) * 32, order = ['token_embd', 'output_norm']; for (let l = 0; l < L; l++) for (const n of ['attn_norm', 'attn_q', 'attn_k', 'attn_v', 'attn_output', 'ffn_norm', 'ffn_gate', 'ffn_up', 'ffn_down']) order.push(`blk.${l}.${n}`);
  const X = order.reduce((s, n) => { const t = T[`${n}.weight`]; if (!t || (t.type !== 0 && t.type !== 8)) throw new Error('not this model'); return s + (t.type ? t.N / 8 + t.N : t.N * 4); }, 0);
  const memory = new WebAssembly.Memory({ initial: Math.ceil((X + F + F / 8 + V * 4) / 65536) + 1 }), u8 = new Uint8Array(memory.buffer), f32 = new Float32Array(memory.buffer); let at = 0;
  for (const n of order) {
    const t = T[`${n}.weight`]; if (!t.type) { u8.set(new Uint8Array(await blob.slice(base + t.off, base + t.off + t.N * 4).arrayBuffer()), at); at += t.N * 4; continue; }
    const B = t.N / 32, b = new Uint8Array(await blob.slice(base + t.off, base + t.off + B * 34).arrayBuffer()); if (b.length !== B * 34) throw new Error('the model file is cut short');
    for (let i = 0; i < B; i++) { f32[at / 4 + i] = half(b[i * 34] | b[i * 34 + 1] << 8); u8.set(b.subarray(i * 34 + 2, i * 34 + 34), at + B * 4 + i * 32); } at += B * 4 + t.N;
  }
  return { memory, X, tokens: meta['tokenizer.ggml.tokens'], merges: meta['tokenizer.ggml.merges'] };
}
function engine({ memory, X }) {
  const SB = X, SS = SB + F, OUT = SS + F / 8, i8 = new Int8Array(memory.buffer), f32 = new Float32Array(memory.buffer), run = kernel(memory);
  let p = 0; const fl = (n) => { const r = p / 4; p += n * 4; return r; }, qu = (n) => { const s = p; p += n / 8; const w = p; p += n; return { s, w }; };
  const emb = qu(V * D), no = fl(D), Y = Array.from({ length: L }, () => ({ na: fl(D), q: qu(D * D), k: qu(D * KW), v: qu(D * KW), o: qu(D * D), nf: fl(D), g: qu(D * F), u: qu(D * F), d: qu(D * F) })); if (p !== X) throw new Error('not this model');
  const EPS = fr(1e-5), INV = fr(127);
  const small = (x, n) => { for (let i = 0; i < n; i += 32) { let m = 0; for (let j = 0; j < 32; j++) { const a = x[i + j] < 0 ? -x[i + j] : x[i + j]; if (a > m) m = a; } f32[(SS >> 2) + (i >> 5)] = m / INV; const iv = m > 0 ? fr(INV / m) : 0; for (let j = 0; j < 32; j++) { const t = fr(x[i + j] * iv); i8[SB + i + j] = Math.trunc(t < 0 ? fr(t - 0.5) : fr(t + 0.5)); } } };
  const mul = (m, x, n, rows, out, at = 0) => { small(x, n); run(m.w, m.s, SB, SS, n / 32, rows, OUT); out.set(f32.subarray(OUT / 4, OUT / 4 + rows), at); };
  const norm = (x, w, y) => { let t = 0; for (let i = 0; i < D; i++) t = fr(t + fr(x[i] * x[i])); t = fr(1 / fr(Math.sqrt(fr(fr(t / D) + EPS)))); for (let i = 0; i < D; i++) y[i] = fr(x[i] * t) * f32[w + i]; };
  const rc = new Float32Array(CTX * 32), rs = new Float32Array(CTX * 32); { let w = 1; for (let i = 0; i < 32; i++) { let c = 0, s = 0, u = 1; for (let k = 0; k < 24; k += 2) { c += k & 2 ? -u : u; u = u * w / (k + 1); s += k & 2 ? -u : u; u = u * w / (k + 2); } let a = 1, b = 0; for (let t = 0; t < CTX; t++) { rc[t * 32 + i] = a; rs[t * 32 + i] = b; const a2 = a * c - b * s; b = a * s + b * c; a = a2; } w *= 0.6978305848598664; } }
  const turn = (x, at, pos) => { for (let i = 0; i < 32; i++) { const a = x[at + 2 * i], b = x[at + 2 * i + 1], c = rc[pos * 32 + i], s = rs[pos * 32 + i]; x[at + 2 * i] = fr(a * c) - fr(b * s); x[at + 2 * i + 1] = fr(a * s) + fr(b * c); } };
  const TWO = [0, 1].map(() => [0, 1].map(() => Array.from({ length: L }, () => new Float32Array(CTX * KW)))), x = new Float32Array(D), y = new Float32Array(D), qq = new Float32Array(D), z = new Float32Array(D), a1 = new Float32Array(F), a2 = new Float32Array(F), at = new Float32Array(CTX);
  /** `of`: which of two memories: 0 for a message by itself, 1 for one after a talk */
  return function step(tok, pos, out, of = 0) {
    const [K, W] = TWO[of];
    for (let i = 0; i < D; i++) x[i] = i8[emb.w + tok * D + i] * f32[emb.s / 4 + tok * (D / 32) + (i >> 5)];
    for (let l = 0; l < L; l++) { const T = Y[l], Kl = K[l], Wl = W[l]; norm(x, T.na, y); mul(T.q, y, D, D, qq); mul(T.k, y, D, KW, Kl, pos * KW); mul(T.v, y, D, KW, Wl, pos * KW); for (let h = 0; h < KV; h++) turn(Kl, pos * KW + h * HD, pos);
      z.fill(0); for (let h = 0; h < H; h++) { const Q = h * HD, kh = Math.trunc(h / 3) * HD; turn(qq, Q, pos); let m = -1e30; for (let t = 0; t <= pos; t++) { let c = 0; const kk = t * KW + kh; for (let i = 0; i < HD; i++) c = fr(c + fr(qq[Q + i] * Kl[kk + i])); c = fr(c * 0.125); at[t] = c; if (c > m) m = c; } let sum = 0; for (let t = 0; t <= pos; t++) { at[t] = exp(fr(at[t] - m)); sum = fr(sum + at[t]); } for (let t = 0; t <= pos; t++) { const c = fr(at[t] / sum), vv = t * KW + kh; for (let i = 0; i < HD; i++) z[Q + i] = z[Q + i] + fr(c * Wl[vv + i]); } }
      mul(T.o, z, D, D, y); for (let i = 0; i < D; i++) x[i] += y[i]; norm(x, T.nf, y); mul(T.g, y, D, F, a1); mul(T.u, y, D, F, a2); for (let i = 0; i < F; i++) a1[i] = fr(a1[i] / fr(1 + exp(-a1[i]))) * a2[i]; mul(T.d, a1, F, D, y); for (let i = 0; i < D; i++) x[i] += y[i]; }
    if (out) { norm(x, no, y); mul(emb, y, D, V, out); } };
}
const e = new Float32Array(V), ONE = 16777216;
/** the guess as whole numbers: how much room each piece has, and where it starts */
function room(lo) { let m = -Infinity; for (let i = 0; i < V; i++) if (lo[i] > m) m = lo[i]; let s = 0; for (let i = 0; i < V; i++) { e[i] = exp(fr(lo[i] - m)); s = fr(s + e[i]); } const f = fr(fr(ONE - 65536) / s), start = new Uint32Array(V + 1); for (let i = 0; i < V; i++) start[i + 1] = start[i] + Math.trunc(fr(e[i] * f)) + 1; return start; }
const LN = fr(1.44269504), A1 = fr(0.693145752), A2 = fr(1.42860677e-6), C = [1, 1, 0.5, 0.166666667, 0.0416666667, 0.00833333333, 0.00138888889].map(fr), f1 = new Float32Array(1), i1 = new Int32Array(f1.buffer);
export const exp = (x) => { if (x < -80) return 0; if (x > 80) x = 80; const t = fr(x * LN), n = Math.trunc(t < 0 ? fr(t - 0.5) : fr(t + 0.5)); let r = fr(x - fr(n * A1)); r = fr(r - fr(n * A2)); let y = C[6]; for (let k = 5; k >= 0; k--) y = fr(C[k] + fr(r * y)); i1[0] = (n + 127) << 23; return fr(y * f1[0]); };

/** the model's word pieces: text -> their numbers and back */
export function pieces(tokens, merges) {
  const id = new Map(tokens.map((t, i) => [t, i])), rank = new Map(merges.map((m, i) => [m, i])), ch = [], un = new Map(), plain = (i) => (i >= 33 && i < 127) || (i >= 161 && i < 256 && i !== 173); let k = 0; for (let i = 0; i < 256; i++) { ch[i] = String.fromCodePoint(plain(i) ? i : 256 + k++); un.set(ch[i], i); }
  const enc = new TextEncoder(), dec = new TextDecoder('utf-8', { ignoreBOM: true });
  return {
    cut: (s) => (s.match(/'s|'t|'re|'ve|'m|'ll|'d| ?\p{L}+| ?\p{N}| ?[^\s\p{L}\p{N}]+|\s+(?!\S)|\s+/gu) || []).flatMap((w) => {   // regex-ok: the model's own cutting rule (GPT-2's): it decides nothing about meaning, and any cut comes back as the same text
      const a = Array.from(enc.encode(w), (x) => ch[x]); for (;;) { let best = Infinity, at = -1; for (let i = 0; i + 1 < a.length; i++) { const q = rank.get(`${a[i]} ${a[i + 1]}`); if (q < best) { best = q; at = i; } } if (at < 0) break; a.splice(at, 2, a[at] + a[at + 1]); } return a.map((x) => id.get(x)); }),
    join: (l) => dec.decode(Uint8Array.from(l.flatMap((i) => Array.from(tokens[i], (c) => un.get(c))))),
  };
}
const turned = (s) => s.replace(/[\n\r]/g, (c) => (c === '\n' ? '\r' : '\n'));   // regex-ok: line ends. A line end closes a message, so one inside it goes as the other kind
/** WHAT THE MODEL IS HANDED of a talk, by fixed rules, as both sides must hand it the same (the rules are the Fold's Gary's): only what was said, no word about what it is or what to do; nothing twice;
 *  never more than the room; the last message always, and last. The newest are handed: of the ways tried on 72 messages of 12 talks none did better (exploratory) */
export const ROOM = 120;                     // typed gap: pieces of a talk that are read before a message (some seconds the first time)
export function handed(texts, cut) {
  const keep = new Map(), had = new Set(); let n = 0;
  const add = (i) => { if (i < 0 || keep.has(i) || had.has(texts[i]) || n >= ROOM) return; const l = [...cut(turned(texts[i])), ...cut('\n')]; if (n + l.length > ROOM) return; keep.set(i, l); had.add(texts[i]); n += l.length; };
  add(texts.length - 1);
  for (let i = texts.length - 1; i >= 0 && n < ROOM; i--) add(i); return [...keep].sort((a, b) => a[0] - b[0]).flatMap(([, l]) => l);
}
/** a model ready to pack and open, a message by itself or after a talk. It remembers what it read last, so that packing while someone types costs only what is new */
export async function openModel(blob) {
  const file = await readFile(blob), step = engine(file), P = pieces(file.tokens, file.merges), prime = [0, ...P.cut(PRIME.join('\n') + '\n')], END = P.cut('\n')[0], lo = new Float32Array(V), at0 = prime.length, seen = [[], []];      // seen: what each memory holds after the prime, [{ t, from, wide, of }]; what is only read has no guess beside it
  let s0; for (const of of [0, 1]) prime.forEach((t, i) => step(t, i, !of && i === at0 - 1 ? lo : null, of)); s0 = room(lo);
  const tell = (t, i, of) => { step(t, at0 + i, lo, of); return room(lo); };
  /** the talk is read; the guess for the first piece after it */
  const read = (talk) => { const had = seen[1]; let same = 0; while (same < had.length && same < talk.length && had[same].t === talk[same]) same++; if (same < talk.length) { had.length = same; for (let i = same; i < talk.length; i++) { had.push({ t: talk[i] }); if (i < talk.length - 1) step(talk[i], at0 + i, null, 1); } } return tell(talk.at(-1), talk.length - 1, 1); };
  return {
    pack(text, texts = null) {
      const toks = P.cut(turned(text)), talk = texts ? handed(texts, P.cut) : [], of = talk.length ? 1 : 0, all = [...talk, ...toks], n0 = talk.length; if (toks.includes(END) || toks.includes(undefined) || talk.includes(undefined) || turned(P.join(toks)) !== text) throw new Error('not for the model'); if (at0 + all.length > CTX) throw new Error('too long for the model');
      const had = seen[of]; let same = 0; while (same < had.length && same < all.length && had[same].t === all[same] && (same < n0 || had[same].of)) same++;
      let st; if (same <= n0 && n0) { st = read(talk); had.length = same = n0; } else { had.length = same; st = same ? tell(all[same - 1], same - 1, of) : s0; }
      const note = (t) => ({ t, from: st[t], wide: st[t + 1] - st[t], of: st[V] }); for (let i = same; i < all.length; i++) { had.push(note(all[i])); st = tell(all[i], i, of); }
      const said = [...had.slice(n0), note(END)]; let low = 0n, wide = 1n, n = 1n; for (const x of said) { const T = BigInt(x.of); low = low * T + wide * BigInt(x.from); wide *= BigInt(x.wide); n *= T; }      // exact fractions: nothing is lost to a coder's rounding
      for (let k = 0; ; k++) { const U = 1n << BigInt(8 * k), v = (low * U + n - 1n) / n; if (v * n < (low + wide) * U) { const o = []; let q = v; for (let i = 0; i < k; i++) { o.unshift(Number(q & 255n)); q >>= 8n; } while (o.length && !o[o.length - 1]) o.pop(); return Uint8Array.from(o); } }
    },
    open(z, texts = null) {
      const talk = texts ? handed(texts, P.cut) : [], of = talk.length ? 1 : 0, n0 = talk.length; let num = 0n, den = 1n << BigInt(8 * z.length), st = n0 ? read(talk) : s0; for (const b of z) num = num << 8n | BigInt(b); const out = []; seen[of].length = n0;
      for (;;) { const v = Number(num * BigInt(st[V]) / den); let a = 0, b = V; while (b - a > 1) { const m = (a + b) >> 1; if (st[m] <= v) a = m; else b = m; } if (a === END) return turned(P.join(out)); if (at0 + n0 + out.length >= CTX) throw new Error('not a message');
        num = num * BigInt(st[V]) - BigInt(st[a]) * den; den *= BigInt(st[a + 1] - st[a]); out.push(a); st = tell(a, n0 + out.length - 1, of); }
    },
  };
}
