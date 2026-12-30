// kinds.mjs: the entry kinds Hyphae itself writes, and the table every space is built from.
//
// A KIND DESCRIPTOR is { op, kind, cell, addr(body, nonce) }: the operation name a writer uses, the kind and cell it is woven under, and how its address is made. `kindTable` joins any number
// of lists of them (Hyphae's, then the app's) into what the engine uses: the operations, the kind each writes, and the address of an entry. The engine never lists an app's kinds itself.
//
// Hyphae's own (eighteen): a retraction (nothing is ever edited), erasing for good, where a file's bytes are kept, what the founder says about a device, a sealed invitation, the space's display name, one of the founder's rules
// for the pocket (rules.mjs), the account's records and its pairs and asks (accounts, pockets and the commons: account.mjs, pair.mjs), the agreement of two founders to join their pockets (splice.mjs) and what each then gives the other's devices to read it by, a writer's newest
// HEAD (the Witness: app/witness.mjs), and the Resealer's lock card (reseal.mjs).
import { PharosError } from '../vendor/pharos/core.mjs';
import { RULE_KIND } from './rules.mjs';

let uniq = 0;
const nonce = () => `${Date.now().toString(36)}${(++uniq).toString(36)}`;   // a time and a counter: an entry that is always new

/** join lists of kind descriptors into a table: { ops: { op: [kind, cell] }, kindOp: { kind: op }, has(op), descriptor(op), addr(op, body) }. A descriptor may carry a `bulk` field (bulk.mjs). */
export function kindTable(...lists) {
  const ops = Object.create(null), kindOp = Object.create(null), addrs = new Map(), descriptors = new Map();
  for (const k of lists.flat()) {
    if (!k || typeof k.op !== 'string' || typeof k.kind !== 'string' || typeof k.cell !== 'string' || typeof k.addr !== 'function') throw new PharosError('BAD_KIND', 'a kind needs { op, kind, cell, addr }');
    if (ops[k.op]) throw new PharosError('BAD_KIND', `two kinds are written by "${k.op}"`);
    if (kindOp[k.kind]) throw new PharosError('BAD_KIND', `"${k.op}" and "${kindOp[k.kind]}" both weave the kind "${k.kind}"`);
    ops[k.op] = [k.kind, k.cell]; kindOp[k.kind] = k.op; addrs.set(k.op, k.addr); descriptors.set(k.op, k);
  }
  return {
    ops, kindOp, has: (op) => addrs.has(op), descriptor: (op) => descriptors.get(op) || null,
    addr(op, body) { const f = addrs.get(op); if (!f) throw new PharosError('UNKNOWN_OP', `unknown operation "${op}"`); return f(body, nonce); },
  };
}

/** the operation a writer's head is written by (app/witness.mjs writes it; the engine names none of it) */
export const HEAD_OP = 'head=';

/** the Resealer's lock card (reseal.mjs): ONE object locked for the readers named on it, cited by the lock it replaces. It is the same shape as the mail key's `pim-key+` (a key + per-reader wraps + a generation), read
 *  by descent: each card cites the one before it (`prev`), so the newest head is the projection, and the whole chain of re-locks — who locked it, when, how the readers shrank — stays in the log as its own history. */
export const LOCK_KIND = { op: 'lock=', kind: 'lock', cell: 'REC·Figure', addr: (b) => `lock:${b.addr}`, latest: 'descent' };

