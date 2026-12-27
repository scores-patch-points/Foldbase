// google-key.mjs: how the person's own Google app key (the client ID and secret of their one "Web application" client) reaches their OTHER devices. The key only: a sign-in
// token is never handed over, each device signs in itself. Two ways, and no third:
//
//   A CODE, shown by a device that has the key and typed or scanned into the other one, ON THE SCREEN THE PERSON OPENED FOR IT. The key waits on the relay sealed under a
//     key that only the code holds, is handed out once, within ten minutes (keys/ins-figure/link.mjs, the pairing drop a sign-in code uses). The code is not an address:
//     nothing opens by itself from an email, a web page or a shared space, and an ordinary invitation carries no key.
//   THE PERSON'S OWN MAILBOX, where they signed in with an app password: one locked object in the "Foldbase (locked)" folder (gmail-store.mjs). Only a signed-in device can
//     file a message there; one that was sent to them has a Received line and is never believed. The lock is the public word the ways in use (google-login.mjs), so it is
//     no more private than they are: whoever can open the mailbox, and Google, can read the key.
//
// WHY THE CARE: a key put there by somebody else would send the person's sign-in, and so their whole mail, to that person's app. So a key from a code is shown by its
// project number and taken only when the person says so, and a key is never put in the place of a different one without asking. There is no relay lookup by address.
import { offerCode, offerExtra, takeCode } from './keys/ins-figure/link.mjs';
import { unwrapLink, wrapLink } from './keys/ins-figure/recovery.mjs';
import { isClientId } from './gmail-read.mjs';
import { OPEN } from './google-login.mjs';
import { inVault, boxKept } from './vault-page.mjs';

export const PREFIX = 'FBK1.';
export const KEY_RELAY = 'https://foldbase.prometheoid.workers.dev';   // where a code's sealed drop waits: the hosted relay, so that the apps, which have no address of their own, meet there too
const KIND = 'foldbase-google-app', ROUNDS = 1000, MINUTES = 10, SKEW = 5 * 60000, MOST = 4096;
const FILE = /^googlekey-[0-9a-f]{16}\.fbk$/;   // regex-ok: our own object name; recovery.mjs find() does not list it, so it is never taken for a way in
const te = new TextEncoder();

/** how an app is named to a person: the number of its Google project, which starts its client ID */
export const appName = (clientId) => `Google app ${String(clientId).split('-')[0]}`;
export const validKey = (k) => !!k && isClientId(String(k.clientId || '')) && /^[!-~]{1,200}$/.test(String(k.clientSecret || ''));   // regex-ok: a secret is printable, with no spaces
const only = (k) => ({ clientId: k.clientId, clientSecret: k.clientSecret });
const same = (a, b) => !!a && !!b && a.clientId === b.clientId && a.clientSecret === b.clientSecret;

// ---- the mailbox ----
async function entries(car) {
  const out = [];
  for (const name of (await car.list()).filter((n) => FILE.test(n))) {
    let bytes = null; try { bytes = await car.get(name); } catch (e) { if (e.code) throw e; continue; }
    if (!bytes || bytes.length < 37 || bytes.length > MOST || new DataView(bytes.buffer, bytes.byteOffset).getUint32(4) !== ROUNDS) continue;
    try { const e = JSON.parse(await unwrapLink(bytes, OPEN)); if (e && e.v === 1 && e.kind === KIND && (validKey(e) || typeof e.removed === 'string')) out.push({ ...e, name }); } catch { /* not ours */ }
  }
  return out.sort((a, b) => String(b.saved).localeCompare(String(a.saved)));
}
/** the newest word the mailbox has on the key: { clientId, clientSecret }, { removed: clientId }, or null */
export async function mailKey(car) { return (await entries(car))[0] || null; }
async function file(car, body, now) {
  const name = `googlekey-${[...crypto.getRandomValues(new Uint8Array(8))].map((x) => x.toString(16).padStart(2, '0')).join('')}.fbk`;
  await car.putNew(name, await wrapLink(JSON.stringify({ v: 1, kind: KIND, ...body, saved: new Date(now).toISOString() }), OPEN, { iterations: ROUNDS }));
  const back = await car.get(name); if (!back) throw new Error('It did not read back.');
  for (const old of (await car.list()).filter((n) => FILE.test(n) && n !== name)) { try { await car.del(old, { forever: true }); } catch { /* the newest is the one read */ } }
}

