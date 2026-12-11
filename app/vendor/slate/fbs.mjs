// fbs.mjs: the BINARY, DIFFERENCE-ONLY prepared data of a video (`slate prepare`). It keeps only differences that make a difference (DMDs): every stored field names the decision it can change.
//   tiers      the importance map is stored only when it differs from the last stored one by more than the tolerance (the map error of the CV gap, measured on this video); otherwise the player holds the last one
//   referents  a face track is a start, an end, and the moves of its box of at least one macroblock (the grid the encoder acts on)
//   words      a string table plus start and end deltas (omitted, not empty, when the transcript was not made)
//   labels     keyframe labels and text, stored only when the set changes
//   cuts       frame numbers
// Layout: "FBSC" | format u8 | process-version (u8 length + text) | sha256 (32) | fps_num u32 | fps_den u32 | frames u32 | rows u8 | cols u8 | gap u16 | tol_people u8 | tol_face u8 | flags u8
//         then sections: id u8 | length varint | payload.   flags: bit0 words present, bit1 labels present, bit2 referents present.   Integers little endian, varints are LEB128.
// The reader refuses a file with the wrong magic or a newer format. The writer never invents data: absent means absent (flags), not zero.
export const FBS_FORMAT = 1;
const MAGIC = [0x46, 0x42, 0x53, 0x43];
const SECTION = { TIERS: 1, REFERENTS: 2, WORDS: 3, LABELS: 4, CUTS: 5 };

export class FbsError extends Error { constructor(m) { super(m); this.name = "FbsError"; } }

const vi = (n) => { const out = []; n = Math.max(0, Math.floor(n)); do { let b = n & 0x7f; n = Math.floor(n / 128); out.push(n ? b | 0x80 : b); } while (n); return Buffer.from(out); };
function rvi(buf, p) { let n = 0, mul = 1; for (;;) { if (p >= buf.length) throw new FbsError("truncated varint"); const b = buf[p++]; n += (b & 0x7f) * mul; if (!(b & 0x80)) return [n, p]; mul *= 128; } }
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; };

/** run-length code of one map: a byte is (tier << 6) | run, run at most 63 (a longer run continues in the next byte) */
export function rle(tiers) {
  const out = []; let i = 0;
  while (i < tiers.length) { const v = tiers[i]; if (v > 3) throw new FbsError("a tier must be 0..3"); let j = i; while (j < tiers.length && tiers[j] === v && j - i < 63) j++; out.push((v << 6) | (j - i)); i = j; }
  return Buffer.from(out);
}
export function unrle(buf, n) { const out = new Uint8Array(n); let k = 0; for (const b of buf) { const v = b >> 6, run = b & 63; for (let r = 0; r < run && k < n; r++) out[k++] = v; } if (k !== n) throw new FbsError(`a map decoded to ${k} cells, expected ${n}`); return out; }

/** 1 - IoU of the cell sets where predicate(tier) holds; 0 when both are empty */
export function setError(a, b, min) { let i = 0, u = 0; for (let k = 0; k < a.length; k++) { const x = a[k] >= min, y = b[k] >= min; if (x && y) i++; if (x || y) u++; } return u ? 1 - i / u : 0; }
/** the map error of a pair of maps: people (tier >= 1) and face (tier >= 2) */
export const mapError = (a, b) => ({ people: setError(a, b, 1), face: setError(a, b, 2) });

/** the DMD filter: from candidates (each a CV frame's map, in time order), keep the first, then each one that differs from the last KEPT map by more than the tolerance in people or in face */
export function dmdFilter(candidates, tolerance) {
  const kept = []; let last = null;
  for (const c of candidates) { if (!last) { kept.push(c); last = c; continue; } const e = mapError(c.tiers, last.tiers); if (e.people > tolerance.people || e.face > tolerance.face) { kept.push(c); last = c; } }
  return kept;
}

