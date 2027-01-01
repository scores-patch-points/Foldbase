// mesh-guess.mjs: entries of a log as what the other side could not have guessed. Every entry names what its writer had seen, so both sides can walk back from there through the same entries, teach
// the same reader (few-bytes.mjs) with them, and have the same expectation of the next one: only the surprise is sent. An id is not sent at all, since it is the sum of the entry.
// What nobody can guess is a signature (64 bytes) and what the person newly wrote. A better guesser (what to read first) would make it shorter, and could not make it wrong: what is sent is read back first, and carries its sum.
import { makeReader } from './few-bytes.mjs';
import { canonical, entryId, sha256 } from './vendor/pharos/core.mjs';

const enc = new TextEncoder(), dec = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const hex = (b) => [...b].map((x) => x.toString(16).padStart(2, '0')).join(''), unhex = (s) => Uint8Array.from({ length: s.length / 2 }, (_, i) => parseInt(s.slice(i * 2, i * 2 + 2), 16));
export const CANNOT = 'what it was made on is not here';
const DEPTHS = [0, 8, 32, 128];      // tried each time, the shortest wins: none is decided here
export const MOST = 200;              // entries in one go: a typed gap. More is not for a radio, and every guess is work
const later = (a, b) => (a.at !== b.at ? (a.at < b.at ? 1 : -1) : a.id < b.id ? 1 : -1);
const sumOf = (entries) => sha256(enc.encode(entries.map((e) => e.id).join())).slice(0, 3);

/** the `n` latest entries that someone who had seen `from` had seen, oldest first: the same on every device that holds them. null: one is not here */
export function past(from, n, get) {
  const open = [], met = new Set(), out = [], add = (id) => { if (met.has(id)) return true; met.add(id); const e = get(id); if (!e || e.gone) return false; open.push(e); return true; };
  for (const id of from) if (!add(id)) return null;
  while (out.length < n && open.length) { open.sort(later); const e = open.shift(); out.push(e); for (const id of [...e.seen, ...e.of]) if (!add(id)) return null; }
  return out.reverse();
}
/* An entry as text in which what both can work out is a short sign: \x01 an id, by how many entries back; \x02 its first twelve letters; \x03 the time, as what passed since the entry before; \x04 a row of hex letters
   read not long ago, by how many others since; \x05 a new one, whose bytes go apart. JSON has none of these letters in it, so nothing a person writes can be taken for one. */
function scribe() {
  const ids = [], runs = []; let at = 0;
  const met = (r) => { const i = runs.indexOf(r); if (i >= 0) runs.splice(i, 1); runs.unshift(r); };
  const end = (e) => { ids.unshift(e.id); at = Date.parse(e.at); };
  return {
    write(e, raw) {
      const { id, ...rest } = e, t = Date.parse(e.at), d = t - at, iso = `"at":${JSON.stringify(e.at)}`, known = d >= 0 && new Date(t).toISOString() === e.at;
      let s = canonical(rest); if (known) s = s.replace(iso, () => `"at":\x03${d.toString(36)};`);
      s = s.replace(/[0-9a-f]{12,}/g, (r) => {      // regex-ok: rows of hex digits
        const i = ids.indexOf(r); if (i >= 0) return `\x01${i.toString(36)};`; if (r.length === 12) { const k = ids.findIndex((x) => x.startsWith(r)); return k >= 0 ? `\x02${k.toString(36)};` : r; }
        if (r.length < 16 || r.length % 2) return r; const k = runs.indexOf(r); met(r); if (k >= 0) return `\x04${k.toString(36)};`; raw.push(unhex(r)); return `\x05${(r.length / 2).toString(36)};`; });
      end(e); return s;
    },
    read(s, take) {
      const full = s.replace(/([\x01-\x05])([0-9a-z]+);/g, (_, c, n) => {      // regex-ok: the signs above
        const i = parseInt(n, 36); if (c === '\x03') return JSON.stringify(new Date(at + i).toISOString()); if (c === '\x05') { const r = hex(take(i)); met(r); return r; }
        const r = c === '\x04' ? runs[i] : ids[i]; if (r === undefined) throw new Error(CANNOT); if (c === '\x04') met(r); return c === '\x02' ? r.slice(0, 12) : r; });
      const e = JSON.parse(full); e.id = entryId(e); end(e); return e;
    },
  };
}
function taughtBy(entries) { const r = makeReader({ bits: 16 }), w = scribe(); for (const e of entries) r.learn(enc.encode(w.write(e, []))); return { r, w }; }
const roots = (entries) => { const own = new Set(entries.map((e) => e.id)); return [...new Set(entries.flatMap((e) => e.seen).filter((id) => !own.has(id)))].sort(); };
const joinAll = (l) => { const o = new Uint8Array(l.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of l) { o.set(x, i); i += x.length; } return o; };