/** one device's side. held() -> its key or null; keep(key) and drop() are its sealed store */
export function keyHandoff({ held, keep, drop, relay = KEY_RELAY, headers = async () => ({}), now = () => Date.now() }) {
  let waiting = null;   // a key that came and has not been said yes to
  const holding = async () => { const k = await held(); return validKey(k) ? k : null; };
  const ask = async (k) => { const have = await holding(); waiting = only(k); return { app: appName(k.clientId), ...(have && have.clientId !== k.clientId ? { was: appName(have.clientId) } : {}), ...(have && have.clientId === k.clientId && !same(have, k) ? { newSecret: true } : {}) }; };
  return {
    async have() { const k = await holding(); return k ? { app: appName(k.clientId) } : {}; },
    /** a code for one other device */
    async give() {
      const k = await holding(); if (!k) throw new Error('This device has no Google app key to give.');
      const code = await offerCode(JSON.stringify({ v: 1, kind: KIND, ...only(k), exp: now() + MINUTES * 60000 }), relay, await headers(relay));
      return { code: PREFIX + code, app: appName(k.clientId) };
    },
    /** the key rides with a device-link code this device is about to show (`code`, on `at`): sealed beside it, once, ten minutes. Nothing where there is no key */
    async ride(code, at = relay) {
      const k = await holding(); if (!k) return {};
      await offerExtra(code, JSON.stringify({ v: 1, kind: KIND, ...only(k), exp: now() + MINUTES * 60000 }), at, await headers(at));
      return { app: appName(k.clientId) };
    },
    /** what rode with a device link this person opened: shown, not yet kept */
    async offered(text) {
      waiting = null; let k = null; try { k = JSON.parse(text); } catch { /* below */ }
      if (!k || k.v !== 1 || k.kind !== KIND || !validKey(k) || !(Number(k.exp) + SKEW > now())) return {};
      return same(await holding(), k) ? {} : ask(k);
    },
    /** a code the person typed or scanned: collected and shown, not yet kept */
    async take(text) {
      waiting = null;
      const t = String(text || '').replace(/\s+/g, '');   // regex-ok: a pasted code may be wrapped
      if (!/^FBK1\.[A-Za-z0-9_-]{22}$/.test(t)) throw new Error('That is not a key code. It starts with FBK1.');   // regex-ok: our own code
      const sent = await takeCode(t.slice(PREFIX.length), relay);
      let k = null; try { k = JSON.parse(sent); } catch { /* below */ }
      if (!k || k.v !== 1 || k.kind !== KIND || !validKey(k)) throw new Error('That code does not carry a Google app key.');
      if (!(Number(k.exp) + SKEW > now())) throw new Error('This code is too old. Make a new one on your other device.');
      return ask(k);
    },
    /** yes: what waits takes the place of what is held */
    async accept() { if (!waiting) throw new Error('Nothing is waiting.'); const k = waiting; waiting = null; await keep(k, true); return { app: appName(k.clientId) }; },   // true: it came from elsewhere
    refuse() { waiting = null; return {}; },
    /** what the person's own mailbox has: never kept without a yes */
    async fromMail(car) {
      const e = await mailKey(car); if (!e || !validKey(e)) return { found: false };
      const have = await holding();
      if (same(have, e)) return { found: true, same: true, app: appName(e.clientId) };
      return { found: true, ...await ask(e) };
    },
    /** file this device's key in the mailbox. Not `fresh` (the person did not just set it up): never over a different one, never one that was removed, and never one
     *  that came here by a link or a code (`came`): one yes to a stranger's key must not reach their other devices */
    async toMail(car, { fresh = false } = {}) {
      const k = await holding(); if (!k || (k.came && !fresh)) return { filed: false };
      const e = await mailKey(car);
      if (same(e, k)) return { filed: false };
      if (e && !fresh && (validKey(e) || e.removed === k.clientId)) return { filed: false };
      await file(car, only(k), now());
      return { filed: true };
    },
    /** forget it here, and take it out of the mailbox where this device can reach one: a note that it was removed stays, so no other device files it again by itself */
    async remove(car = null) {
      waiting = null; const k = await holding();
      let left = '';
      if (car) { try { const e = await mailKey(car); const id = (k && k.clientId) || (e && e.clientId); if (id) await file(car, { removed: id }, now()); } catch (x) { left = String((x && x.message) || x); } }
      await drop();
      return left ? { left } : {};
    },
  };
}

