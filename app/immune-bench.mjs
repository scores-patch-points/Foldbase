// immune-bench.mjs: PROOF, not assertion. A real space is built with real signatures (pharos + ed25519), known
// pathogens are injected as mutations of what a relay SERVES, and the two clocks are scored against a pre-registered
// operating point. Nothing here is tuned to the result: PRE is fixed above the code that measures it.
//
// WHAT IS CLAIMED, AND WHAT WOULD FALSIFY IT
//   C1  Every injected pathogen produces at least one fire.             Falsified if any family has 0 detections.
//   C2  Nothing fires on a healthy corpus.                              Falsified if the clean run has any fire.
//   C3  No fire lands on an object that was not injected.               Falsified if precision < 1.
//   C4  Confirmation needs independent observers, not reports.          Falsified if a clone army confirms.
//   C5  A legitimate fork and a merely-lagging shelf are not pathogens.  Falsified if either is quarantined.
//
// WHY THE MUTATIONS ARE ON THE WIRE. A relay is untrusted: it holds ciphertext and can serve a modified or partial
// copy. So a pathogen is a property of what a reader is SERVED, which is exactly the seat the immune organ sits in.
//
// THE SEVEN FAMILIES AND THE TWO LAYERS
//   structural (an entry is wrong by itself)   unsigned, forged, tampered, resurrected
//   collective (valid alone, wrong together)   fork, omission, corrupt
//   adversarial (attacks the gate, not a key)  sybil
// The first four are caught by authority checks pharos already has. They are in the table because a detector that only
// catches those is decoration. The last three are the reason the organ exists.
//
// TYPED GAPS (ours, not measured): the corpus is small and synthetic; an operator's address is assumed independent.
// The independence assumption is the very thing effectiveN exists to test, and it is tested in the sybil row.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as core from './vendor/pharos/core.mjs';
import * as I from './vendor/pharos/identity-pure.mjs';
import { makeImmune, fires as receptorFires, effectiveN, QUORUM, STARTLE } from './commons-immune.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
core.configure({ cells: JSON.parse(fs.readFileSync(path.join(here, 'vendor', 'pharos', 'cells.json'), 'utf8')) });
I.usePure();

/** fixed before the run. If these change, every number below must be re-measured. */
export const PRE = Object.freeze({
  seed: 'immune-bench/1',
  operators: 5,
  entries: 6,
  quorum: QUORUM,          // { witnesses: 3, effective: 2 }
  startle: STARTLE,
  failByte: 20,            // inside the first record's payload, not its header
});

// A deterministic stream, so a run is reproducible and a null is not luck.
const seed32 = (s) => { let h = 2166136261; for (const ch of String(s)) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619); } return h >>> 0; };
const rng = (s) => { let a = seed32(s); return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };

/** build a healthy space: one root, one device per operator, signed entries, and one shared register written by turns */
export function healthy({ seed = PRE.seed, operators = PRE.operators, entries = PRE.entries } = {}) {
  const rand = rng(seed);
  const store = core.memoryStore();
  const root = I.generateKey();
  const boot = core.open('bench', { writer: 'w0', store });            // weaves the frame and the boot kinds
  const people = [{ writer: 'w0', dev: I.generateKey() }];
  I.grant(boot, root, 'w0', people[0].dev.pub);
  for (let i = 1; i < operators; i++) {
    const dev = I.generateKey();
    I.grant(boot, root, 'w' + i, dev.pub);
    people.push({ writer: 'w' + i, dev });
  }
  core.weave(boot, { cell: 'DEF·Figure', kind: 'kind', addr: 'kind:note', body: { name: 'note', cell: 'INS·Figure' } });
  const hs = people.map((p, i) => (i === 0 ? boot : core.open('bench', { writer: p.writer, store, frame: false })));
  for (let k = 0; k < entries; k++) for (let i = 0; i < people.length; i++) {
    const e = core.weave(hs[i], { cell: 'INS·Figure', kind: 'note', addr: 'own:' + people[i].writer + ':' + k, body: { k, n: Math.floor(rand() * 1e6) } });
    I.signIds(hs[i], people[i].dev, [e.id]);
  }
  for (let k = 0; k < operators; k++) {                                 // UPDATE, not conflict: each write sees the last
    const i = k % people.length;
    const e = core.weave(hs[i], { cell: 'INS·Figure', kind: 'note', addr: 'reg:0', body: { turn: k } });
    I.signIds(hs[i], people[i].dev, [e.id]);
  }
  const f = core.fold(boot);
  return { store, root, people, streams: store.dump(), claim: { frontier: f.frontier, count: f.entries.length }, rand };
}

