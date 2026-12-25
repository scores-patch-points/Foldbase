// account-recovery.mjs: a way back into the account when every device is lost. Foldbase's side of hyphae/recovery.mjs: it joins the pure part to spaces and to a place a new device can look.
//
// MAKING ONE (makeRecovery, on the device that made the account's space; opt-in: nothing here runs until a person asks for a phrase):
//   1. a phrase is made (app/keys/ins-figure/recovery.mjs newRecoveryKey: 160 random bits, written FBRK-XXXX-...) and is handed back to be shown once. It is an argument and a return value and nothing else:
//      it is written nowhere by this module.
//   2. the link to the account's space (the way to reach the account's records) is locked under the phrase and put in a box that only the phrase can find (app/keys/ins-pattern/keylogin.mjs: the box and the
//      lock are made from the phrase by two separate one-way steps, as for a recovery key that opens a list of spaces). The place that holds the box sees a locked object and a box it
//      cannot tie to anyone.
//   3. the phrase's node is added to the account (hyphae/recovery.mjs addRecoveryNode: an ordinary `add`, with the node's own agreement), so the account's records name it.
//   The box comes first: if it cannot be written nothing has changed in the account.
//
// USING ONE (recoverAccount, on a new device that has the phrase and nothing else): the phrase finds the box and opens the link; the device joins the account's space, reads the account's
// records, makes the phrase's node again, lets itself in as a device and locks out every device that was there (recoverRecords). It needs a way to reach the box (`carrierFor`) and a way to
// join a space from a link (`join`): the page's own, as for any link.
//
// ENDING IT (endRecovery, any device): the node is revoked. The locked link stays in its box (a device that does not hold the phrase cannot reach the box to take it out), so whoever still has
// the phrase can open the link and read the account's records, and can do nothing in the account.
// The link has no last day, so this stays so until the links to the account's space are ended or its key is changed.
//
// Typed gaps:
//   - Only the device that made the account's space can make a phrase: only it can make a link to that space (engine share). If it is lost before a phrase is made, nothing here can.
//   - The link is kept as it was when the phrase was made. A link stops working when devices are removed FROM THE ACCOUNT'S SPACE itself (engine removeDevices: a new key for the space). Revoking a
//     device in the account does not do that; removing one in the space's own screen does. After that the person ends the phrase and makes a new one, on a device that still works. A new device
//     that finds a link that does not reach anything is told so (NOT_REACHED), not that the phrase is wrong.
//   - After a recovery the new device is not the one that made the account's space, so it cannot mark another device as the person's (engine markMine): a further device comes in by the phrase too.
//   - The new device has no pair over the old devices' nodes in other people's pockets (hyphae/pair.mjs: the elder was lost), so a pocket someone else founded still lists them in `needsHand`.
//   - Which box a new device looks in is the page's (`carrierFor`): today the page's own relay (index.html klBox). A person whose recovery box is on another relay is not found.
//   - Whoever has the phrase AND can reach the box takes the account. The phrase carries 160 random bits, so it cannot be guessed; how well it is kept is the person's.
import * as H from '../../hyphae/index.mjs';
import * as K from './keylogin.mjs';
import { newRecoveryKey, normalizeRecoveryKey } from '../ins-figure/recovery.mjs';
import { stateOf, own, addRecords, signerOf } from './account-store.mjs';
import { COPY } from '../../recovery-ui.mjs';

/** what the locked link is saved as, so a new device can tell it from another space kept under the same phrase */
export const ENTRY_ROLE = 'Account recovery', ENTRY_LABEL = 'My devices';

export class AccountRecoveryError extends Error { constructor(code, message) { super(message || COPY.recovery.errors[code] || code); this.name = 'AccountRecoveryError'; this.code = code; } }
const fail = (code, extra = {}) => Object.assign(new AccountRecoveryError(code), extra);

/** is a recovery phrase set up for this account, as this device reads it? { have, nodes: [{ pub, status }] } */
export function recoveryState(space) {
  const st = stateOf(space), nodes = st ? H.recoveryNodes(st) : [];
  return { have: nodes.some((n) => n.status === 'active'), nodes: nodes.map((n) => ({ pub: n.pub, status: n.status })) };
}

