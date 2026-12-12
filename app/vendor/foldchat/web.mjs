// web.mjs: the web as a source for the chat, with the citation discipline. Browser-safe
// (no node imports): it runs in the Foldbase page as well as in node. A URL is fetched through
// the no-record relay (holodeck-proxy /raw?url=, no cookies, no identity, nothing stored there),
// plated locally, and cited by address. A question is searched through the relay's /search, then
// read the same way. The relay's provenance headers (x-final-url, x-fetched-at) become the
// sidecar; the page's sha256 is computed here from the bytes actually received (WebCrypto,
// async). Nothing here runs a browser. A missing HOLODECK_PROXY is a typed gap: a refusal that
// says how to get one, never a silent degrade.

const proxyBase = (given) => {
  const p = String(given || process.env.HOLODECK_PROXY || '').replace(/\/+$/, '');
  if (!p) throw new Error('web is unavailable: set HOLODECK_PROXY to the holodeck-proxy relay (it stores nothing; see holodeck-proxy/README.md)');
  if (!/^https?:\/\//i.test(p)) throw new Error('HOLODECK_PROXY must be an http(s) URL, not ' + p);
  return p;
};

/** http(s) URLs named in the question, in order, de-duplicated */
export function urlsIn(q) {
  const out = [], seen = new Set();
  for (const m of String(q || '').matchAll(/https?:\/\/[^\s)>"']+/gi)) {
    let u = m[0].replace(/[.,;:!?]+$/, '');
    try { const v = new URL(u); if (!/^https?:$/.test(v.protocol)) continue; u = v.href; } catch { continue; }
    if (!seen.has(u)) { seen.add(u); out.push(u); }
  }
  return out;
}

const stripBlocks = (html, tag) => html.replace(new RegExp('<' + tag + '\\b[^>]*>[\\s\\S]*?<\\/' + tag + '>', 'gi'), ' ');
const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const decodeEntities = (s) => String(s ?? '').replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
  if (e[0] === '#') { const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m; }
  return NAMED[e.toLowerCase()] ?? m;
});

/** main text out of HTML, block by block. A block heuristic, not a readability pass:
 *  scripts, styles, nav and chrome are dropped; what remains is segmented, never reworded.
 *  (F4 of DESIGN-WEB-CITATION-SUBSTRATE.md: this extraction is a claim until it is reversed.) */
export function extractText(html, contentType = '') {
  const src = String(html ?? '');
  if (!/html/i.test(contentType) && !/<[a-z][^>]*>/i.test(src.slice(0, 2000))) return { title: '', paras: src.split(/\r?\n/).map((l) => l.trim()).filter(Boolean) };
  const title = decodeEntities((src.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [, ''])[1].replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()).slice(0, 200);
  let t = src;
  for (const tag of ['script', 'style', 'nav', 'header', 'footer', 'aside', 'noscript', 'form', 'button']) t = stripBlocks(t, tag);
  t = t.replace(/<!--[\s\S]*?-->/g, ' ');
  t = t.replace(/<(br|p|div|h[1-6]|li|tr|article|main|section|blockquote|pre)\b[^>]*>/gi, '\n').replace(/<\/(p|div|h[1-6]|li|tr|article|main|section|blockquote|pre)>/gi, '\n');
  t = t.replace(/<[^>]*>/g, ' ');
  const paras = decodeEntities(t).split('\n').map((l) => l.replace(/ {2,}/g, ' ').trim()).filter((l) => l.length > 1);
  return { title, paras };
}

