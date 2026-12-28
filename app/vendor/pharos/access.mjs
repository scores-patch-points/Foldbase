// access: who may do what, where, until when. Capabilities are ordinary entries; a delegation can only NARROW what its grantor holds.
// Portable (core + identity). Builds on identity.mjs (signatures over entry ids); this adds scope, rights, expiry and invite links.
//
//   capability   DEF·Pattern   body { subject, writer, scope:[prefix...], rights:[read|write|grant], from, until, grantedBy, sig }
//                sig = sign(grantedBy, "pharos-cap/1\n<log>\n<subject>\n<writer>\n<scopes>\n<rights>\n<from>\n<until>")
// An entry COUNTS iff a valid signature by key K vouches for it and K is a root, or holds a valid capability that
//   - lets it speak as the entry's writer, - has the write right, - covers the entry's address, - was live at the entry's own time,
//   - and, if the capability has a `from` or an `until`, a STANDING key has signed for the entry as well (see NOT_SEEN).
// A capability is valid iff its signature is right and its grantor is a root, or holds a valid grant-capability that covers it
// (scope, rights, writer, from and until all within the grantor's). Revoking (retracting) one kills everything delegated from it.
// What a revocation takes away is the GRANT, the grantor's signature over that text, so every entry carrying it goes, copies included.
// A revocation stops counting only if its signer is put out by one that holds whatever happens (a root's, or one nobody contests). So a
// key may revoke itself, and keys that revoke each other are ALL out until a root revokes one of them.
// An entry's `at` is chosen by its writer, so it can keep an entry out and is never enough to let one in. Under a capability with dates, what lets it in is a
// standing key's signature over that entry, given while the capability is open. So an expired key does not unwrite what was signed for in time, and cannot
// add to it by dating an entry back. A capability with no dates is judged on the signature alone, as before.
import * as core from './core.mjs';
import { generateKey, keyFromSeed, signBytes, verifyBytes, covers, signIds, isLine } from './identity.mjs';

const enc = (s) => new TextEncoder().encode(s);
// base64url without Buffer, so invite links work in a browser as well as in Node (the format is the same)
export const toB64u = (str) => { const bytes = new TextEncoder().encode(str); let bin = ''; for (const b of bytes) bin += String.fromCharCode(b); return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
export const fromB64u = (b64) => { const bin = atob(b64.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((b64.length + 3) % 4)); return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0))); };
const arr = (x) => (Array.isArray(x) ? x : [x]);
const RIGHTS = ['read', 'write', 'grant'];

export function ensureKinds(h) {
  if (!core.entries(h).some((e) => e.kind === 'kind' && e.body && e.body.name === 'capability')) core.weave(h, { cell: 'DEF·Figure', kind: 'kind', addr: 'kind:capability', body: { name: 'capability', cell: 'DEF·Pattern' } });
}
// msg() is plain text: a newline between fields, a comma between list items, nothing escaped. A value holding a separator, or one that
// prints like another ('' like null, a one-item list like its item, [''] like []), would let one signature be read as two different
// grants. Such values are never signed and never accepted; the signed format is unchanged. LIMIT: a comma scope that is ALREADY signed
// (by a copy without this check) can still be presented split, and the split holds no comma. Only a new signed format could tell.
const isTime = (v) => v == null || (isLine(v) && v !== '');
/** the first field of a capability that is not safe to sign, or null */
function unclear(c) {
  if (!isLine(c.subject)) return 'subject';
  if (!isLine(c.writer)) return 'writer';
  if (!c.scope.every((s) => isLine(s) && s !== '' && !s.includes(','))) return 'scope';
  if (!c.rights.every((r) => RIGHTS.includes(r))) return 'rights';
  if (!isTime(c.from)) return 'from';
  if (!isTime(c.until)) return 'until';
  return null;
}
const msgText = (log, c) => `pharos-cap/1\n${log}\n${c.subject}\n${c.writer}\n${[...c.scope].sort().join(',')}\n${[...c.rights].sort().join(',')}\n${c.from || ''}\n${c.until || ''}`;
const msg = (log, c) => enc(msgText(log, c));
// Who may revoke is judged on what the signed text says, read the one way it may now be signed (a comma always separates), so an entry
// that cuts or types the same text differently neither widens nor narrows who that is.
const items = (list) => { const t = [...list].sort().join(','); return t ? t.split(',') : []; };
const said = (c) => ({ subject: `${c.subject}`, writer: `${c.writer}`, scope: items(c.scope), rights: items(c.rights), from: `${c.from || ''}` || null, until: `${c.until || ''}` || null });

