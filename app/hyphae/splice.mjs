// splice.mjs: the Splicer (SYN·Ground). Two pockets become one, as AN AGREEMENT both founders sign and A VIEW over two logs that stay two. Design and PICKs: SPLICE.md.
//
// Why not one log: the log's name is part of every signature and every grant in it, so pocket B's entries poured into A's log are refused there (test 1). Only A's founder could re-sign
// them, and that would make A's founder the author of everything B wrote. So nothing is copied and no key moves. What this module decides is who agreed, who is in, what is shared, and where
// the two founders say different things.
//
//   party   { root, name, founder, grant }   a pocket as one founder can show it: its root key (the pocket's identity), its log's name, its founder device's node key, and the grant the root
//                                            signed to that key (a capability body). The grant is the pocket's proof that it exists, with a founder, and travels with the offer.
//   record  { v: 1, parties: [party, party], sigs: [sig|null, sig|null] }   both founders sign the same text (spliceText). One signature is a HALF and counts for nothing.
//   side    what a reader holds of one pocket: { root, name, founders, members, entries, settings } (sideOfLog reads a pharos log; app/splice-pockets.mjs reads a real space)
//   joined(sides, records) -> { links, pockets }: which records count, and for each joined pocket its members (each with the pocket it belongs to), its history (entries of every pocket,
//                             each with whether its own pocket counts it) and its clashes.
//
// A record counts in a view only if both signatures are right, both parties show a founder's grant from their own root, and the pocket that holds each party shows that same key as its founder
// NOW (a founder whose grant has gone no longer speaks for the pocket). A pocket that is not held here is `unseen`: nothing is shown of it and nothing can clash with it.
//
// A CLASH is something both founders have stated, with different values. It is listed open, with every side's value, and nothing picks one: not the pocket named first, not the older. It is never
// stored, so it needs no clearing: it is gone the moment the sides agree, which is what a founder does by changing their own setting. Typed gap: only `audience` can differ in a real pocket until
// the engine has a rules list; this module takes any setting.
//
// Needs the cells configured (core.configure), as every pharos use does: a party's grant is checked by reading it as a one-entry log.
import * as core from '../vendor/pharos/core.mjs';
import * as A from '../vendor/pharos/access.mjs';
import { verifyBytes, isLine } from '../vendor/pharos/identity.mjs';

const enc = (s) => new TextEncoder().encode(s);
const HEX = (n) => (s) => typeof s === 'string' && s.length === n && /^[0-9a-f]+$/.test(s);   // regex-ok: a key's or a signature's hex format
const isPub = HEX(64), isSig = HEX(128);
const MAX_NAME = 200;

export class SpliceError extends Error { constructor(code, message) { super(message); this.name = 'SpliceError'; this.code = code; } }

/** the text both founders sign: both pockets, in the order the record lists them */
export const spliceText = ([x, y]) => `hyphae-splice/1\n${x.root}\n${x.name}\n${x.founder}\n${y.root}\n${y.name}\n${y.founder}`;

/** the settings that, left open, hold the door: a pocket that said "only mine" is not opened to another pocket's people (the plan's rule that a private pocket never admits others) */
export const BLOCKING = Object.freeze(['audience']);

const partyShape = (p) => !!p && typeof p === 'object' && isPub(p.root) && isPub(p.founder) && p.root !== p.founder && isLine(p.name) && p.name.length > 0 && p.name.length <= MAX_NAME;

/**
 * the box keys a party bundles for the key exchange: [{ device, box, sig }] bodies as the pocket's
 * log holds them (kind `box-key`). Each is signed by its own device over the engine's box message
 * (`eodb-box/1|{log}|{device}|{box}` — engine.mjs `boxMsg` is canonical; this repeats those exact bytes,
 * so a change there fails closed here), which means a forwarder cannot swap one: only the device's own
 * signature verifies. Returns { valid: [{ device, box }], invalid: [device|'?'...] }.
 */