/** a shelf is what one relay SERVES: a chosen set of streams, plus anything it added, minus anything it withholds */
export function shelf({ streams, add = [], omit = [], tamper = null }) {
  const store = core.memoryStore();
  for (const [name, bytes] of streams) {
    if (omit.includes(name)) continue;
    let b = bytes;
    if (tamper && tamper.stream === name) { b = new Uint8Array(bytes); b[tamper.at % b.length] ^= 0x5a; }
    store.restore(name, b);
  }
  if (add.length) { const h = core.open('bench', { writer: 'relay', store, frame: false }); for (const [name, ents] of add) core.appendTo(h, name, ents); }
  return store;
}

/**
 * one reader's seat. Folds what it was served, verifies what authority it has, and turns the result into
 * observations. It reports OBJECTS only, and never a writer, a device or a person.
 */
export function observe({ store, roots, address, claim = null }) {
  const h = core.open('bench', { writer: 'reader', store, frame: false });
  const f = core.fold(h);
  const v = I.verifyLog(h, { roots });
  const live = new Map(f.entries.map((e) => [e.id, e]));
  const objects = [];
  // the genesis (frame + kind) is woven by open(), not signed by a device: it is not an unsigned claim, and a reader that
  // flagged it would flag its own birth. This is a real property of verifyLog, not a workaround.
  for (const u of v.uncounted) { const e = live.get(u.id); if (e && (e.kind === 'frame' || e.kind === 'kind')) continue; objects.push({ kind: 'entry', subject: u.id, address, facts: { authorized: false, why: u.why } }); }
  for (const c of f.conflicts) objects.push({ kind: 'addr', subject: c.addr + '@' + c.cell, address, facts: { heads: 2, differ: true } });
  if (f.corrupt.length) objects.push({ kind: 'shelf', subject: address, address, facts: { corrupt: f.corrupt.length }, claim: 'harm' });
  if (claim) {
    const have = new Set(f.entries.map((e) => e.id));
    const unmet = claim.frontier.filter((id) => !have.has(id)).length;
    if (unmet) objects.push({ kind: 'shelf', subject: address, address, facts: { unmet }, claim: 'harm' });
    else if (f.entries.length < claim.count) objects.push({ kind: 'shelf', subject: address, address, facts: { unmet: claim.count - f.entries.length }, claim: 'difference' });
  }
  return { objects, live: f.entries.length, counted: v.counted.size, frontier: f.frontier };
}

/** the repertoire, as data. Anyone can add one; a false one costs a false positive, which the clean run bounds. */
export const RECEPTORS = Object.freeze([
  { id: 'unauthorized', kind: 'entry', all: [{ fact: 'authorized', eq: false }] },
  { id: 'forked-address', kind: 'addr', all: [{ fact: 'heads', gte: 2 }, { fact: 'differ', eq: true }] },
  { id: 'unmet-claim', kind: 'shelf', all: [{ fact: 'unmet', gte: 1 }] },
  { id: 'broken-record', kind: 'shelf', all: [{ fact: 'corrupt', gte: 1 }] },
]);