/** weave a capability: `grantor` ({pub, priv}) lets `subject` speak as `writer` (a name or 'prefix.*') on addresses starting with `scope`, with `rights` */
export function grantCap(h, grantor, { subject, writer, scope = '*', rights = ['read', 'write'], from = null, until = null }) {
  if (!rights.every((r) => RIGHTS.includes(r))) throw new core.PharosError('BAD_RIGHTS', `rights must be among ${RIGHTS.join(', ')}`);
  const c = { subject, writer, scope: arr(scope), rights: [...rights], from, until, grantedBy: grantor.pub };
  const bad = unclear(c);
  if (bad) throw new core.PharosError('BAD_CAP', `${bad} cannot be signed: text without a newline, and a scope item may not be empty or hold a comma`);
  ensureKinds(h);
  c.sig = signBytes(grantor.priv, msg(h.name, c));
  return core.weave(h, { cell: 'DEF·Pattern', kind: 'capability', addr: `capability:${subject.slice(0, 16)}:${c.sig.slice(0, 12)}`, body: c });
}
/** revoke: retract the capability entry, which takes the grant it carries out of every entry (and everything delegated from it), signed by `key`, which must be a root, the grantor, the subject itself, or a holder of a covering grant right */
export function revoke(h, key, capEntryId, why = 'revoked') {
  const e = core.weave(h, { cell: 'NUL·Figure', kind: 'retract', addr: `retract:${capEntryId.slice(0, 12)}`, of: [capEntryId], body: { why } });
  signIds(h, key, [e.id]); // sign ONLY the retraction: a revoker must not endorse everyone else's entries
  return e;
}

// A capability with a start or an end. Its dates cannot be held against `at` alone: a key whose time is over would go on writing by dating its entries back. So an entry under one counts only
// when a standing key has signed for that very entry too: a root, or a key that a root itself gave write and grant over everything, with no dates (a founder's own device). No clock is read here,
// so replicas holding the same entries agree. A host signs, while the capability is open by its own clock, for what verifyAccess lists in `waiting`. What reaches no such host in time does not count.
export const NOT_SEEN = 'capability has dates, and no standing key has signed for this entry';
const dated = (c) => !!(c.from || c.until);
const standing = (caps, roots, key) => !!roots[key] || caps.some((d) => d.subject === key && roots[d.grantedBy] && !dated(d) && d.scope.includes('*') && d.rights.includes('write') && d.rights.includes('grant'));

const scopeCovers = (parent, child) => child.every((s) => parent.some((p) => p === '*' || (s !== '*' && s.startsWith(p))));
const narrows = (d, c) => scopeCovers(d.scope, c.scope) && c.rights.every((r) => d.rights.includes(r)) && covers(d.writer, c.writer)
  && (d.until == null || (c.until != null && c.until <= d.until)) && (d.from == null || (c.from != null && c.from >= d.from));

const guestLane = (w) => { const m = /^guest\.([0-9a-f]{8})(?:\.|$)/.exec(String(w)); return m ? m[1] : null; };   // regex-ok: a device-id lane, not language
/** a capability for a guest device's lane may only be delegated to a key that is not that device by a grantor already inside that lane
 *  (not by the top-level `guest.*` invite key, which could otherwise hand any guest's lane to a key of its choosing) */
const laneGrantOk = (c, grantorWriter) => {
  const x = guestLane(c.writer); if (!x) return true;
  if (String(c.subject).toLowerCase().startsWith(x)) return true;   // the device's own key, e.g. an invite key admitting a new device
  return String(grantorWriter) !== 'guest.*' && guestLane(grantorWriter) === x;
};

function validFrom(capEntries, roots) {
  const valid = []; const isRoot = (pub) => !!roots[pub];
  for (let changed = true; changed;) {
    changed = false;
    for (const e of capEntries) {
      if (valid.includes(e)) continue;
      const c = e.body;
      if (isRoot(c.grantedBy)) { valid.push(e); changed = true; continue; }
      if (valid.some((d) => d.body.subject === c.grantedBy && d.body.rights.includes('grant') && narrows(d.body, c) && laneGrantOk(c, d.body.writer))) { valid.push(e); changed = true; }
    }
  }
  return valid;
}