const isBoxBody = (b) => !!b && typeof b === 'object' && isPub(b.device) && typeof b.box === 'string' && (/^[0-9a-f]{130}$/i.test(b.box) || /^xw1\.[0-9a-f]{2432}$/i.test(b.box)) && isSig(b.sig);   // regex-ok: key format: a P-256 point, or "xw1." and an X-Wing public key (1216 bytes), app/keys/con-figure/pq-wrap.mjs
export function validPartyBoxes(party) {
  const list = party && Array.isArray(party.boxes) ? party.boxes : [];
  const valid = [], invalid = [];
  for (const b of list) {
    if (!isBoxBody(b)) { invalid.push(b && typeof b.device === 'string' ? b.device : '?'); continue; }
    const msg = enc(`eodb-box/1|${party.name}|${b.device}|${b.box}`);
    if (verifyBytes(b.device, msg, b.sig)) valid.push({ device: b.device, box: b.box });
    else invalid.push(b.device);
  }
  return { valid, invalid };
}

/** does this party's own grant show that its root made this key its founder? It is read as a one-entry log named as the party says, under that root alone. */
export function grantProves(p) {
  try {
    const g = p.grant;
    if (!partyShape(p) || !g || typeof g !== 'object' || g.grantedBy !== p.root || g.subject !== p.founder || typeof g.writer !== 'string' || g.writer.startsWith('guest.') || g.writer === '*' || !Array.isArray(g.rights) || !g.rights.includes('grant')) return false;
    const h = core.open(p.name, { writer: 'splice.check', store: core.memoryStore() });
    A.ensureKinds(h);
    core.weave(h, { cell: 'DEF·Pattern', kind: 'capability', addr: `capability:${g.subject.slice(0, 16)}`, body: g });
    return A.verifyAccess(h, { roots: { [p.root]: true } }).caps.some((c) => c.subject === p.founder && c.grantedBy === p.root);
  } catch (e) { return false; }
}

const sigOk = (r, i) => isSig(r.sigs[i]) && verifyBytes(r.parties[i].founder, enc(spliceText(r.parties)), r.sigs[i]);
const shaped = (r) => !!r && r.v === 1 && Array.isArray(r.parties) && r.parties.length === 2 && Array.isArray(r.sigs) && r.sigs.length === 2 && r.parties.every(partyShape);

/** why a record cannot be read as an agreement of two founders: { code, why } in plain words, or null if both sign and both pockets show their founder. A half is `HALF`. */
export function problem(r) {
  if (!shaped(r)) return { code: 'BAD_SHAPE', why: 'that is not an agreement between two networks' };
  if (r.parties[0].root === r.parties[1].root) return { code: 'SAME_POCKET', why: 'a network cannot be joined to itself' };
  for (const p of r.parties) if (!grantProves(p)) return { code: 'NO_SUCH_POCKET', why: 'one of the two networks cannot show that its founder made it' };
  for (const i of [0, 1]) if (r.sigs[i] !== null && !sigOk(r, i)) return { code: 'BAD_SIGNATURE', why: 'a signature does not match the two networks it names' };
  if (r.sigs.some((s) => s === null)) return { code: 'HALF', why: 'only one of the two founders has agreed' };
  return null;
}
export const isSplice = (r) => problem(r) === null;
/** one founder's signature, valid, and the other's not yet there */
export const isHalf = (r) => { const p = problem(r); return !!p && p.code === 'HALF' && r.sigs.filter((s) => s !== null).length === 1; };

const sameParty = (a, b) => a.root === b.root && a.name === b.name && a.founder === b.founder;

/**
 * a founder's offer. `mine` is this pocket's party and `theirs` the other's, as the other founder gave it; `sign(text)` is this founder's node key signing it (the engine's signStatement).
 * Refused: the same pocket on both sides, a pocket that cannot show its founder's grant, a signer that is not the founder's key.
 */
