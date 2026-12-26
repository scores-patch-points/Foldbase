// agent-gate.mjs: what an outside agent is actually handed, under a lease (agent-lease.mjs). SEG·Ground: it clears what names a person or a thing out of what leaves, and keeps the way back on this device.
//
// TWO MODES, the owner's rule:
//   sealed  nothing the space says leaves: counts only. Every cell is withheld, even one a caller forgot to ask about (cell() never returns a value in this mode).
//   gated   a value goes out by what its field IS, not by what its text looks like:
//             plain   number, currency, percent, rating, checkbox, date, datetime, duration: released as they are WHEN THE VALUE HAS THAT TYPE'S SHAPE (conforms, below); a value of any other shape is treated as free text.
//             pii     email, phone, url, geo, attach, link: replaced by a stand-in (email-1, phone-2...), the same value always the same stand-in, so the agent can still say "these two rows are the same".
//             free    text, longtext, single, multi, formula and any type not named here: WITHHELD, unless the owner opened that field in the lease, or the reader (`referentsOf`) says where the names in it are.
//   Names of databases, tables and fields go out as handles (table-1, field-3). The map handle <-> real name, and stand-in <-> value, lives in this object and never leaves it: reveal() puts the real words back in the agent's answer for the owner.
//
// FREE TEXT goes out only through the wall (hyphae/ai-wall.mjs, given as `wall`): every word that is not cleared is sealed, and with no judge on this computer it is withheld. With a wall, stand-ins and handles are the same each time for this space.
// WITHOUT A WALL free text is withheld and not scanned: where a name sits in a sentence is a question for the reader (khora's UD codec, the nexus rule "language is read by the reader, never by a pattern"), not for a list of words or a pattern here. `referentsOf(text)` is that door: it returns spans
// [{ start, end, kind }] over the text. This repo has no reader wired to it, so by default free text stays home: a typed gap that refuses and says how to open it (declare the field open in the lease, or supply the reader), not a silent degrade. A span list that is not well formed makes the whole text withheld.
// WHAT THIS DOES NOT DO: it takes names out; it does not make the rest anonymous. A row of numbers and dates can still be recognised by someone who already knows the person. Pseudonymised, not anonymised.
import { shapesIn } from '../../hyphae/ai-shapes.mjs';

export const WITHHELD = '[withheld: free text]';
export const PLAIN = new Set(['number', 'currency', 'percent', 'rating', 'checkbox', 'date', 'datetime', 'duration']);
export const PII = new Set(['email', 'phone', 'url', 'geo', 'attach', 'link']);
export const kindOf = (type) => (PLAIN.has(type) ? 'plain' : PII.has(type) ? 'pii' : 'free');