// Everything is computed from ALL entries, never from core.fold: a retraction only takes effect if it is itself authorised.
function analyse(h, roots) {
  const all = core.entries(h);
  const vouched = new Map();
  for (const s of all.filter((e) => e.kind === 'signature' && e.body && Array.isArray(e.body.ids))) {
    const valid = verifyBytes(s.body.key, enc(`pharos-sig/1\n${h.name}\n${[...s.body.ids].sort().join('\n')}`), s.body.sig);
    for (const id of s.body.ids) (vouched.get(id) || vouched.set(id, []).get(id)).push({ key: s.body.key, valid });
  }
  // Every capability entry its grantor really signed, and the grant it carries. Only a clear one can grant; a revocation may name any.
  // An entry around a signature takes no key to make, so a revocation is held against the grant, never against one entry id.
  const signed = new Map(), grantOf = new Map();
  for (const e of all) {
    if (e.kind !== 'capability' || !e.body || !Array.isArray(e.body.scope) || !Array.isArray(e.body.rights)) continue;
    let text; try { text = msgText(h.name, e.body); } catch (err) { continue; } // a field that cannot be printed was never signed
    if (verifyBytes(e.body.grantedBy, enc(text), e.body.sig)) { signed.set(e.id, e); grantOf.set(e.id, JSON.stringify([e.body.grantedBy, text])); }
  }
  const capEntries = [...signed.values()].filter((e) => !unclear(e.body));
  const retracts = all.filter((e) => e.kind === 'retract');
  const standingWithout = (gone) => validFrom(capEntries.filter((c) => !gone.has(grantOf.get(c.id))), roots);
  // the grants (not entry ids) that some revocation is entitled to take away while exactly `gone` are out of force
  const revocableWithout = (gone) => {
    const caps = standingWithout(gone), out = new Set(), holds = (key) => caps.some((d) => d.body.subject === key);
    for (const r of retracts) for (const t of r.of) {
      const target = signed.get(t); if (!target) continue;
      const grant = said(target.body);
      const may = (vouched.get(r.id) || []).filter((x) => x.valid).some((x) => roots[x.key] || ((x.key === target.body.grantedBy || x.key === grant.subject) && holds(x.key)) || caps.some((d) => d.body.subject === x.key && d.body.rights.includes('grant') && narrows(d.body, grant)));
      if (may) out.add(grantOf.get(t));
    }
    return out;
  };
  // A revocation can remove the very right it, or one that answers it, was made with, so there may be no answer that agrees with itself.
  // Two bounds close in instead: `sure` is revoked even with every doubtful grant gone, `revoked` is all that no sure one prevents.
  // Where they stay apart the grant is out. `sure` only grows, so this ends; the result depends on the set of entries, not their order.
  let sure = new Set(), revoked = revocableWithout(sure);
  for (let next; (next = revocableWithout(revoked)).size > sure.size;) { sure = next; revoked = revocableWithout(sure); }
  const caps = standingWithout(revoked).map((e) => ({ id: e.id, ...e.body }));
  return { all, vouched, caps, retracts };
}

/** @param roots { <pub>: true } keys believed from the start (all rights, everywhere). @returns { counted:Set<id>, uncounted:[{id, why}], waiting:[{id, during:[{from, until}]}], caps }
 *  `waiting`: the uncounted entries that lack nothing but a standing key's signature, each with the dates of the capabilities it would count under. */
