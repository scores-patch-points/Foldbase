// pair.mjs: how a node of an account asks another pocket's founder to remove a node of the same account, without telling that pocket anything else about the account.
//
// The problem. Only the device that founded a pocket can remove a device from it. When the pocket is someone else's, the person's revocation (account.mjs) cannot reach it
// by itself, and showing that founder the account's records would give away the device key and the account id, which are the same in every pocket the device is in
// and so would let two founders match one person's pockets. So the proof has to live INSIDE the pocket and name only that pocket's own node keys.
//
// The two entries a pocket carries (both are written by the person's own devices, and neither names an account, a device key or any other pocket):
//   PAIR  "node `elder` has authority over node `younger`", signed by BOTH pocket keys over the same text. The younger writes its half when it joins; the elder, whose
//         device checked the account log (the younger's device is one its own device let in), adds the other signature. A pair is real only with both.
//   ASK   "remove node `node`", signed by `elder`, valid only for a node it is paired over.
// A founder reads these, checks the signatures and that both nodes are still members, and removes the younger. It needs no account of its own.
//
// Directional, on purpose. If a pair gave either node authority over the other, a thief holding the lost laptop could ask the pocket to remove the person's phone.
// The elder is the node whose device let the younger's device into the account (the account's sponsor chain), so a lost younger node can never remove the elder.
//
// Typed gaps:
//   - A stolen ELDER can still ask for its younger nodes to be removed. That is the account's own gap (a stolen device can lock the person out), at pocket scale.
//   - If the elder is the one lost, the younger cannot ask: the person tells the founder, by hand. So does a person whose nodes were never paired (the elder was
//     offline when the younger joined). `needsHand` in app/keys/con-figure/account-pockets.mjs lists them.
//   - The pocket sees that two of its nodes are one person's. It already sees both devices by name; it learns nothing about any other pocket.
import { verifyBytes } from '../vendor/pharos/identity.mjs';

const enc = (s) => new TextEncoder().encode(s);
const isPub = (s) => typeof s === 'string' && s.length === 64 && /^[0-9a-f]+$/.test(s);   // regex-ok: a key's hex format
const isSig = (s) => typeof s === 'string' && s.length === 128 && /^[0-9a-f]+$/.test(s);   // regex-ok: a signature's hex format

export const pairText = (elder, younger) => `hyphae-pair/1\n${elder}\n${younger}`;
export const askText = (elder, node) => `hyphae-ask/1\n${elder}\n${node}`;

/** the younger's half of a pair: what it writes into the pocket when it joins. `sigYounger` is its pocket key over pairText. */
export const halfPair = ({ elder, younger, sigYounger }) => ({ elder, younger, sigYounger, sigElder: null });
/** the whole pair: the elder adds its signature to the younger's half */
export const completePair = (half, sigElder) => ({ ...half, sigElder });
export const askBody = ({ elder, node, sig }) => ({ elder, node, sig });

/** is this body the younger's signed half of a pair? (the elder has yet to add its own) */
export const isHalf = (b) => !!b && isPub(b.elder) && isPub(b.younger) && b.elder !== b.younger && isSig(b.sigYounger) && b.sigElder === null
  && verifyBytes(b.younger, enc(pairText(b.elder, b.younger)), b.sigYounger);
/** is this body a pair both nodes signed? */
export const isPair = (b) => !!b && isPub(b.elder) && isPub(b.younger) && b.elder !== b.younger && isSig(b.sigYounger) && isSig(b.sigElder)
  && verifyBytes(b.younger, enc(pairText(b.elder, b.younger)), b.sigYounger) && verifyBytes(b.elder, enc(pairText(b.elder, b.younger)), b.sigElder);
/** is this body an ask the elder signed? */
export const isAsk = (b) => !!b && isPub(b.elder) && isPub(b.node) && b.elder !== b.node && isSig(b.sig) && verifyBytes(b.elder, enc(askText(b.elder, b.node)), b.sig);

/** the pairs in a pocket: Map<younger, Set<elder>> from the bodies of its pair entries, counting only those both nodes signed */
export function pairs(bodies) {
  const out = new Map();
  for (const b of bodies || []) if (isPair(b)) (out.get(b.younger) || out.set(b.younger, new Set()).get(b.younger)).add(b.elder);
  return out;
}

/** two nodes of one person, for driving one from the other: a complete pair joins them in either direction. Driving runs both ways (unlike removal): either node may drive the other, and unpairing revokes it. Chains do not count (a typed gap, like pairing's own): the merge that was agreed is the pair that was signed, not a path through a third node. */
export function paired(pairBodies, a, b) {
  if (!isPub(a) || !isPub(b) || a === b) return false;
  const held = pairs(pairBodies);
  return held.get(a)?.has(b) === true || held.get(b)?.has(a) === true;
}

/** the asks that count: signed by an elder that holds a pair over the node it names. Returns [{ elder, node }], one per node, in a fixed order. */
export function asksThatCount(pairBodies, askBodies) {
  const held = pairs(pairBodies), out = new Map();
  for (const b of askBodies || []) if (isAsk(b) && held.get(b.node)?.has(b.elder) && !out.has(b.node)) out.set(b.node, { elder: b.elder, node: b.node });
  return [...out.values()].sort((a, b) => (a.node < b.node ? -1 : 1));
}
