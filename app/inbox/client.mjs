// inbox/client.mjs: the owner's side of a blind inbox (inbox/server.mjs). An inbox "account" is made on the device and kept in the space:
// { server, id, secret, pub, priv, addresses: { <address>: { label } }, ownerKeys }. The server is given only the public key and a fingerprint of each of its two keys.
// `secret` is read by every member of the space, and collects and closes. Opening an address, its page, an automation and where answers are kept take the owner's key: it is in the space only as
// `ownerKeys`, sealed to the owner's devices (engine.mjs sealForOwners).
// Read what a space holds with inboxAccounts(), never straight from the log: it decides whose word says where to send.
import { newInboxKey, randomHex } from '../forms.mjs';

const sha = async (s) => [...new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, '0')).join('');
const fetched = (...a) => globalThis.fetch(...a);
const HEX64 = /^[0-9a-f]{64}$/;   // regex-ok: key format
const OWNER_KEY = 'foldbase-inbox-owner/1';
const ownerText = (id, key) => JSON.stringify({ v: OWNER_KEY, id, key });
export const NOT_THE_OWNERS = 'This device cannot publish through this server. Connect the server again under My cloud, or open Foldbase on the device that connected it and then try again here.';
async function ok(r) {
  if (r.ok) return r;
  throw Object.assign(new Error(r.status === 401 ? 'The inbox server refused the token.' : r.status === 403 ? NOT_THE_OWNERS : r.status === 413 ? 'Too large for the inbox server.' : `The inbox server answered ${r.status}.`), { status: r.status });
}

/** where the server is: an https origin (or this computer, for trying it out) */
export function serverOrigin(text) {
  let u; try { u = new URL(String(text).trim()); } catch { throw new Error('Enter the server address, like https://inbox.example.org'); }
  if (u.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(u.hostname)) throw new Error('Use an https address.');
  return u.origin;
}

const bare = (server) => { try { return serverOrigin(server) === server; } catch { return false; } };
const ID = /^[0-9a-f]{32}$/;   // regex-ok: id format
const accountIn = (entry) => { try { const a = JSON.parse(entry.body.json); return a && ID.test(a.id) && a.id === entry.body.id && bare(a.server) ? a : null; } catch { return null; } };

/** the inboxes a space holds, as ONE DEVICE may use them. An inbox entry says where devices send (form pages, storage passwords, a form's opening key),
 *  and the log is data others write. A linked device does write these (publishing a form adds an address), so its entry counts for the addresses and for
 *  whether the server is registered, but never for the server or the keys: those come from the maker's verified entry, or from this device's own (`own`).
 *  Returns { use, offered }: `offered` are servers only a linked device named; this one does not send there unless the person here says so. */
export function inboxAccounts(entries, own = () => false) {
  const linked = (e) => String(e.writer || '').startsWith('guest.'), chose = (e) => own(e) || (e.ok !== false && !linked(e));
  const byId = new Map(entries.map((e) => [e.id, e])), gone = new Set(), closed = new Set(), use = new Map(), offered = new Map();
  // newest first, so withdrawing a withdrawal brings the thing back. A linked device's withdrawal does not undo what was chosen above it.
  for (let i = entries.length - 1; i >= 0; i--) { const r = entries[i], t = r.op === 'retract' && !gone.has(r.id) && byId.get(r.body.of); if (t && (chose(r) || !chose(t))) gone.add(t.id); }
  for (const e of entries) if (e.op === 'inbox+' && gone.has(e.id) && (own(e) || !linked(e))) closed.add(e.body.id);
  for (const e of entries) {
    if ((e.op !== 'inbox+' && e.op !== 'inbox=') || gone.has(e.id) || closed.has(e.body.id)) continue;
    const a = accountIn(e), id = e.body.id; if (!a) continue;
    if (chose(e)) { use.set(id, a); offered.delete(id); continue; }
    const had = use.get(id);
    if (had) use.set(id, { ...had, addresses: { ...had.addresses, ...a.addresses }, ...('alwaysOn' in a ? { alwaysOn: a.alwaysOn } : {}) });
    // an address it used before is not news: a linked device that has not heard of a move yet still writes the old one
    if (!had) offered.set(id, a);
    else if (a.server !== had.server && !(had.also || []).includes(a.server)) offered.set(id, { ...use.get(id), server: a.server, also: [...new Set([had.server, ...(had.also || [])])].filter((x) => x !== a.server) });
  }
  // another inbox on a server already chosen here is no new place to send: it is used, after the ones above
  const places = new Set([...use.values()].map((a) => a.server));
  for (const [id, a] of offered) if (!use.has(id) && places.has(a.server)) { use.set(id, a); offered.delete(id); }
  return { use: [...use.values()], offered: [...offered.values()] };
}

