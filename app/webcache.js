// webcache.js: every call the page makes to the outside for what it reads (a Wikipedia article, and the lookups that follow) goes through here, and is kept on this device, so asking twice costs nothing, an answer
// is still there with no connection, and the same page read again does not tell the site again. This is the one crossing for those calls: the rules are the ones holodeck's lookup crossing set (holodeck-lookup.js):
//
//   1. NOTHING GOES OUT UNASKED. A call is made only when something calls webGet(); reading a page never reaches out on its own.
//   2. EVERY CALL IS DISCLOSED. Each one is noted (when, which site, what it asked for, and whether it came from here or from the site) and can be read back: webLog().
//   3. WHAT COMES BACK IS A WITNESS. It is kept as it came, with the time it was fetched, and is never taken as the space's own: it is only ever offered as text to read and to quote, with where it came from.
//
// HOW LONG A KEPT ANSWER IS GOOD. A fresh one is used without asking again. An older one is still shown at once and asked for again in the background, so the next read is current; when the site cannot be
// reached the older one is shown and marked as older, never dropped. How long "fresh" is, for each kind of call, is a hand-set number below, declared as such.
//
// Kept in the browser's Cache Storage (this device only, this site's origin only), or in memory where that is not there (then it lasts as long as the page). The store is given to the functions, so the logic is
// tested without a browser.
'use strict';

const WEB_CACHE_NAME = 'foldbase-web-v1';
/** how long an answer is fresh, by kind of call. Typed gap: hand-set (an article changes slowly; a search of names changes less), to be set by the owner. */
const WEB_AGE = { article: 7 * 24 * 3600e3, search: 30 * 24 * 3600e3, summary: 7 * 24 * 3600e3 };
const WEB_TIMEOUT = 15000;   // typed gap: a hand-set time a call may take before it is given up (a slow site must not hold the page); an older kept answer is shown instead when there is one
const WEB_LOG_MAX = 200;   // typed gap: how many calls are remembered in the log
const WEB_LOG = [];

/** the address as the key it is kept under: without a fragment, which a site never sees */
const webKey = (url) => String(url).split('#')[0];
/** the site and the question of an address, for the log: the host, and the path with its query */
function webWhat(url) { try { const u = new URL(url); return { site: u.host, what: u.pathname + u.search }; } catch (e) { return { site: '?', what: String(url).slice(0, 120) }; } }
const webFresh = (at, now, age) => Number.isFinite(at) && Number.isFinite(age) && now - at < age;
function webNote(url, how, status) { const w = webWhat(url); WEB_LOG.push({ at: Date.now(), site: w.site, what: w.what, how, status: status == null ? null : status }); while (WEB_LOG.length > WEB_LOG_MAX) WEB_LOG.shift(); }
const webLog = () => WEB_LOG.map((x) => ({ ...x }));

/** the stores: { get(key) -> { text, at } | null, put(key, { text, at }), keys() -> [key], clear() } */
function webMemoryStore() { const m = new Map(); return { get: async (k) => m.get(k) || null, put: async (k, v) => { m.set(k, v); }, keys: async () => [...m.keys()], clear: async () => { m.clear(); } }; }
function webCacheStore() {
  if (typeof caches === 'undefined' || !caches.open || globalThis.EODB_KEEP) return webMemoryStore();   // kept in the Mac's vault: nothing read is written anywhere else
  const open = () => caches.open(WEB_CACHE_NAME), req = (k) => new Request('https://cache.invalid/' + encodeURIComponent(k));
  return {
    async get(k) { try { const r = await (await open()).match(req(k)); return r ? { text: await r.text(), at: Number(r.headers.get('x-fetched-at')) } : null; } catch (e) { return null; } },
    async put(k, v) { try { await (await open()).put(req(k), new Response(v.text, { headers: { 'x-fetched-at': String(v.at), 'content-type': 'text/plain' } })); } catch (e) { /* a full or refused store: the answer is used and not kept */ } },
    async keys() { try { return (await (await open()).keys()).map((r) => decodeURIComponent(new URL(r.url).pathname.slice(1))); } catch (e) { return []; } },
    async clear() { try { await caches.delete(WEB_CACHE_NAME); } catch (e) { /* nothing to clear */ } },
  };
}
let WEB_STORE = null;
const webStore = () => (WEB_STORE ||= webCacheStore());

/**
 * a call, through the cache. `as` is 'json' or 'text'; `age` is how long a kept answer is fresh. Returns { data, from: 'cache' | 'network' | 'cache-older', at }.
 * `fetcher` and `store` are given in tests. The site is never sent anything but the address: no referrer, no cookies.
 */
async function webGet(url, { as = 'json', age = WEB_AGE.article, timeout = WEB_TIMEOUT, store = webStore(), fetcher = (u, i) => fetch(u, i), now = () => Date.now() } = {}) {
  const key = webKey(url), kept = await store.get(key), parse = (t) => (as === 'json' ? JSON.parse(t) : t);
  if (kept && webFresh(kept.at, now(), age)) { webNote(url, 'cache', null); return { data: parse(kept.text), from: 'cache', at: kept.at }; }
  try {
    // the reason for giving up is given before the call is stopped: a real fetch rejects the moment it is aborted, and the stop would be what got reported
    const ctl = typeof AbortController === 'function' ? new AbortController() : null; let timer;
    const r = await Promise.race([fetcher(url, { referrerPolicy: 'no-referrer', credentials: 'omit', ...(ctl ? { signal: ctl.signal } : {}) }), new Promise((_, no) => { timer = setTimeout(() => { no(Object.assign(new Error('the site did not answer within ' + Math.round(timeout / 1000) + ' seconds'), { timeout: true })); if (ctl) ctl.abort(); }, timeout); })]).finally(() => clearTimeout(timer));
    if (!r.ok) throw Object.assign(new Error('the site answered ' + r.status), { status: r.status });
    const text = await r.text(), data = parse(text), at = now();   // parsed before it is kept: an answer that is not what was asked for is not remembered
    await store.put(key, { text, at }); webNote(url, 'network', r.status);
    return { data, from: 'network', at };
  } catch (e) {
    webNote(url, kept ? 'cache-older' : 'failed', e && e.status);
    if (kept) return { data: parse(kept.text), from: 'cache-older', at: kept.at };
    throw e;
  }
}
/** a text kept by name with no call at all (the text of a page that was read, so a question can be asked of it later) */
async function webKeep(name, text, { store = webStore(), now = () => Date.now() } = {}) { await store.put('kept:' + name, { text: String(text), at: now() }); }
async function webKept(name, { store = webStore() } = {}) { const v = await store.get('kept:' + name); return v ? v.text : null; }
const webCount = async ({ store = webStore() } = {}) => (await store.keys()).length;
