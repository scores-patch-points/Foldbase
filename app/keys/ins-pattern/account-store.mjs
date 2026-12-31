// account-store.mjs: where an account's log lives, and how a person's devices come to share it.
//
// The account log (hyphae/account.mjs) is the list of a person's devices, and it must never reach a pocket someone else is in: it names every device key, which are the same
// in every pocket the device is in. So it is kept in a space of its own that only the person's own devices belong to: the ACCOUNT SPACE. A space already does what a log needs:
// the engine saves it on every device (OPFS or IndexedDB in a browser, a folder on a node) and syncs it between them over whatever routes they share. Nothing new is stored.
//
// The account's device key is the device's own key in the account space (a pocket has a separate key per device, so a device cannot be matched across pockets by it). The engine
// signs account records with it for this module (signStatement), and only those: no other statement can be made with it.
//
// ADDING A DEVICE is the step Foldbase already asks for when a device is marked as the person's: the new device joins the account space, the person compares its short code
// on the first device and marks it (engine markMine), and that is all. The new device writes its agreement to join (`offerJoin`); a device that finds it marked as the person's
// writes the `add` (`sponsorJoins`). Nobody types anything else.
//
// Typed gaps:
//   - Only the device that made the account space can mark a device as the person's (engine markMine), so a new device is let in only when that device has done it; the other
//     devices then sponsor it. If the first device is lost before a second is marked, nothing here can add one, unless the person made a recovery phrase first (account-recovery.mjs: a new device with the phrase adds itself).
//   - The page drives this: the "My devices, as one" card starts an account and shows the devices, and `accountTick` (index.html, every 8 s) calls `tendAccount` and `honorAsks`. A device with no page (the command line, the MCP server) does not tick: nothing there calls either.
import * as H from '../../hyphae/index.mjs';
import { tend } from '../con-figure/account-pockets.mjs';

export class AccountStoreError extends Error { constructor(code, message) { super(message); this.name = 'AccountStoreError'; this.code = code; } }
const REC = 'acct-rec+', JOIN = 'acct-join+';
const bodies = (space, op) => space.view().filter((e) => e.op === op).map((e) => e.body);   // counted or not: every record and every agreement checks itself by signature

/** the signer for this device's key in the account space: the engine holds the key and signs only account statements */
export const signerOf = (space) => ({ pub: space.devicePub, sign: (bytes) => space.signStatement(new TextDecoder().decode(bytes)) });

const mustBePrivate = (space) => { if (space.audience() !== 'me') throw new AccountStoreError('NOT_PRIVATE', 'an account lives in a space for your own devices only'); };

/** the account's records, as this device holds them */
export const records = (space) => bodies(space, REC);

/** just this account's records: another record in the space (a rival founding, say) must not make the account's own functions think there are two accounts */
export const own = (space) => { const id = accountOf(space); return id ? records(space).filter((r) => r && (r.id === id || r.acct === id)) : []; };

/** which account this space is for: the first `found` that was signed by a device the person owns here (the one that made the space, or one it marked). A device that merely joined cannot start a rival. */
export function accountOf(space) {
  const mine = new Set(space.members().filter((m) => m.mine).map((m) => m.pub));
  const f = records(space).find((r) => r && r.op === 'found' && !H.problem(r) && mine.has(r.by));
  return f ? f.id : null;
}

/** the account as this device reads it, or null when the space has none yet (a device that has not synced) */
export function stateOf(space) { const id = accountOf(space); return id ? H.fold(records(space), { acct: id }) : null; }

/** start the account: the first device writes the founding record. Only the device that made the space can. */
export function createAccount(space) {
  mustBePrivate(space);
  if (!space.networkSummary().founder) throw new AccountStoreError('NOT_FOUNDER', 'only the device that made this space starts the account');
  if (accountOf(space)) throw new AccountStoreError('HAS_ACCOUNT', 'this space already has an account');
  const rec = H.found(signerOf(space)); space.append(REC, rec); return rec;
}