/** open a new inbox. `seal` is the space's sealForOwners, which is how the owner's key gets into `ownerKeys`. The key itself is on the returned account for this device to use now, and is not
 *  enumerable: writing the account into the space, or copying it, never carries it. */
export async function newInbox({ server, operatorToken, seal, fetcher = fetched }) {
  const account = { server: serverOrigin(server), id: randomHex(16), secret: randomHex(32), ...(await newInboxKey()), addresses: {} }, ownerKey = randomHex(32);
  await ok(await fetcher(`${account.server}/v1/inboxes`, { method: 'POST', headers: { Authorization: `Bearer ${operatorToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ id: account.id, secretHash: await sha(account.secret), ownerHash: await sha(ownerKey), pub: account.pub }) }));
  if (seal) account.ownerKeys = await seal(ownerText(account.id, ownerKey));
  return Object.defineProperty(account, 'ownerKey', { value: ownerKey });
}

/** the owner's key for inbox `id`, where this device can open it, or null. Only what one of the owner's devices wrote, or this device itself, is read: a key that somebody else sealed here is not one. */
export async function heldOwnerKey(space, id) {
  const who = space.owner(), entries = space.viewAll();
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i];
    if ((e.op !== 'inbox+' && e.op !== 'inbox=') || !e.body || e.body.id !== id || !who.wrote(e)) continue;
    let k = null; try { k = JSON.parse(await space.openForMe(JSON.parse(e.body.json).ownerKeys)); } catch { continue; }
    if (k && k.v === OWNER_KEY && k.id === id && HEX64.test(k.key)) return k.key;
  }
  return null;
}

/** where this device can publish, among `accounts`: an inbox it holds the owner's key for, the one that has `address` first, then one at `server`. -> { account, ownerKey }, or null */
export async function publisherFor(space, { address = null, server = null, accounts = space.inboxAccounts().use } = {}) {
  const held = [];
  for (const account of accounts) {
    if (account.alwaysOn === false) continue;
    const ownerKey = await heldOwnerKey(space, account.id);
    if (ownerKey) held.push({ account, ownerKey });
  }
  return held.find((x) => address && x.account.addresses?.[address]) || held.find((x) => server && x.account.server === server) || held[0] || null;
}

/** give each inbox's owner's key to whichever of the owner's devices does not have it yet: one marked as theirs since it was sealed. Run on a device that holds it. -> how many inboxes it wrote for */
export async function shareOwnerKeys(space) {
  if (!space.owner().here) return 0;
  let wrote = 0;
  for (const account of space.inboxAccounts().use) {
    const key = await heldOwnerKey(space, account.id);
    if (!key) continue;
    const given = new Set(), who = space.owner();
    for (const e of space.viewAll()) {
      if ((e.op !== 'inbox+' && e.op !== 'inbox=') || !e.body || e.body.id !== account.id || !who.wrote(e)) continue;
      let seal = null; try { seal = JSON.parse(e.body.json).ownerKeys; } catch { /* not an account */ }
      if (seal) for (const device of await space.sealReaders(seal)) given.add(device);
    }
    const ownerKeys = await space.sealForOwners(ownerText(account.id, key));
    if ((await space.sealReaders(ownerKeys)).every((device) => given.has(device))) continue;
    await space.appendSealed('inbox=', { id: account.id, json: JSON.stringify({ ...account, ownerKeys }) });
    wrote++;
  }
  return wrote;
}

/** the calls to one inbox. What takes the owner's key is sent with `ownerKey`, and is not sent at all without one. */
export function inboxClient(account, fetcher = fetched, { ownerKey = account.ownerKey } = {}) {
  const bearer = (owners) => {
    if (!owners) return account.secret;
    if (!ownerKey) throw Object.assign(new Error(NOT_THE_OWNERS), { code: 'NOT_THE_OWNERS' });
    return ownerKey;
  };
  const call = async (p, init = {}, owners = false) => ok(await fetcher(`${account.server}/v1/inboxes/${account.id}/${p}`, { cache: 'no-store', ...init, headers: { Authorization: `Bearer ${bearer(owners)}`, ...(init.headers || {}) } }));
  const asked = async (p, init, owners = false) => {
    const r = await fetcher(`${account.server}/v1/inboxes/${account.id}/${p}`, { cache: 'no-store', ...init, headers: { Authorization: `Bearer ${bearer(owners)}`, 'Content-Type': 'application/json' } });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(r.status === 404 && (!d.error || d.error === 'no route') ? 'This inbox server cannot do that.' : d.error || `The inbox server answered ${r.status}.`), { status: r.status });
    return d;
  };
  const client = {
    /** how the cloud is doing: what waits, what is synced through it, how full it is, how its automations went */
    status: () => asked('status'),
    /** the owner's extra storage: { kind, ok, error, checked, holding }, or { kind: null } */
    storage: () => asked('storage'),
    setStorage: (config) => asked('storage', { method: 'PUT', body: JSON.stringify(config) }, true),
    checkStorage: () => asked('storage/check', { method: 'POST' }),
    removeStorage: () => asked('storage', { method: 'DELETE' }, true),
    /** an automation run in the owner's cloud for one address: { on, ok, error, ran, runs, every } */
    automation: (a) => asked(`automation/${a}`),
    setAutomation: (a, body) => asked(`automation/${a}`, { method: 'PUT', body: JSON.stringify(body) }, true),
    removeAutomation: (a) => asked(`automation/${a}`, { method: 'DELETE' }),
    sendUrl: (a) => `${account.server}/in/${a}`,
    pageUrl: (a) => `${account.server}/f/${a}`,
    on: async (a) => { await call(`addresses/${a}`, { method: 'PUT' }, true); },
    off: async (a) => { await call(`addresses/${a}`, { method: 'DELETE' }); },
    page: async (a, html) => { await call(`addresses/${a}/page`, { method: 'PUT', headers: { 'Content-Type': 'text/html' }, body: html }, true); },
    /** a locked page's readers (locked-page.mjs), all of them each time; and nobody */
    lock: async (a, readers) => { await asked(`locks/${a}`, { method: 'PUT', body: JSON.stringify({ readers }) }, true); },
    unlock: async (a) => { await asked(`locks/${a}`, { method: 'DELETE' }); },
    /** `runsEvery` (seconds) is said by your own machine that runs automations, so a Cloudflare inbox leaves them to it */
    items: async (runsEvery) => (await (await call('items', runsEvery ? { headers: { 'X-Foldbase-Runs-Every': String(runsEvery) } } : {})).json()).items,
    get: async (name) => new Uint8Array(await (await call(`items/${name}`)).arrayBuffer()),
    remove: async (name) => { await call(`items/${name}`, { method: 'DELETE' }); },
  };
  return client;
}

/** one address's waiting items, in the shape forms.collect() reads */
export function addressSource(account, address, fetcher = fetched, runsEvery) {
  const c = inboxClient(account, fetcher);
  return {
    status: async () => ({ open: true, inbox: (await c.items(runsEvery)).filter((x) => x.address === address) }),
    get: (_id, name) => c.get(name),
    remove: (_id, name) => c.remove(name),
  };
}
