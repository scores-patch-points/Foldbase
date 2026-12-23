// delta.mjs: passing only what the other device lacks, for carriers where every byte counts (flashing codes, sound). Pure: entries and bytes in, bytes out.
// Nothing here decides what is believed: what comes out goes into the engine by the same door as a file (engine.mjs takeDelta -> importFile), where every
// entry is checked as one from a relay is. Ids, signatures and record bytes are carried exactly.
//
// WHAT I HAVE. Per writer: how many entries, and a digest of their ids in (time, id) order. A writer only adds, so a device that is merely behind holds a
// prefix of that order, and the rest is what it lacks. Where its digest matches no prefix (a gap, or entries dated out of turn) the writer is "unsure": the
// sender sends all of that writer's, unless the receiver asks again with the ids themselves listed (6 bytes of hash each).
import { sha256 } from './vendor/pharos/core.mjs';

const te = new TextEncoder(), td = new TextDecoder();
const hex = (b) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
const order = (a, b) => (String(a.at) < String(b.at) ? -1 : String(a.at) > String(b.at) ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const byWriter = (entries) => { const m = new Map(), seen = new Set(); for (const e of entries) { if (seen.has(e.id)) continue; seen.add(e.id); const w = String(e.by); (m.get(w) || m.set(w, []).get(w)).push(e); } for (const l of m.values()) l.sort(order); return m; };
const digest = (list) => hex(sha256(te.encode(list.map((e) => e.id).join(',')))).slice(0, 16);
const mark = (id) => hex(sha256(te.encode(id))).slice(0, 12);

export function haveOf(entries, { detail = [] } = {}) {
  return [...byWriter(entries)].map(([w, l]) => (detail.includes(w) ? [w, l.length, digest(l), l.map((e) => mark(e.id)).join('')] : [w, l.length, digest(l)]));
}

/** -> { send: entries the other lacks (or may lack), unsure: writers it was not possible to tell for } */
export function lacking(entries, have) {
  const theirs = new Map((have || []).map((r) => [r[0], r])), send = [], unsure = [];
  for (const [w, l] of byWriter(entries)) {
    const row = theirs.get(w);
    if (!row) { send.push(...l); continue; }
    const [, n, d, marks] = row;
    if (typeof marks === 'string') { const held = new Set(marks.match(/.{12}/g) || []); send.push(...l.filter((e) => !held.has(mark(e.id)))); continue; }   // regex-ok: fixed-width pieces
    if (n <= l.length && digest(l.slice(0, n)) === d) { send.push(...l.slice(n)); continue; }
    unsure.push(w); send.push(...l);
  }
  return { send, unsure };
}

/* WHAT GOES FIRST. Who may read and write, and where to reach each other, before anything else: a removal that arrives late is a removal not yet made.
   A signature travels with what it signs, so that neither waits for the other. */
const FIRST = new Set(['frame', 'kind', 'rekey', 'capability', 'retract', 'locator', 'box-key']);
export function byImportance(send) {
  const byId = new Map(send.map((e) => [e.id, e])), first = new Set();
  for (const e of send) if (FIRST.has(e.kind)) first.add(e.id);
  for (const e of send) if (e.kind === 'signature' && (e.body?.ids || []).some((id) => first.has(id) || !byId.has(id))) first.add(e.id);
  return [send.filter((e) => first.has(e.id)).sort(order), send.filter((e) => !first.has(e.id)).sort(order)];
}

/* SMALLER. Records carry ids and keys as hex text: long runs of it are sent as the bytes they spell, then the whole is deflated. Exactly reversible. */
const ESC = 0xfe;
const isHex = (c) => (c >= 48 && c <= 57) || (c >= 97 && c <= 102);
const val = (c) => (c <= 57 ? c - 48 : c - 87);
export function fold(b) {
  const out = [];
  for (let i = 0; i < b.length;) {
    let j = i; while (j < b.length && j - i < 508 && isHex(b[j])) j++;
    const n = (j - i) >> 1;
    if (n >= 8) { out.push(ESC, n); for (let k = 0; k < n; k++) out.push(val(b[i + 2 * k]) * 16 + val(b[i + 2 * k + 1])); i += n * 2; continue; }
    if (b[i] === ESC) out.push(ESC, 0); else out.push(b[i]);
    i++;
  }
  return Uint8Array.from(out);
}
const DIGITS = '0123456789abcdef';
export function unfold(b) {
  const out = [];
  for (let i = 0; i < b.length; i++) {
    if (b[i] !== ESC) { out.push(b[i]); continue; }
    const n = b[++i];
    if (n === undefined || i + n >= b.length + (n ? 0 : 1)) throw new Error('cut off');
    if (!n) out.push(ESC); else for (let k = 0; k < n; k++) { const v = b[++i]; out.push(DIGITS.charCodeAt(v >> 4), DIGITS.charCodeAt(v & 15)); }
  }
  return Uint8Array.from(out);
}
const through = async (bytes, stream, most = Infinity) => {
  const reader = new Blob([bytes]).stream().pipeThrough(stream).getReader(), parts = []; let n = 0;
  for (;;) { const { value, done } = await reader.read(); if (done) break; n += value.length; if (n > most) { await reader.cancel(); throw new Error('too large'); } parts.push(value); }
  const out = new Uint8Array(n); let at = 0; for (const p of parts) { out.set(p, at); at += p.length; } return out;
};
export const squeeze = (bytes) => through(fold(bytes), new CompressionStream('deflate-raw'));
export const unsqueeze = async (bytes) => unfold(await through(bytes, new DecompressionStream('deflate-raw'), 16 * 1024 * 1024));

/* STANDARD SIZES, so that a length says little: the next of 256, 384, 512, 768, 1024, ... (never more than half again). Real length first, zeros after. */
export function sizeFor(n) { let a = 256; for (;;) { if (n <= a) return a; if (n <= a * 1.5) return a * 1.5; a *= 2; } }
export function padded(bytes, overhead = 0) {
  const out = new Uint8Array(sizeFor(bytes.length + 4 + overhead) - overhead);
  new DataView(out.buffer).setUint32(0, bytes.length); out.set(bytes, 4); return out;
}
export function unpadded(b) {
  if (!b || b.length < 4) return null;
  const n = new DataView(b.buffer, b.byteOffset).getUint32(0);
  return n <= b.length - 4 ? b.subarray(4, 4 + n) : null;
}
export const json = (o) => te.encode(JSON.stringify(o));
export const unjson = (b) => { try { return JSON.parse(td.decode(b)); } catch { return null; } };