// A type is a CLAIM about a cell, not a fact. The app's own cell editor stores whatever was typed when it is not a number (index.html commit: isNaN(n) ? val : n), and the data layer's date check reads only the first ten characters
// (connect/data.mjs isDay), so a name can sit in a number, date or yes/no field. gate-falsify.test.mjs found 1,324 of 12,512 such cells released. A value goes out as "plain" only when its SHAPE is the type's; anything else is treated as free
// text (withheld unless the owner opened the field). These are formats, read position by position: no pattern, and no attempt to read language.
const dig = (s, a, b) => { if (b > s.length) return false; for (let i = a; i < b; i++) { const c = s.charCodeAt(i); if (c < 48 || c > 57) return false; } return true; };
const isDay = (s) => typeof s === 'string' && s.length === 10 && s[4] === '-' && s[7] === '-' && dig(s, 0, 4) && dig(s, 5, 7) && dig(s, 8, 10) && (() => { const d = new Date(`${s}T00:00:00Z`); return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s; })();
const isMoment = (s) => {
  if (typeof s !== 'string' || s.length < 16 || s.length > 35 || !isDay(s.slice(0, 10)) || (s[10] !== 'T' && s[10] !== ' ') || !dig(s, 11, 13) || s[13] !== ':' || !dig(s, 14, 16) || Number(s.slice(11, 13)) > 23 || Number(s.slice(14, 16)) > 59) return false;
  let i = 16;
  if (s[i] === ':') { if (!dig(s, i + 1, i + 3) || Number(s.slice(i + 1, i + 3)) > 60) return false; i += 3; if (s[i] === '.') { let j = i + 1; while (j < s.length && dig(s, j, j + 1)) j++; if (j === i + 1 || j - i - 1 > 9) return false; i = j; } }
  if (i === s.length || (s[i] === 'Z' && i + 1 === s.length)) return true;
  return (s[i] === '+' || s[i] === '-') && s.length === i + 6 && dig(s, i + 1, i + 3) && s[i + 3] === ':' && dig(s, i + 4, i + 6) && Number(s.slice(i + 1, i + 3)) <= 23 && Number(s.slice(i + 4, i + 6)) <= 59;
};
const isClock = (s) => typeof s === 'string' && s.length > 0 && s.length <= 12 && [...s].every((c) => (c >= '0' && c <= '9') || c === ':') && s.split(':').length <= 3 && s.split(':').every((p) => p.length > 0);
const isNumeric = (v) => (typeof v === 'number' && Number.isFinite(v)) || (typeof v === 'string' && v.length <= 24 && v.trim() === v && v !== '' && Number.isFinite(Number(v)) && String(Number(v)) === v);
/** does this value have the shape its declared plain type has? Fail closed: an unknown type, an object, a string of the wrong shape: no. */
export function conforms(type, value) {
  switch (type) {
    case 'number': case 'currency': case 'percent': case 'rating': return isNumeric(value);
    case 'checkbox': return typeof value === 'boolean' || value === 'true' || value === 'false';
    case 'date': return isDay(value);
    case 'datetime': return isMoment(value);
    case 'duration': return isNumeric(value) || isClock(value);
    default: return false;
  }
}

/** a whole number long enough to be a phone, an account or an id number, whatever the field says it is */
const isLongNumber = (type, v) => ['number', 'currency', 'percent', 'rating', 'duration'].includes(type) && Math.abs(Number(v)) >= 1e8 && Number.isInteger(Number(v));   // typed gap: nine digits

