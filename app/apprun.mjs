// apprun.mjs: other people's web apps, run inside Foldbase with nothing to set up, in a frame whose only way out is Heimdall.
//
// WHAT CAN RUN. An app whose author publishes its finished files (a gh-pages branch with an index.html). An app that is only source, or that needs a server,
// cannot, and is said not to. The list of files comes with a SHA-256 for each (jsDelivr's, for GitHub), and a file that is not exactly that is never kept or run.
//
// THE FRAME. Two frames, one in the other, both without an address of their own (sandbox): the app reaches nothing of Foldbase, no cookie and no store.
//   its rules (CSP) let it load only what it was handed; the outer frame's rules keep the inner one from being sent to another address with something in it
//   what a page has for reaching out (fetch, XMLHttpRequest, sockets, beacons, saving, links, localStorage) is replaced by a question down one port
//   the page here answers it: each is told to `flow`, and an address nobody allowed is not asked
// NOT CLOSED (typed gap): a page can make an empty frame of its own and take a browser-to-browser call (WebRTC) from it, which no rule of a page can forbid in
// today's browsers. An app that does that on purpose could send a little out unseen. IndexedDB does not work in the frame: an app that needs it says so itself.

import { shapesIn } from './hyphae/ai-shapes.mjs';

const LIST = 'https://data.jsdelivr.com/v1/packages/gh/', FILE = 'https://cdn.jsdelivr.net/gh/', KEPT = 'foldbase-apps';
export const MOST_BYTES = 80e6, MOST_FILES = 3000, MOST_KEPT = 200_000;   // typed gap: set by hand, so that one app cannot fill a device or the log

const ext = (n) => { const i = n.lastIndexOf('.'); return i < 0 ? '' : n.slice(i + 1).toLowerCase(); };
const TYPES = { html: 'text/html', htm: 'text/html', js: 'text/javascript', mjs: 'text/javascript', css: 'text/css', json: 'application/json', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', ico: 'image/x-icon', woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf', mp3: 'audio/mpeg', ogg: 'audio/ogg', wav: 'audio/wav', mp4: 'video/mp4', webm: 'video/webm', wasm: 'application/wasm', txt: 'text/plain', xml: 'application/xml' };
export const typeOf = (n) => TYPES[ext(n)] || 'application/octet-stream';

/** the files an app publishes, or null when it publishes none that can run: { repo, files: [{ name, size, hash }], size } */
export async function published(repo, { get = (...a) => fetch(...a) } = {}) {
  const r = await get(LIST + repo + '@gh-pages', { credentials: 'omit', referrerPolicy: 'no-referrer' }); if (r.status === 404 || r.status === 403) return null; if (!r.ok) throw new Error('No answer (' + r.status + ').');
  const files = [], walk = (L, at) => { for (const x of L || []) if (x.type === 'directory') walk(x.files, at + x.name + '/'); else if (ext(x.name) !== 'map') files.push({ name: at + x.name, size: x.size, hash: x.hash }); };
  walk((await r.json()).files, ''); if (!files.some((f) => f.name === 'index.html')) return null;
  return { repo, files, size: files.reduce((n, f) => n + f.size, 0) };
}
const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
export const right = async (f, bytes) => bytes.byteLength === f.size && b64(await crypto.subtle.digest('SHA-256', bytes)) === f.hash;

