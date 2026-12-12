// udhr-attest.mjs: FULL CREATION PROVENANCE. Code is 'good' here only if it shows how it came to be, link by link,
// and every link a verifier can recompute. A signature alone proves who claims; it cannot show the making.
//
// THE RULE. GOOD = TRACEABLE, and unprovenanced is a NAMED failure, never silence. The chain has required links:
//   source      the corpus: which rendering of the Declaration (digest recomputed from udhr.mjs)
//   capacity    the karaka inventory that corpus yields (recomputed)
//   requirements the receptors compiled from it (recomputed)
//   task        what was asked (digest of the request)
//   generator   what made it (model/tool identity and config, digest)
//   edits       the ordered changes: path, before, after (digests; the actual creation trace)
//   gates       the checks that ran, with their verdicts
//   artifact    the result (tree digest)
// A chain missing any of these is refused by name. 'work' and 'sign' are optional links: cost and attribution.
//
// WHY A HASH CHAIN AND NOT A LIST. Each link commits to the digest of the one before it, so a step cannot be
// removed, reordered or edited after the fact without breaking every link after it. That is what makes the
// provenance evidence rather than a story: the shape is verifiable end to end.
//
// WHAT IS RECOMPUTED, AND WHAT IS ONLY RECORDED. source, capacity, requirements and artifact are recomputed from
// primary material, so substituting any of them fails. task, generator and edits are RECORDED: they are digests of
// things the verifier did not witness, so they prove the claim is internally consistent and un-tampered, not that the
// events happened. Gates are recorded with their verdicts; re-running them needs the harness, and that gap is named.
//
// WORK is a ratchet, not a virtue: the nonce is ground over the chain head, so re-labelling an old artifact under a
// new corpus costs the work again. It does not make an artifact good, and it is not Sybil resistance.
//
// THE MARK IS NOT THE PROOF. A provenance line is embedded for humans and can be stripped. Stripping it changes the
// artifact digest, so the stripped copy fails the claim while the original still passes. The chain head is the mark.

import * as I from './vendor/pharos/identity-pure.mjs';
import { corpusDigest, karakaDigest } from './udhr.mjs';
import { REQUIREMENTS } from './udhr-receptors.mjs';

export const ATTEST = 'eodb-udhr-attest/2';
export const PROVENANCE = 'udhr-provenance';
export const REQUIRED = Object.freeze(['source', 'capacity', 'requirements', 'task', 'generator', 'edits', 'gates', 'artifact']);
/** a link a statement may add, and the only one that changes what is owed: 'frontier' waives REPLAY, never grounding. */
export const OPTIONAL = Object.freeze(['frontier']);

const enc = new TextEncoder();
const hex = (u) => Array.from(u, (b) => b.toString(16).padStart(2, '0')).join('');

/** canonical JSON: keys sorted at every level, so a digest is identical on every machine and transport */
export function canonical(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']';
  return '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + canonical(v[k])).join(',') + '}';
}

