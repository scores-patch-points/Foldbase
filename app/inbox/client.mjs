// inbox/client.mjs: the owner's side of a blind inbox (inbox/server.mjs). An inbox "account" is made on the device and kept in the space:
// { server, id, secret, pub, priv, addresses: { <address>: { label } } }. The server is given only the public key and a fingerprint of the secret.
import { newInboxKey, randomHex } from '../forms.mjs';

const sha = async (s) => [...new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, '0')).join('');
const fetched = (...a) => globalThis.fetch(...a);
async function ok(r) {
  if (r.ok) return r;
  throw Object.assign(new Error(r.status === 401 ? 'The inbox server refused the token.' : r.status === 413 ? 'Too large for the inbox server.' : `The inbox server answered ${r.status}.`), { status: r.status });
}

/** where the server is: an https origin (or this computer, for trying it out) */
export function serverOrigin(text) {
  let u; try { u = new URL(String(text).trim()); } catch { throw new Error('Enter the server address, like https://inbox.example.org'); }
  if (u.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(u.hostname)) throw new Error('Use an https address.');
  return u.origin;
}

export async function newInbox({ server, operatorToken, fetcher = fetched }) {
  const account = { server: serverOrigin(server), id: randomHex(16), secret: randomHex(32), ...(await newInboxKey()), addresses: {} };
  await ok(await fetcher(`${account.server}/v1/inboxes`, { method: 'POST', headers: { Authorization: `Bearer ${operatorToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ id: account.id, secretHash: await sha(account.secret), pub: account.pub }) }));
  return account;
}

export function inboxClient(account, fetcher = fetched) {
  const call = async (p, init = {}) => ok(await fetcher(`${account.server}/v1/inboxes/${account.id}/${p}`, { cache: 'no-store', ...init, headers: { Authorization: `Bearer ${account.secret}`, ...(init.headers || {}) } }));
  const asked = async (p, init) => {
    const r = await fetcher(`${account.server}/v1/inboxes/${account.id}/${p}`, { cache: 'no-store', ...init, headers: { Authorization: `Bearer ${account.secret}`, 'Content-Type': 'application/json' } });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(r.status === 404 && (!d.error || d.error === 'no route') ? 'This inbox server cannot do that.' : d.error || `The inbox server answered ${r.status}.`), { status: r.status });
    return d;
  };
  const client = {
    /** how the cloud is doing: what waits, what is synced through it, how full it is, how its automations went */
    status: () => asked('status'),
    /** the owner's extra storage: { kind, ok, error, checked, holding }, or { kind: null } */
    storage: () => asked('storage'),
    setStorage: (config) => asked('storage', { method: 'PUT', body: JSON.stringify(config) }),
    checkStorage: () => asked('storage/check', { method: 'POST' }),
    removeStorage: () => asked('storage', { method: 'DELETE' }),
    /** an automation run in the owner's cloud for one address: { on, ok, error, ran, runs, every } */
    automation: (a) => asked(`automation/${a}`),
    setAutomation: (a, body) => asked(`automation/${a}`, { method: 'PUT', body: JSON.stringify(body) }),
    removeAutomation: (a) => asked(`automation/${a}`, { method: 'DELETE' }),
    sendUrl: (a) => `${account.server}/in/${a}`,
    pageUrl: (a) => `${account.server}/f/${a}`,
    on: async (a) => { await call(`addresses/${a}`, { method: 'PUT' }); },
    off: async (a) => { await call(`addresses/${a}`, { method: 'DELETE' }); },
    page: async (a, html) => { await call(`addresses/${a}/page`, { method: 'PUT', headers: { 'Content-Type': 'text/html' }, body: html }); },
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
