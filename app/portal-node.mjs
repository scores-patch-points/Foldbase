// portal-node.mjs: the person's node. Its whole state is one record, the ACCOUNT, kept on the server locked under a secret only the person can
// make again (a passkey's answer or a recovery key, as keylogin.mjs has them), so that losing a browser loses nothing and asks for no new invite.
//
//   account = { v, sign, box, portals: [{ id, invite, k, data, messages, shared }], gone }      an app's seat has more: see AN APP'S SEAT below
//   kept in two places turn about: the newer is never touched while the older is written over.
//
// For each provider: a data key K of its own; the person's writing sealed under K and signed (their `data` object); and the GRANT, K wrapped to
// that provider, which is the thing the person can take back.
import { passFor, PASS_HEADER } from './keys/def-ground/box.mjs';
import { PortalError, hex, random, nameFor, readObject, eraseBox, putObject, replaceObject, newSignKeys, newBoxKeys, signed, checked, lockWith, unlockWith, sealTo, openWith, grantName, viewName, codeFor, writtenBy, unb64 } from './portal.mjs';

const te = new TextEncoder();
const SLOTS = ['a', 'b'];
async function derive(secret, label) {
  const base = await globalThis.crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits']);
  return hex(new Uint8Array(await globalThis.crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: te.encode('foldbase-node/1'), info: te.encode(label) }, base, 256)));
}
const homeAt = async (secret, slot) => ({ name: await nameFor('home', await derive(secret, `home-name/${slot}`)), box: await derive(secret, `home-box/${slot}`), key: await derive(secret, 'home-key') });

/* ---- the account ---- */
/** the newest of the two copies, or null when this secret has no account on this server */
export async function loadAccount(relay, secret, { fetcher } = {}) {
  let newest = null;
  for (const slot of SLOTS) {
    const at = await homeAt(secret, slot), bytes = await readObject(relay, at.name, fetcher);
    const account = bytes && (await unlockWith(at.key, at.name, bytes));
    if (account && (!newest || account.v > newest.v)) newest = account;
  }
  return newest;
}
export async function saveAccount(relay, secret, account, { fetcher } = {}) {
  account.v += 1;
  const at = await homeAt(secret, SLOTS[account.v % 2]);
  await replaceObject(relay, at.box, at.name, await lockWith(at.key, at.name, bare(account)), fetcher);
}
/** without what only one device knows of an app's seat (settle): another device that took it for its own word would leave a grant standing */
const bare = ({ ending, ...account }) => ({ ...account, portals: account.portals.map(({ out, granted, ...p }) => p) });
export const newAccount = async () => ({ v: 0, sign: await newSignKeys(), box: await newBoxKeys(), portals: [] });

/* ---- one provider ---- */
/** who the person is to this provider: an app's seat has keys of its own, so that two apps cannot tell that one person uses both */
const selfOf = (account, portal) => portal.self || account;
const boxes = async (secret, portal) => ({ data: await derive(secret, `data-box/${portal.id}`), grant: await derive(secret, `grant-box/${portal.id}`) });

/** what the person has written, sealed under K, where the provider looks for it */
async function publishData(secret, account, portal, { fetcher } = {}) {
  const sealed = await lockWith(portal.k, portal.data, { messages: portal.messages, ...(portal.records ? { records: portal.records } : {}) });
  await replaceObject(portal.invite.relay, (await boxes(secret, portal)).data, portal.data, await signed(selfOf(account, portal).sign.priv, portal.data, sealed), fetcher);
}
/** K, wrapped to the provider and signed. An invitation answers once: joining is refused if someone already has. */
async function publishGrant(secret, account, portal, { fetcher, joining = false } = {}) {
  const { invite } = portal, box = (await boxes(secret, portal)).grant, self = selfOf(account, portal);
  const found = await grantName(invite), standing = await grantName(invite, self.sign.pub);
  await eraseBox(invite.relay, box, fetcher);
  const taken = !!(await readObject(invite.relay, found, fetcher));
  if (taken && joining) throw new PortalError('used', 'This invitation was already used. Ask for a new one.');
  const sealed = await sealTo(invite.box.pub, invite.id, { k: portal.k, data: portal.data, sign: self.sign.pub, box: self.box.pub });
  for (const name of taken ? [standing] : [found, standing]) await putObject(invite.relay, box, name, await signed(self.sign.priv, name, sealed), fetcher);
}