export const HYPHAE_KINDS = [
  { op: 'retract', kind: 'retract', cell: 'NUL·Figure', addr: (b) => `retract:${b.of}` },
  // erase for good: what a tombstone points at is destroyed on every copy that honours it (hyphae/bulk.mjs tombTargets). Forgetting is Hyphae's job; which entries to tombstone is the app's.
  { op: 'tomb+', kind: 'tombstone', cell: 'NUL·Figure', addr: (b) => `tomb:${b.of}` },
  // which nodes a file's bytes are stored on; with none said, all of them
  { op: 'keep=', kind: 'kept-at', cell: 'DEF·Figure', addr: (b) => `keep:${b.hash}` },
  // what the founder says about a linked device: that a mirror is an always-on server
  { op: 'dev=', kind: 'device-set', cell: 'DEF·Figure', addr: (b) => `device:${String(b.device).slice(0, 16)}` },
  // what only the person's own devices read: which devices are theirs, and what those keep for each other (keys/con-figure/own-list.mjs). The log shows that there is one, not what it says or for whom
  { op: 'own=', kind: 'own', cell: 'CON·Figure', addr: (b, n) => `own:${n()}` },
  // one step between the two ends of a link (connect.mjs): asking to be merged, and the password check
  { op: 'step+', kind: 'step', cell: 'SIG·Figure', addr: (b, n) => `step:${n()}` },
  // an invitation to another space, sealed to ONE device's key (a DM, or an administrator's read access): the log shows that it exists and for whom, not what it says
  { op: 'sinv+', kind: 'sealed-invite', cell: 'INS·Figure', addr: (b) => `sinv:${b.id}` },
  // the space's display name; the log keeps the name it was founded under
  { op: 'space=', kind: 'space-set', cell: 'DEF·Figure', addr: (b) => 'space:name' },
  // one of the rules the person who made a pocket has set for it (rules.mjs): who may add others, what a new device may do. WHAT COUNTS AS LATEST IS DECLARED: one referent per rule name (and one more for each of the person's defaults), read by causal descent (`readRules` in rules.mjs).
  // Only the founder's word counts; a device let in by a link may write one (the log cannot stop it) and every reader skips it. The account's defaults are the same entries in the account's own log.
  { op: 'rule=', kind: RULE_KIND, cell: 'DEF·Figure', latest: 'descent', addr: (b) => (b.default === true ? `rule:default:${b.rule}` : `rule:${b.rule}`) },
  // Hyphae's own, not an app's (pair.mjs): one node of a person's asking, in a pocket someone else founded, for another of their nodes to be removed. They name pocket nodes only.
  { op: 'acct-pair+', kind: 'acct-pair', cell: 'INS·Figure', addr: (b) => `acct-pair:${b.younger}:${b.elder}:${b.sigElder ? 'both' : 'half'}` },
  { op: 'acct-ask+', kind: 'acct-ask', cell: 'INS·Figure', addr: (b) => `acct-ask:${b.node}` },
  // the account's own log, in a space only the person's own devices are in (app/keys/ins-pattern/account-store.mjs): a record, and a new device's agreement to join
  { op: 'acct-rec+', kind: 'acct-rec', cell: 'INS·Figure', addr: (b) => `acct-rec:${b.id}` },
  { op: 'acct-join+', kind: 'acct-join', cell: 'INS·Figure', addr: (b) => `acct-join:${b.node}:${b.sponsor}` },
  // where a device of the account can be reached over IPFS while it lets the others browse through it (ipfs-line.mjs); empty when it does not. The newest of each device counts
  { op: 'acct-way+', kind: 'acct-way', cell: 'INS·Figure', addr: (b) => `acct-way:${b.dev}:${b.at}` },
  // who was given what, when (access-journal.mjs): the account's own record of the access it handed out. It cites a
  // capability by id only — the name lives here, the scope there — so neither log alone puts a person beside an area.
  // ONE row per capability, and one revocation: the address says which, so a repeated write is the same record.
  { op: 'acct-journal+', kind: 'acct-journal', cell: 'INS·Figure', addr: (b) => `acct-journal:${b.revokes || b.capId}:${b.revokes ? 'revoke' : 'grant'}` },
  // what an AI was shown (ai-journal.mjs): counts and names of doors, never what was said. In the account's own log only.
  { op: 'acct-ai+', kind: 'acct-ai', cell: 'INS·Figure', addr: (b) => `acct-ai:${b.id}` },
  // two founders' agreement to join their pockets (splice.mjs): the whole record, both signed, one per pair of pockets (the address is the pair's two roots, so writing it again is the same record)
  { op: 'splice+', kind: 'splice', cell: 'SYN·Ground', addr: (b) => `splice:${[b.parties?.[0]?.root, b.parties?.[1]?.root].sort().join(':')}` },
  // one device of another pocket being given a way to read this one, after the agreement (app/splice-keys.mjs): a view-only link sealed to that device and signed by the founder who gave it. One per device and invitation.
  { op: 'splice-key+', kind: 'splice-key', cell: 'CON·Figure', addr: (b) => `splice-key:${b.to}:${b.invite}` },
  // The Witness (app/witness.mjs): a writer's newest HEAD, signed as itself, put in a lane of its own beside its data: "my newest piece is number N, under this key". It is the kind pharos-prepublic calls `ack`
  // (lib/status.mjs: the cell and the address `ack:<writer>`), with the body that says only this: not the heads of everything held, which is the Witness's later step (who is behind). WHAT COUNTS AS LATEST IS
  // DECLARED HERE (schema first): the address is the writer lane, so every head of one writer is at one address, and the newest is the greatest `seq` there (`at`: by the writer's own number, its clock). It is NOT `descent`,
  // though each head is written after the one before: a head whose frontier names an entry that is gone (a lost piece: the case this is for) is placed before the older heads by the log's order (witness-head.test.mjs 4).
  // `trace` (app/forget.mjs): a head is let go from memory once the same writer has a greater `seq` here, or once it is under a key that is no longer the space's
  { op: HEAD_OP, kind: 'ack', cell: 'EVA·Pattern', addr: (b) => `ack:${b.writer}`, latest: 'at', trace: { newest: (b) => b.seq, now: (b, x) => !x.epoch || b.epoch === x.epoch } },
  // the Resealer's lock card (see LOCK_KIND above): one referent per object address, the newest by descent; the chain of re-locks is the log's own history of who could read it and when.
  LOCK_KIND,
];
