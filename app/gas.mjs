// gas.mjs: talk to the person's own Foldbase storage script (gas/foldbase.gs) in their Google account. Same code in a browser, their Worker and Node.
// A POST of plain text is a "simple request", so a browser sends it to Google without asking permission first.
const b64 = (b) => { let s = ''; for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode(...b.subarray(i, i + 32768)); return btoa(s); };
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** the link Google shows after Deploy, or a sentence saying what was pasted instead */
export function scriptAddress(text, { local = false } = {}) {
  let u; try { u = new URL(String(text || '').trim()); } catch { throw new Error('That is not a web address. Copy the "Web app" link Google shows after Deploy.'); }
  if (local && ['localhost', '127.0.0.1'].includes(u.hostname)) return u.href;
  const parts = u.pathname.split('/');
  if (u.protocol !== 'https:' || u.hostname !== 'script.google.com' || !parts.includes('macros')) throw new Error('That is not a script link. It starts with https://script.google.com/macros/');
  if (parts.at(-1) === 'dev') throw new Error('That is the test link. Use the one from Deploy, which ends in /exec.');
  if (parts.at(-1) !== 'exec') throw new Error('Copy the whole link: it ends in /exec.');
  return u.origin + u.pathname;
}
export const newKey = () => [...crypto.getRandomValues(new Uint8Array(32))].map((x) => x.toString(16).padStart(2, '0')).join('');

export function scriptStore({ url, key }, { fetcher = (...a) => fetch(...a) } = {}) {
  async function call(q) {
    let r; try { r = await fetcher(url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ key, ...q }), redirect: 'follow' }); } catch { throw new Error('Google did not answer. When you deployed, was "Who has access" set to "Anyone"?'); }
    const j = await r.json().catch(() => null);
    if (!j) throw new Error('Google showed a sign-in page instead of answering. Deploy again with "Who has access" set to "Anyone".');
    if (!j.ok) throw new Error(j.error === 'refused' ? 'That script is already connected to another Foldbase. Make a new one.' : `Google Drive: ${j.error}`);
    return j;
  }
  return {
    pair: async () => { await call({ op: 'pair' }); },
    put: async (name, bytes) => { await call({ op: 'put', name, data: b64(bytes) }); },
    get: async (name) => { const j = await call({ op: 'get', name }); return j.data === null ? null : unb64(j.data); },
    del: async (name) => { await call({ op: 'del', name }); },
    list: async () => (await call({ op: 'list' })).names,
  };
}

// Google counts how often a script runs, so a route asks what is new at most once a minute. Typed gap: the right pause has not been measured.
const REST_MS = 60_000;
const fileName = (name) => `route-${encodeURIComponent(name)}`;   // not 'sync-': the person's cloud uses that for what it keeps here

/** the script's folder as a route for a space: list / get / create-only put */
export function scriptCarrier(session, { fresh = REST_MS, ...opts } = {}) {
  const store = scriptStore(session, opts);
  let names = null, at = 0;
  const get = (name) => store.get(fileName(name));
  return {
    async list() {
      if (!names || Date.now() - at >= fresh) { names = new Set((await store.list()).filter((n) => n.startsWith('route-'))); at = Date.now(); }
      return [...names].map((n) => decodeURIComponent(n.slice(6)));
    },
    get,
    del: async (name) => { await store.del(fileName(name)); names?.delete(fileName(name)); },   // to the trash, which Google empties after 30 days
    async putNew(name, bytes) {
      const had = await get(name);
      if (had) { if (had.length === bytes.length && had.every((x, i) => x === bytes[i])) return; throw Object.assign(new Error(`${name} exists with different bytes; carriers never overwrite`), { status: 409 }); }
      await store.put(fileName(name), bytes);
      names?.add(fileName(name));
    },
  };
}

/** the Google Drive connection a space holds (its maker's newest word wins; an empty one means disconnected). This says where a device will send, and the
 *  log is data others write: a linked device's or unverified entry does not count, and the address must be a Google script link, nothing else. */
export function scriptSession(entries) {
  let json = '';
  for (const e of entries) if (e.op === 'gscript=' && e.ok !== false && !String(e.writer || '').startsWith('guest.')) json = String(e.body.json || '');
  try { const s = JSON.parse(json); return s && typeof s.key === 'string' && scriptAddress(s.url) === s.url ? s : null; } catch { return null; }
}

/** a route that finds its connection in the space itself, so neither link nor secret is ever part of the route or of a share link */
export function scriptRoute(entries, opts) {
  let carrier = null, was = '';
  const now = () => {
    const s = scriptSession(entries());
    if (!s) throw new Error('connect Google Drive again: this device has no link for it yet');
    if (s.url + s.key !== was) { carrier = scriptCarrier(s, opts); was = s.url + s.key; }
    return carrier;
  };
  return { list: async () => now().list(), get: async (name) => now().get(name), putNew: async (name, bytes) => now().putNew(name, bytes) };
}