export function propose({ mine, theirs, sign }) {
  if (!partyShape(mine) || !partyShape(theirs)) throw new SpliceError('BAD_SHAPE', 'both networks must be named in full');
  if (mine.root === theirs.root) throw new SpliceError('SAME_POCKET', 'a network cannot be joined to itself');
  for (const p of [mine, theirs]) if (!grantProves(p)) throw new SpliceError('NO_SUCH_POCKET', 'that network cannot show that its founder made it');
  const parties = [mine, theirs].sort((x, y) => (x.root < y.root ? -1 : 1)), i = parties.indexOf(mine), sigs = [null, null];
  sigs[i] = sign(spliceText(parties));
  const r = { v: 1, parties, sigs };
  if (!sigOk(r, i)) throw new SpliceError('BAD_SIGNATURE', 'this device cannot sign for that founder');
  return r;
}

/** the other founder's answer to an offer: signs the same text. `mine` must be one of the two parties, and not yet signed. */
export function countersign(half, mine, sign) {
  if (!isHalf(half)) throw new SpliceError('BAD_OFFER', 'that is not an offer to join two networks');
  const i = half.parties.findIndex((p) => sameParty(p, mine || {}));
  if (i < 0 || half.sigs[i] !== null) throw new SpliceError('NOT_FOR_YOU', 'this offer is not waiting for your answer');
  const sigs = [...half.sigs]; sigs[i] = sign(spliceText(half.parties));
  const r = { ...half, sigs };
  if (!sigOk(r, i)) throw new SpliceError('BAD_SIGNATURE', 'this device cannot sign for that founder');
  return r;
}

// ---- text, for founders who pass an offer by hand ----------------------------------------------------------------------------------------------------------------------
const TAG = 'hyphae-splice/1.', PARTY_TAG = 'hyphae-splice-party/1.';
const dress = (tag, o) => tag + A.toB64u(JSON.stringify(o));
const undress = (tag, text) => { try { return typeof text === 'string' && text.startsWith(tag) ? JSON.parse(A.fromB64u(text.slice(tag.length))) : null; } catch (e) { return null; } };
export const toText = (record) => dress(TAG, record);
/** an offer or an agreement read back from its text, or null (shape only: `problem` says whether it counts) */
export function fromText(text) { const r = undress(TAG, text); return shaped(r) ? r : null; }
export const partyToText = (party) => dress(PARTY_TAG, party);
export function partyFromText(text) { const p = undress(PARTY_TAG, text); return partyShape(p) && p.grant && typeof p.grant === 'object' ? p : null; }

// ---- sides --------------------------------------------------------------------------------------------------------------------------------------------------------------
const PHAROS_OWN = new Set(['frame', 'kind', 'signature', 'capability', 'device-key']);
const isDevice = (writer) => writer !== 'guest.*' && writer !== '*';   // an invitation's grant is for a link, not a device

/**
 * a side from what a reader can see of one pocket: `caps` are the grants in force (access.verifyAccess's `caps`, or the engine's `standing()`), `entries` are [{ id, by, kind, at, counts }].
 * members: every device lane with a standing grant (removal is the log's own, so a removed device is simply not here); founders: the ones the root itself granted a lane of their own.
 */
export function sideFrom({ root, name, caps, entries, settings = {} }) {
  const members = caps.filter((c) => isDevice(c.writer)).map((c) => ({ pub: c.subject, writer: c.writer, rights: [...c.rights], founder: c.grantedBy === root && !c.writer.startsWith('guest.') && c.rights.includes('grant') }));
  return { root, name, founders: members.filter((m) => m.founder).map((m) => m.pub), members, entries: entries.map((e) => ({ id: e.id, by: e.by, kind: e.kind, at: e.at, counts: !!e.counts })), settings: { ...settings } };
}