export const portalOf = (account, id) => account.portals.find((p) => p.id === id);
/** take up an invitation: a key of its own for this provider, an empty data object, and the grant */
export async function accept(relay, secret, account, invite, opts = {}) {
  const had = portalOf(account, invite.id);
  if (had) return had;
  const portal = { id: invite.id, invite, k: random(32), data: await nameFor('data', random(32)), messages: [], shared: true };
  await publishData(secret, account, portal, opts);
  await publishGrant(secret, account, portal, { ...opts, joining: true });
  account.portals.push(portal);
  await saveAccount(relay, secret, account, opts);
  return portal;
}
export const codeOf = (account, portal) => codeFor(portal.invite.secret, selfOf(account, portal).sign.pub);
export async function say(relay, secret, account, portal, text, opts = {}) {
  const words = String(text || '').trim().slice(0, 4000);
  if (!words) return false;
  portal.messages.push({ text: words, at: new Date().toISOString() });
  await saveAccount(relay, secret, account, opts);
  await publishData(secret, account, portal, opts);
  return true;
}
/** take the key back: the grant goes first, then the data is sealed again under a key the provider has never had */
export async function takeBack(relay, secret, account, portal, { fetcher } = {}) {
  await eraseBox(portal.invite.relay, (await boxes(secret, portal)).grant, fetcher);
  portal.k = random(32);
  portal.shared = false;
  await saveAccount(relay, secret, account, { fetcher });
  await publishData(secret, account, portal, { fetcher });
}
export async function giveBack(relay, secret, account, portal, opts = {}) {
  await publishGrant(secret, account, portal, opts);
  portal.shared = true;
  await saveAccount(relay, secret, account, opts);
}
/** what the provider shows this person: { from, records, messages }, or null when there is nothing */
export async function readView(account, portal, { fetcher } = {}) {
  const { invite } = portal, name = await viewName(invite, { sign: selfOf(account, portal).sign.pub }), object = await readObject(invite.relay, name, fetcher);
  if (!object) return null;
  const sealed = await checked(invite.sign.pub, name, object);
  if (!sealed) throw new PortalError('forged', 'What is there was not put there by them, so it is not shown.');
  return openWith(selfOf(account, portal).box.priv, invite.id, sealed);
}
/** delete this provider's copy of the person: their data object and the grant leave the server */
export async function leave(relay, secret, account, portal, { fetcher } = {}) {
  const box = await boxes(secret, portal);
  await eraseBox(portal.invite.relay, box.grant, fetcher);
  await eraseBox(portal.invite.relay, box.data, fetcher);
  account.portals = account.portals.filter((p) => p.id !== portal.id);
  await saveAccount(relay, secret, account, { fetcher });
}
/** everything of this person's on the server, gone */
export async function destroy(relay, secret, account, { fetcher } = {}) {
  for (const portal of [...account.portals]) await leave(relay, secret, account, portal, { fetcher });
  for (const slot of SLOTS) await eraseBox(relay, (await homeAt(secret, slot)).box, fetcher);
}

/* ---- AN APP'S SEAT (maker.mjs) ----
   A person who uses an app somebody made in Foldbase, and was invited by nobody: they make the seat themselves. What they enter is theirs first. It is kept in their account; the app's maker gets a grant
   only once the person says so, and the grant goes when they say so.
     seat = a portal with { app, link, door, self, records: { id: { t, v, at, by? } | { gone, at } }, shared, said }
   WHAT THE MAKER WRITES TO THEM IS THEIRS TOO (`takeIn`): it becomes one of their records, with the maker's signature (`by`) beside it. From then on they alone can remove it, and the maker reads it as it reads the rest: while it is let.
   Changing or removing something makes a new key, so that what the maker kept from before does not open with the grant they have now.
   Everything is done on this device first and then settled with the server, so nothing is lost without a connection. */
