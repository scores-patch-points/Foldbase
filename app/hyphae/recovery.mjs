// recovery.mjs: a way back into an account when every device is lost. Pure: it reads and makes account records (account.mjs) and holds nothing.
//
// THE IDEA. The person writes down a PHRASE once. The phrase makes a key, the same key every time (`nodeFromPhrase`), and that key is added to the account as one more node, by a
// device, with the node's own agreement, like any other node (`addRecoveryNode` is an ordinary `add` with a label that says what it is for). The person never uses it day to day: it
// signs nothing until a new device is given the phrase. Then (`recoverRecords`) the new device makes that key again, lets itself in as a node of the account, and puts out every device
// that was there. After that the new device is the account, and the earlier ones, which are revoked, cannot write themselves back (account.mjs: a revocation reaches whatever its writer
// had not seen).
//
// WHAT THE PHRASE IS. Whoever holds it can lock out every device and take the account over. That is what it is for, and it is why it is shown once and kept nowhere: not in a record, a
// store or a place of any device. Nothing in here writes it down; it is an argument, used, and gone. It is 160 random bits in the form the app already writes a recovery key in
// (app/keys/ins-figure/recovery.mjs `newRecoveryKey`), because the node is made from it by a single hash and a phrase a person chose could be guessed offline. `isPhrase` refuses anything else.
//
// WHERE THE NEW DEVICE FINDS THE ACCOUNT is not in here: this module needs the account's records, and a device with nothing but a phrase has none. The link that opens the account's space
// is kept locked under the same phrase (app/keys/ins-pattern/account-recovery.mjs, on top of app/keys/ins-pattern/keylogin.mjs), and the records come from that space.
//
// Typed gaps:
//   - One phrase makes one node, and a second `recoverRecords` with it puts out the device the first one made (whoever holds the phrase is the account). The phrase stays good until a device ends it.
//   - A recovery node is found by its label. The label is the sponsor's word, so a stolen device could add a node and call it a recovery node, and a screen that hides recovery nodes from the list of devices would hide it too.
//     The label is not sealed, so a holder of the records can see that a recovery node exists (its public key was in them anyway).
//   - Revoking leaves `keptThrough` empty: nothing an earlier device writes after the recovery counts. What a pocket keeps of an earlier node's entries is the pocket's own rule (account.mjs).
//   - Two recoveries at once, or a recovery and the person revoking the node at the same moment, are two nodes revoking each other: account.mjs puts both out. That is its typed gap, not closed here.
import * as core from '../vendor/pharos/core.mjs';
import { keyFromSeed } from '../vendor/pharos/identity.mjs';
import * as acct from './account.mjs';

const enc = (s) => new TextEncoder().encode(s);
const hex = (u8) => [...u8].map((b) => b.toString(16).padStart(2, '0')).join('');

/** the label of the `add` that makes a recovery node */
export const RECOVERY_LABEL = 'recovery phrase';

export class RecoveryError extends Error { constructor(code, message) { super(message); this.name = 'RecoveryError'; this.code = code; } }

// The written form: FBRK, then eight groups of four of 32 symbols that cannot be misread on paper (no I, O, 0 or 1). It is the form app/keys/ins-figure/recovery.mjs writes out (a test holds the two together).
const SYMBOLS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
/** is this text a phrase in its written form (capitals, dashes, eight groups of four)? Anything else, a short word or a sentence a person chose, is refused: it could be guessed. */
export function isPhrase(text) {
  if (typeof text !== 'string' || text.length !== 44 || !text.startsWith('FBRK')) return false;
  const groups = text.slice(5).split('-');
  return text[4] === '-' && groups.length === 8 && groups.every((g) => g.length === 4 && [...g].every((c) => SYMBOLS.includes(c)));
}

/**
 * the node a phrase makes: { pub, priv }, a signing key, the same one every time. Made by hashing the phrase under a name of its own, so that the key is not any other thing the
 * phrase makes elsewhere (the lock on the saved link: app/keys/ins-pattern/keylogin.mjs). Needs a signature provider to have been given (identity.mjs `useCrypto`), as account.mjs does.
 */
