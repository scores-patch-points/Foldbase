// site-bundle.mjs: a published website as a signed bundle, and the service worker that keeps it readable when its host does not answer.
//
// What goes to a host is the pages publish-site.mjs built, plus two files:
//   signed-site.json   the pages by SHA-256, the addresses of the other copies, and a number that only grows, signed with a key that belongs to this site
//   sw.js              for visitors: when this host does not answer, it asks the other copies and shows only pages that match the signed list
// The same bytes go to every host, so a copy from any of them is checked against the same signature, by anyone who has the site's public key.
//
// What the signature does and does not say. It says these pages are the ones this site's key signed, so a host that is only a MIRROR cannot change them.
// It says nothing to a visitor about the host they typed the address of: that host serves sw.js too, and whoever controls it controls what runs.
// publish-site.mjs decides what may go out; nothing here reads the log.

export const LIST = 'signed-site.json';
export const WORKER = 'sw.js';

/**
 * Reading a signed list, for the site whose public key is `pub`. The service worker is given this very function as text, so it must use nothing
 * from outside itself. read(text) resolves the list's body, or null for anything that is not one of this site's: another key, an altered byte, a path.
 */
export function reader(subtle, pub) {
  const te = new TextEncoder();
  const bytesOf = (s) => Uint8Array.from(atob(s.split('-').join('+').split('_').join('/')), (c) => c.charCodeAt(0));
  const sha256 = async (bytes) => Array.from(new Uint8Array(await subtle.digest('SHA-256', bytes)), (x) => x.toString(16).padStart(2, '0')).join('');
  const nameOk = (n) => n !== '' && n !== '.' && n !== '..' && !n.includes('/') && !n.includes('\\');
  const placeOk = (m) => {
    try {
      const u = new URL(m), here = u.hostname === '127.0.0.1' || u.hostname === 'localhost';
      return (u.protocol === 'https:' || (u.protocol === 'http:' && here)) && u.pathname.endsWith('/') && !u.search && !u.hash && !u.username && !u.password;
    } catch (e) { return false; }
  };
  let key = null;
  const read = async (text) => {
    try {
      const outer = JSON.parse(text);
      if (typeof outer.body !== 'string' || typeof outer.sig !== 'string') return null;
      if (!key) key = await subtle.importKey('raw', bytesOf(pub), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
      if (!await subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, bytesOf(outer.sig), te.encode('signed-site v1\n' + outer.body))) return null;
      const b = JSON.parse(outer.body);
      if (!b || b.v !== 1 || b.site !== pub || !Number.isSafeInteger(b.seq) || b.seq < 1) return null;
      if (!b.files || typeof b.files !== 'object' || Array.isArray(b.files) || !Object.entries(b.files).every(([n, h]) => nameOk(n) && typeof h === 'string' && h.length === 64)) return null;
      if (!Array.isArray(b.mirrors) || !b.mirrors.every((m) => typeof m === 'string' && placeOk(m))) return null;
      return b;
    } catch (e) { return null; }
  };
  return { read, sha256 };
}

/**
 * The visitor's service worker. It is published as text (workerText), so it too uses nothing from outside itself but what it is handed.
 * It answers page loads inside its own folder and nothing else: on username.github.io every site of that person shares one origin, so it must not
 * touch a neighbour's requests or caches. What it keeps is checked again each time it is used, because a neighbour on the same origin can write there.
 */