export function makeGate(lease, { referentsOf = null, wall = null, audit = () => {}, onError = () => {}, now = () => Date.now() } = {}) {
  const sealed = lease.mode === 'sealed';
  const handles = new Map(), back = new Map(), stand = new Map(), standBack = new Map(), count = {};
  let tally = null;
  const note = (kind) => { if (tally) tally.kinds[kind] = (tally.kinds[kind] || 0) + 1; };
  const next = (prefix) => `${prefix}-${(count[prefix] = (count[prefix] || 0) + 1)}`;
  const bump = (what) => { if (tally) tally[what]++; };
  const standIn = (prefix, value) => { note(prefix); if (wall) return wall.standIn(prefix, value); const key = `${prefix}\u0000${value}`; if (!stand.has(key)) { const s = next(prefix); stand.set(key, s); standBack.set(s, String(value)); } return stand.get(key); };

  /** a handle for a name (or any value): the same thing always gets the same handle */
  const handle = (kind, payload) => { const key = `${kind}\u0000${JSON.stringify(payload)}`; if (!handles.has(key)) { const h = wall ? `${kind}-${wall.standIn('name', key).slice(6, 18)}` : next(kind); handles.set(key, h); back.set(h, payload); } return handles.get(key); };
  /** the real thing a handle stands for, or undefined if this gate never issued it */
  const resolve = (h) => back.get(h);

  const wellFormed = (text, spans) => Array.isArray(spans) && spans.every((s, i) => s && Number.isInteger(s.start) && Number.isInteger(s.end) && s.start >= 0 && s.end > s.start && s.end <= text.length && typeof s.kind === 'string' && (i === 0 || s.start >= spans[i - 1].end));
  const redact = (text) => {
    if (wall) { const t = wall.sealedOf(text); if (t !== null) for (const m of t.split('⟦').slice(1)) note(m.split('⟧')[0].split('.')[0]); return t; }
    const spans = referentsOf ? referentsOf(text) : null;
    if (!wellFormed(text, spans)) return null;
    let out = '', at = 0;
    for (const s of spans) { out += text.slice(at, s.start) + standIn(s.kind, text.slice(s.start, s.end)); at = s.end; }
    return out + text.slice(at);
  };

  /** one cell of a table: { type, value, open } -> what may leave */
  function cell({ type, value, open = false }) {
    if (sealed) { bump('withheld'); return WITHHELD; }
    if (value === null || value === undefined || value === '') return value ?? null;      // nothing to name
    const k = kindOf(type);
    if (k === 'plain' && conforms(type, value)) { if (isLongNumber(type, value)) { bump('standIn'); return standIn('number', value); } bump('released'); return value; }
    if (k === 'pii') { bump('standIn'); return standIn(type, typeof value === 'object' ? JSON.stringify(value) : value); }
    if (open && typeof value === 'string' && !shapesIn(value).some((s) => s.kind !== 'number' || [...value.slice(s.start, s.end)].filter((c) => c >= '0' && c <= '9').length >= 9)) { bump('released'); return value; }   // the owner said this field holds no name; a key or an address in it still goes through the wall
    if (typeof value === 'string') { const r = redact(value); if (r !== null) { bump('redacted'); return r; } }
    bump('withheld'); return WITHHELD;
  }

  /** the agent's words, with its handles and stand-ins put back: for the owner's screen only, never sent anywhere. Longest first, so email-1 is not read inside email-10. */
  const reveal = (text) => {
    let out = wall ? wall.restore(text) : String(text);
    for (const [k, v] of [...back.entries(), ...standBack.entries()].map(([a, b]) => [a, typeof b === 'string' ? b : JSON.stringify(b)]).sort((a, b) => b[0].length - a[0].length)) out = out.split(k).join(v);
    return out;
  };

  /** run one call and leave one audit row: what the lease let out and what it held back. The row names no value. */
  async function run(tool, work) {   // the row is kept before anything is handed over: if it cannot be, nothing is (the throw in `finally` replaces the answer)
    tally = { released: 0, standIn: 0, redacted: 0, withheld: 0, kinds: {} };
    try { return await work(); }
    finally { const row = { at: now(), lease: lease.id, agent: lease.agent, mode: lease.mode, tool, ...tally }; tally = null; await audit(row); }
  }
  return { mode: lease.mode, wall, handle, resolve, cell, reveal, run, onError, isOpen: (field) => (lease.open?.fields || []).includes(field) };
}

/** the agent's workspace under a lease (agent.mjs): names of what is already there go out as handles; what is written is the agent's own and passes; a file is read only when the owner opened its path */
export function gateFs(fs, gate, lease) {
  const opened = (p) => (lease.open?.files || []).includes(p);
  // a file system says WHERE it failed ("ENOENT ... open '/home/<person>/notes/<name>.txt'"), and the model is told what a tool said: so a failure is one fixed sentence, never the system's own words
  // (found by test/gate-falsify-wire.test.mjs; the real reason is the owner's: it goes to the gate's `onError`, which run() takes from its caller)
  const safe = (f) => async (...a) => { try { return await f(...a); } catch (e) { try { gate.onError(e); } catch { /* the owner's log failing changes nothing for the model */ } throw new Error('the workspace could not do that'); } };
  return {
    list: safe(async (at) => { const items = await fs.list(at); return items.map((e) => ({ ...e, name: gate.handle('path', `${at ? at + '/' : ''}${e.name}`) })); }),
    read: safe(async (p) => { const real = gate.resolve(p) ?? p; return opened(real) && gate.mode !== 'sealed' ? fs.read(real) : WITHHELD; }),
    write: safe(async (p, body) => fs.write(gate.resolve(p) ?? p, body)),
    ...(typeof fs.remove === 'function' ? { remove: safe(async (p) => fs.remove(gate.resolve(p) ?? p)) } : {}),
  };
}