export function encodeFbs(m) {
  const need = ["process", "sha256", "fpsNum", "fpsDen", "frames", "rows", "cols", "gap", "tolerance", "candidates"]; for (const k of need) if (m[k] == null) throw new FbsError(`missing ${k}`);
  if (!/^[0-9a-f]{64}$/i.test(m.sha256)) throw new FbsError("sha256 must be 64 hex characters");
  const proc = Buffer.from(m.process); if (proc.length > 255) throw new FbsError("process version too long");
  const flags = (m.words ? 1 : 0) | (m.labels ? 2 : 0) | (m.referents ? 4 : 0);
  const head = Buffer.concat([Buffer.from(MAGIC), Buffer.from([FBS_FORMAT, proc.length]), proc, Buffer.from(m.sha256, "hex"), u32(m.fpsNum), u32(m.fpsDen), u32(m.frames), Buffer.from([m.rows, m.cols]), Buffer.from([m.gap & 255, m.gap >> 8]),
    Buffer.from([Math.min(255, Math.round(m.tolerance.people * 255)), Math.min(255, Math.round(m.tolerance.face * 255)), flags])]);
  const kept = dmdFilter(m.candidates, m.tolerance); let tiers = [vi(kept.length)], prev = 0;
  for (const c of kept) { if (c.tiers.length !== m.rows * m.cols) throw new FbsError("a map does not match rows x cols"); const r = rle(c.tiers); tiers.push(vi(c.frame - prev), vi(r.length), r); prev = c.frame; }
  const refs = [vi((m.referents || []).length)];
  for (const r of m.referents || []) {
    refs.push(vi(r.id), Buffer.from([r.status === "witnessed" ? 1 : 0]), vi(r.tracklets.length));
    for (const t of r.tracklets) { refs.push(vi(t.boxes.length)); let pf = 0; for (const [f, x, y, w, h] of t.boxes) { refs.push(vi(f - pf), Buffer.from([x, y, w, h].map((v) => Math.min(255, Math.max(0, Math.round(v)))))); pf = f; } }
  }
  const words = m.words || [], table = Buffer.from(words.map((w) => w.w).join("\0")), wsec = [vi(words.length), vi(table.length), table]; let pe = 0;
  for (const w of words) { const s = Math.round(w.t0 * 1000), e = Math.round(w.t1 * 1000); wsec.push(vi(Math.max(0, s - pe)), vi(Math.max(0, e - s))); pe = e; }
  const labels = m.labels || [], ltable = [...new Set(labels.flatMap((l) => l.labels.map((x) => x.label)))].sort(), ltb = Buffer.from(ltable.join("\0")), lsec = [vi(ltable.length), vi(ltb.length), ltb, vi(labels.length)];
  for (const l of labels) { lsec.push(vi(Math.round(l.t * 10)), vi(l.labels.length)); for (const x of l.labels) lsec.push(vi(ltable.indexOf(x.label)), Buffer.from([Math.round(x.conf * 255)])); lsec.push(vi((l.text || []).length)); for (const s of l.text || []) { const b = Buffer.from(s); lsec.push(vi(b.length), b); } }
  const cuts = [vi((m.cuts || []).length), ...(m.cuts || []).map(vi)];
  const sections = [[SECTION.TIERS, tiers], [SECTION.REFERENTS, refs], [SECTION.WORDS, wsec], [SECTION.LABELS, lsec], [SECTION.CUTS, cuts]].map(([id, parts]) => { const b = Buffer.concat(parts); return Buffer.concat([Buffer.from([id]), vi(b.length), b]); });
  return Buffer.concat([head, ...sections]);
}

