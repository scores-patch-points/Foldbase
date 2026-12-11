// account.mjs: the Convener (INS·Pattern). An ACCOUNT is one signed record that lists a person's nodes, joinable and revocable as a unit.
//
// Hyphae's words (see README.md): a device holds one NODE per pocket, each with its own key; an account is a signed set of nodes; a pocket is
// accounts connected directly; the commons is each account's private view across its pockets (commons.mjs).
//
// TWO KINDS OF KEY. The account is signed by DEVICE keys: one per device, made once, kept in the account's own private log and never written into any pocket. Each
// pocket gives that device a separate NODE key, so one computer cannot be matched across pockets. The account joins the two with a `bind` record: "this pocket
// node is on this device". The pocket key signs its own consent to it. That is what makes revoking one step: ending a device ends every node bound to it, in
// every pocket, and no pocket ever sees the list of a person's nodes, because the account log does not go into a pocket. Nothing in here knows what a file,
// a folder or a mail is. It knows keys, signatures, and which of them are one person's.
//
// THE RECORDS. An account is a small log of signed records, each citing the records its writer had seen (`prev`), so order is ancestry and never a clock.
//   found    the first node makes the account. The account's id is the id of this record.
//   add      an active node (the SPONSOR) adds a node. The new node signs a proof that it agrees, so a key cannot be enrolled in an account it never joined.
//            The sponsor is written down: it is the record of who let whom in, which pruning a person and everyone they let in will need (the Pruner).
//   revoke   an active node ends a node: itself, or another. One record, one step. `keptThrough` says how many of that node's own entries (by sequence number,
//            as the revoker saw them) still count; everything it wrote after that does not.
//   bind     an active device says that a pocket node is its own, with that pocket key's signature over the statement. The bound node is active while its
//            device is. What a pocket keeps of a removed node's earlier entries is the pocket's own rule, not the account's, so a pocket node has no `keptThrough`.
// A label for a device is sealed by the caller and carried as an opaque string, so a holder of the log sees no device name. Hyphae never seals or opens one.
//
// WHAT COUNTS. Everything is computed from the whole set of records, never from the order they arrived in. A record counts iff
//   - its signature, shape and (for an add) its proof are right and every record it cites is held,
//   - its signer was added by a record in its own past (or is the founding node), and
//   - no revocation of its signer that counts reaches it. A revocation of X reaches every record X wrote that the revoker had NOT seen (that is not in the
//     revoker's past), and every record that cites the revocation. So a revoked device cannot write itself back in by citing an old frontier.
// A revocation can itself be one that a revoked node wrote, so "counts" is decided the way pharos' access.mjs decides it: a record is out as soon as a revocation
// that surely counts reaches it, and in once it is authorised and nothing that might count reaches it. What stays undecided (two nodes revoke each other
// at once) is out, and BOTH are revoked: nobody can tell which of the two was right, so neither keeps the account. That is a typed gap, not a fix: the way back is a
// recovery node above the device keys (recovery.mjs), which exists only if the person made one.
//
// A revoked key is revoked for good. A device that comes back after being put out comes back as a NEW node with a new key.
//
// Typed gaps:
//   - Any active node may revoke any other. A stolen device can lock the person out until the person has made a recovery phrase (recovery.mjs).
//   - `keptThrough` is the revoker's word. When two nodes revoke the same node at once, the smaller one is used (the safer one).
//   - The module trusts sequence numbers it is given for events (acceptsEvent). That a node's entries up to that number are the ones the revoker saw is the
//     per-writer hash chain's job (pharos); this module does not read a pocket's log.
import * as core from '../vendor/pharos/core.mjs';
import { signBytes, verifyBytes, isLine } from '../vendor/pharos/identity.mjs';

const enc = (s) => new TextEncoder().encode(s);
/** a key here is { pub, priv } (a raw key) or { pub, sign(bytes) -> hex } (a signer: the engine holds the private key and signs only the statements it allows) */
const sigOf = (key, bytes) => (typeof key.sign === 'function' ? key.sign(bytes) : signBytes(key.priv, bytes));
const hex = (u8) => [...u8].map((b) => b.toString(16).padStart(2, '0')).join('');
const HEX = (n) => (s) => typeof s === 'string' && s.length === n && /^[0-9a-f]+$/.test(s);   // regex-ok: a key's or an id's hex format
const isPub = HEX(64), isSig = HEX(128), isId = HEX(64);
const MAX_LABEL = 400;