/** a device that joined the account space says it agrees to be added, to each active device that could add it. Returns the devices offered to. Safe to call again. */
export function offerJoin(space) {
  const st = stateOf(space); if (!st) return [];
  const me = space.devicePub; if (st.nodes.has(me)) return [];
  // only an offer whose proof checks counts as made: anyone in the space can write an entry that names this device, and junk must not stand in the way of the real one
  const offered = new Set(bodies(space, JOIN).filter((b) => b && b.node === me && H.joinProofOk(st.acct, me, b.sponsor, b.proof)).map((b) => b.sponsor)), out = [];
  for (const sponsor of H.activeNodes(st)) {
    if (offered.has(sponsor)) continue;
    space.append(JOIN, { acct: st.acct, node: me, sponsor, proof: H.consent(st.acct, sponsor, signerOf(space)) });
    out.push(sponsor);
  }
  return out;
}

/* VOUCHING (the account's own log): instead of comparing codes, a new device proves it holds a secret that only the person's passphrase opens. The proof is bound to
 * the account, the device and the very key it is to be written to with, so it cannot be moved to another device or key. It is carried on the agreement to join. */
async function vouchTag(secret, acct, node, box) {
  const te = new TextEncoder(), key = await crypto.subtle.importKey('raw', te.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return [...new Uint8Array(await crypto.subtle.sign('HMAC', key, te.encode([acct, node, box].join('\n'))))].map((x) => x.toString(16).padStart(2, '0')).join('');
}

/** a new device agrees to join AND vouches for itself. Returns the devices offered to. Safe to call again. */
export async function vouch(space, secret) {
  const st = stateOf(space), me = space.devicePub; if (!st || st.nodes.has(me)) return [];
  const self = space.members().find((m) => m.self); if (!self?.box) return [];   // its key is not published yet: the next pass
  const tag = await vouchTag(secret, st.acct, me, self.box);
  const done = new Set(bodies(space, JOIN).filter((b) => b && b.node === me && b.vouch === tag).map((b) => b.sponsor)), out = [];
  for (const sponsor of H.activeNodes(st)) {
    if (done.has(sponsor)) continue;
    space.append(JOIN, { acct: st.acct, node: me, sponsor, proof: H.consent(st.acct, sponsor, signerOf(space)), vouch: tag });
    out.push(sponsor);
  }
  return out;
}

/** the device that made the account space marks as the person's each device whose voucher checks. Returns the devices marked. */
export async function approveVouched(space, secret) {
  const st = stateOf(space); if (!st || !space.networkSummary().founder) return [];
  const members = new Map(space.members().map((m) => [m.pub, m])), out = [];
  for (const b of bodies(space, JOIN)) {
    if (!b || !b.vouch || b.acct !== st.acct || st.nodes.has(b.node) || out.includes(b.node)) continue;
    const m = members.get(b.node);
    if (!m || m.self || m.mine || !m.box || b.vouch !== await vouchTag(secret, st.acct, b.node, m.box)) continue;
    await space.verifyMember(b.node, await space.memberCode(b.node)); space.markMine(b.node); out.push(b.node);
  }
  return out;
}

/** an active device adds each device that offered itself to it, once the person has marked that device as theirs. Returns the devices added. */
export function sponsorJoins(space) {
  const st = stateOf(space), me = space.devicePub; if (!st || st.nodes.get(me)?.status !== 'active') return [];
  const members = new Map(space.members().map((m) => [m.pub, m])), log = [...own(space)], out = [];
  for (const b of bodies(space, JOIN)) {
    if (!b || b.acct !== st.acct || b.sponsor !== me || st.nodes.has(b.node) || out.includes(b.node)) continue;
    if (!members.get(b.node)?.mine) continue;                       // not marked as the person's: an agreement alone adds nobody
    try { const rec = H.add(log, signerOf(space), { node: b.node, proof: b.proof }); space.append(REC, rec); log.push(rec); out.push(b.node); }
    catch (e) { if (!(e instanceof H.AccountError) || !['BAD_RECORD', 'KNOWN_NODE'].includes(e.code)) throw e; }     // a proof that does not check, or a node already known: ignored. Anything else is a fault, not junk.
  }
  return out;
}

/** this device says that its key in `pocketSpace` is its own, in the account's log (the pocket key signs its consent). Returns the record, or null when it already has. */
export function bindPocket(accountSpace, pocketSpace) {
  const st = stateOf(accountSpace), me = accountSpace.devicePub;
  if (!st || st.nodes.get(me)?.status !== 'active') throw new AccountStoreError('NOT_IN_ACCOUNT', 'this device is not an active device of the account');
  if (st.pocketNodes.has(pocketSpace.devicePub)) return null;
  const rec = H.bind(own(accountSpace), signerOf(accountSpace), { pocketNode: pocketSpace.devicePub, proof: pocketSpace.signStatement(H.bindText(st.acct, me, pocketSpace.devicePub)) });
  accountSpace.append(REC, rec); return rec;
}

/** put a device out of the account in one step: every pocket node bound to it goes with it, in every pocket. `pub` is the device's key in the account space. */
export function revokeDevice(space, pub, opts) { const rec = H.revoke(own(space), signerOf(space), pub, opts); space.append(REC, rec); return rec; }

/** keep records the account's other functions did not make (a recovery: app/keys/ins-pattern/account-recovery.mjs) in its log. A record that does not check is refused here, not carried to every device. */
export function addRecords(space, recs) { for (const r of recs) { const bad = H.problem(r); if (bad) throw new AccountStoreError('BAD_RECORD', bad); } for (const r of recs) space.append(REC, r); return recs; }

/** the person's devices as this device sees them: [{ pub, name, self, status, sponsor, recovery }]. `recovery` is the node a recovery phrase makes: it is in the account and it is not a device (a screen leaves it out of the list of devices). */
export function devices(space) {
  const st = stateOf(space); if (!st) return [];
  const named = new Map(space.members().map((m) => [m.pub, m]));
  return [...st.nodes.values()].map((n) => ({ pub: n.pub, name: named.get(n.pub)?.name || '', self: n.pub === space.devicePub, status: n.status, sponsor: n.sponsor, recovery: n.label === H.RECOVERY_LABEL }));
}

/** a device's entries are written under the first eight characters of its key (engine.mjs writer) */
const byDevice = (writer, pub) => String(writer).split('.').filter((x) => x !== 'guest')[0] === pub.slice(0, 8);
/** where each of the person's computers that lets the others browse through it is reached over IPFS (ipfs-line.mjs): Map device -> identity. Only what the device wrote of itself, and only while it is active.
 * A wrong one could only make a line fail: the two ends check each other's keys (home-line.mjs) */
export function ways(space) {
  const st = stateOf(space), at = new Map(); if (!st) return new Map();
  for (const e of space.view()) { const b = e.op === 'acct-way+' && e.body; if (b && typeof b.dev === 'string' && byDevice(e.writer, b.dev) && st.nodes.get(b.dev)?.status === 'active' && b.at > (at.get(b.dev)?.at || 0)) at.set(b.dev, b); }
  return new Map([...at].filter(([, b]) => b.peer).map(([dev, b]) => [dev, b.peer]));
}
/** this device says where it is reached, or with '' that it is not. Said once: null when that is what stands */
export function sayWay(space, peer, now = Date.now()) {
  const me = space.devicePub; if ((ways(space).get(me) || '') === peer) return null;
  const last = Math.max(0, ...space.view().filter((e) => e.op === 'acct-way+' && e.body?.dev === me).map((e) => e.body.at || 0));
  return space.append('acct-way+', { dev: me, peer, at: Math.max(now, last + 1) });
}

/**
 * one pass for a device of the account: offer to join, add devices marked as the person's, bind this device to every pocket it is in, pair, and act on revocations (account-pockets
 * `tend`). Idempotent. The app's sync pass is meant to call it; nothing does yet.
 * @returns { offered:[pub], sponsored:[pub], bound:[pub], pockets:[{ pocket, paired, removed, asked, needsHand, refused? }] }
 */
export async function tendAccount(accountSpace, pockets = []) {
  const out = { offered: offerJoin(accountSpace), sponsored: sponsorJoins(accountSpace), bound: [], pockets: [] };
  const st = stateOf(accountSpace); if (!st) return out;
  if (st.nodes.get(accountSpace.devicePub)?.status === 'active') for (const p of pockets) if (bindPocket(accountSpace, p)) out.bound.push(p.devicePub);
  const now = stateOf(accountSpace);
  for (const p of pockets) out.pockets.push({ pocket: p.devicePub, ...(await tend(p, now)) });
  return out;
}