export function verifyAccess(h, { roots = {} } = {}) {
  const { all, vouched, caps, retracts } = analyse(h, roots);
  const counted = new Set(), uncounted = [], waiting = [];
  for (const e of all) {
    if (e.kind === 'signature' || e.kind === 'capability' || e.kind === 'device-key') continue;
    const v = vouched.get(e.id) || [];
    if (!v.length) { uncounted.push({ id: e.id, why: 'unsigned' }); continue; }
    if (!v.some((x) => x.valid)) { uncounted.push({ id: e.id, why: 'bad signature' }); continue; }
    let best = { stage: 0, why: 'signer not authorized' }, ok = false, seen = null;
    const during = [];
    for (const x of v.filter((y) => y.valid)) {
      if (roots[x.key]) { ok = true; break; }
      for (const c of caps.filter((k) => k.subject === x.key)) {
        let st = 1, why = 'key may not speak as this writer';
        // a capability for the whole `guest.*` pattern is an INVITE key: it may grant devices their own lanes but may not author
        // entries itself (otherwise the link's key could write under any guest's name)
        if (c.writer === 'guest.*') { why = 'an invite key may grant, not author entries'; }
        else if (covers(c.writer, e.by)) { st = 2; why = 'key has no write right';
          if (c.rights.includes('write')) { st = 3; why = 'outside the key\'s scope';
            if (scopeCovers(c.scope, [e.addr])) {
              if (c.from && e.at < c.from) { st = 4; why = 'capability not yet valid'; } else if (c.until && e.at > c.until) { st = 4; why = 'capability expired'; }
              else if (dated(c) && !(seen ??= v.some((y) => y.valid && standing(caps, roots, y.key)))) { st = 5; why = NOT_SEEN; during.push({ from: c.from || null, until: c.until || null }); } else { ok = true; break; } } } }
        if (st > best.stage) best = { stage: st, why };
      }
      if (ok) break;
    }
    if (ok) counted.add(e.id); else uncounted.push({ id: e.id, why: best.why });
    if (!ok && during.length) waiting.push({ id: e.id, during });
  }
  // A retraction of data takes effect only if it counted AND is not itself withdrawn by a later one that counts: the target is taken out only by an
  // effective retraction, newest first, as core.mjs viewOf does. (A retraction of a retraction is how a thing comes back, so a withdrawn withdrawal
  // must not leave the thing gone.) Capability retractions were handled above (and are authorised separately).
  const gone = new Set();
  for (let i = retracts.length - 1; i >= 0; i--) {
    const r = retracts[i];
    if (gone.has(r.id) || !counted.has(r.id)) continue;
    for (const t of r.of) gone.add(t);
  }
  for (const id of gone) counted.delete(id);
  return { counted, uncounted: uncounted.filter((u) => !gone.has(u.id)), waiting: waiting.filter((w) => !gone.has(w.id)), caps };
}

/** may `pub` grant exactly this capability right now? (a root can; others only within a valid grant-capability that covers it) */
export function canGrant(h, pub, { writer, scope = '*', rights = ['read', 'write'], from = null, until = null }, { roots = {} } = {}) {
  if (roots[pub]) return true;
  const probe = { writer, scope: arr(scope), rights, from, until };
  return analyse(h, roots).caps.some((d) => d.subject === pub && d.rights.includes('grant') && narrows(d, probe));
}

/** may this key read addresses starting with `addr`? (the question key distribution asks before sealing a scope key to a device) */
export function canRead(h, pub, addr, { roots = {}, at = new Date().toISOString() } = {}) {
  if (roots[pub]) return true;
  return analyse(h, roots).caps.some((c) => c.subject === pub && c.rights.includes('read') && scopeCovers(c.scope, [addr]) && (!c.from || at >= c.from) && (!c.until || at <= c.until));
}

// ---- invite links ----------------------------------------------------------------------------------------------------
// A link carries a fresh key that the issuer has granted (with the right to grant down). Whoever holds the link can add ONE device of their
// own, under a name they pick, with at most what the link allows. Revoke the invite's capability and every device it admitted stops counting.
// A link cannot be limited to a single use by the log alone (that needs agreement); expiry and revocation are the controls.
export function createInvite(h, issuer, { scope, rights = ['read', 'write'], writer, until = null }) {
  if (!writer || !writer.endsWith('*')) throw new core.PharosError('BAD_INVITE', 'writer must be a prefix pattern like "friends.*"');
  const k = generateKey();
  const entry = grantCap(h, issuer, { subject: k.pub, writer, scope, rights: [...new Set([...rights, 'grant'])], until });
  const body = { log: h.name, seed: k.priv.slice(0, 64), pub: k.pub, writer, scope: arr(scope), rights, until };
  return { link: `pharos-invite:1:${toB64u(JSON.stringify(body))}`, pub: k.pub, entryId: entry.id };
}
export function parseInvite(link) {
  const m = /^pharos-invite:1:([A-Za-z0-9_-]+)$/.exec(String(link));
  if (!m) throw new core.PharosError('BAD_INVITE', 'not an invite link');
  const b = JSON.parse(fromB64u(m[1]));
  if (!b.seed || !b.pub || !b.writer) throw new core.PharosError('BAD_INVITE', 'incomplete invite');
  return b;
}
/** the redeemer adds their device under `name` (the invite key signs the grant). Returns the capability entry. */
export function redeem(h, link, { name, device }) {
  const b = parseInvite(link);
  if (!/^[A-Za-z0-9_-]{1,32}$/.test(String(name))) throw new core.PharosError('BAD_NAME', 'name must be 1-32 letters, digits, - or _');
  const k = keyFromSeed(b.seed);
  if (k.pub !== b.pub) throw new core.PharosError('BAD_INVITE', 'invite key does not match');
  return grantCap(h, k, { subject: device, writer: b.writer.slice(0, -1) + name, scope: b.scope, rights: b.rights, until: b.until });
}