/** the same entries, each after those it was made on: two of one thousandth of a second can lie the other way round by time */
export function causal(list) {
  const by = new Map(list.map((e) => [e.id, e])), met = new Set(), out = [];
  for (const top of [...list].sort((a, b) => -later(a, b))) { const todo = [top]; while (todo.length) { const e = todo.at(-1); if (out.length && met.has(e.id)) { todo.pop(); continue; } const first = [...e.seen, ...e.of].map((i) => by.get(i)).filter((x) => x && !met.has(x.id)); if (first.length) { todo.push(...first); continue; } met.add(e.id); out.push(e); todo.pop(); } }
  return out;
}
/** what has to arrive together: a signature and all it signs. An entry whose signature has not come is set aside over there, and a guess made on it would fail */
export function units(list) {
  const own = new Map(), all = new Set(); for (const e of list) own.set(e.id, [e]);
  for (const s of list) if (s.kind === 'signature') for (const id of s.body?.ids || []) { const a = own.get(s.id), b = own.get(id); if (b && a !== b) { a.push(...b); for (const e of b) own.set(e.id, a); } }
  for (const e of causal(list)) all.add(own.get(e.id)); return [...all].map(causal);
}
/** entries (in the order they go in) -> bytes, or null when this way does not serve. has(id): the other side holds it; get(id): an entry here; last: the latest entry they hold, to start from when these name none of theirs (a signature can come before all it signs has) */
export function guessed(entries, { get: any, has, last = null }) {
  const get = (id) => (has(id) ? any(id) : undefined);      // never walk through what they do not have
  let from = roots(entries).filter(has); if (!from.length && last && has(last)) from = [last]; if (!from.length || from.length > 8) return null; let best = null;
  for (const [d, n] of DEPTHS.entries()) {
    const read = past(from, n, get); if (!read || !read.every((e) => has(e.id))) break;
    const { r, w } = taughtBy(read), raw = [], z = r.pack(enc.encode(entries.map((e) => w.write(e, raw)).join('\n'))); if (z.length > 65535) return null;
    const out = joinAll([Uint8Array.from([d | (from.length - 1) << 3, z.length & 255, z.length >> 8]), sumOf(entries), ...from.map((id) => unhex(id.slice(0, 8))), z, ...raw]);
    if (!best || out.length < best.length) best = out; if (read.length < n) break;
  }
  if (!best) return null;
  try { const back = unguessed(best, { get, ids: from }); return canonical(back) === canonical(entries) ? best : null; } catch { return null; }      // read back before it is sent
}
/** the entries again. ids: every id held here. Throws CANNOT when they are not the ones that were sent */
export function unguessed(bytes, { get, ids: all }) {
  const ids = [...all];
  const d = bytes[0] & 7, many = (bytes[0] >> 3 & 7) + 1, n = bytes[1] | bytes[2] << 8, sum = bytes.subarray(3, 6); if (DEPTHS[d] === undefined) throw new Error(CANNOT); let i = 6;
  const wanted = Array.from({ length: many }, () => hex(bytes.subarray(i, i += 4))), from = wanted.map((p) => { const f = [...ids].filter((id) => id.startsWith(p)); if (f.length !== 1) throw new Error(CANNOT); return f[0]; });
  const read = past(from, DEPTHS[d], get); if (!read) throw new Error(CANNOT); const { r, w } = taughtBy(read), z = bytes.subarray(i, i += n);
  const take = (k) => { if (i + k > bytes.length) throw new Error(CANNOT); return bytes.subarray(i, i += k); }; let out;
  try { out = dec.decode(r.open(z, 65536)).split('\n').map((s) => w.read(s, take)); } catch { throw new Error(CANNOT); }
  if (sumOf(out).some((x, k) => x !== sum[k])) throw new Error(CANNOT); return out;
}
