// mesh-data.mjs: the changes of a Foldbase passed slowly over a MeshCore radio to another device that has the same one. What goes is what the other side lacks (delta.mjs), sealed with the
// Foldbase's own key and checked on arrival like any file (engine.mjs deltaFor, takeDelta): an entry names what it was made on, so pieces and bundles may come in any order.
//
// A GOOD NEIGHBOUR. A radio channel is everybody's. So: off for each radio until the person turns it on; a message always goes first; nothing goes unless the channel has been quiet; nothing is
// flooded, a route must be known; and all of it, every repeater's part counted, stays under SHARE of the time. What cannot go yet waits, and goes together with what came after it.
// typed gaps: SHARE, QUIET, GAP, GATHER, AGAIN, PIECES and BEHIND are set by hand. That a device holds something is believed from its radio: who has that radio's key can delay changes, not read or alter them.
import { toText, fromText } from './few-bytes.mjs';
import { SEAL, HEADS, DATA } from './mesh-seal.mjs';
import { roomFor, bytesOf } from './meshcore.mjs';
import { sha256 } from './vendor/pharos/core.mjs';

export const SHARE = 0.001;                  // of the time: 3.6 seconds an hour
const HOUR = 3_600_000, QUIET = 15_000, GAP = 20_000, GATHER = 120_000, AGAIN = 600_000, PIECES = 64;
export const BUNDLE = 6000, BEHIND = 24_000;    // bytes of records in one bundle; sealed bytes above which it is not for a radio
const KINDS = 5, [HAVE, DELTA, STATE, ASK, GUESS] = [0, 1, 2, 3, 4];
const b64 = (u) => btoa(String.fromCharCode(...u)), unb64 = (t) => Uint8Array.from(atob(t), (c) => c.charCodeAt(0));
const join = (l) => { const o = new Uint8Array(l.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of l) { o.set(x, i); i += x.length; } return o; };
const idOf = (bytes) => { const h = sha256(bytes); return 1 + (((h[0] << 16) | (h[1] << 8) | h[2]) % 65535); };      // 0 asks what is held

/** milliseconds in the air for a message of `n` bytes of text, by the radio's own settings (Semtech's formula; 16 symbols of preamble), its receipt with it */
export function airtime(n, { sf, bw, cr }) {
  const sym = 2 ** sf / bw, one = (len) => (20.25 + 8 + Math.max(0, Math.ceil((8 * len - 4 * sf + 44) / (4 * (sf - (sym > 16 ? 2 : 0))))) * (cr > 4 ? cr : cr + 4)) * sym;
  return one(Math.ceil((n + 5) / 16) * 16 + 6) + one(8);
}
const frame = (type, nums, bytes = new Uint8Array(0)) => SEAL + toText(bytes, [[DATA, HEADS], [type, KINDS], ...nums]);
export const isData = (text) => { if (text[0] !== SEAL) return false; try { return fromText(text.slice(1)).take(HEADS) === DATA; } catch { return false; } };
/** the most bytes one piece can carry, whatever they are */
export const PIECE = (() => { let n = 60; while (bytesOf(frame(KINDS - 1, [[65535, 65536], [PIECES - 1, PIECES], [PIECES - 1, PIECES]], new Uint8Array(n + 1).fill(255))) <= roomFor('n:')) n++; return n; })();
function pieces(type, bytes) { const id = idOf(bytes), n = Math.ceil(bytes.length / PIECE); return Array.from({ length: n }, (_, i) => frame(type, [[id, 65536], [i, PIECES], [n - 1, PIECES]], bytes.subarray(i * PIECE, (i + 1) * PIECE))); }

