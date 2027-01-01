// mesh-shake.mjs: the handshake of two Foldbases over a MeshCore radio. Each says once what it packs with (the form, a sum of what its reader makes, and of its model). When that changes on
// either side it is said again. From then on a message needs no word about versions, and its NUMBER IS NOT SENT: both count, and the number is in the sum that seals it (mesh-seal.mjs).
//   startle  The seal also holds a sum of the words themselves. Engines that differ do not give noise by themselves: they give words that read well and are wrong. With the sum it is known. What was
//            not read is never shown as words; the other side is told which one (`ask`), with a new handshake, and sends that one again plain: sealed, not packed.
//   plain    Two startles between the same two engines: between those two all goes plain, until one of them changes.
// All of it is worked out from the log, so it lives through a reload and a change of device. An older Foldbase drops a handshake without a word, and is written to as before.
// typed gaps: AGAIN, TRIES, HOURLY and TWICE are set by hand.
import { toText, fromText } from './few-bytes.mjs';
import { SEAL, HEADS, DATA } from './mesh-seal.mjs';

export const FORM = 1;
export const AGAIN = 600_000, TRIES = 4, HOURLY = 6, TWICE = 2;
const NOISE = 1, SHUT = 2;
/* on the air: a piece of a Foldbase's changes (mesh-data.mjs) that answers about bundle 0. There is none, so who does not know of handshakes does nothing with it */
const HEAD = [[DATA, HEADS], [2, 5], [0, 65536]];
export const frame = (bytes) => SEAL + toText(bytes, HEAD);
/** the bytes of a handshake, or null when the text is not one */
export function shakeIn(text) { if (text[0] !== SEAL) return null; try { const f = fromText(text.slice(1)); return HEAD.every(([v, of]) => f.take(of) === v) ? f.bytes() : null; } catch { return null; } }

const hex = (b) => [...b].map((x) => x.toString(16).padStart(2, '0')).join(''), unhex = (s) => Uint8Array.from({ length: s.length / 2 }, (_, i) => parseInt(s.slice(i * 2, i * 2 + 2), 16));
const two = (n) => [n >> 8, n & 255];
/** which message, by the second it was sent (the radio sends that along): 1 to 65535 */
export const askOf = (at) => at % 65535 + 1;
/** eng: { reader, model }; heard: the name of their last handshake, 0 for none; ask: the message not read; why */
export const write = (eng, { heard = 0, ask = 0, why = 0 } = {}) => hex([FORM | why << 6, ...two(eng.reader), ...two(eng.model), ...globalThis.crypto.getRandomValues(new Uint8Array(2)), ...two(heard), ...two(ask)]);
export function read(p) { const b = unhex(p), n = (i) => b[i] << 8 | b[i + 1]; return b.length < 11 ? null : { form: b[0] & 63, why: b[0] >> 6, reader: n(1), model: n(3), heard: n(7), ask: n(9), name: nameOf(p), p }; }
/** a handshake by two bytes of its sum */
const nameOf = (p) => { let h = 2166136261; for (const c of p) h = Math.imul(h ^ c.charCodeAt(0), 16777619); h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d); return ((h ^ (h >>> 13)) >>> 0) % 65535 + 1; };
const same = (a, b) => !!a && !!b && a.form === (b.form || FORM) && a.reader === b.reader && a.model === b.model;
const engines = (mine, theirs) => [mine.reader, mine.model, theirs.reader, theirs.model].join('.');
/** kept with a startle, so that it is known between which engines it was */
export const between = engines;