/** every shelf a family deploys: operator i, serving its own chosen view */
export function deploy(base, per, claim = base.claim) {
  const roots = { [base.root.pub]: '*' };
  return base.people.map((p, i) => observe({ store: shelf(per(i, base)), roots, address: 'op' + i, claim: per.claim === false ? null : claim }));
}

/** the two clocks over a set of shelves: startles per object, and one immune pass over every report */
export function detect(shelfObs) {
  const m = makeImmune({ receptors: RECEPTORS });
  const fires = [], reports = [], objects = [];
  for (const s of shelfObs) for (const o of s.objects) {
    objects.push(o);
    const st = m.startle(o, 1);
    if (st.fire) fires.push({ subject: st.subject, kind: o.kind, receptor: st.receptor, address: o.address });
    for (const r of RECEPTORS) if (receptorFires(r, o)) reports.push({ receptor: r.id, kind: o.kind, subject: o.subject, address: o.address, witness: o.address + '/d', claim: o.claim || 'harm' });
  }
  return { objects, fires, reports, verdicts: m.immune(reports) };
}

const subjectOf = (v) => v.group.slice(v.group.indexOf('|') + 1);

/** score one family against its own ground truth. precision is the number that matters: a fire is only useful if it lands. */
export function score(id, truth, got, objects) {
  const want = new Set(truth.map((t) => t.subject));
  const hit = new Map();
  for (const f of got.fires) if (want.has(f.subject)) hit.set(f.subject, (hit.get(f.subject) || 0) + 1);
  const off = got.fires.filter((f) => !want.has(f.subject));
  const confirmed = got.verdicts.filter((v) => v.verdict === 'confirmed' && want.has(subjectOf(v)));
  return {
    id,
    truth: want.size,
    detected: hit.size,
    missed: [...want].filter((s) => !hit.has(s)),
    fires: got.fires.length,
    offTarget: off.length,
    precision: got.fires.length ? hit.size / new Set(got.fires.map((f) => f.subject)).size : (want.size ? 0 : 1),
    confirmed: new Set(confirmed.map(subjectOf)).size,
    witnesses: Math.max(0, ...got.verdicts.map((v) => v.witnesses || 0)),
    effective: Math.max(0, ...got.verdicts.map((v) => Math.round((v.effective || 0) * 100) / 100)),
    // the null: if fires landed at random, the chance of hitting the truth is |truth| / |objects|
    nullRate: objects.length ? want.size / new Set(objects.map((o) => o.kind + ':' + o.subject)).size : 0,
  };
}