export function failover(self, pub, reader) {
  const LIST = 'signed-site.json', WORKER = 'sw.js';
  const WAIT = 6000;   // typed gap: how long a host that says nothing is waited for before the other copies are asked
  const scope = self.registration.scope, base = new URL(scope);
  const R = reader(self.crypto.subtle, pub);
  const PREFIX = 'signed-site:', NAME = PREFIX + pub + ':' + scope;
  const TYPE = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8' };
  const unique = (list) => list.filter((x, i) => list.indexOf(x) === i);
  const at = (name) => scope + encodeURIComponent(name);

  /** the file name a URL asks for inside this folder: '' for the folder itself, null for anything outside it or deeper than it */
  const nameOf = (url) => {
    const u = new URL(url);
    if (u.origin !== base.origin || !u.pathname.startsWith(base.pathname)) return null;
    let rest;
    try { rest = decodeURIComponent(u.pathname.slice(base.pathname.length)); } catch (e) { return null; }
    return rest.includes('/') || rest.includes('\\') ? null : rest;
  };
  const fileFor = (name, list) => {
    const has = (f) => Object.prototype.hasOwnProperty.call(list.files, f);
    if (name === '') return has('index.html') ? 'index.html' : null;
    if (has(name)) return name;
    return has(name + '.html') ? name + '.html' : null;
  };
  const get = async (url) => {
    const stop = new AbortController(), t = setTimeout(() => stop.abort(), WAIT);
    try {
      const r = await fetch(url, { cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', signal: stop.signal });
      return r.ok ? new Uint8Array(await r.arrayBuffer()) : null;
    } catch (e) { return null; } finally { clearTimeout(t); }
  };

  const kept = async () => {
    const r = await (await self.caches.open(NAME)).match(at(LIST));
    return r ? R.read(await r.text()) : null;
  };
  const listAt = async (place) => {
    const bytes = await get(place + LIST);
    if (!bytes) return null;
    const text = new TextDecoder().decode(bytes), list = await R.read(text);
    return list ? { list, text } : null;
  };
  /** remember a list, unless a newer one is already remembered. A site that was taken down keeps its list and loses its pages. */
  const keep = async (found) => {
    const now = await kept();
    if (now && found.list.seq < now.seq) return false;
    const c = await self.caches.open(NAME);
    await c.put(at(LIST), new Response(found.text));
    if (found.list.gone) for (const req of await c.keys()) if (req.url !== at(LIST)) await c.delete(req);
    return true;
  };
  /** the bytes of `file` as the list has them: what is kept, or the first place that has exactly those bytes */
  const bytesFor = async (file, list, places) => {
    const c = await self.caches.open(NAME), hash = list.files[file], hit = await c.match(at(file));
    if (hit) { const b = new Uint8Array(await hit.arrayBuffer()); if (await R.sha256(b) === hash) return b; }
    for (const place of places) {
      const b = await get(place + encodeURIComponent(file));
      if (b && await R.sha256(b) === hash) { await c.put(at(file), new Response(b)); return b; }
    }
    return null;
  };

  let refreshing = null;
  /** while this host works, keep the whole site as it is now, so it is here on the day it does not */
  const refresh = () => refreshing || (refreshing = (async () => {
    const found = await listAt(scope);
    if (!found || !await keep(found) || found.list.gone) return;
    for (const file of Object.keys(found.list.files)) if (file !== WORKER) await bytesFor(file, found.list, [scope]);
  })().catch(() => {}).finally(() => { refreshing = null; }));

  /** the newest list this site's key has signed, of what this device remembers and what each copy says now */
  const newest = async () => {
    const mine = await kept();
    const found = await Promise.all(unique([scope].concat(mine ? mine.mirrors : [])).map(listAt));
    let top = null;
    for (const f of found) if (f && (!mine || f.list.seq >= mine.seq) && (!top || f.list.seq > top.list.seq)) top = f;
    if (!top) return mine;
    await keep(top);
    return top.list;
  };
  const fromCopies = async (name) => {
    const list = await newest();
    if (!list) return null;
    if (list.gone) return new Response('<!doctype html><meta charset="utf-8"><title>Taken down</title><p>This website was taken down.</p>', { status: 410, headers: { 'content-type': TYPE['.html'] } });
    const file = fileFor(name, list);
    if (!file) return null;
    const bytes = await bytesFor(file, list, unique([scope].concat(list.mirrors)));
    if (!bytes) return null;
    return new Response(bytes, { status: 200, headers: { 'content-type': TYPE[file.slice(file.lastIndexOf('.'))] || 'application/octet-stream' } });
  };

  const answer = async (event, name) => {
    const net = fetch(event.request).then((r) => r, () => null);
    const mine = await kept();
    let res;
    if (mine && !mine.gone && fileFor(name, mine)) {
      let t;
      res = await Promise.race([net, new Promise((done) => { t = setTimeout(() => done('slow'), WAIT); })]);
      clearTimeout(t);
      if (res === 'slow') { const copy = await fromCopies(name); if (copy) return copy; res = await net; }
    } else res = await net;
    if (res && (res.ok || res.type === 'opaqueredirect' || (res.status >= 300 && res.status < 400))) { event.waitUntil(refresh()); return res; }
    // no answer, or an error. A page this site's own list no longer has stays missing: fromCopies reads the newest list first.
    return (await fromCopies(name)) || res || Response.error();
  };

  self.addEventListener('install', (e) => { self.skipWaiting(); e.waitUntil(refresh()); });
  self.addEventListener('activate', (e) => e.waitUntil((async () => {
    for (const k of await self.caches.keys()) if (k.startsWith(PREFIX) && k.endsWith(':' + scope) && k !== NAME) await self.caches.delete(k);
    await self.clients.claim();
  })()));
  self.addEventListener('fetch', (e) => {
    const r = e.request;
    if (r.method !== 'GET' || r.mode !== 'navigate') return;
    const name = nameOf(r.url);
    if (name === null || name === LIST || name === WORKER) return;
    e.respondWith(answer(e, name));
  });
}

/** sw.js for the site whose public key is `pub` */
export const workerText = (pub) => `// Keeps this website readable when the computer serving it does not answer, by asking the other copies named in ${LIST}.
// It shows only pages that match that file's signature, and touches nothing outside this folder.
${reader.toString()}
(${failover.toString()})(self, ${JSON.stringify(pub)}, reader);
`;

/* ---- making one ---- */
const te = new TextEncoder();
const b64 = (bytes) => btoa(Array.from(new Uint8Array(bytes), (x) => String.fromCharCode(x)).join(''));
const b64url = (bytes) => b64(bytes).split('+').join('-').split('/').join('_').split('=').join('');

/** a key for one website: `pub` goes out with the site, `jwk` is the secret half and stays on the device */
export async function newSiteKey(subtle = globalThis.crypto.subtle) {
  const pair = await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  return { pub: b64url(await subtle.exportKey('raw', pair.publicKey)), jwk: await subtle.exportKey('jwk', pair.privateKey) };
}

export async function signList(body, key, subtle = globalThis.crypto.subtle) {
  const text = JSON.stringify(body);
  const k = await subtle.importKey('jwk', key.jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  return JSON.stringify({ body: text, sig: b64url(await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, k, te.encode('signed-site v1\n' + text))) });
}

// the one script a page may run: the line that asks the browser to keep sw.js
export const REGISTER = `if('serviceWorker'in navigator)navigator.serviceWorker.register('${WORKER}',{updateViaCache:'none'}).catch(function(){})`;
const POLICY_AT = '<meta http-equiv="Content-Security-Policy" content="';

/** a page from publish-site.mjs, allowed to run that one line and nothing else */
export async function withWorker(html, subtle = globalThis.crypto.subtle) {
  const from = html.indexOf(POLICY_AT), to = from < 0 ? -1 : html.indexOf('"', from + POLICY_AT.length), head = html.indexOf('</head>');
  if (to < 0 || head < to) throw new Error('A page was built without its security policy, so nothing was published.');
  const allow = `; script-src 'sha256-${b64(await subtle.digest('SHA-256', te.encode(REGISTER)))}'; worker-src 'self'`;
  return `${html.slice(0, to)}${allow}${html.slice(to, head)}<script>${REGISTER}</script>${html.slice(head)}`;
}

/**
 * The files every host is given: the pages, sw.js and the signed list. `pages` is [{ path, text }] of HTML pages from publish-site.mjs.
 * Returns { files: [{ path, text }], body } where body is what was signed.
 */
export async function makeBundle(pages, { key, seq, mirrors, at, gone = false }, subtle = globalThis.crypto.subtle) {
  const files = [], hashes = {}, R = reader(subtle, key.pub);
  for (const p of pages) files.push({ path: p.path, text: await withWorker(p.text, subtle) });
  files.push({ path: WORKER, text: workerText(key.pub) });
  for (const f of files) hashes[f.path] = await R.sha256(te.encode(f.text));
  const body = { v: 1, site: key.pub, seq, at, ...(gone ? { gone: true } : {}), mirrors, files: hashes };
  files.push({ path: LIST, text: await signList(body, key, subtle) });
  if (!await R.read(files.at(-1).text)) throw new Error('The signed list does not read back, so nothing was published.');
  return { files, body };
}

/**
 * Check the copy of a site at `place` (an address ending in /) against its public key: the signature, and every file against the list.
 * Resolves { ok, seq, gone, problem, altered: [file], missing: [file] }.
 */
export async function checkCopy(place, pub, { fetch: get = (...a) => globalThis.fetch(...a), subtle = globalThis.crypto.subtle } = {}) {
  const R = reader(subtle, pub), out = { ok: false, seq: 0, gone: false, problem: '', altered: [], missing: [] };
  const bytes = async (name) => {
    try { const r = await get(place + encodeURIComponent(name), { cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' }); return r.ok ? new Uint8Array(await r.arrayBuffer()) : null; } catch { return null; }
  };
  const raw = await bytes(LIST);
  if (!raw) return { ...out, problem: 'no answer' };
  const body = await R.read(new TextDecoder().decode(raw));
  if (!body) return { ...out, problem: 'not signed by this site' };
  out.seq = body.seq; out.gone = !!body.gone;
  for (const [name, hash] of Object.entries(body.files)) {
    const b = await bytes(name);
    if (!b) out.missing.push(name);
    else if (await R.sha256(b) !== hash) out.altered.push(name);
  }
  out.ok = !out.altered.length && !out.missing.length;
  if (!out.ok) out.problem = out.altered.length ? 'altered' : 'incomplete';
  return out;
}
