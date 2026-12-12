// commons-vaccine.mjs: a vaccine, its chain of custody, and the test that it is pure.
//
// A vaccine is what an immune system gets BEFORE exposure: a small, signed bundle of receptors (and, optionally, a few
// exemplars of the pathogen) made by a security maker and handed down a chain of custody, so an instance can be
// immunised without ever having been sick. Two things are checked before anything is installed, and they are different
// in kind:
//
//   1. CUSTODY is about PROVENANCE. The bundle digest is signed by its maker; every handoff names that digest, the
//      holder it left and the holder it went to, and carries that holder signature; and the maker is one this instance
//      already trusts. A missing hop, a reordered hop, an altered receptor or a substituted maker breaks the digest and
//      the bundle is refused. This is the chain of custody: not a promise about who is good, a proof about who held what.
//
//   2. PURITY is about HARM. The bundle receptors are run against THIS instance's own history first. A receptor that
//      fires on self is contaminated: installing it would make the organism attack itself, which is the classic vaccine
//      injury and the first failure mode of every immune system. It is refused, and the batch is named so its maker can
//      withdraw it and everyone who took it can be told.
//
// Neither check is a judgment about a person. A refused vaccine costs nothing. An accepted one changes only what
// oversight recommends; it never writes to the log, never changes a fold, and never decides anything.
//
// TYPED GAPS (ours, not measured): v1 trusts a maker by PINNING its public key on the instance (or by naming the space
// root). A log-vouched maker directory, so a new maker can be introduced by a quorum rather than by hand, is the next
// slice and is not claimed here. The digest is over the bundle body only, so custody can grow without re-signing by
// the maker, which is the point of a chain.

import * as core from './vendor/pharos/core.mjs';
import * as I from './vendor/pharos/identity-pure.mjs';
import { fires } from './commons-immune.mjs';

const TE = new TextEncoder();
const hex = (u) => [...u].map((b) => b.toString(16).padStart(2, '0')).join('');
const isLine = (v) => typeof v === 'string' && v.length > 0 && !v.includes('\n');

export const VACCINE = 'eodb-vaccine/1';
export const HANDOFF = 'eodb-vaccine/handoff/1';
export const WITHDRAWAL = 'eodb-vaccine/withdrawal/1';

const makerMsg = (d) => TE.encode(VACCINE + '\n' + d);
const hopMsg = (d, from, to, at) => TE.encode(HANDOFF + '\n' + d + '\n' + from + '\n' + to + '\n' + String(at));
const withdrawMsg = (d, why) => TE.encode(WITHDRAWAL + '\n' + d + '\n' + why);

// the part a maker signs. custody is deliberately NOT in it: a chain grows after the maker is gone.
const bodyOf = (v) => ({ kind: v.kind, batch: v.batch, maker: v.maker, issued: v.issued, note: v.note, receptors: v.receptors, exemplars: v.exemplars, ...(v.supersedes ? { supersedes: v.supersedes } : {}) });

/** a bundle as text, for carrying it by file, DM or relay. Canonical JSON, so the digest is stable across transports. */
export const bundleToJSON = (v) => JSON.stringify(v);

/** parse text back into a bundle, and prove it is one: shape, maker signature and digest are all re-checked on load. */
export function bundleFromJSON(text) {
  let v;
  try { v = JSON.parse(String(text)); } catch (e) { throw new Error('not a vaccine: not JSON'); }
  const why = shape(v);
  if (why.length) throw new Error('not a vaccine: ' + why.join('; '));
  if (!I.verifyBytes(v.maker, makerMsg(digestOf(v)), v.makerSig || '')) throw new Error('not a vaccine: the maker signature does not cover this bundle');
  return v;
}

/** the bundle identity: the hash of what the maker signed. Two bundles with the same digest are the same vaccine. */
export const digestOf = (v) => hex(core.sha256(TE.encode(core.canonical(bodyOf(v)))));

/** who holds it now: the last hop recipient, or the maker if it was never handed on */
export const holderOf = (v) => { const c = Array.isArray(v && v.custody) ? v.custody : []; return c.length ? c[c.length - 1].to : (v && v.maker); };

function shape(v) {
  const why = [];
  if (!v || typeof v !== 'object') return ['not an object'];
  if (v.kind !== VACCINE) why.push('not a vaccine (kind is ' + String(v && v.kind) + ')');
  if (!isLine(v.batch)) why.push('batch must be one line');
  if (!isLine(v.maker)) why.push('maker must be one line');
  if (!isLine(v.note || 'x')) why.push('note must be one line');
  if (!Array.isArray(v.receptors) || !v.receptors.length) why.push('a vaccine needs at least one receptor');
  else for (const r of v.receptors) if (!r || typeof r.id !== 'string' || !r.id) why.push('every receptor needs an id');
  if (!Array.isArray(v.exemplars || [])) why.push('exemplars must be a list');
  if (!Array.isArray(v.custody || [])) why.push('custody must be a list');
  if (v.supersedes !== undefined && !isLine(v.supersedes)) why.push('supersedes must be one line');
  return why;
}

/** make a bundle: the maker signs the digest, and that is the whole identity of the vaccine */
export function makeVaccine({ maker, batch, issued, receptors, exemplars = [], note = '', supersedes = null } = {}) {
  if (!maker || !maker.pub || !maker.priv) throw new Error('a vaccine needs a maker with pub and priv');
  const v = { kind: VACCINE, batch, maker: maker.pub, issued: issued || null, note: note || '', receptors, exemplars, ...(supersedes ? { supersedes } : {}) };
  if (v.supersedes !== undefined && !isLine(v.supersedes)) throw new Error('bad vaccine: supersedes must be one line');
  const why = shape(v);
  if (why.length) throw new Error('bad vaccine: ' + why.join('; '));
  v.makerSig = I.signBytes(maker.priv, makerMsg(digestOf(v)));
  return v;
}