export function decodeFbs(buf) {
  if (buf.length < 8 || MAGIC.some((b, i) => buf[i] !== b)) throw new FbsError("not a prepared-data file (wrong magic)");
  const format = buf[4]; if (format > FBS_FORMAT) throw new FbsError(`prepared-data format ${format} is newer than this reader (${FBS_FORMAT})`);
  let p = 5; const plen = buf[p++]; const process = buf.subarray(p, p + plen).toString(); p += plen;
  const sha256 = buf.subarray(p, p + 32).toString("hex"); p += 32;
  const fpsNum = buf.readUInt32LE(p), fpsDen = buf.readUInt32LE(p + 4), frames = buf.readUInt32LE(p + 8); p += 12; const rows = buf[p++], cols = buf[p++], gap = buf[p] | (buf[p + 1] << 8); p += 2;
  const tolerance = { people: buf[p++] / 255, face: buf[p++] / 255 }, flags = buf[p++]; const secs = {};
  while (p < buf.length) { const id = buf[p]; const [n, q] = rvi(buf, p + 1); secs[id] = buf.subarray(q, q + n); p = q + n; }
  const out = { format, process, sha256, fpsNum, fpsDen, frames, rows, cols, gap, tolerance, maps: [], referents: flags & 4 ? [] : null, words: flags & 1 ? [] : null, labels: flags & 2 ? [] : null, cuts: [] };
  let s = secs[SECTION.TIERS] || Buffer.alloc(0), q = 0; if (s.length) { let c; [c, q] = rvi(s, 0); let f = 0; for (let i = 0; i < c; i++) { let d, ln; [d, q] = rvi(s, q); [ln, q] = rvi(s, q); f += d; out.maps.push({ frame: f, tiers: unrle(s.subarray(q, q + ln), rows * cols) }); q += ln; } }
  s = secs[SECTION.REFERENTS] || Buffer.alloc(0); if (s.length && out.referents) { let c; [c, q] = rvi(s, 0); for (let i = 0; i < c; i++) { let id, nt; [id, q] = rvi(s, q); const status = s[q++] ? "witnessed" : "hypothesis"; [nt, q] = rvi(s, q); const tracklets = []; for (let t = 0; t < nt; t++) { let nb; [nb, q] = rvi(s, q); const boxes = []; let pf = 0; for (let b = 0; b < nb; b++) { let d; [d, q] = rvi(s, q); pf += d; boxes.push([pf, s[q], s[q + 1], s[q + 2], s[q + 3]]); q += 4; } tracklets.push({ boxes }); } out.referents.push({ id, status, tracklets }); } }
  s = secs[SECTION.WORDS] || Buffer.alloc(0); if (s.length && out.words) { let c, tl; [c, q] = rvi(s, 0); [tl, q] = rvi(s, q); const names = tl ? s.subarray(q, q + tl).toString().split("\0") : []; q += tl; let pe = 0; for (let i = 0; i < c; i++) { let a, b; [a, q] = rvi(s, q); [b, q] = rvi(s, q); const t0 = pe + a, t1 = t0 + b; out.words.push({ w: names[i], t0: t0 / 1000, t1: t1 / 1000 }); pe = t1; } }
  s = secs[SECTION.LABELS] || Buffer.alloc(0); if (s.length && out.labels) { let nl, tl, nr; [nl, q] = rvi(s, 0); [tl, q] = rvi(s, q); const table = tl ? s.subarray(q, q + tl).toString().split("\0") : []; q += tl; [nr, q] = rvi(s, q);
    for (let i = 0; i < nr; i++) { let t, k; [t, q] = rvi(s, q); [k, q] = rvi(s, q); const labels = []; for (let j = 0; j < k; j++) { let li; [li, q] = rvi(s, q); labels.push({ label: table[li], conf: s[q++] / 255 }); } let nt; [nt, q] = rvi(s, q); const text = []; for (let j = 0; j < nt; j++) { let L; [L, q] = rvi(s, q); text.push(s.subarray(q, q + L).toString()); q += L; } out.labels.push({ t: t / 10, labels, text }); } }
  s = secs[SECTION.CUTS] || Buffer.alloc(0); if (s.length) { let c; [c, q] = rvi(s, 0); for (let i = 0; i < c; i++) { let v; [v, q] = rvi(s, q); out.cuts.push(v); } }
  return out;
}

/** the map in force at a frame: the nearest stored one in time (before or after) */
export function mapAt(model, frame) { let best = null, bd = Infinity; for (const m of model.maps) { const d = Math.abs(m.frame - frame); if (d < bd) { bd = d; best = m; } } return best ? best.tiers : null; }
