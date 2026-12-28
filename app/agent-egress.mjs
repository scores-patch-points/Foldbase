// agent-egress.mjs: the sealed content a frontier model is sent for one step of an agent's work, and the way back.
// Sealed (the AI gate's own shapes, hyphae/ai-shapes.mjs): a credential or an address is replaced by a stable stand-in ⟦kind.8hex⟧
// (HMAC under this run's key) and put back on this computer only; the same value is the same stand-in every step. A number is sealed
// only when it is long enough to be a phone or an account. An owner-named value or home path goes on the list handed in; names are
// never guessed by capitals or a word list (nexus rule 8). Code identifiers, keywords, short numbers and URLs stay: that is what keeps
// a frontier model's coding ability from being reduced. Read again before it leaves: a shape left outside a stand-in refuses (fail closed).
// What it does not do: anonymise (numbers and dates can still be recognised), or see what a program does with what it is given.

import { hmac } from './vendor/pharos/vendor/noble-pq/hashes/hmac.js';
import { sha256 } from './vendor/pharos/vendor/noble-pq/hashes/sha2.js';
import { shapesIn, disjoint } from './hyphae/ai-shapes.mjs';

const te = new TextEncoder();
const hex = (b) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
const low = (w) => String(w).normalize('NFKC').trim().toLowerCase();

/** the shapes sealed in code: credentials and personal addresses. `number` and `url` are handled separately (below). */
export const SEALED_KINDS = Object.freeze(['privkey', 'jwt', 'apikey', 'fblink', 'secret', 'iban', 'card', 'idnum', 'email', 'ip', 'mac']);
const SEALED = new Set(SEALED_KINDS);
/** a number is sealed only when it could be a phone or an account, never a line number or a literal */
export const phoneLike = (value) => { const d = String(value).replace(/\D/g, ''); return d.length >= 9 || (/^\+/.test(String(value).trim()) && d.length >= 8); };
/** our own stand-ins: ⟦kind.8hex⟧, and the bracket forms a model may write for one */
export const TOKEN = /(?:⟦|\[\[|【)\s*([a-z]+)\.([0-9a-fA-F]{8})\s*(?:⟧|\]\]|】)/g;   // regex-ok: our own stand-ins

/** spans with what is already a stand-in cut out of them. The whole text is still what is read, so a shape keeps its context and
 *  nothing around a stand-in goes unsealed; the stand-in itself is never sealed again, or one restore would not bring the value back. */
function apart(text, spans) {
  TOKEN.lastIndex = 0;
  const standing = [...text.matchAll(TOKEN)].map((m) => [m.index, m.index + m[0].length]);
  return spans.flatMap((s) => {
    const out = [];
    let at = s.start;
    for (const [from, to] of standing) {
      if (to <= at || from >= s.end) continue;
      if (from > at) out.push({ ...s, start: at, end: from });
      at = to;
    }
    if (at < s.end) out.push({ ...s, start: at });
    return out;
  });
}

/**
 * makeEgress({ key, names, roots }) -> { sealText, restoreText, sealMessages, restoreValue, stats, forget }
 *   key     32 bytes (a fresh random key per run: see freshKey in agent-frontier.mjs); the same key = the same stand-ins.
 *   names   words to seal as `name` (the owner's list; never guessed).
 *   roots   absolute path prefixes to seal as `path` (for example a home folder), keeping the rest of the path intact.
 */
export function makeEgress({ key, names = [], roots = [] } = {}) {
  if (!(key instanceof Uint8Array) || key.length < 32) throw new Error('the egress seal needs a key of 32 bytes');
  const back = new Map();
  const tally = { sealed: 0, kinds: {} };
  const named = (Array.isArray(names) ? names : []).filter((n) => typeof n === 'string' && n.length >= 2);
  const home = (Array.isArray(roots) ? roots : []).filter((r) => typeof r === 'string' && r.length >= 4).map((r) => r.replace(/\/+$/, ''));   // regex-ok: trailing slashes of a path

  const tokenFor = (kind, value) => {
    const id = hex(hmac(sha256, key, te.encode(`${kind}|${low(value)}`))).slice(0, 8);
    const t = `⟦${kind}.${id}⟧`;
    if (!back.has(t)) back.set(t, String(value));
    return { t, kind };
  };

  function spansFor(text) {
    const out = [];
    for (const s of shapesIn(text)) {
      const v = text.slice(s.start, s.end);
      if (SEALED.has(s.kind) || (s.kind === 'number' && phoneLike(v))) out.push({ start: s.start, end: s.end, kind: s.kind, once: false, rank: s.rank ?? 50 });
    }
    for (const r of home) {
      let i = -1;
      while ((i = text.indexOf(r, i + 1)) !== -1) out.push({ start: i, end: i + r.length, kind: 'path', once: false, rank: 100 });
    }
    for (const n of named) {
      const re = new RegExp(`(?<![\\p{L}\\p{N}_])${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}_])`, 'giu');   // regex-ok: a name from the owner's own list, matched whole, not guessed
      for (const m of text.matchAll(re)) out.push({ start: m.index, end: m.index + m[0].length, kind: 'name', once: false, rank: 200 });
    }
    return disjoint(out).sort((a, b) => a.start - b.start || a.end - b.end);
  }

  const residual = (sealed) => {
    const left = apart(sealed, shapesIn(sealed).filter((s) => SEALED.has(s.kind) || (s.kind === 'number' && phoneLike(sealed.slice(s.start, s.end)))));
    if (left.length) throw new Error(`the seal left a ${left[0].kind} in the prompt; nothing was sent`);
  };

  function sealText(text) {
    if (typeof text !== 'string' || !text) return text;
    const spans = apart(text, spansFor(text));
    if (!spans.length) return text;
    let out = '', at = 0;
    for (const s of spans) {
      const value = text.slice(s.start, s.end);
      const { t, kind } = tokenFor(s.kind, value);
      out += text.slice(at, s.start) + t;
      at = s.end;
      tally.sealed++;
      tally.kinds[kind] = (tally.kinds[kind] || 0) + 1;
    }
    out += text.slice(at);
    residual(out);
    return out;
  }

  function restoreText(text) {
    if (typeof text !== 'string' || !text) return text;
    TOKEN.lastIndex = 0;
    return text.replace(TOKEN, (m, kind, id) => { const v = back.get(`⟦${kind}.${String(id).toLowerCase()}⟧`); return v === undefined ? m : v; });
  }

  const sealMessages = (messages) => (Array.isArray(messages) ? messages : []).map((m) => {
    if (!m || typeof m !== 'object') return m;
    if (typeof m.content === 'string') return { ...m, content: sealText(m.content) };
    if (Array.isArray(m.content)) return { ...m, content: m.content.map((p) => (p && typeof p.text === 'string' ? { ...p, text: sealText(p.text) } : p)) };
    return m;
  });

  function restoreValue(v) {
    if (typeof v === 'string') return restoreText(v);
    if (Array.isArray(v)) return v.map(restoreValue);
    if (v && typeof v === 'object') { const o = {}; for (const [k, x] of Object.entries(v)) o[k] = restoreValue(x); return o; }
    return v;
  }

  return { sealText, restoreText, sealMessages, restoreValue, stats: () => ({ sealed: tally.sealed, kinds: { ...tally.kinds } }), forget: () => { back.clear(); tally.sealed = 0; tally.kinds = {}; } };
}
