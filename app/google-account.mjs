// google-account.mjs: one Google account keeps the list of a person's spaces, and every device that signs in with it ends with all of them.
//
// The list is the one recovery.mjs already keeps: one locked entry per space in the app's private folder of the person's Drive, each a full-access link
// locked under ONE passphrase (or recovery key). Signing in finds the entries; only the passphrase opens them, so Google, and anyone who can sign in as
// the person, reads nothing. A merge does both directions at once: what this device has and the list lacks is added to it, and what the list has and
// this device lacks is handed back to be opened here.
//
// One entry is not a space to choose: role `account` is the person's list of DEVICES (account-store.mjs). It carries a random secret, inside the lock,
// that a new device uses to vouch for itself, so the device that started the list adds it without a code being compared. What that means: whoever has
// the Google account AND the passphrase gets the spaces and is counted as one of the person's devices.
import * as Recovery from './recovery.mjs';
import { parseJoin } from './engine.mjs';

/** the web client that signs people in here ("Foldbase web", in the owner's HMail project): public, not a secret. Its allowed addresses are foldbase.org and the two workers.dev ones; config.js (window.EODB_GOOGLE_CLIENT_ID) wins. */
export const CLIENT_ID = '568588995730-tghfi42lqs3kumj7vd5hbtvrimcf5d63.apps.googleusercontent.com';
/** who may use "Continue with Google" for now: SHA-256 of the address as plainAddress writes it, so the address itself is not published with the app */
export const OWNERS = ['1bc89ac9eabf272093a8b3323f53424de67abdf188175ecc247bebb4f023b5a2'];
export const ACCOUNT_ROLE = 'account';

/** which space a share link opens: its root key, the same on every device that holds it */
export const rootOf = (link) => parseJoin(link).root;

const te = new TextEncoder();
const hex = (bytes) => [...new Uint8Array(bytes)].map((x) => x.toString(16).padStart(2, '0')).join('');

/** one written form of an address. Gmail gives the same mailbox to every dotting of a name and to name+anything. */
export function plainAddress(email) {
  const [name = '', domain = ''] = String(email || '').trim().toLowerCase().split('@');
  if (domain === 'gmail.com' || domain === 'googlemail.com') return `${name.split('+')[0].split('.').join('')}@gmail.com`;
  return `${name}@${domain}`;
}

/** is the Google account behind `token` one that may sign in here? Asked of Drive itself, which the sign-in already permits. */
export async function allowed(token, { api = 'https://www.googleapis.com', owners = OWNERS } = {}) {
  const r = await fetch(`${api}/drive/v3/about?fields=user(emailAddress)`, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15_000) });
  if (!r.ok) throw new Error(`Google would not say who signed in (${r.status})`);
  const email = (await r.json()).user?.emailAddress;
  return !!email && owners.includes(hex(await crypto.subtle.digest('SHA-256', te.encode(plainAddress(email)))));
}

const secretOf = (passphrase) => Recovery.normalizeRecoveryKey(passphrase) || passphrase;   // a recovery key typed loosely locks and opens the same way

/**
 * Bring this device and the account to the same set of spaces.
 * `held`: what is on this device, [{ id (the space's root key), link (null if this device may not make one), label, role }].
 * `holdBack`: names of spaces that are on this device but could not be read just now (locked), so they are not opened a second time.
 * Returns { open: entries to open here, saved: labels added to the account, account: the device list's entry or null, locked: entries another passphrase holds }.
 */
export async function merge({ carrier, passphrase, held = [], holdBack = [] }) {
  const secret = secretOf(passphrase);
  const names = await Recovery.find(carrier), { entries, locked } = await Recovery.openAll(carrier, secret);
  if (names.length && !entries.length) throw new Error('That passphrase did not open anything kept in this account.');
  const kept = new Map(); let account = null;
  for (const e of entries) {   // newest first
    if (e.role === ACCOUNT_ROLE) { account = e; continue; }   // the OLDEST wins, so that every device settles on the same list
    let link; try { link = parseJoin(e.link); } catch (err) { continue; }   // an entry that is not a share link opens nothing
    if (!kept.has(link.root)) kept.set(link.root, { ...e, name: link.space || '' });
  }
  const saved = [];
  for (const s of held) {
    const had = kept.get(s.id);
    if (!s.link || had?.link === s.link) continue;   // a device that may make the link keeps the account's copy current: a removed device changes the space's key, and the old link with it
    await Recovery.saveEntry(carrier, { link: s.link, label: s.label, role: s.role }, secret);
    kept.set(s.id, s); if (!had) saved.push(s.label);
  }
  const have = new Set(held.map((s) => s.id));
  const open = [...kept].filter(([id, e]) => !have.has(id) && !holdBack.includes(e.name)).map(([, e]) => e);
  return { open, saved, account, locked };
}

/** put the list of devices in the account. Returns the secret new devices vouch with. */
export async function saveAccount(carrier, passphrase, link) {
  const approve = hex(crypto.getRandomValues(new Uint8Array(32)));
  await Recovery.saveEntry(carrier, { link, label: 'My devices', role: ACCOUNT_ROLE, approve }, secretOf(passphrase));
  return approve;
}