/** what the log says of the handshakes with one person. `now`: what this device packs with */
export function shaken(entries, peer, now) {
  /* a new lock, or a message of theirs with none, and what was agreed before is over: their device may be a new one */
  const from = entries.findLastIndex((e) => e.body.peer === peer && (e.op === 'mesh-key+' || (e.op === 'mesh+' && e.body.bare) || (e.op === 'mesh-shake+' && e.body.bare)));
  const l = entries.slice(from + 1).filter((e) => e.op === 'mesh-shake+' && e.body.peer === peer && e.body.p).map((e) => ({ ...read(e.body.p), way: e.body.way, at: e.body.at, got: e.body.got })), outs = l.filter((s) => s.way === 'out'), ins = l.filter((s) => s.way === 'in');
  const shown = new Set([...ins.map((s) => s.heard), ...entries.filter((e) => e.op === 'mesh+' && e.body.peer === peer && e.body.sh).map((e) => e.body.sh[0])]), out = outs.at(-1), theirs = ins.at(-1), since = l.indexOf(theirs), held = outs.findLast((s) => shown.has(s.name) || (s.got === true && l.indexOf(s) > since));      // their radio took it. If their Foldbase has it not, the message after it startles, and what they then name is used
  let level = 0, startles = 0;
  if (theirs && now) { const key = engines(now, theirs); startles = entries.filter((e) => (e.op === 'mesh+' || e.op === 'mesh-shake+') && e.body.peer === peer && e.body.between === key).length; level = theirs.form !== FORM || theirs.reader !== now.reader || startles >= TWICE ? 0 : theirs.model && theirs.model === now.model ? 2 : 1; }
  return { l, outs, ins, out, theirs, level, startles,
    /** what the next message of mine goes under, or null: no handshake of mine reached them */
    way: held && theirs ? { mine: held, theirs } : null,
    /** what a message of theirs may have gone under: the newest first, and a few before it, as some were on their way */
    ways: outs.slice(-3).reverse().flatMap((mine) => ins.slice(-3).reverse().map((t) => ({ mine, theirs: t }))) };
}
/** the number of my next message under `way` */
export const nextNo = (entries, peer, { mine, theirs }) => 1 + entries.reduce((n, e) => (e.op === 'mesh-done+' && e.body.sh && e.body.peer === peer && e.body.sh[0] === mine.name && e.body.sh[1] === theirs.name ? Math.max(n, e.body.no) : n), 0);
/** their numbers that came under `way`: Map of number -> text */
export const cameNo = (entries, peer, { mine, theirs }) => new Map(entries.filter((e) => e.op === 'mesh+' && e.body.peer === peer && e.body.sh && e.body.sh[0] === mine.name && e.body.sh[1] === theirs.name).map((e) => [e.body.no, e.body.noise ? null : e.body.x]));

/** the handshake that is owed to this person now, or null: { heard, ask, why }, or { bare, ask } to one whose lock cannot be told here. wrote: a message was just sent to them. entries: only what this person's own devices wrote */
export function owed(entries, peer, now, { at, wrote = false, locked }) {
  const mine = entries.filter((e) => e.op === 'mesh-shake+' && e.body.peer === peer && e.body.way === 'out'); if (mine.filter((e) => at - e.body.at < 3600).length >= HOURLY) return null;
  const told = new Set(mine.map((e) => e.body.ask)), lack = entries.findLast((e) => e.op === 'mesh+' && e.body.peer === peer && e.body.ask && at - e.body.at < 3600 && !told.has(e.body.ask));
  if (lack && !locked) return lack.body.pairs ? { bare: true, ask: lack.body.ask } : null;
  if (!locked) return null; const s = shaken(entries, peer, now), heard = s.theirs ? s.theirs.name : 0;
  if (lack) return { heard, ask: lack.body.ask, why: lack.body.noise ? NOISE : SHUT };
  const fresh = same(s.out, now), t = s.theirs; if (fresh && t && (t.heard === s.out.name || s.out.heard === t.name) && s.out.got !== false) return null;      // both have both
  if (fresh && s.way && s.way.mine === s.out) return null;
  if (!t && !wrote) return null;      // the first is said with a message, never by itself
  let n = 0; for (const x of [...s.l].reverse()) { if (x.way === 'in' || !same(x, now)) break; n++; }      // said and not answered
  return n && (n >= TRIES || (at - s.out.at) * 1000 < AGAIN * 2 ** (n - 1)) ? null : fresh && s.out.got === false ? { heard, ask: s.out.ask, why: s.out.why } : { heard, ask: 0, why: 0 };
}
/** messages they could not read, to go again: [{ of, ask }] */
export function again(entries, peer, at) {
  const out = [], done = entries.filter((e) => e.op === 'mesh-done+' && e.body.peer === peer);
  for (const e of entries) if (e.op === 'mesh-shake+' && e.body.peer === peer && e.body.way === 'in' && e.body.ask && at - e.body.at < 3600) { const d = done.findLast((x) => x.body.at && askOf(x.body.at) === e.body.ask && at - x.body.at < 86_400); if (d && !out.some((x) => x.of === d.body.of) && !done.some((x) => x.body.again === e.body.ask) && done.filter((x) => x.body.of === d.body.of).length < 3) out.push({ of: d.body.of, ask: e.body.ask }); }
  return out;
}
export const isNoise = (why) => why === NOISE;