export class AccountError extends Error { constructor(code, message) { super(message); this.name = 'AccountError'; this.code = code; } }

const joinText = (acct, node, by) => `hyphae-account-join/1\n${acct}\n${node}\n${by}`;
/** what a pocket key signs to say "I am on device `device` of account `acct`" */
/** does this proof show that `node` agreed to join `acct` under `sponsor`? (what `consent` makes; checked by add, and by whoever must tell a real offer from junk) */
export const joinProofOk = (acct, node, sponsor, proof) => isId(acct) && isPub(node) && isPub(sponsor) && isSig(proof) && verifyBytes(node, enc(joinText(acct, node, sponsor)), proof);
export const bindText = (acct, device, pocketNode) => `hyphae-account-bind/1\n${acct}\n${device}\n${pocketNode}`;
const text = (r) => `hyphae-account/1\n${r.op}\n${r.acct ?? ''}\n${[...r.prev].sort().join(',')}\n${r.node}\n${r.by}\n${r.label ?? ''}\n${r.proof ?? ''}\n${r.keptThrough ?? ''}`;
const idOf = (r) => { const { id, ...rest } = r; return hex(core.sha256(enc(core.canonical(rest)))); };

/** why a record's shape cannot be signed or read, or null */
function shapeProblem(r) {
  if (!r || typeof r !== 'object') return 'not a record';
  if (r.v !== 1) return 'unknown version';
  if (!['found', 'add', 'revoke', 'bind'].includes(r.op)) return 'unknown operation';
  if (!isPub(r.node) || !isPub(r.by) || !isSig(r.sig)) return 'bad key or signature';
  if (!Array.isArray(r.prev) || !r.prev.every(isId)) return 'bad citation';
  if (r.label !== null && !(isLine(r.label) && r.label.length <= MAX_LABEL)) return 'bad label';
  if (r.keptThrough !== null && !(Number.isSafeInteger(r.keptThrough) && r.keptThrough >= 0)) return 'bad keptThrough';
  if (r.op === 'found') return r.acct === null && r.prev.length === 0 && r.node === r.by && r.proof === null && r.keptThrough === null ? null : 'a found record stands alone';
  if (!isId(r.acct)) return 'bad account id';
  if (r.prev.length === 0) return 'cites nothing';
  if (r.op === 'add') return isSig(r.proof) && r.keptThrough === null ? null : 'an add needs the new node\'s proof';
  if (r.op === 'bind') return isSig(r.proof) && r.keptThrough === null && r.label === null ? null : 'a bind needs the pocket node\'s proof';
  return r.proof === null && r.label === null ? null : 'a revoke carries no proof or label';
}

/** the checks that need no other record: shape, id, signature, and the new node's proof for an add. Returns a reason, or null if it passes. */
export function problem(r) {
  const s = shapeProblem(r); if (s) return s;
  if (r.id !== idOf(r)) return 'id does not match content';
  if (!verifyBytes(r.by, enc(text(r)), r.sig)) return 'bad signature';
  if (r.op === 'add' && !verifyBytes(r.node, enc(joinText(r.acct, r.node, r.by)), r.proof)) return 'the new node did not agree';
  if (r.op === 'bind' && !verifyBytes(r.node, enc(bindText(r.acct, r.by, r.node)), r.proof)) return 'the pocket node did not agree';
  return null;
}

function mint(fields, key) {
  const r = { v: 1, acct: null, prev: [], label: null, proof: null, keptThrough: null, ...fields, by: key.pub };
  r.sig = sigOf(key, enc(text(r)));
  r.id = idOf(r);
  return r;
}

/** make an account from its first node's key ({pub, priv}). The account's id is the returned record's id. */
export const found = (key, { label = null } = {}) => mint({ op: 'found', node: key.pub, label }, key);