const manifestAt = (repo) => '/__app/' + repo, fileAt = (f) => '/__appfile/' + encodeURIComponent(f.hash);
/** the app as it was when it was added: a new version is not taken by itself */
export async function kept(repo, { store = globalThis.caches } = {}) { const r = await (await store.open(KEPT)).match(manifestAt(repo)); return r ? r.json() : null; }
export async function forget(repo, { store = globalThis.caches } = {}) {
  const c = await store.open(KEPT), app = await kept(repo, { store }); if (!app) return; await c.delete(manifestAt(repo));
  const others = new Set(); for (const k of await c.keys()) if (new URL(k.url, 'https://x.invalid').pathname.startsWith('/__app/')) for (const f of (await (await c.match(k)).json()).files) others.add(f.hash);
  for (const f of app.files) if (!others.has(f.hash)) await c.delete(fileAt(f));
}
/** every file, from this device or fetched, checked and kept. -> Map name -> ArrayBuffer */
export async function load(app, { store = globalThis.caches, get = (...a) => fetch(...a), progress = () => {}, signal } = {}) {
  if (app.size > MOST_BYTES || app.files.length > MOST_FILES) throw new Error('This app is too big to run here.');
  const c = await store.open(KEPT), out = new Map(), left = app.files.slice(); let done = 0;
  const one = async () => {
    for (let f; (f = left.pop());) {
      signal?.throwIfAborted(); const had = await c.match(fileAt(f)); let b = had && await had.arrayBuffer();
      if (!b || !await right(f, b)) {
        const r = await get(FILE + app.repo + '@gh-pages/' + f.name.split('/').map(encodeURIComponent).join('/'), { credentials: 'omit', referrerPolicy: 'no-referrer', signal }); if (r.status === 404 && f.name !== 'index.html') { done += f.size; continue; }   // named in the list and gone since: the app is answered as a web site would, not found
        if (!r.ok) throw new Error('A file of the app did not come (' + r.status + ').');
        b = await r.arrayBuffer(); if (!await right(f, b)) throw new Error('A file is not the one its author published. The app was not opened.'); await c.put(fileAt(f), new Response(b));
      }
      out.set(f.name, b); done += f.size; progress(app.size ? done / app.size : 1);
    }
  };
  await Promise.all(Array.from({ length: 12 }, one)); await c.put(manifestAt(app.repo), new Response(JSON.stringify(app))); return out;
}