/** a side from a pharos log. `roots` is { <root key>: true }: the one key the pocket's grants trace back to. `settings` is what the founder has stated (a flat map). */
export function sideOfLog(h, { roots, settings = {} } = {}) {
  const keys = Object.keys(roots || {});
  if (keys.length !== 1) throw new SpliceError('BAD_SIDE', 'a pocket has exactly one root');
  const v = A.verifyAccess(h, { roots });
  return sideFrom({ root: keys[0], name: h.name, caps: v.caps, settings, entries: core.entries(h).filter((e) => !PHAROS_OWN.has(e.kind)).map((e) => ({ id: e.id, by: e.by, kind: e.kind, at: e.at, counts: v.counted.has(e.id) })) });
}

// ---- clashes ------------------------------------------------------------------------------------------------------------------------------------------------------------
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** where the sides state different things: [{ addr, key, open, blocks, sides: [{ root, name, value }] }], by key; a thing only one side states is not a clash. Nothing here chooses a side. */
export function clashes(sides) {
  const keys = new Set(sides.flatMap((s) => Object.keys(s.settings || {}))), out = [];
  for (const key of [...keys].sort()) {
    const said = sides.filter((s) => s.settings && s.settings[key] !== undefined).map((s) => ({ root: s.root, name: s.name, value: s.settings[key] })).sort((x, y) => (x.root < y.root ? -1 : 1));
    if (said.length > 1 && said.some((x) => !same(x.value, said[0].value))) out.push({ addr: `setting:${key}`, key, open: true, blocks: BLOCKING.includes(key), sides: said });
  }
  return out;
}
/** may the people of one pocket be opened to the other's? Not while an open clash holds the door. This is what a key exchange must ask first. */
export const mayOpen = (pocket) => !pocket.clashes.some((c) => c.open && c.blocks);

// ---- the key exchange ---------------------------------------------------------------------------------------------------------------------------------------------------------
//
// Full blur, by key, never by filter: when two pockets share, every device of each side reads the other's log,
// because it holds the other side's pocket key. Narrower access is a narrower pocket, not a narrower view inside one.
// So this module decides WHO must receive each side's key; the engine moves the bytes (its sealFor/rekey already
// wrap a key for a box key, and its removeDevices already cuts off devices that cannot receive one).
//
// `pocket`: one group from joined() ({ roots, members, clashes, blocked }); members carry `home` (their pocket's root).
// `boxes`: { [root]: { [devicePub]: boxKey } }, read by the caller from each held log's box-key entries,
// or from the other founder's bundled party boxes once `validPartyBoxes` has accepted them.
// `sides`: the held sides the group was joined from; each side's own stated audience gates its own plan.
// keyPlan returns { open, why, plans }: one plan per side ({ root, to: [{ device, box }], unready: [device] }).
// A member with no known box key is named in `unready`, never silently skipped and never handed a key it cannot open:
// the engine cuts such a device off on a removal all the same, and says so.
// A side hands its key only if it has said its pocket is for others too: the engine's default is 'me'
// (its own devices only), and a stated 'me' — or nothing stated — hands nothing, even with no open clash.
// Two private pockets agree with each other and still open to nobody: agreement is not admission.

export function keyPlan(pocket, boxes = {}, sides = []) {
  const roots = [...(pocket?.roots || [])].sort();
  const members = Array.isArray(pocket?.members) ? pocket.members : [];
  if (pocket?.blocked) {
    const clash = (pocket.clashes || []).find((c) => c.open && c.blocks);
    return { open: false, why: clash ? `an open clash on ${clash.key} holds the door` : 'an open clash holds the door', plans: [] };
  }
  const boxOf = (home, device) => {
    const side = boxes && boxes[home];
    const box = side && side[device];
    return typeof box === 'string' && box.length > 0 ? box : null;
  };
  // A side hands its key only if it has said its pocket is for others too. Sides come from held logs,
  // so this is each founder's own word about its own pocket — never the other founder's claim about it.
  const audienceOf = (root) => {
    const side = sides.find((s) => s && s.root === root);
    const said = side && side.settings && side.settings.audience;
    return said === 'others' ? 'others' : 'me';
  };
  const plans = roots.map((root) => {
    if (audienceOf(root) !== 'others') return { root, to: [], unready: [], closed: 'this pocket is for its own devices only' };
    const to = [], unready = [];
    for (const m of members) {
      if (!m || typeof m.pub !== 'string' || m.home === root) continue;
      const box = boxOf(m.home, m.pub);
      if (box) to.push({ device: m.pub, box });
      else unready.push(m.pub);
    }
    to.sort((a, b) => (a.device < b.device ? -1 : 1));
    unready.sort();
    return { root, to, unready };
  });
  return { open: true, why: '', plans };
}

