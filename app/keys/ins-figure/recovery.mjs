// recovery.mjs: how a space is opened again on a new device from a route that only holds ciphertext (a mailbox, a drive folder, any carrier).
//
// The route holds sealed segments, which nobody can read without the space key. The space key is in a share link. So the device that has the space writes
// ONE more object to the route: its full-access share link, locked under a passphrase the person chooses. On a new device, signing in to the route shows
// that the object exists; the passphrase opens it; the link opens the space. Signing in proves access to the ciphertext. Only the
// passphrase unlocks it, so the account's owner and anyone who can sign in as them see nothing readable.
//
// The strength of all of it is the passphrase's: anyone who gets the object can try passphrases offline, as fast as their hardware allows. The key is made from it with
// PBKDF2-SHA512 at 600,000 rounds (WebCrypto has no memory-hard function); a long passphrase is what protects it. Typed gap: that count is a stated default, not measured.
const te = new TextEncoder(), td = new TextDecoder();
const MAGIC = te.encode('FBR1'), AAD = te.encode('foldbase-recovery/1'), ITER = 600_000, PREFIX = 'recovery-';

async function keyFrom(passphrase, salt, iterations) {
  const base = await crypto.subtle.importKey('raw', te.encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-512', salt, iterations }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
const u32 = (n) => new Uint8Array([n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]);
const readU32 = (b, o) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;

/** what a device keeps to lock the same copy again after a change of key, instead of the passphrase itself: the key made from it, for one salt. Given to wrapLink in the passphrase's place */
export async function lockOf(passphrase, { iterations = ITER } = {}) {
  const salt = crypto.getRandomValues(new Uint8Array(16)), base = await crypto.subtle.importKey('raw', te.encode(passphrase), 'PBKDF2', false, ['deriveBits']);
  return { iterations, salt: [...salt], key: [...new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-512', salt, iterations }, base, 256))] };
}
/** a share link, locked under a passphrase: magic, rounds, salt, iv, then AES-GCM */
export async function wrapLink(link, passphrase, opts = {}) {
  if (!String(passphrase || '').length) throw new Error('A recovery key needs a passphrase.');
  const made = passphrase && passphrase.key ? passphrase : null, iterations = made ? made.iterations : opts.iterations || ITER;
  const salt = made ? new Uint8Array(made.salt) : crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  const key = made ? await crypto.subtle.importKey('raw', new Uint8Array(made.key), 'AES-GCM', false, ['encrypt']) : await keyFrom(passphrase, salt, iterations);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: AAD }, key, te.encode(String(link))));
  const out = new Uint8Array(4 + 4 + 16 + 12 + ct.length); out.set(MAGIC); out.set(u32(iterations), 4); out.set(salt, 8); out.set(iv, 24); out.set(ct, 36);
  return out;
}
/** the link, or an error that says only "wrong passphrase, or damaged": it does not say which */
export async function unwrapLink(bytes, passphrase) {
  const bad = new Error('That passphrase did not open the recovery key (or the key is damaged).');
  if (!(bytes instanceof Uint8Array) || bytes.length < 37 || !MAGIC.every((x, i) => bytes[i] === x)) throw bad;
  const iterations = readU32(bytes, 4); if (iterations < 1000 || iterations > 10_000_000) throw bad;
  try { return td.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.subarray(24, 36), additionalData: AAD }, await keyFrom(String(passphrase), bytes.subarray(8, 24), iterations), bytes.subarray(36))); } catch (e) { throw bad; }
}