/** what a new node signs to say "I agree to join account `acct`, sponsored by `sponsorPub`". It is handed to the sponsor, who puts it in the add. */
export const consent = (acct, sponsorPub, nodeKey) => sigOf(nodeKey, enc(joinText(acct, nodeKey.pub, sponsorPub)));

/** an active node adds a node, with that node's own proof of consent. `log` is every record the signer holds. */
export function add(log, signerKey, { node, proof, label = null }) {
  const st = fold(log);
  need(st, signerKey.pub, 'add');
  if (st.nodes.has(node) || st.pocketNodes.has(node)) throw new AccountError('KNOWN_NODE', 'that node is already in this account (a revoked key is never taken back: use a new key)');
  const r = mint({ op: 'add', acct: st.acct, prev: st.heads, node, label, proof }, signerKey);
  const bad = problem(r); if (bad) throw new AccountError('BAD_RECORD', bad);
  return r;
}

/**
 * an active node revokes a node (itself or another), in one step. `keptThrough` is the highest sequence number of the target's own entries that still count
 * (null: none of them). The last active node cannot be revoked: that would end the account, and nothing here can bring it back.
 */
export function revoke(log, signerKey, target, { keptThrough = null } = {}) {
  const node = typeof target === 'string' ? target : target?.pub;   // a node is named by its public key, or by a key the caller holds
  const st = fold(log);
  need(st, signerKey.pub, 'revoke');
  const t = st.nodes.get(node);
  if (!t) throw new AccountError('NO_SUCH_NODE', 'that node is not in this account');
  if (t.status !== 'active') throw new AccountError('ALREADY_REVOKED', 'that node is already revoked');
  if ([...st.nodes.values()].filter((n) => n.status === 'active').length < 2) throw new AccountError('LAST_NODE', 'the last active node cannot be revoked');
  const r = mint({ op: 'revoke', acct: st.acct, prev: st.heads, node, keptThrough }, signerKey);
  const bad = problem(r); if (bad) throw new AccountError('BAD_RECORD', bad);
  return r;
}

/** what a pocket key signs to say it is on device `devicePub` of account `acct`; the key itself makes it (a test with a raw key, or the engine's own signBinding) */
export const bindProof = (acct, devicePub, pocketKey) => sigOf(pocketKey, enc(bindText(acct, devicePub, pocketKey.pub)));

/**
 * an active device says a pocket node is its own: `proof` is that pocket key's signature over bindText (bindProof, or the engine's signBinding).
 * Once bound, the node is active for as long as the device is, and revoking the device ends it in whatever pocket it is in.
 */
export function bind(log, deviceKey, { pocketNode, proof }) {
  const st = fold(log);
  need(st, deviceKey.pub, 'bind a pocket node');
  if (st.nodes.has(pocketNode)) throw new AccountError('KNOWN_NODE', 'that key is one of this account\'s devices: a pocket node has a key of its own');
  if (st.pocketNodes.has(pocketNode)) throw new AccountError('KNOWN_NODE', 'that pocket node is already bound');
  const r = mint({ op: 'bind', acct: st.acct, prev: st.heads, node: pocketNode, proof }, deviceKey);
  const bad = problem(r); if (bad) throw new AccountError('BAD_RECORD', bad);
  return r;
}

function need(st, pub, what) {
  const n = st.nodes.get(pub);
  if (!n || n.status !== 'active') throw new AccountError('NOT_ACTIVE', `only an active node of this account may ${what}`);
}

/**
 * read an account out of a set of records, in any order and with any extras (another account's records, forged ones, ones whose parents have not arrived).
 * @returns { acct, founder,
 *            nodes: Map<devicePub, {pub, status:'active'|'revoked', sponsor, addedBy, label, keptThrough, revokedBy:[id], contested}>,
 *            pocketNodes: Map<pocketPub, {pub, device, status, bindId, contested}>,
 *            counted:Map<id,record>, rejected:Map<id,why>, pending:[id], heads:[id] }
 */
