// writers.mjs: whose an entry is. An entry's `by` is text, and a grant says which names a key may write under, not whose they are (a link's key may grant any guest name). So:
//   - an entry under a name that carries a device's id counts only with a valid signature of a key that has that id, of a key that device itself handed the name to, or of a root; and
//   - whatever decides who is trusted asks WHICH KEY signed (engine `authors`), in full, and compares that key. The name is for showing.
// Typed gap: a name carries 8 hex characters of its device's key, and a key with a chosen 8 characters can be searched for. The first rule is therefore what an entry is shown and counted by,
// and is not enough for trust; the second is, because it compares whole keys.
import * as core from './vendor/pharos/core.mjs';
import * as A from './vendor/pharos/access.mjs';
import * as I from './vendor/pharos/identity.mjs';

const enc = new TextEncoder();
/** the operations that say who is trusted: a device's marks, a helper's approval */
export const DECISIONS = new Set(['dev=', 'pim-ok=']);
/** entries that carry their own proof, inside their body */
const OWN_PROOF = new Set(['signature', 'capability', 'device-key', 'box-key']);
const isDeviceId = (s) => s.length === 8 && /^[0-9a-f]+$/.test(s);   // regex-ok: a device id is hex

/** is `by` a writer name of the device that holds `key`: `guest.<id>.<tab>`, or `<id>.<tab>` for the device that made the space */
export function nameOf(key, by) {
  const s = String(by), id = `${String(key).slice(0, 8)}.`;
  return s.startsWith(`guest.${id}`) || s.startsWith(id);
}
/** can a signature by `key` make an entry under `by` count? A guest's name is always a device's; a name that is no guest's is one when it starts with a device id. */
export function maySign(key, by) {
  const s = String(by);
  if (s.startsWith('guest.')) return nameOf(key, s);
  const first = s.split('.')[0];
  return !isDeviceId(first) || first === String(key).slice(0, 8);
}

/** entry id -> the keys whose signature over it is right. `only`, when given, is the set of ids that are wanted. */
export function signersOf(log, entries, only = null) {
  const out = new Map();
  for (const s of entries) {
    const b = s.kind === 'signature' && s.body;
    if (!b || !Array.isArray(b.ids) || (only && !b.ids.some((id) => only.has(id)))) continue;
    if (!I.verifyBytes(b.key, enc.encode(`pharos-sig/1\n${log}\n${[...b.ids].sort().join('\n')}`), b.sig)) continue;
    for (const id of b.ids) { const l = out.get(id); if (!l) out.set(id, [b.key]); else if (!l.includes(b.key)) l.push(b.key); }
  }
  return out;
}

/** does this grant let its subject write this entry? (its dates are not read here) */
export const grants = (c, e) => c.rights.includes('write') && I.covers(c.writer, String(e.by)) && c.scope.some((p) => p === '*' || String(e.addr).startsWith(p));

export const NOT_THEIRS = 'signed by a key that is not the device this writer names';
/** can a signature by `key` make `e` count under its name? The key holds a grant for it, and the name is the key's own or the device it names is among those the grant came down from. `whose` says which key is that device. */
export function standsFor(key, e, caps, whose = (k) => nameOf(k, e.by)) {
  const own = (k) => (String(e.by).startsWith('guest.') ? whose(k) : maySign(k, e.by) && whose(k));
  return caps.some((c) => {
    if (c.subject !== key || !grants(c, e)) return false;
    if (own(key) || (!String(e.by).startsWith('guest.') && maySign(key, e.by))) return true;
    const seen = new Set(), from = [c.grantedBy];
    while (from.length) {
      const g = from.pop(); if (seen.has(g)) continue; seen.add(g);
      if (own(g)) return true;
      for (const up of caps) if (up.subject === g && grants(up, e)) from.push(up.grantedBy);
    }
    return false;
  });
}
/** of `entries`, the ids that are signed, but by no key that can make them count under the name they are under (`caps`: the grants in force). An entry nobody has signed is not judged here. */
export function misnamed(entries, signed, roots, caps) {
  const out = new Set();
  for (const e of entries) {
    if (OWN_PROOF.has(e.kind)) continue;
    const keys = signed.get(e.id);
    if (keys && !keys.some((k) => roots[k] || standsFor(k, e, caps))) out.add(e.id);
  }
  return out;
}
/** the same question at the door, of what is arriving (`fine`) beside everything held (`all`). The grants are worked out only when something is under a name none of its signers has. */
export function misnamedArriving(log, fine, all, roots) {
  const signed = signersOf(log, all, new Set(fine.map((e) => e.id)));
  const doubtful = fine.filter((e) => !OWN_PROOF.has(e.kind) && signed.has(e.id) && !signed.get(e.id).some((k) => roots[k] || maySign(k, e.by)));
  if (!doubtful.length) return new Set();
  const t = core.open(log, { writer: 'check', store: core.memoryStore(), frame: false }); core.appendTo(t, 'check.phr', [...all]);
  return misnamed(doubtful, signed, roots, A.verifyAccess(t, { roots }).caps);
}

/** of the keys that signed `e`, those that wrote it: the name is the key's own, and the key holds a grant for it. A grant with dates counts only for an entry that counted (`counted`). */
export function authorsOf(e, keys, caps, counted) {
  return (keys || []).filter((k) => nameOf(k, e.by) && caps.some((c) => c.subject === k && grants(c, e) && ((!c.from && !c.until) || counted)));
}