/** pass a bundle on. Only the current holder can, and the hop is bound to the digest, so it cannot be moved to another vaccine. */
export function handoff(v, { from, to, at } = {}) {
  if (!from || !from.pub || !from.priv) throw new Error('a handoff needs the holder key');
  if (from.pub !== holderOf(v)) throw new Error('only the current holder can pass this vaccine on');
  if (!isLine(to)) throw new Error('to must be a single line');
  const d = digestOf(v);
  const hop = { from: from.pub, to, at: at === undefined ? null : at, sig: null };
  hop.sig = I.signBytes(from.priv, hopMsg(d, hop.from, hop.to, hop.at));
  return { ...v, custody: [...(v.custody || []), hop] };
}

/**
 * Prove where a bundle came from, without trusting the courier: the maker signature over the digest, the maker is
 * trusted here, and every hop links the previous holder to the next under that same digest.
 */
export function verifyCustody(v, { trusted = new Set() } = {}) {
  const why = shape(v);
  const d = why.length ? null : digestOf(v);
  if (!why.length && !I.verifyBytes(v.maker, makerMsg(d), v.makerSig || '')) why.push('the maker signature does not cover this bundle');
  const anchor = trusted instanceof Set ? trusted : new Set(Object.keys(trusted || {}));
  if (!why.length && !anchor.has(v.maker)) why.push('this maker is not trusted here');
  let holder = v && v.maker, hops = 0;
  if (!why.length) for (const h of v.custody || []) {
    if (!h || h.from !== holder) { why.push('the chain is broken: ' + String(h && h.from) + ' is not holding it'); break; }
    if (!I.verifyBytes(h.from, hopMsg(d, h.from, h.to, h.at), h.sig || '')) { why.push('a handoff is not signed by ' + h.from); break; }
    holder = h.to; hops++;
  }
  return { ok: why.length === 0, why, digest: d, maker: v && v.maker, holder, hops };
}

/**
 * Does this vaccine attack the patient? Every receptor is run against this instance's own history. A receptor that
 * fires on self is contamination, named individually so the maker can see which one and withdraw the batch.
 */
export function purity(v, self = []) {
  const bad = new Set(), examples = [];
  for (const r of (v && v.receptors) || []) for (const o of self || []) {
    if (fires(r, o)) { bad.add(r.id); if (examples.length < 5) examples.push({ receptor: r.id, firedOn: o.kind + ':' + String(o.subject).slice(0, 16) }); break; }
  }
  return { pure: bad.size === 0, contaminated: [...bad], tested: (self || []).length, examples };
}

/** a maker takes a batch back. Only the maker key can, and it names the digest, so it cannot be aimed at another vaccine. */
export function withdraw(v, { maker, why } = {}) {
  if (!maker || !maker.pub || !maker.priv) throw new Error('a withdrawal needs the maker key');
  if (maker.pub !== v.maker) throw new Error('only the maker can withdraw a batch');
  const d = digestOf(v);
  const reason = why || 'withdrawn';
  if (!isLine(reason)) throw new Error('why must be one line');
  return { kind: WITHDRAWAL, digest: d, batch: v.batch, maker: v.maker, why: reason, sig: I.signBytes(maker.priv, withdrawMsg(d, reason)) };
}

/** has this bundle (or its batch) been withdrawn by its own maker? A foreign signature is not a withdrawal. */
export function isWithdrawn(v, list = []) {
  const d = digestOf(v);
  for (const w of list || []) {
    if (!w || w.kind !== WITHDRAWAL) continue;
    if (w.digest !== d && w.batch !== v.batch) continue;
    if (w.maker !== v.maker) continue;
    if (I.verifyBytes(v.maker, withdrawMsg(w.digest, w.why), w.sig || '')) return { yes: true, why: w.why, by: w.maker };
  }
  return { yes: false };
}

/** does this bundle continue an installed line? True only when `supersedes` names a digest this instance
 *  already holds, from the same maker. A batch that starts a line needs a human (first install); a batch that
 *  continues one may ride the auto-booster. Forged lineage (a foreign digest, an unknown digest) fails closed. */
export function lineageOf(bundle, installed = new Map()) {
  const prev = installed.get(bundle && bundle.supersedes);
  if (!bundle || !bundle.supersedes) return { ok: false, why: 'starts a line: no supersedes' };
  if (!prev) return { ok: false, why: 'supersedes an unknown digest' };
  if (prev.maker !== bundle.maker) return { ok: false, why: 'supersedes a different maker' }; 
  return { ok: true, prev: bundle.supersedes };
}

/** the two gates in order, with the reason named. This is what an instance calls before installing anything. */
export function accept(v, { trusted = new Set(), self = [], withdrawn = [] } = {}) {
  const c = verifyCustody(v, { trusted });
  if (!c.ok) return { ...c, ok: false, stage: 'custody' };
  const w = isWithdrawn(v, withdrawn);
  if (w.yes) return { ...c, ok: false, stage: 'withdrawn', why: ['withdrawn by its maker: ' + w.why] };
  const p = purity(v, self);
  if (!p.pure) return { ...c, ok: false, stage: 'purity', why: ['this vaccine attacks the patient: ' + p.contaminated.join(', ')], purity: p };
  return { ...c, ok: true, stage: 'accepted', purity: p };
}