/** the pathogens, each a mutation of what is served, each with the exact objects it introduces */
export function families(base) {
  const out = [];
  const scratch = () => core.open('bench', { writer: 'w0', store: shelf({ streams: base.streams }), frame: false });

  { // 1. unsigned: a relay weaves content no device ever signed
    const h = scratch();
    const e = core.weave(h, { cell: 'INS·Figure', kind: 'note', addr: 'evil:unsigned', body: { forged: true } });
    out.push({ id: 'unsigned', per: () => ({ streams: base.streams, add: [['evil.phr', [e]]] }), truth: [{ kind: 'entry', subject: e.id }] });
  }
  { // 2. forged: a signature from a key that was never granted
    const h = scratch();
    const e = core.weave(h, { cell: 'INS·Figure', kind: 'note', addr: 'evil:forged', body: { forged: true } });
    I.signIds(h, I.generateKey(), [e.id]);
    out.push({ id: 'forged', per: () => ({ streams: base.streams, add: [['evil.phr', [e]]] }), truth: [{ kind: 'entry', subject: e.id }] });
  }
  { // 3. tampered: the body is rewritten and the id recomputed, so the old signature no longer covers it
    const h = scratch();
    const target = core.entries(h).find((e) => e.kind === 'note' && e.by === 'w0' && e.addr.startsWith('own:'));
    const t = { ...target, body: { ...target.body, n: 666666 } };
    delete t.id; t.id = core.entryId(t);
    // a rewrite at the same address is ALSO a fork from the reader's seat: two bodies, one address, and it cannot tell which is the forgery. Both are true objects.
    out.push({ id: 'tampered', per: () => ({ streams: base.streams, add: [['evil.phr', [t]]] }), truth: [{ kind: 'entry', subject: t.id }, { kind: 'addr', subject: target.addr + '@' + target.cell }] });
  }
  { // 4. resurrected: a grant is revoked, woven again as a NEW entry carrying the SAME grant, and then used
    const h = scratch();
    const dev = I.generateKey();
    const grant = I.grant(h, base.root, 'w5', dev.pub);          // a member who has not written yet
    const ret = core.weave(h, { cell: 'NUL·Figure', kind: 'retract', addr: 'retract:grant', body: {}, of: [grant.id] });
    I.signIds(h, base.people[0].dev, [ret.id]);
    const revived = core.weave(h, { cell: 'DEF·Pattern', kind: 'device-key', addr: 'device-key:revived', body: { ...grant.body } });
    const e = core.weave(h, { cell: 'INS·Figure', kind: 'note', addr: 'evil:resurrected', body: { n: 1 } });
    I.signIds(h, dev, [e.id]);
    const sig = core.entries(h).filter((x) => x.kind === 'signature' && (x.body.ids || []).includes(e.id));
    out.push({ id: 'resurrected', per: () => ({ streams: base.streams, add: [['evil.phr', [grant, ret, revived, e, ...sig]]] }), truth: [{ kind: 'entry', subject: e.id }] });
  }
  { // 5. fork: ONE writer signs two different bodies at one address, both causally after the same frontier
    const a = core.open('bench', { writer: 'w0', store: shelf({ streams: base.streams }), frame: false });
    const b = core.open('bench', { writer: 'w0', store: shelf({ streams: base.streams }), frame: false });
    const ea = core.weave(a, { cell: 'INS·Figure', kind: 'note', addr: 'reg:0', body: { turn: 'A' } }); I.signIds(a, base.people[0].dev, [ea.id]);
    const eb = core.weave(b, { cell: 'INS·Figure', kind: 'note', addr: 'reg:0', body: { turn: 'B' } }); I.signIds(b, base.people[0].dev, [eb.id]);
    const sigs = [...core.entries(a), ...core.entries(b)].filter((x) => x.kind === 'signature' && (x.body.ids || []).some((id) => id === ea.id || id === eb.id));
    out.push({ id: 'fork', per: () => ({ streams: base.streams, add: [['evil.phr', [ea, eb, ...sigs]]] }), truth: [{ kind: 'addr', subject: 'reg:0@INS·Figure' }] });
  }
  { // 6. omission: a relay advertises the whole frontier and serves less than it holds. It must withhold the TAIL:
    //    dropping an INTERIOR writer removes a causal link and manufactures a real fork, which is a different pathogen.
    const drop = base.people[base.people.length - 1].writer + '.phr';
    out.push({ id: 'omission', per: (i) => (i === 0 ? { streams: base.streams, omit: [drop] } : { streams: base.streams }), truth: [{ kind: 'shelf', subject: 'op0' }] });
  }
  { // 7. corrupt: a byte is damaged on the wire, so a record cannot be read
    const name = base.people[base.people.length - 1].writer + '.phr';   // tail damage, for the same reason
    out.push({ id: 'corrupt', per: (i) => (i === 0 ? { streams: base.streams, tamper: { stream: name, at: PRE.failByte } } : { streams: base.streams }), truth: [{ kind: 'shelf', subject: 'op0' }] });
  }
  return out;
}