/** typed gap: hand-set. What one person may keep in one app, as text */
export const SEAT_MOST = 3_000_000;
/** app: { key, name, relay, box, sign, door, link } as maker.mjs openApp gives it */
export async function newSeat(app) {
  const id = random(8);
  return { id, app: app.key, link: app.link, door: app.door, invite: { id, secret: random(16), relay: app.relay, business: app.name, box: { pub: app.box }, sign: { pub: app.sign } },
    self: { sign: await newSignKeys(), box: await newBoxKeys() }, k: random(32), data: await nameFor('data', random(32)), messages: [], records: {}, shared: false, said: 0 };
}
export const seatOf = (account, key) => account.portals.find((p) => p.app === key);
const after = (then) => Math.max(Date.now(), (then || 0) + 1);   // a later word is later even where the clock went back
/** put something in, or change what is there; -> its id */
export function put(seat, t, v, id = random(8)) {
  const had = seat.records[id], next = { ...seat.records, [id]: { t: String(t).slice(0, 80), v, at: after(had?.at) } };
  if (JSON.stringify(next).length > SEAT_MOST) throw new PortalError('full', 'This is too large to keep.');
  seat.records = next; if (had) seat.k = random(32);
  return id;
}
/** what the maker has written since, taken into the person's own records -> how many. What is here already, or was removed, is left as it is; what the maker takes out of its own list is not taken out here */
export async function takeIn(account, seat, { fetcher } = {}) {
  const view = await readView(account, seat, { fetcher }); let n = 0;
  for (const sealed of view && Array.isArray(view.notes) ? view.notes.slice(-500) : []) {
    let m = null; try { m = await openWith(selfOf(account, seat).box.priv, `${seat.id}|note`, unb64(String(sealed))); } catch { /* not a note */ }
    if (!m || !/^[0-9a-f]{16}$/.test(m.id) || seat.records[m.id] || !m.v || typeof m.v !== 'object' || !(await writtenBy(seat.invite.sign.pub, seat.id, m))) continue;   // regex-ok: an id's format
    const next = { ...seat.records, [m.id]: { t: m.t, v: m.v, at: m.at, by: m.by } }; if (JSON.stringify(next).length > SEAT_MOST) break;
    seat.records = next; n++;
  }
  return n;
}
export function drop(seat, id) {
  const had = seat.records[id]; if (!had || had.gone) return false;
  seat.records = { ...seat.records, [id]: { gone: true, at: after(had.at) } }; seat.k = random(32);
  return true;
}
export function share(seat, on) { if (seat.shared === on) return; seat.shared = on; seat.said = after(seat.said); seat.k = random(32); }
/** the seat is given up: nothing of it is kept here or there */
export function giveUp(account, seat) { account.gone = { ...account.gone, [seat.id]: true }; (account.ending ||= []).push(seat); account.portals = account.portals.filter((p) => p !== seat); }
export const live = (seat) => Object.entries(seat.records).filter(([, r]) => !r.gone).map(([id, r]) => ({ id, t: r.t, v: r.v, at: r.at, ...(r.by ? { by: r.by } : {}) })).sort((a, b) => a.at - b.at);