/**
 * make a recovery phrase for the account. `carrierFor(boxAddress)` gives the place's box to write the locked link in (list, get, putNew). `phrase` may be given (a test, or a person who already holds one
 * in the written form); left out, a new one is made. Returns { phrase, node }: the phrase is returned to be shown once, and kept nowhere.
 */
export async function makeRecovery(space, carrierFor, { phrase = null } = {}) {
  const st = stateOf(space); if (!st) throw fail('NO_ACCOUNT');
  if (st.nodes.get(space.devicePub)?.status !== 'active') throw fail('NOT_ACTIVE');
  if (!space.networkSummary().founder) throw fail('NOT_FOUNDER');
  if (H.recoveryNodes(st).some((n) => n.status === 'active')) throw fail('HAS_RECOVERY');
  const key = phrase === null ? newRecoveryKey() : normalizeRecoveryKey(phrase); if (!key) throw fail('BAD_PHRASE');
  if (st.nodes.has(H.nodeFromPhrase(key).pub)) throw fail('PHRASE_USED');   // an ended node is ended for good (account.mjs), so a locked link made for it would open nothing
  const link = await space.ownLink({ routes: [] });                     // the person's own way in, with no last day: a share link ends after a week, and a phrase is for years later. (Not `refreshable`: nothing here can write it again, so the account's space must not change its key by itself.)
  const { seedHex, lock } = await K.accountOf(await K.secretFromKey(key));
  await K.saveSpace(await carrierFor(seedHex), { link, label: ENTRY_LABEL, role: ENTRY_ROLE }, lock);
  const [rec] = addRecords(space, [H.addRecoveryNode(own(space), signerOf(space), key)]);
  for (let i = 0; i < 2; i++) { try { await space.syncOnce(); } catch (e) { /* no way out right now: the next sync carries it, but it is not safe to lose every device before then */ } }   // the node must be somewhere other than this device before every device is lost
  return { phrase: key, node: rec.node };
}

/** end the recovery phrase, from any device of the account. Returns how many it ended. */
export function endRecovery(space) { return addRecords(space, H.endRecoveryNodes(own(space), signerOf(space))).length; }

/**
 * a new device with the phrase takes the account back. `join(link)` opens the account's space on this device and gives it back; `carrierFor(boxAddress)` is as in makeRecovery.
 * Returns { account, device, retired: [the devices locked out], space (the account's space, as this device now holds it), others: [the other spaces kept under the phrase: { link, label, role }] }.
 * Throws AccountRecoveryError with a plain message: BAD_PHRASE, NOT_FOUND (a wrong phrase, another box's, or none made: the same answer for each), ENDED, NOT_REACHED, REVOKED_DEVICE.
 * A wrong phrase opens nothing and `join` is not called. Every error after the space is joined carries `space`, so the page can close it.
 */
export async function recoverAccount({ phrase, carrierFor, join, rounds = 4 }) {
  const key = normalizeRecoveryKey(phrase); if (!key) throw fail('BAD_PHRASE');
  const { seedHex, lock } = await K.accountOf(await K.secretFromKey(key));
  const { entries } = await K.openSpaces(await carrierFor(seedHex), lock);
  const mine = entries.find((e) => e.role === ENTRY_ROLE); if (!mine) throw fail('NOT_FOUND');
  const space = await join(mine.link);
  for (let i = 0; i < rounds && !stateOf(space); i++) await space.syncOnce();
  if (!stateOf(space)) throw fail('NOT_REACHED', { space });
  let out;
  try { out = H.recoverRecords(own(space), key, signerOf(space)); }
  catch (e) { if (e instanceof H.RecoveryError) throw fail(e.code === 'NO_RECOVERY' ? 'NOT_FOUND' : e.code, { space }); throw e; }
  addRecords(space, out.records);
  for (let i = 0; i < 2; i++) await space.syncOnce();                     // so the devices that are still around learn it soon
  return { account: out.acct, device: out.device, retired: out.retired, space, others: entries.filter((e) => e !== mine && e.role !== ENTRY_ROLE).map(({ link, label, role }) => ({ link, label, role })) };
}