export function nodeFromPhrase(phrase) {
  if (!isPhrase(phrase)) throw new RecoveryError('BAD_PHRASE', 'that is not a recovery phrase');
  return keyFromSeed(hex(core.sha256(enc(`hyphae-recovery-node/1\n${phrase}`))));
}

/** the recovery nodes an account holds: [{ pub, status, sponsor }] (by their label: see the typed gaps) */
export const recoveryNodes = (state) => [...state.nodes.values()].filter((n) => n.label === RECOVERY_LABEL).map((n) => ({ pub: n.pub, status: n.status, sponsor: n.sponsor }));

/**
 * an active device makes the recovery node of `phrase` part of the account: an ordinary `add`, agreed to by the phrase's own node (it signs its consent here, once, while the person is shown the phrase).
 * `log` is every record the device holds. Returns the record to keep. Throws account.mjs's errors: NOT_ACTIVE for a device that is not in the account, KNOWN_NODE when this phrase is in already.
 */
export function addRecoveryNode(log, deviceKey, phrase) {
  const node = nodeFromPhrase(phrase), st = acct.fold(log);
  return acct.add(log, deviceKey, { node: node.pub, proof: acct.consent(st.acct, deviceKey.pub, node), label: RECOVERY_LABEL });
}

/** an active device ends every active recovery node: one revocation each (the node is a node like any other, and revoking it is the step that ends it). Returns the records; none if there is nothing to end. */
export function endRecoveryNodes(log, deviceKey) {
  const out = [], have = [...log];
  for (const n of recoveryNodes(acct.fold(log))) {
    if (n.status !== 'active') continue;
    const rec = acct.revoke(have, deviceKey, n.pub); out.push(rec); have.push(rec);
  }
  return out;
}

/**
 * a new device, given the phrase and the account's records, comes back into the account and puts out every device that was in it. `newKey` is the new device's own signer ({ pub, priv } or { pub, sign }).
 * Returns { acct, node, device, records, retired }: `records` are to be kept in the account's log, in order (the phrase's node adds the device; the device then revokes each of the others), and
 * `retired` are the devices put out. The recovery node itself is left in, so that a second new device can do the same, and recovery nodes are not counted as devices.
 * Throws RecoveryError: BAD_PHRASE (not the written form), NO_RECOVERY (this account has no recovery node for that phrase: a wrong phrase, another account's, or one never made, and nothing says which),
 * ENDED (the node was revoked), REVOKED_DEVICE (the new key was put out of this account earlier: a revoked key is revoked for good, so the device needs a new one).
 */
export function recoverRecords(log, phrase, newKey) {
  const node = nodeFromPhrase(phrase);
  let st; try { st = acct.fold(log); } catch (e) { if (e instanceof acct.AccountError) throw new RecoveryError('NO_RECOVERY', 'there is no account here for that phrase'); throw e; }
  const there = st.nodes.get(node.pub);
  if (!there || there.label !== RECOVERY_LABEL) throw new RecoveryError('NO_RECOVERY', 'no recovery phrase like that was made for this account');
  if (there.status !== 'active') throw new RecoveryError('ENDED', 'that recovery phrase was ended');
  const me = st.nodes.get(newKey.pub);
  if (me && me.status !== 'active') throw new RecoveryError('REVOKED_DEVICE', 'this device was put out of the account earlier, and a device that was put out cannot come back: it needs a new identity');
  const records = [], have = [...log];
  if (!me) { const rec = acct.add(have, node, { node: newKey.pub, proof: acct.consent(st.acct, node.pub, newKey) }); records.push(rec); have.push(rec); }
  const retired = [], recovery = new Set(recoveryNodes(st).map((n) => n.pub));
  for (const pub of acct.activeNodes(acct.fold(have))) {
    if (pub === newKey.pub || recovery.has(pub)) continue;
    const rec = acct.revoke(have, newKey, pub); records.push(rec); have.push(rec); retired.push(pub);
  }
  return { acct: st.acct, node: node.pub, device: newKey.pub, records, retired };
}
