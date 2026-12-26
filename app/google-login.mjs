// google-login.mjs: a Google app password as a login (the owner, 25 Dec 2026: "since pharoses are siloed by device where they back up data it's ok if people share logins so a Google app
// password can be a main login"). What a sign-in finds is the ways in kept in one folder of that mailbox: each is one Foldbase's link, saved by the device that made it.
//
// A way in with no password (from before 26 Dec 2026: none is made now) is locked under OPEN, a word anyone can read here. That is not a lock, and is not meant as one: whoever can open the mailbox, and Google, can open that
// Foldbase. The screen says so. A person who does not want that adds a password, and then only the password opens it.
import { find, saveEntry, unwrapEntry, normalizeRecoveryKey } from './keys/ins-figure/recovery.mjs';
import { FOLDER, folderOf, gmailCarrier, gmailRoute } from './gmail-store.mjs';

export const OPEN = 'foldbase-google/1';
const OPEN_ROUNDS = 1000, MOST = 64 * 1024, NEWEST = 50;   // typed in: a word everyone knows is not made harder by rounds; a link is a few kilobytes
export const APP_PASSWORDS = 'https://myaccount.google.com/apppasswords';

/** the folder of ways in, for one sign-in */
export const googleShelf = (signIn, o = {}) => gmailCarrier({ auth: () => signIn, folder: FOLDER, fresh: 0, ...o });
/** the folder of one Foldbase's own pieces */
export const googlePlace = (id, auth, o = {}) => gmailCarrier({ auth, folder: folderOf(id), ...o });

async function entryOf(bytes, lock) { const e = await unwrapEntry(bytes, lock); return e.v === 1 && e.link ? e : null; }
/** what a mailbox keeps: { open: [entry], locked: [{ name, bytes }] }, the newest of each Foldbase. An entry is { name, link, label, role, place, by, saved }. `sameAs(link)`: what makes two links one Foldbase */
export async function waysIn(car, { sameAs = (l) => l } = {}) {
  const open = [], locked = [], names = (await find(car)).slice(0, NEWEST * 4);
  for (const name of names) {
    let bytes = null; try { bytes = await car.get(name); } catch (e) { if (e.code) throw e; continue; }   // a damaged one is passed over; a line that failed is said
    if (!bytes || bytes.length > MOST || bytes.length < 37) continue;
    if (new DataView(bytes.buffer, bytes.byteOffset).getUint32(4) !== OPEN_ROUNDS) { locked.push({ name, bytes }); continue; }   // stretched for a password, so OPEN is not its word: not worth a second of work to be told so
    let e = null; try { e = await entryOf(bytes, OPEN); } catch (x) { locked.push({ name, bytes }); continue; }
    if (e) open.push({ ...e, name });
  }
  return { open: newest(open, sameAs), locked };
}
function newest(list, sameAs) {
  const by = new Map(); for (const e of [...list].sort((a, b) => String(b.saved).localeCompare(String(a.saved)))) { const k = sameAs(e.link); if (!by.has(k)) by.set(k, e); }
  return [...by.values()].slice(0, NEWEST);
}
/** the locked ones a password opens */
export async function unlockWays(locked, password, { sameAs = (l) => l } = {}) {
  const out = [], word = normalizeRecoveryKey(password) || password;
  for (const { name, bytes } of locked) { try { const e = await entryOf(bytes, word); if (e) out.push({ ...e, name }); } catch (e) { /* another password's */ } }
  return newest(out, sameAs);
}
/** save this Foldbase's way in, read it back and open it, and only then remove the ones it replaces, for good. Gives its name; `left` says why an old one is still there. */
export async function saveWay(car, entry, { lock = '', replaces = [] } = {}) {
  if (!gmailRoute(entry.place)) throw new Error('A way in names the folder it goes with.');
  const word = lock || OPEN, name = await saveEntry(car, entry, word, lock ? {} : { iterations: OPEN_ROUNDS });
  const back = await car.get(name), read = back && await entryOf(back, word);
  if (!read || read.link !== entry.link) throw new Error('The way in did not read back, so the old one was kept.');
  let left = ''; for (const old of replaces) if (old && old !== name) { try { await car.del(old, { forever: true }); } catch (e) { left = e.message; } }
  return { name, left };
}
export { FOLDER, newGmailId, sameAddress } from './gmail-store.mjs';
