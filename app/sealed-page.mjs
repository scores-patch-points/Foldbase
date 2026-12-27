// sealed-page.mjs: a web page read over the sealed line (sealed-net.mjs) and shown without its scripts, for a site that will not be shown in a frame.
// The site's own HTML, styles, fonts and pictures are fetched HERE and handed to a frame that can reach nothing: a sandbox with an origin of its own, and a policy
// (POLICY) that lets it load only what it already holds and run only `inside` below, by its hash. If the frame could fetch, the site would see this person's address.
// The policy cannot stop a page from being sent elsewhere (a link, a refresh) or a line being opened early (preconnect, a frame, a form): `inside` takes those out, and e2e/private-browsing.mjs holds it to that.
// Nothing about a page is written down: not to the space, not to this device, not to the console. Its cookies end with it.

/** typed in, not measured. `ms` is for the page itself, `eachMs` for one style or picture, `idleMs` how long an unused line is kept, `sheetsMs` how long the first drawing waits for styles */
const SLOW = typeof globalThis.WebAssembly === 'object' ? 1 : 3;   // no WebAssembly: the line is worked in the interpreter (pipe/no-wasm.mjs), several times slower (measured 27 Dec 2026)
export const LIMITS = { page: 5 << 20, each: 5 << 20, all: 40 << 20, count: 250, sheets: 40, hops: 8, atOnce: 6, ms: 25_000 * SLOW, eachMs: 25_000 * SLOW, sheetsMs: 8000 * SLOW, idleMs: 15_000 };
const HOLD = 'https://held.invalid/';   // what stands in a style for a picture or font that is not here yet: a name that can never exist

/** does this answer refuse to be shown in our frame? (X-Frame-Options, or frame-ancestors, which wins where both are said) */
export function refusesFrame(headers) {
  const said = (headers.get('content-security-policy') || '').split(/[;,]/).map((d) => d.trim().toLowerCase().split(/\s+/)).filter((d) => d[0] === 'frame-ancestors');   // regex-ok: a header's grammar
  if (said.length) return !said.every((d) => d.slice(1).some((x) => x === '*' || x === 'https:'));
  return /\b(deny|sameorigin)\b/i.test(headers.get('x-frame-options') || '');   // regex-ok: a header's grammar
}
/** the words of a page or a style, in the character set it says it is in: a mark at its start, its header, its own first lines, else UTF-8 */
export function decode(bytes, type = '', css = false) {
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 2048));
  const bom = head.startsWith('\u00ef\u00bb\u00bf') ? 'utf-8' : head.startsWith('\u00ff\u00fe') ? 'utf-16le' : head.startsWith('\u00fe\u00ff') ? 'utf-16be' : '';
  const own = css ? /^@charset "([^"]+)"/ : /<meta[^>]+charset\s*=\s*["']?\s*([\w-]+)/i, set = bom || /charset\s*=\s*["']?([\w-]+)/i.exec(type)?.[1] || own.exec(head)?.[1] || 'utf-8';   // regex-ok: how a page names its character set
  try { return new TextDecoder(!bom && /^utf-16/i.test(set) && own.exec(head) ? 'utf-8' : set).decode(bytes); } catch { return new TextDecoder().decode(bytes); }   // regex-ok: a character set's name
}
/** has this page no doctype? Read a step at a time: one pattern for "comments, then doctype" takes twice as long for every comment */
export function quirky(html) {
  for (let i = 0; ;) { while (i < html.length && html[i].trim() === '') i++; if (!html.startsWith('<!--', i)) return html.slice(i, i + 9).toLowerCase() !== '<!doctype'; const end = html.indexOf('-->', i + 4); if (end < 0) return true; i = end + 3; }
}
/** a style's addresses made whole, each passed through `give`. Also runs inside the frame, so it names nothing outside itself.
 *  A site writes this text and it is read on Foldbase's own page, so the pattern never looks at a character more than a few times, and what the addresses may grow to is limited (typed in) */