/** runs in the inner frame before anything of the app's */
function inside() {
  addEventListener('message', function start(e) {
    if (e.source !== parent || !e.data || !e.data.files) return; removeEventListener('message', start); e.stopImmediatePropagation();
    const port = e.ports[0], { files, types, data, api } = e.data, hears = new Set(), waits = new Map(), blobs = new Map(); let turn = 0;
    const tell = (m) => port.postMessage(m), ask = (m, move) => new Promise((res, rej) => { const id = ++turn; waits.set(id, { res, rej }); port.postMessage({ ...m, id }, move || []); });
    port.onmessage = (m) => { if (m.data.t === 'news') { for (const f of hears) try { f(); } catch (x) { console.error(x); } return; } const w = waits.get(m.data.id); if (!w) return; waits.delete(m.data.id); if (m.data.error) w.rej(new TypeError(m.data.error)); else w.res(m.data); };
    addEventListener('error', (ev) => { if (ev.message) tell({ t: 'broke', why: ev.message + ' ' + (ev.error && ev.error.stack || '').slice(0, 300) }); }); addEventListener('unhandledrejection', (ev) => tell({ t: 'broke', why: String(ev.reason && ev.reason.message || ev.reason) }));
    const put = (o, k, v) => { try { Object.defineProperty(o, k, { value: v, configurable: false, writable: false }); } catch { /* not in this browser */ } };
    for (const k of ['RTCPeerConnection', 'webkitRTCPeerConnection', 'RTCDataChannel', 'WebTransport']) put(window, k, undefined);
    const HOME = 'https://app.invalid/';
    /** the file a url means, from the folder it is written in; null when it is not one of the app's */
    const local = (u, dir = '') => { try { const x = new URL(String(u), HOME + dir); if (x.origin !== 'https://app.invalid') return null; let n = decodeURIComponent(x.pathname.slice(1)); if (!n || n.endsWith('/')) n += 'index.html'; return files.has(n) ? n : null; } catch { return null; } };
    const far = (u) => { try { const x = new URL(String(u), HOME); return /^(https?|wss?):$/.test(x.protocol) && x.origin !== 'https://app.invalid' ? x.href : null; } catch { return null; } };   // regex-ok: url schemes
    /** a program that asks where it is, or goes somewhere, is given an address of its own: the frame's real one is about:srcdoc, and to change it would leave the frame empty */
    const code = (t) => t.replace(/\b(window|document|self|globalThis)\.location\b/g, '$1.__location').replace(/(^|[^.\w$'"`/-])location(?=\s*(?:[.\[;),]|={1,3}|!=|\|\||&&))/g, '$1window.__location');   // regex-ok: JavaScript, not language
    const text = (n) => { const t = new TextDecoder().decode(files.get(n)); return types[n] === 'text/javascript' ? code(t) : t; }, dirOf = (n) => n.slice(0, n.lastIndexOf('/') + 1);
    const css = (t, dir) => t.replace(/@import\s+(?:url\()?\s*["']?([^"')\s;]+)["']?\s*\)?([^;]*);/g, (m, u) => { const n = local(u, dir); return n ? css(text(n), dirOf(n)) : ''; }).replace(/url\(\s*(["']?)(?!data:|blob:|#)([^"')]+)\1\s*\)/g, (m, q, u) => { const n = local(u, dir); return n ? 'url("' + blob(n) + '")' : (far(u) && tell({ t: 'stopped', url: far(u), what: 'a file' }), 'url("data:,")'); });   // regex-ok: CSS, not language
    const blob = (n) => { if (!blobs.has(n)) { const body = types[n] === 'text/css' ? css(text(n), dirOf(n)) : types[n] === 'text/javascript' ? text(n) : files.get(n); blobs.set(n, URL.createObjectURL(new Blob([body], { type: types[n] }))); } return blobs.get(n); };
    /** what to load in place of a url: a file handed in, or nothing at all */
    const instead = (u, what) => { const s = String(u); if (/^(data|blob):/.test(s) || !s) return s; const n = local(s); if (n) return blob(n); const f = far(s); if (f) tell({ t: 'stopped', url: f, what }); return 'data:,'; };   // regex-ok: url schemes

    // ---- the ways out, each a question ----
    const F = window.fetch.bind(window);
    put(window, 'fetch', async (input, init) => {
      const q = input instanceof Request ? input : null, u = q ? q.url : String(input); if (/^(data|blob):/.test(u)) return F(u, init); const n = local(u); if (n) return new Response(files.get(n), { headers: { 'content-type': types[n] } });   // regex-ok: url schemes
      const f = far(u); if (!f) return new Response('', { status: 404 }); const method = (init && init.method) || (q && q.method) || 'GET', body = /^(GET|HEAD)$/i.test(method) ? null : await new Response(init && init.body !== undefined ? init.body : q ? await q.arrayBuffer() : null).arrayBuffer();   // regex-ok: HTTP methods
      const type = new Headers((init && init.headers) || (q && q.headers) || {}).get('content-type'), a = await ask({ t: 'net', url: f, method, body, type }); return new Response([204, 205, 304].includes(a.status) ? null : a.body, { status: a.status, headers: a.type ? { 'content-type': a.type } : {} });
    });
    const X = window.XMLHttpRequest; put(window, 'XMLHttpRequest', class extends X {
      open(m, u, a = true) { this.__q = { m, u: String(u), a, h: null }; const n = local(u); super.open('GET', n ? blob(n) : /^(data|blob):/.test(u) ? u : 'data:,', a); }   // regex-ok: url schemes
      setRequestHeader(k, v) { if (k.toLowerCase() === 'content-type') this.__q.h = v; }
      send(body) { const q = this.__q, f = local(q.u) ? null : far(q.u); if (!f) return super.send(); const rt = this.responseType; ask({ t: 'net', url: f, method: q.m, body: typeof body === 'string' ? new TextEncoder().encode(body).buffer : body instanceof ArrayBuffer ? body : null, type: q.h }).then((r) => { super.open('GET', URL.createObjectURL(new Blob([r.body], { type: r.type || '' })), true); this.responseType = rt; super.send(); }, () => this.dispatchEvent(new ProgressEvent('error'))); }
    });
    for (const k of ['WebSocket', 'EventSource']) put(window, k, class extends EventTarget { constructor(u) { super(); tell({ t: 'stopped', url: far(u) || String(u), what: 'a live connection' }); this.readyState = 3; setTimeout(() => { const ev = new Event('error'); this.dispatchEvent(ev); if (this.onerror) this.onerror(ev); }); } close() {} send() {} });
    put(navigator, 'sendBeacon', (u) => { tell({ t: 'stopped', url: far(u) || String(u), what: 'a report' }); return false; });
    addEventListener('securitypolicyviolation', (v) => { if (/^(https?|wss?):/.test(v.blockedURI)) tell({ t: 'stopped', url: v.blockedURI, what: 'a file' }); });   // regex-ok: url schemes

    const went = (u) => { const f = far(u); if (f) tell({ t: 'link', url: f }); }, place = {}; for (const k of ['href', 'protocol', 'host', 'hostname', 'port', 'pathname', 'search', 'hash', 'origin']) Object.defineProperty(place, k, { enumerable: true, get: () => new URL(HOME)[k], set: (v) => { if (k === 'href') went(v); } });
    Object.assign(place, { assign: went, replace: went, reload() {}, toString: () => HOME }); for (const o of [window, document]) Object.defineProperty(o, '__location', { get: () => place, set: went });
    put(navigator, 'serviceWorker', { controller: null, ready: new Promise(() => {}), register: () => new Promise(() => {}), getRegistration: async () => undefined, getRegistrations: async () => [], addEventListener() {}, removeEventListener() {} });

    // ---- what it reads of this device: said once each, and given a common value in place of the real one where an app can do without it ----
    const read = (P, k, what, fake) => { const d = P && Object.getOwnPropertyDescriptor(P, k); if (!d || !d.get) return; let told = false; Object.defineProperty(P, k, { ...d, get() { if (!told) { told = true; tell({ t: 'read', what, fake: fake !== undefined }); } return fake !== undefined ? fake : d.get.call(this); } }); };
    const N = Navigator.prototype; for (const k of ['userAgent', 'appVersion', 'vendor', 'userAgentData']) read(N, k, 'which browser'); for (const k of ['language', 'languages']) read(N, k, 'your language'); read(N, 'plugins', 'browser add-ons');
    read(N, 'hardwareConcurrency', 'how many processors', 4); read(N, 'deviceMemory', 'how much memory', 8); read(N, 'platform', 'which system'); read(N, 'connection', 'your connection', null); for (const [k, v] of [['width', 1920], ['availWidth', 1920], ['height', 1080], ['availHeight', 1040], ['colorDepth', 24]]) read(Screen.prototype, k, 'screen size', v);
    const Z = Intl.DateTimeFormat.prototype.resolvedOptions; let zone = false; Intl.DateTimeFormat.prototype.resolvedOptions = function () { if (!zone) { zone = true; tell({ t: 'read', what: 'your time zone' }); } return Z.call(this); };
    for (const [k, what] of [['geolocation', 'where you are'], ['mediaDevices', 'camera and microphone'], ['clipboard', 'what you copied'], ['getBattery', 'your battery']]) { const d = Object.getOwnPropertyDescriptor(N, k); if (d) Object.defineProperty(N, k, { configurable: true, get() { tell({ t: 'read', what, no: true }); return undefined; } }); }

    // ---- what it keeps ----
    const shelf = (had, keeps) => { const m = new Map(Object.entries(had)), say = () => { if (keeps) tell({ t: 'keep', data: Object.fromEntries(m) }); }, api = { getItem: (k) => (m.has(String(k)) ? m.get(String(k)) : null), setItem: (k, v) => { m.set(String(k), String(v)); say(); }, removeItem: (k) => { m.delete(String(k)); say(); }, clear: () => { m.clear(); say(); }, key: (i) => [...m.keys()][i] ?? null };
      return new Proxy(api, { get: (t, k) => (k === 'length' ? m.size : k in t ? t[k] : m.get(k)), set: (t, k, v) => { api.setItem(k, v); return true; }, deleteProperty: (t, k) => { api.removeItem(k); return true; }, has: (t, k) => k in t || m.has(k), ownKeys: () => [...m.keys()], getOwnPropertyDescriptor: (t, k) => (m.has(k) ? { value: m.get(k), enumerable: true, configurable: true, writable: true } : undefined) }); };
    put(window, 'localStorage', shelf(data || {}, true)); put(window, 'sessionStorage', shelf({}, false)); try { Object.defineProperty(document, 'cookie', { get: () => '', set: () => {} }); } catch { /* as it is */ }

    // ---- saving a file, following a link, choosing a file ----
    const go = (a) => { const h = a.getAttribute('href') || ''; if (a.hasAttribute('download') || /^(blob|data):/.test(h)) { F(h).then((r) => r.arrayBuffer()).then((b) => ask({ t: 'save', name: a.getAttribute('download') || 'file', bytes: b }, [b])).catch(() => {}); return true; } const f = far(h); if (f) { tell({ t: 'link', url: f }); return true; } return false; };   // regex-ok: url schemes
    addEventListener('click', (ev) => { const a = ev.target.closest && ev.target.closest('a[href]'); if (a && go(a)) ev.preventDefault(); }, true); const C = HTMLElement.prototype.click; HTMLAnchorElement.prototype.click = function () { if (!this.isConnected && go(this)) return; C.call(this); };
    addEventListener('change', (ev) => { const t = ev.target; if (t && t.type === 'file' && t.files.length) tell({ t: 'chosen', n: t.files.length, bytes: [...t.files].reduce((s, f) => s + f.size, 0) }); }, true); put(window, 'open', (u) => { if (far(u)) tell({ t: 'link', url: far(u) }); return null; });

    // ---- pictures, sounds and scripts the app adds as it goes ----
    const swap = (P, k, what) => { const d = Object.getOwnPropertyDescriptor(P, k); if (d && d.set) Object.defineProperty(P, k, { ...d, set(v) { d.set.call(this, instead(v, what)); } }); }; swap(HTMLImageElement.prototype, 'src', 'a picture'); swap(HTMLMediaElement.prototype, 'src', 'a sound or film'); swap(HTMLSourceElement.prototype, 'src', 'a sound or film');
    Object.defineProperty(HTMLScriptElement.prototype, 'src', { configurable: true, get() { return this.__src || ''; }, set(u) { this.__src = String(u); const n = local(u), ev = n ? 'load' : 'error'; if (n) this.text = text(n); else if (far(u)) tell({ t: 'stopped', url: far(u), what: 'a program' }); setTimeout(() => this.dispatchEvent(new Event(ev))); } });
    Object.defineProperty(HTMLLinkElement.prototype, 'href', { configurable: true, get() { return this.__href || ''; }, set(u) { this.__href = String(u); setTimeout(() => { if (!/stylesheet/.test(this.rel)) return; const n = local(u); if (n) { const st = document.createElement('style'); st.textContent = css(text(n), dirOf(n)); (this.isConnected ? this.parentNode : document.head).append(st); } else if (far(u)) tell({ t: 'stopped', url: far(u), what: 'a style' }); this.dispatchEvent(new Event(n ? 'load' : 'error')); }); } });   // regex-ok: a link's kind. The frame's rules take styles written in the page only
    const SA = Element.prototype.setAttribute; Element.prototype.setAttribute = function (k, v) { const l = String(k).toLowerCase(); if (l === 'src' && (this instanceof HTMLScriptElement || this instanceof HTMLImageElement || this instanceof HTMLMediaElement || this instanceof HTMLSourceElement)) { this.src = v; return; } if (l === 'href' && this instanceof HTMLLinkElement) { this.href = v; return; } SA.call(this, k, v); };
    const W = window.Worker; if (W) put(window, 'Worker', class extends W { constructor(u, o) { const n = local(u); super(n ? blob(n) : /^blob:/.test(u) ? u : 'data:,', o); } });   // regex-ok: url scheme

    // ---- an app made in Foldbase (maker.mjs): what the person enters is kept as theirs, by the page around this one ----
    const filed = (v) => (v instanceof Blob ? new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res({ name: String(v.name || 'file'), type: v.type, data: r.result }); r.onerror = () => rej(r.error); r.readAsDataURL(v); }) : v);
    const plain = async (o) => { const out = {}; for (const [k, v] of Object.entries(o || {})) out[k] = Array.isArray(v) ? await Promise.all(v.map(filed)) : await filed(v); return JSON.parse(JSON.stringify(out)); };
    const call = async (fn, ...args) => (await ask({ t: 'api', fn, args })).value;
    const F2 = api && Object.freeze({
      save: async (table, values) => call('save', String(table), await plain(values)), change: async (id, values) => call('change', String(id), await plain(values)), remove: (id) => call('remove', String(id)),
      mine: (table) => call('mine', table == null ? null : String(table)), shown: () => call('shown'), replies: () => call('replies'), onchange: (f) => { hears.add(f); return () => hears.delete(f); },
    });
    if (api) put(window, 'foldbase', F2);
    /** a plain form, on any page: what is in it is kept under the form's name. A page that handles its own form is left alone */
    const forms = () => addEventListener('submit', async (ev) => {
      if (ev.defaultPrevented) return; ev.preventDefault(); const f = ev.target, v = {}; let fd; try { fd = new FormData(f, ev.submitter); } catch { fd = new FormData(f); }
      for (const [k, x] of fd) { if (x instanceof Blob && !x.size) continue; v[k] = k in v ? [].concat(v[k], x) : x; }
      try { await F2.save(f.getAttribute('name') || f.id || 'answers', v); f.reset(); f.dispatchEvent(new CustomEvent('saved', { bubbles: true })); } catch (x) { f.dispatchEvent(new CustomEvent('notsaved', { bubbles: true, detail: x.message })); }
    });

    // ---- its page, with what it names put in ----
    const d = new DOMParser().parseFromString(text('index.html'), 'text/html'), late = [];
    for (const m of d.querySelectorAll('base, meta[http-equiv], link[rel~=manifest], link[rel~=preconnect], link[rel~=dns-prefetch], link[rel~=preload], link[rel~=prefetch], link[rel~=modulepreload], iframe')) { const f = far(m.getAttribute('src') || m.getAttribute('href') || ''); if (f) tell({ t: 'stopped', url: f, what: m.localName === 'iframe' ? 'a page' : 'a file' }); m.remove(); }
    for (const l of d.querySelectorAll('link[rel~=stylesheet]')) { const n = local(l.getAttribute('href')), s = d.createElement('style'); if (n) s.textContent = css(text(n), dirOf(n)); else if (far(l.getAttribute('href'))) tell({ t: 'stopped', url: far(l.getAttribute('href')), what: 'a style' }); if (l.media) s.media = l.media; l.replaceWith(s); }
    for (const s of d.querySelectorAll('script:not([src])')) if (!s.type || /javascript|module/.test(s.type)) s.textContent = code(s.textContent);   // regex-ok: a script's type
    for (const s of d.querySelectorAll('style')) s.textContent = css(s.textContent, ''); for (const x of d.querySelectorAll('[style*="url("]')) SA.call(x, 'style', css(x.getAttribute('style'), ''));
    for (const s of [...d.querySelectorAll('script[src]')]) {
      const u = s.getAttribute('src'), n = local(u), t = d.createElement('script'); for (const a of s.attributes) if (!['src', 'async', 'defer', 'integrity', 'crossorigin'].includes(a.name)) SA.call(t, a.name, a.value);
      if (n) t.textContent = text(n).split('</script').join('<\\/script'); else if (far(u)) tell({ t: 'stopped', url: far(u), what: 'a program' }); if (n && s.hasAttribute('defer')) { s.remove(); late.push(t); } else s.replaceWith(t);
    }
    d.body.append(...late);
    for (const x of d.querySelectorAll('img[src], source[src], audio[src], video[src], video[poster], input[type=image]')) for (const k of ['src', 'poster']) if (x.hasAttribute(k)) SA.call(x, k, instead(x.getAttribute(k), 'a picture')); for (const x of d.querySelectorAll('[srcset]')) x.removeAttribute('srcset');
    const html = '<!doctype html>' + d.documentElement.outerHTML; document.open(); document.write(html); document.close(); if (api) forms(); tell({ t: 'shown' });
  });
  parent.postMessage('ready', '*');
}
/** the outer frame: it holds the inner one, hands it the port, and by its rules keeps it from going anywhere else */
function around(page) {
  if (self.origin !== 'null') return;   // only ever in a frame with no address of its own: opened any other way, it would run what it is handed as the site itself
  const f = document.createElement('iframe'); let give = null, up = false; const hand = () => { if (give && up) { f.contentWindow.postMessage(give.data, '*', [give.port]); give = null; } };
  addEventListener('message', (e) => { if (e.source === parent && e.data && e.data.files && e.ports[0]) { give = { data: e.data, port: e.ports[0] }; hand(); } else if (e.source === f.contentWindow && e.data === 'ready' && !up) { up = true; hand(); } });
  f.setAttribute('sandbox', 'allow-scripts allow-forms allow-modals allow-pointer-lock'); f.srcdoc = page; document.body.append(f); addEventListener('focus', () => f.focus()); parent.postMessage('ready', '*');   // the keyboard is the app's, without a click in it first
}
const RULES = "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval'; style-src 'unsafe-inline' blob:; img-src blob: data:; media-src blob: data:; font-src blob: data:; connect-src blob: data:; worker-src blob:; frame-src 'none'; base-uri 'none'; form-action 'none'";
const wrap = (code, css = '') => '<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="' + RULES + '"><meta http-equiv="x-dns-prefetch-control" content="off"><meta name="referrer" content="no-referrer"><style>' + css + '</style></head><body><script>' + code + '</script></body></html>';
export const framePage = () => wrap('(' + around + ')(' + JSON.stringify(wrap('(' + inside + ')()')).split('<').join('\\u003c') + ')', 'html,body,iframe{display:block;width:100%;height:100%;margin:0;border:0}');

/**
 * Run it in `frame`. Everything it asks for comes here and nowhere else:
 *   allowed(host) -> bool          may it reach this address
 *   flow({ host, dir, what, bytes, ok })   each thing that went out, came in, was kept or was stopped
 *   keep(data)  save(name, bytes)  its own saved things, and a file it makes
 *   api { name: async (...args) }  what an app made in Foldbase may ask for (window.foldbase there). `news` is handed a function that tells it something changed
 *   page     the outer frame as a file of ours (use-frame.html), for a page whose own rules let no written-in script run
 * -> stop()
 */
export function run(frame, files, { data = {}, allowed = () => false, flow = () => {}, keep = () => {}, save = () => {}, shown = () => {}, broke = () => {}, seen = () => {}, api = null, news = () => {}, page = '', get = (...a) => fetch(...a) } = {}) {
  const { port1: port, port2 } = new MessageChannel(), hostOf = (u) => { try { return new URL(u).host; } catch { return 'unknown'; } };
  const hear = (e) => { if (e.source !== frame.contentWindow || e.data !== 'ready') return; removeEventListener('message', hear); frame.contentWindow.postMessage({ files, types: Object.fromEntries([...files.keys()].map((n) => [n, typeOf(n)])), data, api: !!api }, '*', [port2]); news(() => port.postMessage({ t: 'news' })); };
  port.onmessage = async ({ data: m }) => {
    if (!m || typeof m !== 'object') return;
    const had = m.url ? holds(m.url, m.body, m.type) : null, has = had ? [...had.kinds, ...had.names.map((x) => '\u201c' + x + '\u201d')] : []; if (had && (had.names.length || m.body)) seen({ host: hostOf(m.url), url: String(m.url).slice(0, 4000), text: m.body ? new TextDecoder().decode(m.body.slice(0, 4000)) : '' });
    if (m.t === 'read') return flow({ host: 'this device', dir: 'Read', what: String(m.what).slice(0, 40), bytes: 0, ok: !m.no, fake: !!m.fake });
    if (m.t === 'api') {
      if (!api || !Object.hasOwn(api, m.fn) || !Array.isArray(m.args)) return port.postMessage({ id: m.id, error: 'There is no such thing to ask for' });
      try { port.postMessage({ id: m.id, value: await api[m.fn](...m.args) }); } catch (e) { port.postMessage({ id: m.id, error: (e && e.message) || 'Not saved' }); } return;
    }
    if (m.t === 'net') {
      const host = hostOf(m.url), sent = m.body ? m.body.byteLength : 0; if (!allowed(host) || !/^https:/.test(m.url)) { flow({ host, dir: 'Out', what: 'a request', bytes: sent, ok: false, has }); return port.postMessage({ id: m.id, error: 'Heimdall stopped this' }); }   // regex-ok: url scheme
      try { const r = await get(m.url, { method: m.method, body: m.body || undefined, headers: m.type ? { 'content-type': m.type } : {}, credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error' }), body = await r.arrayBuffer(); flow({ host, dir: 'Out', what: 'a request', bytes: sent, ok: true, has }); flow({ host, dir: 'In', what: 'an answer', bytes: body.byteLength, ok: true }); port.postMessage({ id: m.id, status: r.status, type: r.headers.get('content-type'), body }, [body]); }
      catch { flow({ host, dir: 'Out', what: 'a request with no answer', bytes: sent, ok: true }); port.postMessage({ id: m.id, error: 'No answer' }); }
    } else if (m.t === 'stopped') flow({ host: hostOf(m.url), dir: 'Out', what: String(m.what).slice(0, 40), bytes: 0, ok: false, has });
    else if (m.t === 'link') flow({ host: hostOf(m.url), dir: 'Out', what: 'a link', bytes: 0, ok: false });
    else if (m.t === 'keep') { const s = JSON.stringify(m.data || {}); const ok = s.length <= MOST_KEPT; flow({ host: 'this Foldbase', dir: 'Kept', what: 'what the app saves', bytes: s.length, ok }); if (ok) keep(JSON.parse(s)); }
    else if (m.t === 'save' && m.bytes instanceof ArrayBuffer) { const name = String(m.name).split('/').pop().slice(0, 120) || 'file'; flow({ host: 'this device', dir: 'Out', what: 'a saved file', bytes: m.bytes.byteLength, ok: true }); save(name, m.bytes); port.postMessage({ id: m.id }); }
    else if (m.t === 'chosen') flow({ host: 'this device', dir: 'In', what: 'a file you chose', bytes: Number(m.bytes) || 0, ok: true });
    else if (m.t === 'shown') shown(); else if (m.t === 'broke') broke(String(m.why).slice(0, 500));
  };
  addEventListener('message', hear); frame.setAttribute('sandbox', 'allow-scripts allow-forms allow-modals allow-pointer-lock'); if (page) frame.src = page; else frame.srcdoc = framePage();
  return () => { removeEventListener('message', hear); port.close(); frame.remove(); };
}
/** what something an app sent, or tried to send, has in it: the names of its fields and the kinds of thing among its values. Kinds are shapes only (an email, a phone number, a key): a name or a thought has none, and is not claimed to be found */
export function holds(url, body, type = '') {
  const names = new Set(), values = []; const walk = (v, k, deep) => { if (k) names.add(k); if (deep > 6 || v == null) return; if (typeof v === 'object') for (const [a, b] of Object.entries(v).slice(0, 200)) walk(b, Array.isArray(v) ? '' : a, deep + 1); else values.push(String(v)); };
  try { for (const [k, v] of new URL(url).searchParams) walk(v, k, 0); } catch { /* no address */ }
  const text = body && body.byteLength ? new TextDecoder().decode(body.byteLength > 65536 ? body.slice(0, 65536) : body) : ''; if (text) { try { walk(JSON.parse(text), '', 0); } catch { if (String(type).includes('form-urlencoded')) for (const [k, v] of new URLSearchParams(text)) walk(v, k, 0); else values.push(text); } }
  const kinds = new Set(); for (const v of values.slice(0, 400)) for (const s of shapesIn(v.slice(0, 4000))) kinds.add(s.kind); return { names: [...names].map((x) => String(x).slice(0, 40)).slice(0, 40), kinds: [...kinds] };
}
/** flows as they add up: one row for each address, direction and thing */
export function addUp(rows, f) {
  const r = rows.find((x) => x.host === f.host && x.dir === f.dir && x.what === f.what && x.ok === f.ok); if (r) { if (f.has) r.has = [...new Set([...(r.has || []), ...f.has])].slice(0, 40); r.n += f.n || 1; r.bytes = f.what === 'what the app saves' ? f.bytes : r.bytes + (f.bytes || 0); } else rows.push({ host: f.host, dir: f.dir, what: f.what, ok: f.ok, n: f.n || 1, bytes: f.bytes || 0, ...(f.fake ? { fake: true } : {}), ...(f.has && f.has.length ? { has: f.has } : {}) }); return rows;
}