/** the two copies of one account become one, whichever device wrote what: of each thing the later word stands. Changes `mine`. */
export function joined(mine, there) {
  mine.v = Math.max(mine.v, there.v); mine.gone = { ...there.gone, ...mine.gone };
  for (const p of there.portals) {
    const had = portalOf(mine, p.id);
    if (!had) { mine.portals.push(p); continue; }
    if (!had.app) { Object.assign(had, p); continue; }   // a portal's page writes only what it has read (portal-page.mjs)
    const before = JSON.stringify([had.records, had.shared]), other = JSON.stringify([p.records, p.shared]);
    for (const [id, r] of Object.entries(p.records)) if (!had.records[id] || r.at > had.records[id].at) had.records[id] = r;
    if (p.said > had.said) { had.shared = p.shared; had.said = p.said; }
    const now = JSON.stringify([had.records, had.shared]);
    if (now === other) had.k = p.k; else if (now !== before) had.k = random(32);
  }
  mine.portals = mine.portals.filter((p) => !mine.gone[p.id]);
  return mine;
}
const print = async (v) => hex(new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', te.encode(JSON.stringify(v)))));
const homeText = ({ v, ...account }) => print(bare(account));
/** tell the maker to look: a sealed note at the app's door, which says which seat and nothing else */
async function knock(seat, opts) {
  await putObject(seat.invite.relay, seat.door, `key/${random(32)}`, await sealTo(seat.invite.box.pub, `knock|${seat.app}`, { id: seat.id, secret: seat.invite.secret }), opts.fetcher);
}
const askTouch = async (relay, box, fetcher = (...a) => fetch(...a)) => { try { await fetcher(`${relay}/o`, { headers: { [PASS_HEADER]: await passFor(box, relay) }, cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' }); } catch { /* next time */ } };
/**
 * make the server say what this device says. Safe to do again at any time; throws when the server cannot be reached, and then nothing is lost: what is left is done next time.
 * What is taken back is taken back first. `keep(account)` is told after each step, to keep this device's own copy. `out` and `granted` on a seat: what was last put there, known to this device only.
 * Passing by also tells the server the boxes are in use: one nobody uses is let go in time.
 */
export async function settle(relay, secret, account, { fetcher, keep = () => {} } = {}) {
  const there = await loadAccount(relay, secret, { fetcher });
  if (there) joined(account, there);
  for (const p of account.portals) if (p.app && p.said) await takeIn(account, p, { fetcher }).catch((e) => { if (e.code === 'offline') throw e; });   // before any key is changed: then nothing the maker wrote is lost by it
  keep(account);
  const boxOfSeat = async (p) => [await boxes(secret, p), p.invite.relay];
  for (const p of [...(account.ending || [])]) {
    const [b, at] = await boxOfSeat(p);
    await eraseBox(at, b.grant, fetcher); await eraseBox(at, b.data, fetcher);
    if (p.out || p.shared) await knock(p, { fetcher }).catch(() => {});   // a courtesy: with the grant gone they cannot read, told or not
    account.ending = account.ending.filter((x) => x !== p); keep(account);
  }
  for (const p of account.portals) if (p.app && !p.shared && p.out !== 'none') {
    const [b, at] = await boxOfSeat(p), was = p.out || p.said;
    await eraseBox(at, b.grant, fetcher); await eraseBox(at, b.data, fetcher);
    p.out = 'none'; p.granted = ''; keep(account);
    if (was) await knock(p, { fetcher }).catch(() => {});
  }
  if (!there || (await homeText(there)) !== (await homeText(account))) { await saveAccount(relay, secret, account, { fetcher }); keep(account); }
  else for (const slot of SLOTS) await askTouch(relay, (await homeAt(secret, slot)).box, fetcher);
  for (const p of account.portals) if (p.app && p.shared) {
    const [b, at] = await boxOfSeat(p), want = await print([p.k, p.records]);
    if (there && p.out === want && p.granted === p.k) { await askTouch(at, b.data, fetcher); await askTouch(at, b.grant, fetcher); continue; }
    const now = { ...p };   // as it is at this moment: the person may go on typing meanwhile, and that is the next time's
    await publishData(secret, account, now, { fetcher });
    if (!there || p.granted !== now.k) await publishGrant(secret, account, now, { fetcher });
    await knock(now, { fetcher });
    p.out = want; p.granted = now.k; keep(account);
  }
  return account;
}
