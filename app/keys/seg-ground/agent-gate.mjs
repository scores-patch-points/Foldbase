// agent-gate.mjs: what an outside agent is actually handed, under a lease (agent-lease.mjs). SEG·Ground: it clears what names a person or a thing out of what leaves, and keeps the way back on this device.
//
// TWO MODES, the owner's rule:
//   sealed  nothing the space says leaves: counts only. Every cell is withheld, even one a caller forgot to ask about (cell() never returns a value in this mode).
//   gated   a value goes out by what its field IS, not by what its text looks like:
//             plain   number, currency, percent, rating, checkbox, date, datetime, duration: released as they are.
//             pii     email, phone, url, geo, attach, link: replaced by a stand-in (email-1, phone-2...), the same value always the same stand-in, so the agent can still say "these two rows are the same".
//             free    text, longtext, single, multi, formula and any type not named here: WITHHELD, unless the owner opened that field in the lease, or the reader (`referentsOf`) says where the names in it are.
//   Names of databases, tables and fields go out as handles (table-1, field-3). The map handle <-> real name, and stand-in <-> value, lives in this object and never leaves it: reveal() puts the real words back in the agent's answer for the owner.
//
// WHY FREE TEXT IS WITHHELD AND NOT SCANNED: where a name sits in a sentence is a question for the reader (khora's UD codec, the nexus rule "language is read by the reader, never by a pattern"), not for a list of words or a pattern here. `referentsOf(text)` is that door: it returns spans
// [{ start, end, kind }] over the text. This repo has no reader wired to it, so by default free text stays home: a typed gap that refuses and says how to open it (declare the field open in the lease, or supply the reader), not a silent degrade. A span list that is not well formed makes the whole text withheld.
// WHAT THIS DOES NOT DO: it takes names out; it does not make the rest anonymous. A row of numbers and dates can still be recognised by someone who already knows the person. Pseudonymised, not anonymised.
export const WITHHELD = '[withheld: free text]';
export const PLAIN = new Set(['number', 'currency', 'percent', 'rating', 'checkbox', 'date', 'datetime', 'duration']);
export const PII = new Set(['email', 'phone', 'url', 'geo', 'attach', 'link']);
export const kindOf = (type) => (PLAIN.has(type) ? 'plain' : PII.has(type) ? 'pii' : 'free');

export function makeGate(lease, { referentsOf = null, audit = () => {}, now = () => Date.now() } = {}) {
  const sealed = lease.mode === 'sealed';
  const handles = new Map(), back = new Map(), stand = new Map(), standBack = new Map(), count = {};
  let tally = null;
  const next = (prefix) => `${prefix}-${(count[prefix] = (count[prefix] || 0) + 1)}`;
  const bump = (what) => { if (tally) tally[what]++; };
  const standIn = (prefix, value) => { const key = `${prefix}\u0000${value}`; if (!stand.has(key)) { const s = next(prefix); stand.set(key, s); standBack.set(s, String(value)); } return stand.get(key); };

  /** a handle for a name (or any value): the same thing always gets the same handle */
  const handle = (kind, payload) => { const key = `${kind}\u0000${JSON.stringify(payload)}`; if (!handles.has(key)) { const h = next(kind); handles.set(key, h); back.set(h, payload); } return handles.get(key); };
  /** the real thing a handle stands for, or undefined if this gate never issued it */
  const resolve = (h) => back.get(h);

  const wellFormed = (text, spans) => Array.isArray(spans) && spans.every((s, i) => s && Number.isInteger(s.start) && Number.isInteger(s.end) && s.start >= 0 && s.end > s.start && s.end <= text.length && typeof s.kind === 'string' && (i === 0 || s.start >= spans[i - 1].end));
  const redact = (text) => {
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
    if (k === 'plain' && ['number', 'boolean', 'string'].includes(typeof value)) { bump('released'); return value; }
    if (k === 'pii') { bump('standIn'); return standIn(type, typeof value === 'object' ? JSON.stringify(value) : value); }
    if (open && typeof value === 'string') { bump('released'); return value; }
    if (typeof value === 'string') { const r = redact(value); if (r !== null) { bump('redacted'); return r; } }
    bump('withheld'); return WITHHELD;
  }

  /** the agent's words, with its handles and stand-ins put back: for the owner's screen only, never sent anywhere. Longest first, so email-1 is not read inside email-10. */
  const reveal = (text) => {
    let out = String(text);
    for (const [k, v] of [...back.entries(), ...standBack.entries()].map(([a, b]) => [a, typeof b === 'string' ? b : JSON.stringify(b)]).sort((a, b) => b[0].length - a[0].length)) out = out.split(k).join(v);
    return out;
  };

  /** run one call and leave one audit row: what the lease let out and what it held back. The row names no value. */
  async function run(tool, work) {
    tally = { released: 0, standIn: 0, redacted: 0, withheld: 0 };
    try { return await work(); }
    finally { const row = { at: now(), lease: lease.id, agent: lease.agent, mode: lease.mode, tool, ...tally }; tally = null; audit(row); }
  }
  return { mode: lease.mode, handle, resolve, cell, reveal, run, isOpen: (field) => (lease.open?.fields || []).includes(field) };
}

/** the agent's workspace under a lease (agent.mjs): names of what is already there go out as handles; what is written is the agent's own and passes; a file is read only when the owner opened its path */
export function gateFs(fs, gate, lease) {
  const opened = (p) => (lease.open?.files || []).includes(p);
  return {
    async list(at) { const items = await fs.list(at); return items.map((e) => ({ ...e, name: gate.handle('path', `${at ? at + '/' : ''}${e.name}`) })); },
    async read(p) { const real = gate.resolve(p) ?? p; return opened(real) && gate.mode !== 'sealed' ? fs.read(real) : WITHHELD; },
    async write(p, body) { return fs.write(gate.resolve(p) ?? p, body); },
    ...(typeof fs.remove === 'function' ? { async remove(p) { return fs.remove(gate.resolve(p) ?? p); } } : {}),
  };
}