export function fold(records, { acct = null } = {}) {
  // every record is checked on its own content. A forged copy that reuses a real record's id cannot displace it, or be displaced by it: only a record that passes is held.
  const held = new Map(), rejected = new Map(), bad = [];
  for (const r of records || []) {
    if (!r || typeof r.id !== 'string') continue;
    const why = problem(r);
    if (why) bad.push([r.id, why]); else held.set(r.id, r);
  }
  for (const [id, why] of bad) if (!held.has(id)) rejected.set(id, why);
  const founds = [...held.values()].filter((r) => r.op === 'found');
  const id = acct || (founds.length === 1 ? founds[0].id : null);
  if (!id) throw new AccountError('NO_ACCOUNT', founds.length ? 'more than one account in these records: say which' : 'no account was founded in these records');
  const root = held.get(id);
  if (!root || root.op !== 'found') throw new AccountError('NO_ACCOUNT', 'that account\'s founding record is not held');

  // this account's records whose every citation is held (and itself belongs here): the rest wait
  const mine = new Map([...held].filter(([k, r]) => k === id || r.acct === id));
  const ok = new Map(), pending = new Set();
  const settle = (k, trail = new Set()) => {
    if (ok.has(k)) return true; if (pending.has(k) || trail.has(k)) return false;
    const r = mine.get(k); if (!r) return false;
    trail.add(k);
    const all = r.prev.every((p) => settle(p, trail));
    trail.delete(k);
    if (all) ok.set(k, r); else pending.add(k);
    return all;
  };
  for (const k of mine.keys()) settle(k);

  const past = new Map();
  const pastOf = (k) => {
    if (past.has(k)) return past.get(k);
    const s = new Set(); for (const p of ok.get(k).prev) { s.add(p); for (const q of pastOf(p)) s.add(q); }
    past.set(k, s); return s;
  };
  const recs = [...ok.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
  const addsOf = new Map(), revokesOf = new Map();
  for (const r of recs) {
    const into = r.op === 'add' ? addsOf : r.op === 'revoke' ? revokesOf : null; if (!into) continue;
    (into.get(r.node) || into.set(r.node, []).get(r.node)).push(r);
  }

  // Does `v`'s signer owe its place in the account to a record that revocation `r` reaches (one by the node `r` revokes, which `r`'s writer had not seen), however
  // many adds back? Then `v` cannot be used to defeat `r`: what `r` puts out cannot put `r` out. Without this a revoked laptop could add a key that revokes the
  // phone that revoked it, and the two readings (revocation stands, so the key never existed; key stands, so the revocation is void) would each hold up, leaving both out.
  const leansOn = (v, r, seen = new Set()) => {
    if (v.by === root.node) return false;
    const backers = (addsOf.get(v.by) || []).filter((a) => pastOf(v.id).has(a.id));
    if (!backers.length) return true;
    return backers.every((a) => (a.by === r.node && !pastOf(r.id).has(a.id)) || (!seen.has(a.id) && leansOn(a, r, seen.add(a.id))));
  };

  // in / out, decided by what surely counts (see the header)
  const verdict = new Map([[id, 'in']]);
  const why = new Map();
  for (let changed = true; changed;) {
    changed = false;
    for (const r of recs) {
      if (verdict.has(r.id)) continue;
      const mineP = pastOf(r.id), s = r.by, isRoot = s === root.node;
      const backers = isRoot ? [] : (addsOf.get(s) || []).filter((a) => mineP.has(a.id));
      const possible = isRoot || backers.some((a) => verdict.get(a.id) !== 'out');
      const definite = isRoot || backers.some((a) => verdict.get(a.id) === 'in');
      const reach = (revokesOf.get(s) || []).filter((v) => v.id !== r.id && verdict.get(v.id) !== 'out' && (mineP.has(v.id) || !pastOf(v.id).has(r.id))
        && !(r.op === 'revoke' && leansOn(v, r)));
      let to = null;
      if (!possible) { to = 'out'; why.set(r.id, 'its signer was never added in its past'); }
      else if (reach.some((v) => verdict.get(v.id) === 'in')) { to = 'out'; why.set(r.id, 'its signer was revoked and the revoker had not seen it'); }
      else if (definite && reach.length === 0) to = 'in';
      if (to) { verdict.set(r.id, to); changed = true; }
    }
  }
  const contested = recs.filter((r) => !verdict.has(r.id));
  for (const r of contested) { verdict.set(r.id, 'out'); why.set(r.id, 'contested: its signer and another node revoked each other'); }

  const counted = new Map(recs.filter((r) => verdict.get(r.id) === 'in').map((r) => [r.id, r]));
  for (const r of recs) if (!counted.has(r.id)) rejected.set(r.id, why.get(r.id));

  const nodes = new Map();
  nodes.set(root.node, { pub: root.node, status: 'active', sponsor: null, addedBy: id, label: root.label, keptThrough: null, revokedBy: [], contested: false });
  for (const r of recs) {
    if (r.op !== 'add' || !counted.has(r.id)) continue;
    const have = nodes.get(r.node);
    if (!have) nodes.set(r.node, { pub: r.node, status: 'active', sponsor: r.by, addedBy: r.id, label: r.label, keptThrough: null, revokedBy: [], contested: false });
  }
  // a revocation that counts, or one that stayed contested, ends its target; the smallest keptThrough among them is the one used
  const ends = [...recs.filter((r) => r.op === 'revoke' && verdict.get(r.id) === 'in'), ...contested.filter((r) => r.op === 'revoke')];
  for (const v of ends) {
    const n = nodes.get(v.node); if (!n) continue;
    const isContested = !counted.has(v.id), kept = isContested || v.keptThrough === null ? -1 : v.keptThrough;
    n.status = 'revoked'; n.revokedBy.push(v.id); n.contested = n.contested || isContested;
    n.keptThrough = n.keptThrough === null && n.revokedBy.length === 1 ? kept : Math.min(n.keptThrough, kept);
  }
  for (const n of nodes.values()) if (n.status === 'revoked' && n.keptThrough < 0) n.keptThrough = null;

  // pocket nodes: each is active while the device it was bound to is. A node bound to two devices (its key agreed to both) is revoked as soon as either is: the safe reading.
  const pocketNodes = new Map();
  for (const r of recs) {
    if (r.op !== 'bind' || !counted.has(r.id) || nodes.has(r.node)) continue;
    const dev = nodes.get(r.by), have = pocketNodes.get(r.node);
    if (!have) pocketNodes.set(r.node, { pub: r.node, device: r.by, status: dev.status, bindId: r.id, contested: false });
    else if (have.device !== r.by) { have.contested = true; if (dev.status === 'revoked') have.status = 'revoked'; }
  }

  const cited = new Set(recs.flatMap((r) => r.prev));
  return { acct: id, founder: root.node, nodes, pocketNodes, counted, rejected, pending: [...pending].sort(), heads: recs.filter((r) => !cited.has(r.id)).map((r) => r.id) };
}

/** 'active' or 'revoked' for a key this account knows, whether it is a device's own key or a pocket node bound to one; null for a key it does not know */
export const nodeStatus = (state, pub) => state.pocketNodes.get(pub)?.status ?? state.nodes.get(pub)?.status ?? null;

/** does an entry written by node `by` at sequence number `seq` in its own chain count for this account? An active node's always does; a revoked node's only up to what the revoker kept. */
export function acceptsEvent(state, { by, seq }) {
  const n = state.nodes.get(by);
  if (!n) return false;
  if (n.status === 'active') return true;
  return n.keptThrough !== null && Number.isSafeInteger(seq) && seq <= n.keptThrough;
}

export const activeNodes = (state) => [...state.nodes.values()].filter((n) => n.status === 'active').map((n) => n.pub);
/** who let this node in (null for the founding node) */
export const sponsorOf = (state, pub) => state.nodes.get(pub)?.sponsor ?? null;
/** every node this node let in, and (deep) everyone they let in, in turn: the set a "remove a person and everyone they let in" would reach */
export function sponsees(state, pub, { deep = true } = {}) {
  const out = new Set(), todo = [pub];
  while (todo.length) {
    const p = todo.pop();
    for (const n of state.nodes.values()) if (n.sponsor === p && !out.has(n.pub)) { out.add(n.pub); if (deep) todo.push(n.pub); }
  }
  return [...out];
}