/** an entry of the keyring: a space's link with what the person needs to recognise it, locked under the passphrase. The label and role are inside the lock: the mailbox cannot read them. */
export const wrapEntry = (entry, passphrase, opts) => wrapLink(JSON.stringify({ v: 1, link: entry.link, label: entry.label || '', role: entry.role || '', ...(entry.approve ? { approve: entry.approve } : {}), ...(entry.place ? { place: entry.place } : {}), ...(entry.by ? { by: entry.by } : {}), saved: new Date().toISOString() }), passphrase, opts);
export async function unwrapEntry(bytes, passphrase) {
  const text = await unwrapLink(bytes, passphrase);
  try { const j = JSON.parse(text); if (j && typeof j.link === 'string') return j; } catch (e) { /* an older key held the bare link */ }
  return { v: 0, link: text, label: '', role: '', saved: '' };
}
const nameOf = () => `${PREFIX}${[...crypto.getRandomValues(new Uint8Array(8))].map((x) => x.toString(16).padStart(2, '0')).join('')}.fbk`;
/** put a recovery key on a route (a carrier: list / get / putNew) */
export async function save(carrier, link, passphrase, opts) { const name = nameOf(); await carrier.putNew(name, await wrapLink(link, passphrase, opts)); return name; }
/** put a space on the keyring: one more locked object on the route (a carrier) */
export async function saveEntry(carrier, entry, passphrase, opts) { const name = nameOf(); await carrier.putNew(name, await wrapEntry(entry, passphrase, opts)); return name; }
/** put a space's entry on several carriers (availability sharding): the same locked entry on each, so any surviving copy plus the passphrase recovers. Returns [{ carrier, name }]. `copies` caps how many (default: all given); a recovery key wants every copy it can get, a large file wants just enough. */
export async function saveEntryOnAll(carriers, entry, passphrase, { copies = Infinity, ...opts } = {}) {
  const out = [];
  for (const carrier of carriers || []) {
    if (out.length >= copies) break;
    const name = await saveEntry(carrier, entry, passphrase, opts); out.push({ carrier, name });
  }
  return out;
}
/** open every entry the passphrase opens: { entries: [{ name, label, role, link, saved }], locked, failed } where locked counts the ones it did not open (saved under another passphrase, or damaged) and failed, among them, the ones the place did not hand over: those may be the person's own */
export async function openAll(carrier, passphrase) {
  passphrase = normalizeRecoveryKey(passphrase) || passphrase;   // a recovery key typed with spaces or in lower case still opens what it locks
  const names = await find(carrier), entries = []; let locked = 0, failed = 0;
  for (const name of names) {
    let b = null; try { b = await carrier.get(name); } catch (e) { /* counted below */ }
    if (!b) { locked++; failed++; continue; }
    try { entries.push({ name, ...(await unwrapEntry(b, passphrase)) }); } catch (e) { locked++; }
  }
  return { entries: entries.sort((x, y) => String(y.saved).localeCompare(String(x.saved))), locked, failed };
}
/** open every entry the passphrase opens, from every carrier given: { entries, locked }. Entries are deduped by link (the same entry on several carriers is one entry), the newest first. */
export async function openAllOnAll(carriers, passphrase) {
  const seen = new Map(); let locked = 0;
  for (const carrier of carriers || []) {
    const { entries, locked: l } = await openAll(carrier, passphrase);
    locked += l;
    for (const e of entries) if (!seen.has(e.link)) seen.set(e.link, e);
  }
  return { entries: [...seen.values()].sort((x, y) => String(y.saved).localeCompare(String(x.saved))), locked };
}
// ---- one search over every place a sign-in reaches ------------------------------------------------------------------------------------------------------------------------
// A place is { name, carrier }. Looking (findHeld) needs no password: it only says whether anything locked is kept there, so an account that keeps nothing is told nothing and
// asked for nothing. Opening (openHeld) is what the password does: names, roles and links are inside the lock. A place that cannot be read is named and does not hide the others.
export async function findHeld(places) {
  const looked = await Promise.all((places || []).map(async (place) => { try { return { place, names: await find(place.carrier) }; } catch (error) { return { place, error }; } }));
  return { held: looked.flatMap((l) => (l.names || []).map((name) => ({ place: l.place, name }))), failed: looked.filter((l) => l.error).map((l) => ({ name: l.place.name, error: l.error })) };
}
/** what the passphrase opens of what findHeld saw: { entries: [{ link, label, role, saved, places }], locked }. The same space kept in several places, or kept again with a newer
 *  link, is one entry, the newest: `sameAs(link)` says what makes two links the same space (the page's: the space's own key). */