/** space: the engine; radio: meshcore.mjs; store: { get(), set(o) }, kept on this device; busy(): a message is waiting to go. */
export function meshData(space, radio, { store, now = Date.now, busy = () => false, share = SHARE } = {}) {
  const S = { on: {}, spent: [], ...(store.get() || {}) }, save = () => store.set(S);
  /* S.on[node key] = { base: what they are known to hold, out: { id, text: pieces, got: [], tries, next, whole, ids }, first: entries wanted sooner, left: bytes of the bundles after this one, about, line: short answers, in: { id: { type, n, at, got: {} } }, seen, since, why } */
  const spent = () => { S.spent = S.spent.filter(([t]) => now() - t < HOUR); return S.spent.reduce((n, [, ms]) => n + ms, 0); };
  let running = false, last = 0;
  const size = () => space.raw().length;
  const cost = (text, node) => airtime(bytesOf(text), radio.info) * (1 + (node.hops || 0));
  const say = (p, text) => { if (!p.line.includes(text)) p.line.push(text); if (p.line.length > 8 + PIECES) p.line.shift(); };

  const lacks = async (base) => new Set((await space.deltaFor(unb64(base), { most: BUNDLE })).ids), writers = (pick) => [...new Set(space.raw().filter(pick).map((e) => String(e.by)))],
    holds = async (without) => b64(await space.deltaSummary({ without, detail: writers((e) => without.has(e.id)) }));      // a hole in a writer's entries is named exactly, or all of that writer's would go again
  const tag = (w) => sha256(new TextEncoder().encode(w)).slice(0, 3), same = (a, b) => a.every((x, i) => x === b[i]);
  /** the next thing for this radio, or null */
  async function next(p) {
    if (p.line.length && now() >= (p.lineAt || 0)) return { text: p.line[0], went: (ok) => { if (ok || (p.lineTries = (p.lineTries || 0) + 1) > 6) { p.line.shift(); p.lineTries = 0; p.lineAt = 0; } else p.lineAt = now() + AGAIN / 10 * 2 ** p.lineTries; } };
    const o = p.out;
    if (o) {
      if (now() < o.next) return null; const i = o.got.indexOf(false);
      const late = (ms) => { o.next = now() + Math.min(ms * 2 ** Math.min(o.tries++, 6), 24 * HOUR); };
      if (i >= 0) return { text: o.text[i], went: (ok) => { if (ok) { o.got[i] = true; o.tries = 0; o.next = o.got.includes(false) ? 0 : now() + AGAIN; } else late(AGAIN); } };
      return { text: frame(ASK, [[o.id, 65536]]), went: () => late(AGAIN) };      // all came to their radio, and nothing was said: did their Foldbase take it?
    }
    if (!p.base) return now() < (p.ask || 0) ? null : { text: frame(ASK, [[0, 65536]], p.about ? unb64(p.about) : undefined), went: () => { p.ask = now() + Math.min(AGAIN * 2 ** Math.min(p.asks = (p.asks || 0) + 1, 8), 24 * HOUR); } };
    const n = size(); if (n === p.seen) return null;
    if (n !== p.size) { p.size = n; p.since = now(); save(); return null; }      // still being written: what belongs together goes together
    if (now() - p.since < GATHER) return null;
    const d = await space.deltaFor(unb64(p.base), { most: BUNDLE, guess: 1, first: p.first || [] });
    if (d.unsure.length && !p.exact) { p.exact = true; p.base = null; p.ask = 0; p.about = b64(join(d.unsure.slice(0, 20).map(tag))); save(); return next(p); }      // whose entries have holes there: asked once which ones they hold
    if (!d.bundles.length) { Object.assign(p, { exact: false, seen: n, why: '', first: [], left: [] }); save(); return null; }
    const [b, ...others] = d.bundles, g = d.short[0], part = g ? g.length / b.length : 1, left = others.map((x) => Math.ceil(x.length * part));      // the others are made when it is their turn: how long they get is guessed from this one
    if (left.reduce((s, x) => s + x, (g || b).length) > BEHIND || (g || b).length > PIECE * PIECES) { Object.assign(p, { seen: n, left: [], why: 'Too far behind for radio. Connect both to the internet once.' }); save(); return null; }
    p.why = ''; p.left = left; p.out = { ...load({ b: b64(b), g: g && b64(g) }), ids: d.sent[0] }; save(); return next(p);
  }
  /** a bundle made ready: what they could not have guessed, or, where that does not serve, the whole of it */
  const load = ({ b, g }) => { const bytes = unb64(g || b), text = pieces(g ? GUESS : DELTA, bytes); return { id: idOf(bytes), text, got: text.map(() => false), tries: 0, next: 0, whole: g ? b : null }; };
  /** they hold this bundle: what they hold is now all but the rest */
  async function done(p) { const o = p.out, rest = await lacks(p.base); for (const id of o.ids) rest.delete(id); p.base = await holds(rest); p.first = (p.first || []).filter((id) => rest.has(id)); p.seen = null; p.out = null; }
  /** how long until all of it has gone, in milliseconds, if nobody else talks and nothing is lost: the same counting as tick(), run ahead */
  function wait(p, node) {
    const bytes = [...(p.out ? p.out.text.filter((_, i) => !p.out.got[i]).map(bytesOf) : []), ...p.line.map(bytesOf), ...(p.left || []).flatMap((n) => Array.from({ length: Math.ceil(n / PIECE) }, (_, i) => Math.min(PIECE, n - i * PIECE) * 1.15 + 6))];
    let t = now(); spent(); const used = S.spent.map((x) => [...x]), cap = HOUR * share; if (!bytes.length) return 0;
    for (const n of bytes) { const ms = airtime(n, radio.info) * (1 + (node?.hops || 0)); if (ms > cap) return Infinity; t = Math.max(t, (used.at(-1)?.[0] || 0) + GAP); for (;;) { while (used.length && t - used[0][0] >= HOUR) used.shift(); if (used.reduce((s, x) => s + x[1], 0) + ms <= cap) break; t = used[0][0] + HOUR; } used.push([t, ms]); }
    return t - now();
  }
  return {
    on: (key) => !!S.on[key],
    /** the person's choice, for one radio; off forgets what was waiting */
    set(key, yes) { if (!yes) delete S.on[key]; else if (!S.on[key]) S.on[key] = { line: [], in: {}, base: null, out: null }; save(); },
    /** { waiting: pieces still to go, about; ms: how long that takes, at best; why } for the screen */
    state(key) { const p = S.on[key]; if (!p) return null; return { waiting: p.line.length + (p.out ? p.out.got.filter((g) => !g).length : 0) + (p.left || []).reduce((n, b) => n + Math.ceil(b / PIECE), 0), ms: wait(p, radio.nodes().find((x) => x.key === key)), why: p.why || '' }; },
    /** the entries that wait, and those already on their way: { ids, going } */
    async list(key) { const p = S.on[key]; if (!p || !p.base) return { ids: [], going: [] }; const ids = await lacks(p.base), going = p.out ? p.out.ids : []; for (const id of going) ids.delete(id); return { ids: [...ids], going }; },
    /** these go before the others. A bundle of which a part has come is finished first: what went would be wasted */
    async first(key, ids) { const p = S.on[key]; if (!p) return; p.first = [...new Set([...ids, ...(p.first || [])])]; p.since = 0; p.size = size(); p.seen = null; if (p.out && !p.out.got.includes(true)) p.out = null; save(); },
    used: () => spent() / HOUR,
    /** one that came. Anything from a radio that is not turned on is dropped. -> whether entries came with it */
    async take(key, text) {
      const p = S.on[key]; if (!p) return false; let f, type, id; try { f = fromText(text.slice(1)); f.take(HEADS); type = f.take(KINDS); id = f.take(65536); } catch { return false; }
      try {
        if (type === ASK) {
          if (!id) { const q = f.bytes(), about = Array.from({ length: Math.floor(q.length / 3) }, (_, i) => q.slice(i * 3, i * 3 + 3)), b = await space.deltaSummary({ detail: about.length ? writers(() => true).filter((w) => about.some((a) => same(a, tag(w)))) : [] }); if (b.length <= PIECE * PIECES && !p.line.length) for (const t of pieces(HAVE, b)) say(p, t); return false; }
          const g = p.in[id], lack = g && !g.done ? Array.from({ length: g.n }, (_, i) => i).filter((i) => !(i in g.got)) : [];
          say(p, frame(STATE, [[id, 65536], [g ? 1 : 0, 3]], Uint8Array.from(lack))); return false;
        }
        if (type === STATE) {
          const known = f.take(3), lack = [...f.bytes()], o = p.out; if (!o || o.id !== id) return false;
          if (known === 2) { if (o.whole) p.out = { ...load({ b: o.whole }), ids: o.ids }; } else if (known && !lack.length) await done(p); else { for (const i of known ? lack : o.got.keys()) if (i < o.got.length) o.got[i] = false; o.next = 0; } return false;
        }
        const i = f.take(PIECES), n = f.take(PIECES) + 1, bytes = f.bytes(); if (i >= n || bytes.length > PIECE) return false;
        const g = p.in[id] || (p.in[id] = { type, n, at: now(), got: {} }); if (g.done) { if (i === n - 1) say(p, frame(STATE, [[id, 65536], [1, 3]])); return false; } if (g.n !== n || g.type !== type) return false; g.got[i] = b64(bytes); g.at = now();
        const ids = Object.keys(p.in).sort((a, b) => p.in[b].at - p.in[a].at); for (const k of [...ids.filter((k) => p.in[k].type === HAVE).slice(1), ...ids.filter((k) => p.in[k].type !== HAVE).slice(6)]) delete p.in[k];
        if (Object.keys(g.got).length < n) return false;
        const whole = join(Array.from({ length: n }, (_, k) => unb64(g.got[k]))); if (idOf(whole) !== id) { delete p.in[id]; return false; }
        if (type === HAVE) { delete p.in[id]; try { await space.deltaFor(whole, { most: BUNDLE }); } catch { return false; } p.base = b64(whole); p.seen = null; p.asks = 0; p.about = null; return false; }      // it opens here: it is of this Foldbase
        try { const was = p.base && await lacks(p.base), r = await (type === GUESS ? space.takeShort(whole) : space.takeDelta(whole));
          if (was) p.base = await holds(was);      // what they sent they have: it does not go back to them
          p.in[id] = { type, n, at: now(), got: {}, done: true }; say(p, frame(STATE, [[id, 65536], [1, 3]])); return r.changes > 0; } catch (e) { delete p.in[id]; if (e && e.code === 'CANNOT_GUESS') { say(p, frame(STATE, [[id, 65536], [2, 3]])); return false; } p.why = 'What came was not from this Foldbase.'; return false; }
      } finally { save(); }
    },
    /** send at most one piece, if a good neighbour may now. -> whether one went */
    async tick() {
      if (running || radio.closed || busy()) return false; running = true;
      try {
        for (const [key, p] of Object.entries(S.on)) {
          const node = radio.nodes().find((x) => x.key === key); if (!node) continue;
          if (node.hops === null || node.hops === undefined) { p.why = 'Waiting for a route. Send them a message first.'; continue; }
          if (String(p.why).startsWith('Waiting')) p.why = '';
          if (now() - last < GAP || now() - radio.heard.at < QUIET) return false;
          const it = await next(p); if (!it) continue; const ms = cost(it.text, node);
          if (spent() + ms > HOUR * share || busy() || radio.closed) return false;
          last = now(); S.spent.push([last, ms]); save();      // counted before it goes: a page that closes meanwhile has still used the time
          const r = await radio.sendNode(key, it.text).catch((e) => { if (radio.closed) return null; return { got: false }; }); if (!r) return false; it.went(!!r.got); save(); return true;
        }
        return false;
      } finally { running = false; }
    },
  };
}