// ---- the joined view ------------------------------------------------------------------------------------------------------------------------------------------------------------
const pairKey = (a, b) => [a, b].sort().join('+');
const RANK = { refused: 0, unseen: 1, counts: 2 };

/**
 * `sides`: every pocket this reader holds (sideOfLog / sideOfSpace). `records`: the bodies of the splice entries found in them.
 * links: [{ roots, state: 'counts' | 'unseen' | 'refused', why, code }] one per pair of pockets named (`code` is problem()'s, or FOUNDER when the signer is no longer the pocket's founder).
 * pockets: one per group of pockets joined by counted links (a lone pocket is a group of one): { roots, names, founders, members, history, clashes, blocked }.
 * history is every entry of every pocket in the group, ids unchanged, each with `home` (the pocket that wrote it) and `counts` (whether that pocket counts it), by time then id.
 */
export function joined(sides, records) {
  const by = new Map(sides.map((s) => [s.root, s])), links = new Map();
  const note = (roots, state, why, code = '') => { const k = pairKey(...roots), had = links.get(k); if (!had || RANK[state] > RANK[had.state]) links.set(k, { roots: [...roots].sort(), state, why, code }); };
  for (const r of records || []) {
    if (!shaped(r) || r.parties[0].root === r.parties[1].root) continue;
    const roots = r.parties.map((p) => p.root), held = r.parties.filter((p) => by.has(p.root));
    if (!held.length) continue;
    const p = problem(r);
    if (p) { note(roots, 'refused', p.why, p.code); continue; }
    const wrong = held.find((x) => by.get(x.root).name !== x.name || !by.get(x.root).founders.includes(x.founder));
    if (wrong) { note(roots, 'refused', 'the founder who signed is no longer the founder of one of the networks', 'FOUNDER'); continue; }
    note(roots, held.length === 2 ? 'counts' : 'unseen', held.length === 2 ? '' : 'the other network is not here');
  }
  const parent = new Map(sides.map((s) => [s.root, s.root])), find = (x) => (parent.get(x) === x ? x : (parent.set(x, find(parent.get(x))), parent.get(x)));
  for (const l of links.values()) if (l.state === 'counts') parent.set(find(l.roots[0]), find(l.roots[1]));
  const groups = new Map();
  for (const s of sides) (groups.get(find(s.root)) || groups.set(find(s.root), []).get(find(s.root))).push(s);
  const pockets = [...groups.values()].map((g) => {
    const members = g.flatMap((s) => s.members.map((m) => ({ ...m, home: s.root })));
    const history = g.flatMap((s) => s.entries.map((e) => ({ ...e, home: s.root }))).sort((x, y) => (x.at < y.at ? -1 : x.at > y.at ? 1 : x.id < y.id ? -1 : 1));
    const c = clashes(g);
    return { roots: g.map((s) => s.root).sort(), names: g.map((s) => s.name), founders: g.flatMap((s) => s.founders), members, history, clashes: c, blocked: c.some((x) => x.open && x.blocks) };
  }).sort((x, y) => (x.roots[0] < y.roots[0] ? -1 : 1));
  return { links: [...links.values()].sort((x, y) => (x.roots.join() < y.roots.join() ? -1 : 1)), pockets };
}