export async function sha(data) {
  const bytes = typeof data === 'string' ? enc.encode(data) : (data instanceof Uint8Array ? data : new Uint8Array(data));
  return hex(new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', bytes)));
}

/** a tree digest: path -> bytes, sorted by path. Editing, adding or removing a file changes it; reordering does not. */
export async function treeDigest(files) {
  const list = (files || []).map((f) => ({ p: String(f.path), x: typeof f.text === 'string' ? f.text : f.bytes })).sort((a, b) => (a.p < b.p ? -1 : a.p > b.p ? 1 : 0));
  const parts = [];
  for (const f of list) parts.push(f.p + '\u0000' + (await sha(f.x === undefined || f.x === null ? '' : f.x)));
  return sha(parts.join('\u0001'));
}

export const receptorsDigest = () => sha(canonical(REQUIREMENTS.map((r) => [r.id, r.kind, r.all, r.article])));

/** one link: its digest commits to the link name, its value, and the digest of the link before it. */
export const linkDigest = ({ link, value, prev }) => sha(ATTEST + '\nlink\n' + link + '\n' + prev + '\n' + canonical(value));

/** build a chain from ordered steps [{link, value}]. -> { steps: [{link, digest, prev, value}], head } */
export async function chain(steps) {
  const out = [];
  let prev = 'genesis';
  for (const s of steps || []) {
    const digest = await linkDigest({ link: s.link, value: s.value, prev });
    out.push({ link: s.link, prev, digest, value: s.value });
    prev = digest;
  }
  return { steps: out, head: prev };
}

/** leading zero bits of a hex digest */
export function leadingZeroBits(h) { let n = 0; for (const ch of h) { const v = parseInt(ch, 16); if (v === 0) { n += 4; continue; } if (v < 2) return n + 3; if (v < 4) return n + 2; if (v < 8) return n + 1; return n; } return n; }

/** grind the chain head: find a nonce with `bits` leading zeros. Cost doubles per bit; a speed bump, named as one. */
export async function grind(head, { bits = 16, max = 1 << 26 } = {}) {
  if (!Number.isInteger(bits) || bits < 0 || bits > 40) throw new Error('bits must be 0..40');
  for (let nonce = 0; nonce < max; nonce++) {
    const digest = await sha(head + '\nwork\n' + nonce);
    if (leadingZeroBits(digest) >= bits) return { bits, nonce, digest };
  }
  throw new Error('no nonce under ' + max + ' for ' + bits + ' bits');
}

/** the statement: the chain, its head, optional work and signature. */
export async function provenance({ task, generator, edits, base = null, gates = null, frontier = null, artifact, bits = 0, at = new Date().toISOString(), key = null } = {}) {
  if (!artifact) throw new Error('provenance needs the artifact: { files: [{ path, text }] } or a digest string');
  if (task === undefined || task === null) throw new Error('provenance needs the task: what was asked');
  if (!generator) throw new Error('provenance needs the generator: what made it');
  const artifactDigest = typeof artifact === 'string' ? artifact : await treeDigest(artifact.files || []);
  const m = await manifestOf({ edits: edits || [], base });
  const steps = [
    { link: 'source', value: { of: 'Universal Declaration of Human Rights', rendering: 'unicode-org/udhr eng', corpus: await corpusDigest() } },
    { link: 'capacity', value: { karakas: await karakaDigest() } },
    { link: 'requirements', value: { receptors: await receptorsDigest(), count: REQUIREMENTS.length } },
    { link: 'task', value: { task: await sha(typeof task === 'string' ? task : canonical(task)) } },
    { link: 'generator', value: { generator: typeof generator === 'string' ? await sha(generator) : await sha(canonical(generator)) } },
    { link: 'edits', value: { manifest: await manifestDigest(m), count: (m.edits || []).length } },
    { link: 'gates', value: { gates: gates || { ran: false } } },
    { link: 'artifact', value: { artifact: artifactDigest } },
  ];
  if (frontier) {
    if (!frontier.why || typeof frontier.why !== 'string') throw new Error('a frontier claim needs why: what makes this work frontier');
    const atGates = steps.findIndex((x) => x.link === 'gates');
    steps.splice(atGates < 0 ? steps.length : atGates, 0, { link: 'frontier', value: { why: String(frontier.why), bounds: frontier.bounds === undefined ? null : frontier.bounds, successor: frontier.successor === undefined ? null : frontier.successor } });
  }
  const c = await chain(steps);
  const s = { kind: ATTEST, v: 2, at, steps: c.steps, head: c.head, manifest: m };
  if (bits > 0) s.work = await grind(s.head, { bits });
  if (key && key.priv) { s.by = key.pub; s.sig = I.signBytes(key.priv, enc.encode(ATTEST + '\nhead\n' + s.head + '\n' + canonical({ work: s.work || null }))); }
  return s;
}

/** verify a statement: rebuild every link from its value and prev, require the required links, and recompute
 *  the digests that can be recomputed. -> { ok, complete, missing[], why[] }. Nothing is inferred. */
export async function verifyProvenance(s, { artifact = null } = {}) {
  const why = [], missing = [];
  if (!s || s.kind !== ATTEST) return { ok: false, complete: false, missing: [], why: ['not a creation provenance'] };
  const steps = Array.isArray(s.steps) ? s.steps : [];
  let prev = 'genesis';
  const byLink = new Map();
  for (const st of steps) {
    if (!st || typeof st.link !== 'string') { why.push('a link with no name'); break; }
    if (st.prev !== prev) { why.push('the chain breaks at ' + st.link + ' (prev does not match)'); break; }
    const d = await linkDigest({ link: st.link, value: st.value, prev });
    if (d !== st.digest) { why.push('the link ' + st.link + ' was changed after it was chained'); break; }
    byLink.set(st.link, st);
    prev = d;
  }
  if (prev !== s.head) why.push('the head is not the end of this chain');
  for (const need of REQUIRED) if (!byLink.has(need)) missing.push(need);
  const src = byLink.get('source'), cap = byLink.get('capacity'), req = byLink.get('requirements'), art = byLink.get('artifact');
  if (src && src.value.corpus !== await corpusDigest()) why.push('the source is not this rendering of the Declaration');
  if (cap && cap.value.karakas !== await karakaDigest()) why.push('the capacity is not the one this corpus yields');
  if (req && req.value.receptors !== await receptorsDigest()) why.push('the requirements are not the ones this file compiles');
  if (art) {
    if (artifact !== null) { const d = typeof artifact === 'string' ? artifact : await treeDigest(artifact.files || []); if (d !== art.value.artifact) why.push('the artifact in hand is not the one this chain ends with'); }
  }
  if (s.work) {
    if (s.work.digest !== await sha(s.head + '\nwork\n' + s.work.nonce)) why.push('the work does not cover this head');
    else if (leadingZeroBits(s.work.digest) < s.work.bits) why.push('the work is less than it claims');
  }
  if (s.sig) {
    if (!s.by) why.push('a signature with no signer');
    else if (!I.verifyBytes(s.by, enc.encode(ATTEST + '\nhead\n' + s.head + '\n' + canonical({ work: s.work || null })), s.sig)) why.push('the signature does not cover this head');
  }
  const fr = byLink.get('frontier') || null;
  let replay = null;
  if (s.manifest) {
    const rp = await reproduce(s);
    replay = { ok: rp.ok, why: rp.why };
    // a manifest that is present and does not replay is a broken trace, never an exemption: frontier waives the
    // REQUIREMENT to have a manifest, not the correctness of one that is offered.
    if (!rp.ok) for (const w of rp.why) why.push('replay: ' + w);
  } else if (byLink.has('edits')) {
    replay = { ok: false, why: ['no manifest'] };
    if (!fr) why.push('no manifest: the trace cannot be rebuilt (not reproducible)');
  }
  const complete = missing.length === 0;
  const ok = why.length === 0 && complete;
  return { ok, complete, standing: ok ? (fr ? 'frontier' : 'verified') : 'unprovenanced', missing, why, replay, frontier: fr ? fr.value : null };
}

/** the manifest: the VALUES behind the edits link, so the artifact can be rebuilt, not just checked. Bound into the chain
 *  by its digest, carried in the statement, and replayed by reproduce(). */
export async function manifestOf({ edits = [], base = null } = {}) {
  const list = (edits || []).map((e) => ({
    path: String(e.path),
    before: e.before === undefined ? null : e.before,
    after: e.after === undefined ? null : e.after,
  }));
  const baseFiles = base === null ? null : (base && Array.isArray(base.files) ? base.files : base).map((f) => ({ path: String(f.path), text: typeof f.text === 'string' ? f.text : f.bytes === undefined ? '' : f.bytes }));
  return { kind: 'eodb-udhr-manifest/1', base: baseFiles, edits: list };
}
export const manifestDigest = (m) => sha(canonical(m));

/** replay: apply the manifest's edits from the declared base and compare the result to the artifact link.
 *  -> { ok, why[], files }. Preconditions are checked: a 'before' that does not match is a broken trace, not a pass. */
export async function reproduce(s, { manifest = null } = {}) {
  const why = [];
  const m = manifest || (s && s.manifest);
  if (!m) return { ok: false, why: ['no manifest: the trace cannot be rebuilt'], files: [] };
  const editsStep = (s && s.steps || []).find((x) => x.link === 'edits');
  const artStep = (s && s.steps || []).find((x) => x.link === 'artifact');
  if (!editsStep || !artStep) return { ok: false, why: ['the chain has no edits or no artifact link'], files: [] };
  if (editsStep.value.manifest !== await manifestDigest(m)) why.push('the manifest is not the one chained');
  const files = new Map();
  for (const f of m.base || []) files.set(String(f.path), f.text);
  for (const e of m.edits || []) {
    const cur = files.has(e.path) ? files.get(e.path) : null;
    if ((e.before === null ? null : e.before) !== cur) why.push('precondition fails at ' + e.path + ': the trace expects ' + (e.before === null ? 'nothing' : 'other bytes') + ' there');
    if (e.after === null) files.delete(e.path); else files.set(e.path, e.after);
  }
  const out = [...files].map(([path, text]) => ({ path, text }));
  const d = await treeDigest(out);
  if (d !== artStep.value.artifact) why.push('replaying the trace does not yield the attested artifact');
  return { ok: why.length === 0, why, files: out };
}
/** the line to embed: a courtesy for humans. Stripping it changes the artifact and so fails its own claim. */
export const provenanceLine = (s) => '// ' + PROVENANCE + ': ' + s.head + ' (' + REQUIRED.length + ' links, ' + (s.work ? s.work.bits + ' bits' : 'no work') + ')';