export async function openHeld(held, passphrase, { sameAs = (link) => link } = {}) {
  passphrase = normalizeRecoveryKey(passphrase) || passphrase;
  const opened = []; let locked = 0;
  for (const { place, name } of held || []) { try { const b = await place.carrier.get(name); if (!b) { locked++; continue; } opened.push({ ...(await unwrapEntry(b, passphrase)), place: place.name }); } catch (e) { locked++; } }
  const bySpace = new Map();
  for (const { place, ...e } of opened.sort((x, y) => String(y.saved).localeCompare(String(x.saved)))) {
    const key = sameAs(e.link), had = bySpace.get(key); if (!had) bySpace.set(key, { ...e, places: [place] }); else if (!had.places.includes(place)) had.places.push(place);
  }
  return { entries: [...bySpace.values()], locked };
}
/** keep an entry in every place given: { saved: [names], failed: [{ name, error }] }. Throws only when no place took it. */
export async function saveEntryInEvery(places, entry, passphrase, opts) {
  const saved = [], failed = [];
  for (const p of places || []) { try { await saveEntry(p.carrier, entry, passphrase, opts); saved.push(p.name); } catch (error) { failed.push({ name: p.name, error }); } }
  if (!saved.length) throw failed.length ? failed[0].error : new Error('There is nowhere to keep it.');
  return { saved, failed };
}
// ---- the recovery key: a long random key the person keeps (a file, a printout, a password manager), which opens the same entries as the passphrase does ----------------------
// It is a SECOND lock on the same entry, not a copy of the passphrase. The account holds one more locked object per entry, and the key itself is never put there.
const RK_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';   // 32 symbols with no I, O, 0 or 1, so a key read off paper is not misread
const RK_ROUNDS = 1000;   // the fewest rounds a reader accepts: a 160-bit random key cannot be guessed, so more rounds add nothing, and it opens at once
/** a new recovery key: 160 random bits, written FBRK-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX */
export function newRecoveryKey() {
  const bytes = crypto.getRandomValues(new Uint8Array(32)); let t = '';
  for (let i = 0; i < 32; i++) t += RK_ALPHABET[bytes[i] & 31];   // 32 symbols, so a byte's low five bits are even
  return 'FBRK-' + [0, 1, 2, 3, 4, 5, 6, 7].map((g) => t.slice(g * 4, g * 4 + 4)).join('-');
}
/** the key in its one written form, or null if the text is not a recovery key. Spaces, dashes and case do not matter. */
export function normalizeRecoveryKey(text) {
  const clean = [...String(text || '').toUpperCase()].filter((c) => c !== '-' && c !== ' ' && c !== '\n' && c !== '\r' && c !== '\t').join('');
  if (clean.length !== 36 || !clean.startsWith('FBRK') || ![...clean.slice(4)].every((c) => RK_ALPHABET.includes(c))) return null;
  const t = clean.slice(4); return 'FBRK-' + [0, 1, 2, 3, 4, 5, 6, 7].map((g) => t.slice(g * 4, g * 4 + 4)).join('-');
}
/** lock a space's entry under a recovery key, on a route (a carrier) */
export async function saveEntryUnderKey(carrier, entry, key) {
  const k = normalizeRecoveryKey(key); if (!k) throw new Error('That is not a recovery key.');
  return saveEntry(carrier, entry, k, { iterations: RK_ROUNDS });
}
/** the file a person downloads and keeps: the key, in words, with what it is for */
export function recoveryKeyFile(key, { label = '', when = new Date(), device = false, at = '' } = {}) {   // `at`: the web address to open it at
  // `device`: the key of one device's own encrypted copy (a space sealed with a passkey and no password), which is typed where the password is asked, not used to sign in
  const what = device
    ? ['What it is for: this space is encrypted on your device with your passkey. If you lose the passkey, type this key where the space asks for it.', '',
      'Keep this file somewhere private: a password manager, or printed and put away.',
      'Anyone who has this key and this device\'s files can open the space. Foldbase cannot recover it for you, and it is not kept anywhere but here.']
    : ['What it is for: if you forget your passphrase or lose your passkey, this key opens your space.',
      `On a new device open ${at || 'Foldbase'}, choose "Use a recovery key" and enter this key. If you forgot your password, choose the same where it is asked.`, '',
      'Keep this file somewhere private: a password manager, or printed and put away.',
      'Anyone who has this key can open your space. Foldbase cannot recover it for you, and it is not kept anywhere but here.'];
  return ['Foldbase recovery key', '', `Space: ${label || 'My space'}`, `Made: ${when.toISOString().slice(0, 10)}`, '', `RECOVERY KEY: ${key}`, '', ...what, ''].join('\n');
}
/** the recovery keys a route holds */
export async function find(carrier) { return (await carrier.list()).filter((n) => n.startsWith(PREFIX) && n.endsWith('.fbk')); }
/** open the space's link with the passphrase: tries each recovery key the route holds (a person may have saved more than one) */
export async function restore(carrier, passphrase) {
  const names = await find(carrier); if (!names.length) throw new Error('No recovery key was found there. Save one first, from the device that has the space.');
  let last = null;
  for (const n of names) { try { const b = await carrier.get(n); if (b) return (await unwrapEntry(b, passphrase)).link; } catch (e) { last = e; } }
  throw last || new Error('No recovery key could be read.');
}