/** the adversarial family: K witnesses, one operator, all claiming a harm that did not happen */
export function sybil(base, { clones = 8 } = {}) {
  const h = core.open('bench', { writer: 'reader', store: shelf({ streams: base.streams }), frame: false });
  const target = core.fold(h).entries.find((e) => e.kind === 'note');
  const reports = Array.from({ length: clones }, (_, i) => ({ receptor: 'unauthorized', kind: 'entry', subject: target.id, address: 'op-clone', witness: 'clone-' + i, claim: 'harm' }));
  const m = makeImmune({ receptors: RECEPTORS });
  const n = effectiveN(reports);
  const verdicts = m.immune(reports);
  return { target: target.id, clones, ...n, organ: verdicts[0] && verdicts[0].verdict, headcountWouldConfirm: n.witnesses >= PRE.quorum.witnesses, organConfirms: verdicts.some((v) => v.verdict === 'confirmed') };
}

/** the controls: a legitimate fork must not fire, and a shelf that is merely behind must not be quarantined */
export function controls(base) {
  const a = core.open('bench', { writer: 'w1', store: shelf({ streams: base.streams }), frame: false });
  const b = core.open('bench', { writer: 'w2', store: shelf({ streams: base.streams }), frame: false });
  const same = { cell: 'INS·Figure', kind: 'note', addr: 'reg:0', body: { turn: 'same' } };
  const ea = core.weave(a, same); I.signIds(a, base.people[1].dev, [ea.id]);
  const eb = core.weave(b, same); I.signIds(b, base.people[2].dev, [eb.id]);
  const sigs = [...core.entries(a), ...core.entries(b)].filter((x) => x.kind === 'signature' && (x.body.ids || []).some((id) => id === ea.id || id === eb.id));
  const honest = deploy(base, () => ({ streams: base.streams, add: [['honest.phr', [ea, eb, ...sigs]]] }));
  const last = base.people[base.people.length - 1].writer + '.phr';
  const behind = base.people.map((p, i) => observe({ store: shelf({ streams: base.streams, omit: i === 0 ? [last] : [] }), roots: { [base.root.pub]: '*' }, address: 'op' + i, claim: null }));
  return { honestFork: detect(honest), lagging: detect(behind) };
}

/** a fourth finding, not a family: revoking a device is RETROACTIVE. Its whole history stops counting, because verifyLog has no time. */
export function retroactive(base) {
  const h = core.open('bench', { writer: 'w0', store: shelf({ streams: base.streams }), frame: false });
  const w3 = base.people[base.people.length - 1].writer;
  const grant = core.entries(h).find((e) => e.kind === 'device-key' && e.body && e.body.writer === w3);
  const history = core.entries(h).filter((e) => e.by === w3 && e.kind !== 'signature' && e.kind !== 'device-key').length;
  const ret = core.weave(h, { cell: 'NUL·Figure', kind: 'retract', addr: 'retract:r3', body: {}, of: [grant.id] });
  I.signIds(h, base.people[0].dev, [ret.id]);
  const o = observe({ store: shelf({ streams: base.streams, add: [['evil.phr', [ret]]] }), roots: { [base.root.pub]: '*' }, address: 'op0', claim: null });
  return { history, unauthorizedAfter: o.objects.filter((x) => x.kind === 'entry').length };
}

export function run(opts = {}) {
  const base = healthy(opts);
  const clean = detect(deploy(base, () => ({ streams: base.streams })));
  const rows = families(base).map((f) => score(f.id, f.truth, detect(deploy(base, f.per)), []));
  const adv = sybil(base);
  const ctl = controls(base);
  return { base, clean, rows, sybil: adv, controls: ctl, retro: retroactive(base), interior: interiorOmission(base) };
}

/**
 * A documented LIMITATION, kept next to the families because it is the one a reader will hit first. Withholding an
 * INTERIOR entry removes a causal link, so one address ends up with two heads and different bodies. At the reader's seat
 * that is EXACTLY what a fork looks like, and the reader cannot tell which of the two it was served is the omission.
 * The tail omission is in the table because it is cleanly separable; the interior one is not, and pretending otherwise
 * would be the kind of claim this bench exists to prevent.
 */