export function cssAt(text, base, give = (u) => u) {
  const whole = (u) => { try { const x = new URL(u.replace(/\\(.)/g, '$1'), base); return x.protocol === 'https:' || x.protocol === 'http:' ? x.href : ''; } catch { return ''; } };
  let left = 8e6;
  return text.replace(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^()"'\s]+))\s*\)/gi, (all, a, b, c) => {   // regex-ok: CSS syntax
    const u = (a ?? b ?? c ?? '').trim(); if (!u || u[0] === '#' || /^data:/i.test(u)) return all;
    const w = left > 0 ? whole(u) : ''; left -= w.length; return w ? `url("${give(w).replace(/["\\\n]/g, encodeURIComponent)}")` : 'url("data:,")';
  });
}
/** the styles a style asks for first -> [{ url, media }], and the rest of its text */
export function importsOf(text, base) {
  const found = [], kept = [], step = /\s+|\/\*|(@charset|@layer)[^;{}]*;|@import\s+(?:url\(\s*)?(?:"([^"]*)"|'([^']*)'|([^"'()\s;]{1,4000}))\s*\)?([^;{}]{0,1000});/iy;   // regex-ok: CSS syntax; they come first or not at all
  let i = 0;
  for (let m; (step.lastIndex = i, m = step.exec(text));) {
    if (m[0] === '/*') { const end = text.indexOf('*/', i + 2); if (end < 0) { i = text.length; break; } i = end + 2; continue; }
    i = step.lastIndex; if (m[1]) kept.push(m[0]);
    const u = m[2] ?? m[3] ?? m[4]; if (u) try { found.push({ url: new URL(u, base).href, media: m[5].trim() }); } catch { /* not an address */ }
  }
  return { found, rest: kept.join('') + text.slice(i) };
}

/** This runs in the frame, and is the only script that can. It parses the page where nothing runs or loads, takes out what could act or reach out, and puts it in place. It never makes
 *  markup of the result again, so nothing taken out can come back by being read twice. What it wants it asks for by address; the page outside decides. */