/** what a page asks, by name. `shelf(signIn)` opens the folder of one app password's mailbox (google-login.mjs googleShelf) */
export async function runKey(h, asked, shelf) {
  const { do: act = '', code = '', text = '', relay, address = '', pass = '', oauth = false, fresh = false } = asked || {};
  const box = async (work) => {
    if (!address || !(pass || oauth)) return work(null);
    const car = shelf(oauth ? { address: String(address), oauth: true } : { address: String(address), pass: String(pass) });
    try { return await work(car); } finally { car.close(); }
  };
  switch (String(act)) {
    case 'have': return h.have();
    case 'give': return h.give();
    case 'take': return h.take(code);
    case 'ride': return h.ride(code, relay);
    case 'offered': return h.offered(text);
    case 'accept': return h.accept();
    case 'refuse': return h.refuse();
    case 'mail': return box((car) => (car ? h.fromMail(car) : { found: false }));
    case 'publish': return box((car) => (car ? h.toMail(car, { fresh: !!fresh }) : { filed: false }));
    case 'remove': return box((car) => h.remove(car));
    default: throw new Error('not something Foldbase does with a key');
  }
}

// ---- a browser's and the Android app's own sealed store ----
/** the key at rest in this browser: sealed under an AES key the browser will use and not give out, both in IndexedDB. A copy of the browser's files still opens it. */
export function deviceBox({ idb = globalThis.indexedDB, name = 'foldbase-google-app', valid = validKey, pick = only } = {}) {
  if (inVault()) return boxKept(inVault().ask, name, { valid, pick });
  const run = (mode, work) => new Promise((resolve, reject) => {
    const open = idb.open(name, 1);
    open.onupgradeneeded = () => open.result.createObjectStore('box');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result, tx = db.transaction('box', mode), req = work(tx.objectStore('box'));
      tx.oncomplete = () => { db.close(); resolve(req && req.result); }; tx.onabort = tx.onerror = () => { db.close(); reject(tx.error); };
    };
  });
  return {
    async load() {
      try {
        const kept = await run('readonly', (s) => s.get('key')), seal = await run('readonly', (s) => s.get('seal'));
        if (!kept || !seal) return null;
        const k = JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: kept.iv }, seal, kept.ct)));
        return valid(k) ? pick(k) : null;
      } catch { return null; }
    },
    async save(k) {
      let seal = await run('readonly', (s) => s.get('seal'));
      if (!seal) { seal = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']); await run('readwrite', (s) => s.put(seal, 'seal')); }
      const iv = crypto.getRandomValues(new Uint8Array(12)), ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, seal, te.encode(JSON.stringify(pick(k))));
      await run('readwrite', (s) => s.put({ iv, ct }, 'key'));
    },
    async clear() { await run('readwrite', (s) => s.delete('key')); },
  };
}