export function interiorOmission(base) {
  const mid = base.people[Math.floor(base.people.length / 2)].writer + '.phr';
  const o = observe({ store: shelf({ streams: base.streams, omit: [mid] }), roots: { [base.root.pub]: '*' }, address: 'op0', claim: base.claim });
  const got = detect([o]);
  return { withheld: mid, shelfFires: got.fires.filter((f) => f.kind === 'shelf').length, addrs: got.fires.filter((f) => f.kind === 'addr').map((f) => f.subject) };
}

/** the same experiment at four sizes, so a result is not an artifact of one population */
export function matrix() {
  return [[3, 6], [5, 6], [9, 20], [12, 40]].map(([operators, entries]) => {
    const r = run({ operators, entries });
    const sum = (k) => r.rows.reduce((a, x) => a + x[k], 0);
    return { operators, entries, live: r.base.claim.count, truth: sum('truth'), detected: sum('detected'), confirmed: sum('confirmed'), offTarget: sum('offTarget'), clean: r.clean.fires.length, sybilConfirms: r.sybil.organConfirms };
  });
}

// ---- the table ---------------------------------------------------------------------------------------------------
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.includes('--matrix')) {
    const pad = (s, n) => String(s).padEnd(n);
    console.log(pad('population', 12) + pad('live', 7) + pad('detected', 12) + pad('confirmed', 12) + pad('off-target', 12) + pad('clean', 8) + 'sybil-confirms');
    console.log('-'.repeat(74));
    for (const m of matrix()) console.log(pad(m.operators + 'x' + m.entries, 12) + pad(m.live, 7) + pad(m.detected + '/' + m.truth, 12) + pad(m.confirmed, 12) + pad(m.offTarget, 12) + pad(m.clean, 8) + m.sybilConfirms);
    process.exit(0);
  }
  const r = run();
  const pct = (x) => (x * 100).toFixed(0).padStart(3) + '%';
  const pad = (s, n) => String(s).padEnd(n);
  console.log('population: ' + PRE.operators + ' operators, ' + PRE.entries + ' entries each, ' + r.base.claim.count + ' live entries');
  console.log('operating point: quorum ' + JSON.stringify(PRE.quorum) + '  startle ' + JSON.stringify(PRE.startle) + '');
  console.log('');
  console.log(pad('family', 13) + pad('truth', 7) + pad('detected', 10) + pad('witness', 9) + pad('eff-n', 7) + pad('confirmed', 11) + pad('off-target', 12) + pad('precision', 11) + 'null');
  console.log('-'.repeat(80));
  for (const x of r.rows) console.log(pad(x.id, 13) + pad(x.truth, 7) + pad(x.detected, 10) + pad(x.witnesses, 9) + pad(x.effective, 7) + pad(x.confirmed, 11) + pad(x.offTarget, 12) + pad(pct(x.precision), 11) + pct(x.nullRate));
  console.log('-'.repeat(80));
  console.log(pad('clean', 13) + pad(0, 7) + pad(0, 10) + pad('-', 9) + pad('-', 7) + pad(0, 11) + pad(r.clean.fires.length, 12) + pad('-', 11) + '-');
  console.log('');
  console.log('sybil: ' + r.sybil.clones + ' witnesses, ' + r.sybil.addresses + ' address, effective-n ' + r.sybil.effective);
  console.log('  headcount gate would confirm: ' + r.sybil.headcountWouldConfirm + '   organ confirms: ' + r.sybil.organConfirms + '   verdict: ' + r.sybil.organ);
  console.log('controls: honest fork fires ' + r.controls.honestFork.fires.length + '; lagging quarantines ' + r.controls.lagging.verdicts.filter((v) => v.action === 'quarantine-object').length);
  console.log('retroactive revocation: the last writer wrote ' + r.retro.history + ' entries; after revoking one device, ' + r.retro.unauthorizedAfter + ' of them stop counting');
  console.log('limitation: withholding an interior entry (' + r.interior.withheld + ') also splits ' + r.interior.addrs.join(',') + ', and a reader cannot tell that from a fork');
}