/** sha256 of the bytes, hex. WebCrypto (async) so this file loads in a browser as well as node. */
async function sha256(s) {
  const bytes = new TextEncoder().encode(String(s ?? ''));
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** fetch one page through the relay; the bytes received are the record (sha256 of them, not of anything else) */
export async function fetchPage(url, { fetch: fetchFn = fetch, proxy = null, timeoutMs = 15000 } = {}) {
  const base = proxyBase(proxy);
  const r = await fetchFn(base + '/raw?url=' + encodeURIComponent(url), { signal: AbortSignal.timeout(timeoutMs) });
  if (!r.ok) throw new Error('the relay answered ' + r.status + ' for ' + url);
  const body = await r.text();
  const h = (n) => { try { return r.headers.get(n); } catch { return null; } };
  const { title, paras } = extractText(body, h('content-type') || '');
  if (!paras.length) throw new Error('the page held no readable text: ' + url);
  return { url, finalUrl: h('x-final-url') || url, fetchedAt: h('x-fetched-at') || new Date().toISOString(), redirected: h('x-redirected') === 'true',
    contentType: h('content-type') || '', title: title || hostOf(h('x-final-url') || url), text: paras.join('\n'), paras, sha256: await sha256(body) };
}

const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return String(u).slice(0, 40); } };

const toks = (s) => new Set(String(s || '').toLowerCase().match(/[\p{L}\p{N}_]{3,}/gu) || []);
const bestPara = (paras, q) => {
  const qw = toks(q); let bi = 0, bn = -1;
  paras.forEach((p, i) => { const n = [...toks(p)].filter((w) => qw.has(w)).length; if (n > bn) { bn = n; bi = i; } });
  return bi;
};

/** pages as hits in the shape ask()/compose()/trace() already read: addr, kind, title, paras, best */
export function pageHits(page, q) {
  const addr = 'web:' + page.sha256.slice(0, 12);
  return [{ addr, kind: 'web', title: page.title, paras: page.paras, best: bestPara(page.paras, q), score: 1,
    url: page.finalUrl, fetchedAt: page.fetchedAt, sha256: page.sha256 }];
}

/** fetch the URLs (up to limit), skipping the ones that fail; failures are named, never silent */
export async function webHits(urls, { fetch: fetchFn = fetch, proxy = null, limit = 3, q = '' } = {}) {
  const base = proxyBase(proxy); // throws the typed gap when no relay is configured
  const hits = [], failures = [];
  for (const u of urls.slice(0, limit)) {
    try { hits.push(...pageHits(await fetchPage(u, { fetch: fetchFn, proxy: base }), q || u)); }
    catch (e) { failures.push(u + ': ' + String((e && e.message) || e)); }
  }
  return { hits, failures };
}

/** search the web through the relay (/search, keyless): [{title, url, snippet, source}]. The snippets are leads, never records. */
export async function searchWeb(q, { fetch: fetchFn = fetch, proxy = null, scope = 'web', limit = 8, timeoutMs = 15000 } = {}) {
  const base = proxyBase(proxy);
  const r = await fetchFn(base + '/search?scope=' + encodeURIComponent(scope) + '&q=' + encodeURIComponent(String(q || '')), { signal: AbortSignal.timeout(timeoutMs) });
  if (!r.ok) throw new Error('the relay answered ' + r.status + ' for a search');
  const j = await r.json();
  return (j.results || []).filter((x) => x && /^https?:\/\//i.test(x.url || '')).slice(0, limit).map((x) => ({ title: String(x.title || x.url), url: x.url, snippet: String(x.snippet || ''), source: String(x.source || '') }));
}

/** ask the web a question: search, then read the top hits; hits cite by address, failures name the miss */
export async function webAsk(q, { fetch: fetchFn = fetch, proxy = null, scope = 'web', searchLimit = 5, readLimit = 3 } = {}) {
  const base = proxyBase(proxy);
  const found = await searchWeb(q, { fetch: fetchFn, proxy: base, scope, limit: searchLimit });
  if (!found.length) return { hits: [], failures: ['no results for ' + q], searched: [] };
  const { hits, failures } = await webHits(found.map((f) => f.url), { fetch: fetchFn, proxy: base, limit: readLimit, q });
  return { hits, failures, searched: found.map((f) => f.url) };
}