function inside(cssAt, HOLD, load) {
  const d = document, up = window.parent, on = EventTarget.prototype.addEventListener, attr = Element.prototype.getAttribute, near = Element.prototype.closest, attrsOf = Object.getOwnPropertyDescriptor(Element.prototype, 'attributes').get, tagOf = Object.getOwnPropertyDescriptor(Element.prototype, 'localName').get, setA = Element.prototype.setAttribute, delA = Element.prototype.removeAttributeNode, all = (n, q) => [...Element.prototype.querySelectorAll.call(n, q)];   // taken before the page is here: its names could stand in their place
  const say = (m) => up.postMessage({ sealed: load, ...m }, '*');
  const held = [], heldAt = new Map(), have = new Map(), links = new WeakMap(), forms = new WeakMap(), pics = new WeakMap(), sheets = new Map();
  let base = '', at = '', root = null, later = 0;
  const abs = (u) => { try { const x = new URL(String(u).trim(), base); return /^https?:$/.test(x.protocol) ? x.href : ''; } catch { return ''; } };
  const hold = (u) => { let i = heldAt.get(u); if (i === undefined) heldAt.set(u, i = held.push(u) - 1); return have.get(i) || HOLD + i; };
  const css = (t, from) => cssAt(t, from, hold);
  const want = new Set(), need = (u, img) => { if (want.has(u) && !img) return; want.add(u); say({ need: u }); };
  // a style asks for a picture or a font only when it is drawn: the policy stops it, tells us which, and we fetch that one
  on.call(d, 'securitypolicyviolation', (e) => { const n = String(e.blockedURI).startsWith(HOLD) ? Number(e.blockedURI.slice(HOLD.length)) : -1; if (held[n] && (e.effectiveDirective !== 'font-src' || worn(n))) need(held[n]); });
  /** is this font one the page wears? Chrome asks for every font a style names, so: its family is in use, one of its letters is on the page, and it is the smallest kind of file offered */
  let look = null;
  const worn = (n) => {
    if (!look) { look = { names: new Set(), signs: new Set([...(d.documentElement.textContent || '').slice(0, 200000)].map((c) => c.codePointAt(0))) }; for (const x of all(d.documentElement, '*').slice(0, 5000)) for (const f of getComputedStyle(x).fontFamily.split(',')) look.names.add(f.trim().replace(/["']/g, '').toLowerCase()); setTimeout(() => { look = null; }, 1000); }
    const rules = (list) => [...list].flatMap((r) => (r.constructor.name === 'CSSFontFaceRule' ? [r] : r.cssRules ? rules(r.cssRules) : [])), mark = HOLD + n;
    return [...d.styleSheets].flatMap((s) => rules(s.cssRules)).some((r) => {
      const src = r.style.getPropertyValue('src').split(/,\s*(?=url|local)/).filter((x) => x.includes(HOLD)), best = src.find((x) => /woff2/.test(x)) || src.find((x) => /woff/.test(x)) || src.find((x) => !/embedded-opentype/.test(x));
      if (!src.some((x) => x.includes(`${mark}"`)) || !look.names.has(r.style.getPropertyValue('font-family').replace(/["']/g, '').toLowerCase())) return false;
      if (src.some((x) => /format\(/.test(x)) && !best?.includes(`${mark}"`)) return false;
      const range = [...r.style.getPropertyValue('unicode-range').matchAll(/U\+([0-9A-F?]+)(?:-([0-9A-F]+))?/gi)].map(([, a, b]) => [parseInt(a.replaceAll('?', '0'), 16), parseInt(b || a.replaceAll('?', 'F'), 16)]);
      return !range.length || [...look.signs].some((c) => range.some(([a, b]) => c >= a && c <= b)); });
  };
  const fill = () => { later = 0; const swap = (t) => t.replaceAll(/https:\/\/held\.invalid\/(\d+)/g, (w, n) => have.get(Number(n)) || w);
    for (const s of all(root, 'style')) { const t = swap(s.textContent); if (t !== s.textContent) s.textContent = t; }
    for (const n of all(root, '[style*="held.invalid"]')) n.setAttribute('style', swap(attr.call(n, 'style'))); };

  const GONE = 'script,template,meta,link,base,title,object,embed,applet,portal,fencedframe,frame,animate,animatemotion,animatetransform,set,mpath,param,track,source,dialog:not([open])';
  const ADDR = new Set(['href', 'src', 'srcset', 'action', 'formaction', 'ping', 'poster', 'background', 'data', 'cite', 'longdesc', 'manifest', 'codebase', 'archive', 'classid', 'profile', 'attributionsrc', 'imagesrcset', 'srcdoc', 'target', 'formtarget', 'formmethod', 'method', 'nonce', 'autofocus', 'lowsrc', 'dynsrc', 'is', 'download', 'usemap', 'loading', 'sizes', 'crossorigin', 'integrity', 'referrerpolicy', 'popovertarget', 'commandfor']);
  const wide = Math.min(innerWidth || 800, 1000) * Math.min(devicePixelRatio || 1, 1.5);
  const pick = (set) => {   // the smallest candidate that is wide enough
    const c = String(set).split(/,\s+|,(?=https?:)/).map((x) => x.trim().split(/\s+/)).filter((x) => x[0]).map(([u, w]) => ({ u, n: parseFloat(w) || 1, x: !/w$/.test(w || '') })); if (!c.length) return '';
    c.sort((a, b) => a.n - b.n); return (c.find((x) => (x.x ? x.n >= 1 : x.n >= wide)) || c.at(-1)).u; };
  const looksAt = (v) => /^(https?:)?\/\/|^[./]|\.(jpe?g|png|gif|webp|avif|svg)\b/i.test(v) && !/^[[{]/.test(v);
  function picture(img) {
    let u = ''; const lazy = [...img.attributes].filter((a) => a.name.startsWith('data-') && /src|original/.test(a.name) && looksAt(a.value.trim()));
    for (const s of img.parentElement?.localName === 'picture' ? all(img.parentElement, 'source') : []) { const set = attr.call(s, 'srcset') || attr.call(s, 'data-srcset'), m = attr.call(s, 'media'); if (!u && set && !/^data:/.test(set) && (!m || matchMedia(m).matches)) u = pick(set); }
    const set = lazy.find((a) => a.name.endsWith('set')), one = lazy.find((a) => !a.name.endsWith('set')), src = attr.call(img, 'src') || '';
    if (!u && set) u = pick(set.value); if (!u && one) u = one.value; if (!u && attr.call(img, 'srcset')) u = pick(attr.call(img, 'srcset'));
    if (!u) { if (/^data:image\//i.test(src)) return src; u = src; }
    return { u: u && abs(u), lazy: lazy.length > 0 };
  }
  const box = (tag, u, words) => { const p = d.createElement('p'), a = d.createElement('a'); p.style.cssText = 'margin:8px 0;padding:12px;border:1px solid #8886;border-radius:8px;font:14px system-ui'; a.setAttribute('href', '#'); a.textContent = words; if (u) links.set(a, u); p.append(a); return p; };

  function put({ html, url, name }) {
    at = base = url; const doc = new DOMParser().parseFromString(html, 'text/html'); root = doc.documentElement;
    const b = doc.querySelector('base[href]'); if (b) base = abs(attr.call(b, 'href')) || base;
    const scripts = doc.scripts.length;
    // read with scripts off: what a page keeps for that case is shown, unless it repeats a picture that is there already and only waits for a script
    for (const n of all(root, 'noscript').reverse()) { const p = n.previousElementSibling, img = n.querySelector('img'); if (img && !n.textContent.trim() && p?.localName === 'img' && picture(p).lazy) n.remove(); else n.replaceWith(...n.childNodes); }
    const title = (doc.querySelector('title')?.textContent || '').trim().slice(0, 300), secret = all(root, 'input[type=password]').length > 0;
    let k = 0; const ask = [];
    for (const l of all(root, 'link')) if (/\bstylesheet\b/i.test(attr.call(l, 'rel') || '') && !/\balternate\b/i.test(attr.call(l, 'rel')) && abs(attr.call(l, 'href') || '') && attr.call(l, 'href')) {
      const m = attr.call(l, 'onload') ? '' : attr.call(l, 'media') || ''; if (/^\s*print\s*$/i.test(m)) continue;
      const s = doc.createElement('style'); if (m) s.setAttribute('media', m); l.replaceWith(s); ask.push({ k: ++k, url: abs(attr.call(l, 'href')) }); sheets.set(k, s);
    } else if (/\bstyle\b/i.test(attr.call(l, 'as') || '') && attr.call(l, 'onload') && abs(attr.call(l, 'href') || '')) { const s = doc.createElement('style'); l.replaceWith(s); ask.push({ k: ++k, url: abs(attr.call(l, 'href')) }); sheets.set(k, s); }
    const linked = new Set(sheets.values()); for (const s of all(root, 'style')) if (!linked.has(s)) { const t = s.textContent; if (/@import/i.test(t)) { ask.push({ k: ++k, url: base, text: t }); sheets.set(k, s); s.textContent = ''; } else s.textContent = css(t, base); }
    for (const f of all(root, 'iframe,video,audio')) { const u = abs(attr.call(f, 'src') || attr.call(f, 'data-src') || attr.call(f.querySelector('source') || f, 'src') || ''); if (!u || attr.call(f, 'width') === '1' || attr.call(f, 'height') === '0' || /display:\s*none/.test(attr.call(f, 'style') || '')) f.remove(); else f.replaceWith(box('p', u, (f.localName === 'iframe' ? '' : '\u25b6 ') + new URL(u).host)); }
    const shown = new Map(); for (const i of all(root, 'img')) shown.set(i, picture(i));
    for (const n of all(root, GONE)) n.remove();
    let post = 0;
    for (const n of [root, ...all(root, '*')]) {
      const tag = tagOf.call(n), go = (tag === 'a' || tag === 'area') && !links.has(n) && (attr.call(n, 'href') ?? n.getAttributeNS('http://www.w3.org/1999/xlink', 'href')), use = tag === 'use' && (attr.call(n, 'href') || attr.call(n, 'xlink:href') || ''), pic = tag === 'image' && abs(attr.call(n, 'href') || attr.call(n, 'xlink:href') || '');
      if (tag === 'form') { const how = (attr.call(n, 'method') || 'get').toLowerCase(); if (how === 'post') post++; forms.set(n, { url: abs(attr.call(n, 'action') || at) || at, get: how === 'get' }); }
      if (tag === 'button' || tag === 'input') { const f = attr.call(n, 'formaction'); if (f) forms.set(n, abs(f)); }
      for (const a of [...attrsOf.call(n)]) { const x = a.name.toLowerCase(); if (x.startsWith('on') || ADDR.has(x) || a.namespaceURI || x.includes(':')) delA.call(n, a); else if (x === 'style') a.value = css(a.value, base); }
      if (typeof go === 'string') { setA.call(n, 'href', '#'); const u = go.trim()[0] === '#' ? at.split('#')[0] + go.trim() : abs(go); if (u) { links.set(n, u); if (attr.call(n, 'title') === null) setA.call(n, 'title', u.slice(0, 200)); } }
      if (links.has(n)) setA.call(n, 'href', '#'); if (use && use[0] === '#') setA.call(n, 'href', use); if (pic) setA.call(n, 'href', hold(pic));
      if (tag === 'input' && attr.call(n, 'type')?.toLowerCase() === 'password') n.disabled = true;
    }
    const seen = new IntersectionObserver((es) => { for (const e of es) if (e.isIntersecting) { seen.unobserve(e.target); const u = pics.get(e.target); if (u) need(u); } }, { rootMargin: '800px' });
    let pictures = 0;
    for (const [i, p] of shown) {
      if (typeof p === 'string') { i.setAttribute('src', p); continue; } if (!p.u) continue; pictures++; pics.set(i, p.u);
      const w = parseInt(attr.call(i, 'width'), 10), h = parseInt(attr.call(i, 'height'), 10); if (w > 0 && h > 0) i.setAttribute('src', `data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='${w}' height='${h}'/%3E`);   // its place is kept
      if (p.lazy) i.style.setProperty('opacity', '1', 'important');   // pages hide these until a script has them
    }
    say({ parsed: { title, secret, post, scripts, pictures, words: (doc.body?.textContent || '').replace(/\s+/g, ' ').trim().length - all(doc.body || root, 'style').reduce((n, x) => n + x.textContent.replace(/\s+/g, ' ').length, 0) }, sheets: ask });
    const draw = () => { if (root.ownerDocument === d) return; d.replaceChild(d.adoptNode(root), d.documentElement); if (name) d.title = name; for (const i of shown.keys()) if (pics.has(i)) seen.observe(i); const h = new URL(at).hash; if (h) jump(h); say({ drawn: true }); };
    put.draw = draw; if (!ask.length) draw();
  }
  const jump = (h) => { let id = h.slice(1); try { id = decodeURIComponent(id); } catch { /* as it is */ } const t = d.getElementById(id) || all(d.documentElement, 'a[name]').find((a) => attr.call(a, 'name') === id); if (t) t.scrollIntoView(); else if (!id || id === 'top') scrollTo(0, 0); };

  on.call(window, 'message', (e) => { if (e.source !== up) return; const m = e.data || {};
    if (m.put) put(m.put);
    else if (m.sheet) { const s = sheets.get(m.sheet); if (s) s.textContent = css(m.text, base); }   // its addresses are whole already
    else if (m.draw) put.draw?.();
    else if (m.got) { const u = URL.createObjectURL(new Blob([m.bytes], { type: m.type })), n = heldAt.get(m.got) ?? -1; if (n >= 0) { const set = (x) => { have.set(n, x); later ||= setTimeout(fill, 200); }; if (/^(wOF[F2]|OTTO|true|\0\x01\0\0)/.test(String.fromCharCode(...new Uint8Array(m.bytes.slice(0, 4))))) { const r = new FileReader(); r.onload = () => set(String(r.result)); r.readAsDataURL(new Blob([m.bytes], { type: 'font/woff2' })); } else set(u); } for (const i of all(d.documentElement, 'img')) if (pics.get(i) === m.got) { i.removeAttribute('srcset'); i.src = u; } }
  });
  const press = (e) => { const a = e.target instanceof Element && near.call(e.target, 'a,area'); if (!a || e.type === 'auxclick' && e.button !== 1) return; e.preventDefault(); const u = links.get(a); if (!u) return;
    const x = new URL(u), y = new URL(at); if (x.href.includes('#') && x.href.split('#')[0] === y.href.split('#')[0]) return jump(x.hash); say({ go: u, fresh: e.ctrlKey || e.metaKey || e.type === 'auxclick' }); };
  on.call(d, 'click', press, true); on.call(d, 'auxclick', press, true);
  on.call(d, 'submit', (e) => { e.preventDefault(); const f = forms.get(e.target); if (!f) return; if (!f.get) return say({ post: true });
    const u = new URL((e.submitter && forms.get(e.submitter)) || f.url); u.search = new URLSearchParams([...new FormData(e.target, e.submitter)].filter(([, v]) => typeof v === 'string')).toString(); u.hash = ''; say({ go: u.href }); }, true);
  say({ ready: true });
}

const SCRIPT = (load) => `(${inside})(${cssAt},${JSON.stringify(HOLD)},${load})`;
export const policy = (hash) => `default-src 'none'; script-src 'sha256-${hash}'; style-src 'unsafe-inline'; img-src data: blob:; font-src data: blob:; connect-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'`;
export const SANDBOX = 'allow-scripts allow-forms';   // forms only so that pressing Search is heard: the policy lets none be sent
/** the empty page the frame starts as */
export async function shell(load, plain = false) {
  const script = SCRIPT(load), hash = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(script)))));
  return `${plain ? '' : '<!doctype html>'}<html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy(hash)}"><meta name="referrer" content="no-referrer"><script>${script}</script></head><body></body></html>`;
}

/** all of an answer's bytes, up to `most`; `cut` if there was more */
async function bytesOf(r, most) {
  if (!r.body) return { bytes: new Uint8Array(0), cut: false };
  const reader = r.body.getReader(), parts = []; let n = 0, cut = false;
  for (;;) { const { done, value } = await reader.read(); if (done) break; parts.push(value); n += value.length; if (n > most) { cut = true; reader.cancel().catch(() => {}); break; } }
  const bytes = new Uint8Array(Math.min(n, most)); let at = 0; for (const p of parts) { const q = p.subarray(0, bytes.length - at); bytes.set(q, at); at += q.length; }
  return { bytes, cut };
}
/** http asked for over https, and nothing else */
const secure = (u, base) => { const x = new URL(u, base); if (x.protocol === 'http:' && !x.port) x.protocol = 'https:'; if (x.protocol !== 'https:' || x.port || x.username || x.password) throw new Error('It leads to an address without a secure connection.'); return x; };
const timed = (signal, ms) => AbortSignal.any([signal, AbortSignal.timeout(ms)]);

/** one address, its redirects followed -> { r, url }. One to http is asked for over https: the pipe carries nothing else. Also for feeds (sealed-net.mjs) */
export async function follow(session, url, opts, hops) {
  let u = secure(url); const hash = u.hash;
  for (let i = 0; i <= hops; i++) {
    const r = await session.get(u.href, opts), to = r.status >= 300 && r.status < 400 && r.headers.get('location');
    if (!to) { if (!u.hash) u.hash = hash; return { r, url: u.href }; }
    r.body?.cancel().catch(() => {}); u = secure(to, u);
  }
  throw new Error('It sends you round in circles.');
}
const kindOf = (type, bytes) => (/html|xhtml/.test(type) ? 'page' : /^image\//.test(type) ? 'picture' : /^text\/|json|xml/.test(type) ? 'text' : !type && bytes ? 'text' : 'other');
const esc = (s) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

/**
 * Open an address over the sealed line. -> { how: 'page', url, html, framable, close(), ... } for `show` (framable: the site would also let itself be shown whole, in a frame), or { how: 'no', url, why }.
 * Everything stops when `signal` does.
 */
export async function open(url, { session: make, signal, limits = {} }) {
  const L = { ...LIMITS, ...limits }; let s = null, idle = 0, busy = 0, spent = 0, count = 0, ended = false;
  const over = () => { ended = true; clearTimeout(idle); s?.then((x) => x.close(), () => {}); s = null; }; signal.addEventListener('abort', over, { once: true });
  /** a turn on the line; one nobody has used for a while is given back, and a later picture gets a new one */
  const turn = async (work) => { if (ended) throw new Error('left'); clearTimeout(idle); busy++; s ||= make(); const mine = s; try { return await work(await mine); } catch (e) { if (s === mine && busy === 1 && !ended) { s = null; mine.then((x) => x.close(), () => {}); } throw e; } finally { if (!--busy && !ended) idle = setTimeout(() => { const x = s; s = null; x?.then((y) => y.close(), () => {}); }, L.idleMs); } };
  const page = await turn(async (line) => {
    const { r, url: at } = await follow(line, url, { signal: timed(signal, L.ms), accept: 'text/html,application/xhtml+xml,*/*;q=0.8' }, L.hops);
    const type = (r.headers.get('content-type') || '').toLowerCase(), kind = kindOf(type, true);
    if (kind === 'other' || /\battachment\b/i.test(r.headers.get('content-disposition') || '')) { r.body?.cancel().catch(() => {}); return { how: 'no', url: at, why: 'This is a file, not a page.' }; }
    const { bytes, cut } = await bytesOf(r, L.page); spent += bytes.length; signal.throwIfAborted();
    const html = kind === 'page' ? decode(bytes, type) : kind === 'text' ? `<!doctype html><pre style="white-space:pre-wrap;overflow-wrap:anywhere;margin:16px">${esc(decode(bytes, type))}</pre>` : `<!doctype html><body style="margin:0"><img src="${esc(at)}" style="max-width:100%">`;
    return { how: 'page', url: at, status: r.status, html, cut, framable: r.ok && kind === 'page' && !refusesFrame(r.headers) };
  }).catch((e) => { over(); signal.throwIfAborted(); throw e instanceof Error && e.name !== 'TimeoutError' ? e : new Error('It took too long.'); });
  if (page.how !== 'page') { over(); return page; }

  const line = []; let on = 0;   // pictures wait their turn
  const slot = async (work) => { if (on >= L.atOnce) await new Promise((r) => line.push(r)); on++; try { return await work(); } finally { on--; line.shift()?.(); } };
  /** a style, font or picture -> { bytes, type }, or null: a page without one of them is still a page */
  const part = (u, accept) => slot(async () => {
    for (let tries = 0; tries < 2 && !ended; tries++) {
      if (++count > L.count || spent >= L.all) return null;
      try { return await turn(async (session) => { const { r } = await follow(session, u, { signal: timed(signal, L.eachMs), accept }, 5); if (!r.ok) { r.body?.cancel().catch(() => {}); return null; } const { bytes, cut } = await bytesOf(r, Math.min(L.each, L.all - spent)); spent += bytes.length; if (!r.headers.get('content-encoding') && Number(r.headers.get('content-length')) > bytes.length && !cut) throw new Error('cut short'); return cut ? null : { bytes, type: r.headers.get('content-type') || '' }; }); } catch (e) { if (!(e instanceof Error) || e.name === 'TimeoutError' || !URL.canParse(u) || !/^https?:/.test(u)) return null; }
    }
    return null;
  });
  let sheets = 0;
  /** a style's words, with the styles it asks for put in their place and every address made whole */
  const sheet = async (u, text, deep = 0) => {
    if (text === undefined) { if (++sheets > L.sheets || deep > 4) return ''; const got = await part(u, 'text/css,*/*;q=0.1'); if (!got || /html/i.test(got.type)) return ''; text = decode(got.bytes, got.type, true); }
    if (!/@import/i.test(text)) return cssAt(text, u);
    const { found, rest } = importsOf(text, u), first = await Promise.all(found.map(async (f) => { const t = await sheet(f.url, undefined, deep + 1); return f.media && !/layer|supports/i.test(f.media) ? `@media ${f.media}{${t}}` : t; }));
    return `${first.join('\n')}\n${cssAt(rest, u)}`;
  };
  return { ...page, part, sheet, limits: L, signal, close: over };
}

let loads = 0;
/**
 * Show what `open` read in `frame` (put in the document by the caller, or about to be). `tell` hears { title, secret, scripts, empty } once, { go, fresh } for a link or a search, { post } for a form that sends,
 * and { drawn }. -> { stop() }
 */
export async function show(frame, page, tell, view = globalThis) {
  const load = ++loads, send = (m, move) => frame.contentWindow?.postMessage(m, '*', move);
  const asked = new Set(); let put = false;
  const hear = async (e) => {
    const m = e.data; if (e.source !== frame.contentWindow || !m || m.sealed !== load) return;
    if (m.ready && !put) { put = true; return send({ put: { html: page.html, url: page.url } }); }
    if (m.parsed) {
      const p = m.parsed, bare = p.words < 200 && p.pictures < 3; tell({ title: String(p.title || ''), secret: !!p.secret, scripts: Number(p.scripts) || 0, empty: bare && p.scripts > 0 });
      if (!m.sheets?.length) return;
      const wait = setTimeout(() => send({ draw: true }), page.limits.sheetsMs);
      await Promise.all(m.sheets.map(async (s) => { const text = await page.sheet(String(s.url), typeof s.text === 'string' ? s.text : undefined).catch(() => ''); if (!page.signal.aborted) send({ sheet: s.k, text }); }));
      clearTimeout(wait); return send({ draw: true });
    }
    if (m.drawn) return tell({ drawn: true });
    if (typeof m.go === 'string') return tell({ go: m.go, fresh: !!m.fresh });
    if (m.post) return tell({ post: true });
    if (typeof m.need === 'string' && !asked.has(m.need)) { asked.add(m.need); const got = await page.part(m.need, 'image/avif,image/webp,image/*,*/*;q=0.8'); if (got && !page.signal.aborted) send({ got: m.need, bytes: got.bytes.buffer, type: got.type.split(';')[0] }, [got.bytes.buffer]); }
  };
  view.addEventListener('message', hear);
  const stop = () => { view.removeEventListener('message', hear); page.close(); }; page.signal.addEventListener('abort', stop, { once: true });
  frame.setAttribute('sandbox', SANDBOX); frame.srcdoc = await shell(load, quirky(page.html));
  return { stop };
}
