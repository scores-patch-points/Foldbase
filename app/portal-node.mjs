// portal-node.mjs: the person's node. Its whole state is one record, the ACCOUNT, kept on the server locked under a secret only the person can
// make again (a passkey's answer or a recovery key, as keylogin.mjs has them), so that losing a browser loses nothing and asks for no new invite.
//
//   account = { v, sign, box, portals: [{ id, invite, k, data, messages, shared }] }
//   kept in two places turn about: the newer is never touched while the older is written over.
//
// For each provider: a data key K of its own; the person's writing sealed under K and signed (their `data` object); and the GRANT, K wrapped to
// that provider, which is the thing the person can take back.
import { PortalError, hex, random, nameFor, readObject, eraseBox, putObject, replaceObject, newSignKeys, newBoxKeys, signed, checked, lockWith, unlockWith, sealTo, openWith, grantName, viewName, codeFor } from './portal.mjs';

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
  await replaceObject(relay, at.box, at.name, await lockWith(at.key, at.name, account), fetcher);
}
export const newAccount = async () => ({ v: 0, sign: await newSignKeys(), box: await newBoxKeys(), portals: [] });

/* ---- one provider ---- */
const boxes = async (secret, portal) => ({ data: await derive(secret, `data-box/${portal.id}`), grant: await derive(secret, `grant-box/${portal.id}`) });

/** what the person has written, sealed under K, where the provider looks for it */
async function publishData(secret, account, portal, { fetcher } = {}) {
  const sealed = await lockWith(portal.k, portal.data, { messages: portal.messages });
  await replaceObject(portal.invite.relay, (await boxes(secret, portal)).data, portal.data, await signed(account.sign.priv, portal.data, sealed), fetcher);
}
/** K, wrapped to the provider and signed. An invitation answers once: joining is refused if someone already has. */
async function publishGrant(secret, account, portal, { fetcher, joining = false } = {}) {
  const { invite } = portal, box = (await boxes(secret, portal)).grant;
  const found = await grantName(invite), standing = await grantName(invite, account.sign.pub);
  await eraseBox(invite.relay, box, fetcher);
  const taken = !!(await readObject(invite.relay, found, fetcher));
  if (taken && joining) throw new PortalError('used', 'This invitation was already used. Ask for a new one.');
  const sealed = await sealTo(invite.box.pub, invite.id, { k: portal.k, data: portal.data, sign: account.sign.pub, box: account.box.pub });
  for (const name of taken ? [standing] : [found, standing]) await putObject(invite.relay, box, name, await signed(account.sign.priv, name, sealed), fetcher);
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
export const codeOf = (account, portal) => codeFor(portal.invite.secret, account.sign.pub);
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
  const { invite } = portal, name = await viewName(invite, { sign: account.sign.pub }), object = await readObject(invite.relay, name, fetcher);
  if (!object) return null;
  const sealed = await checked(invite.sign.pub, name, object);
  if (!sealed) throw new PortalError('forged', 'What is there was not put there by them, so it is not shown.');
  return openWith(account.box.priv, invite.id, sealed);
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