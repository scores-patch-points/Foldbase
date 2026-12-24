// searchpage.js: one box for the space and the web, answered inside the app. A search engine such as Startpage or DuckDuckGo refuses to be shown inside a frame (and a page may not read what they send back), so in a page
// that is not the desktop app the Browser shows a blank where their results should be. So the results are drawn here, in lanes, each from a source a page may use:
//   your space  what is already here that the words name: a note, a file, a table, a bookmark (the same list as the jump palette); nothing is sent anywhere for it, and it comes first
//   the web     this server's search bridge when it has an engine set (search-bridge.mjs: BRAVE_API_KEY, or SEARXNG_URL for a SearXNG that merges several engines); else api.marginalia.nu,
//               an independent index of the small web, not a big-tech index. Which one answered is said on the page, and a bridge that fails is shown failing, and then Marginalia is asked and named as the fallback
//   articles    en.wikipedia.org, which can be read in the page (a result there opens as a clickable page)
// And below the results, the same words as a search on Startpage, DuckDuckGo or Brave: in the desktop app they open in its real Chromium Browser, elsewhere in a tab of the browser around the app (they cannot be framed).
// Said on the page itself: where each lane came from, and who was sent the words. Every call goes through webcache.js: kept on this device, disclosed, and shown from here when the site cannot be reached.
//
// A result opens where a result opens anywhere else in the app: in the Browser, in a new tab there, or, for an article, as a page you can click. The calls, the reading of what comes back, and the markup are plain
// functions of what they are given and are tested without a page.
'use strict';

const SP_COUNT = 10;   // typed gap: a hand-set number of results asked of each source
const SP_SPACE = 6;    // typed gap: a hand-set number of things from the space listed above the web
const SP_PRIVATE = { startpage: 'Startpage', duckduckgo: 'DuckDuckGo', brave: 'Brave Search' };   // typed gap: the engines offered as "search this on", the ones that say they do not follow who asked (the owner named Startpage; the rest of the Browser's list are not offered here)
const SP_WAIT = 8000;  // typed gap: a hand-set time the results page waits for one source (Marginalia's public key is shared and is sometimes slow)
const SP_WEB = 'https://api.marginalia.nu/public/search/', SP_WIKI = 'https://en.wikipedia.org/w/api.php?action=query&list=search&format=json&origin=*&srlimit=' + SP_COUNT + '&srsearch=';
const spEntities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
/** text out of a snippet that carries markup (Wikipedia marks the words it matched): the tags go, the character references are read */
const spPlain = (s) => String(s || '').replace(/<[^>]*>/g, '').replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => { if (e[0] === '#') { const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m; } return Object.prototype.hasOwnProperty.call(spEntities, e.toLowerCase()) ? spEntities[e.toLowerCase()] : m; }).replace(/\s+/g, ' ').trim();   // regex-ok: markup and character references, not language
const spHost = (u) => { try { return new URL(u).host; } catch (e) { return ''; } };
/** the web results as the page draws them: only addresses a page may open, with the site and a plain description */
const spWebRows = (data) => ((data && data.results) || []).filter((r) => r && typeof r.url === 'string' && /^https?:\/\//i.test(r.url)).slice(0, SP_COUNT).map((r) => ({ url: r.url, title: spPlain(r.title) || spHost(r.url), site: spHost(r.url), description: spPlain(r.description) }));   // regex-ok: the scheme of an address
const spWikiRows = (data) => ((data && data.query && data.query.search) || []).slice(0, SP_COUNT).map((r) => ({ title: String(r.title), snippet: spPlain(r.snippet), url: 'https://en.wikipedia.org/wiki/' + encodeURIComponent(String(r.title).split(' ').join('_')) }));

/** this server's search bridge: which engines it has set. Asked once per page; null with a `why` when it cannot be asked (not paired, or this copy of the server has none). */
let SP_BRIDGE = null;
async function spBridge(f = (u, i) => fetch(u, i)) {
  if (SP_BRIDGE) return SP_BRIDGE;
  try {
    const r = await f('./search/state', { credentials: 'same-origin', cache: 'no-store', ...(typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? { signal: AbortSignal.timeout(SP_WAIT) } : {}) });
    SP_BRIDGE = r.ok ? await r.json() : { active: null, why: r.status === 401 ? 'open /pair/bridge on this server once, so this browser may use it' : 'this copy of the server has no search bridge' };
  } catch (e) { SP_BRIDGE = { active: null, why: 'no server is behind this page' }; }
  return SP_BRIDGE;
}
const spBase = () => (typeof location !== 'undefined' && location.href) || 'http://localhost/';

/** what is already in the space that the words name (the jump palette's own list), above everything from outside */
function spSpace(q) { try { return typeof jumpMatches === 'function' ? jumpMatches(q).slice(0, SP_SPACE) : []; } catch (e) { return []; } }

/** the web lane and the articles lane asked at once through the cache, and each reported the moment it answers (`progress(result)`), so the one that is quick is not held up by the one that is slow; one that fails does not
 *  take the other with it. { space, web, wiki, engine: { name, site, via?, fallback? }, errors: { web?, wiki? }, from: { web?, wiki? }, pending: { web, wiki } } */
async function spSearch(q, get = webGet, progress = () => {}, bridge = null) {
  const out = { space: spSpace(q), web: [], wiki: [], engine: null, errors: {}, from: {}, pending: { web: true, wiki: true } };
  const done = (key) => { out.pending[key] = false; progress(out); };
  const viaBridge = () => get(new URL('./search/web?q=' + encodeURIComponent(q), spBase()).href, { as: 'json', age: WEB_AGE.search, timeout: SP_WAIT, fetcher: (u, i) => fetch(u, { ...i, credentials: 'same-origin' }) }).then((r) => { out.web = spWebRows(r.data); out.from.web = r.from; out.engine = { name: r.data.engine.name, site: r.data.engine.site, via: r.data.via || [] }; });
  const marginalia = (fallback) => get(SP_WEB + encodeURIComponent(q) + '?count=' + SP_COUNT, { as: 'json', age: WEB_AGE.search, timeout: SP_WAIT }).then((r) => { out.web = spWebRows(r.data); out.from.web = r.from; out.engine = { name: 'the web index', site: 'api.marginalia.nu', via: [], fallback }; });
  const web = (bridge && bridge.active ? viaBridge().catch((e) => { out.errors.web = String((e && e.message) || e); return marginalia(true); }) : marginalia(false)).catch((e) => { out.errors.web = out.errors.web ? out.errors.web + '; ' + String((e && e.message) || e) : String((e && e.message) || e); }).then(() => done('web'));
  const wiki = get(SP_WIKI + encodeURIComponent(q), { as: 'json', age: WEB_AGE.search, timeout: SP_WAIT }).then((r) => { out.wiki = spWikiRows(r.data); out.from.wiki = r.from; }, (e) => { out.errors.wiki = String((e && e.message) || e); }).then(() => done('wiki'));
  await Promise.all([web, wiki]);
  return out;
}

/* ---- the page ---- */
let SP = null;   // { q, state: 'asking' | 'done', result }
const spEsc = (s) => (typeof esc === 'function' ? esc(s) : String(s));
const spAttr = (s) => spEsc(s);
const spRow = (title, onclick, data, site, note, extra = '') => '<div class="sp-r"><button type="button" class="sp-t" onclick="' + onclick + '" ' + data + '>' + spEsc(title) + '</button><div class="sp-u">' + spEsc(site) + '</div>' + (note ? '<div class="note">' + spEsc(note) + '</div>' : '') + extra + '</div>';
/** "search this on Startpage, DuckDuckGo, Brave": the same words on an engine's own page, which cannot be framed */
function spEngineChips() {
  const list = typeof BZC !== 'undefined' && BZC && BZC.SEARCH ? BZC.SEARCH : null; if (!list) return '';
  const real = typeof window !== 'undefined' && window.foldbaseHost && window.foldbaseHost.browser;
  const pick = typeof bzSetting === 'function' ? bzSetting('search') : null;   // the engine the person chose in the Browser's settings comes first, whichever it is
  const ids = [pick, ...Object.keys(SP_PRIVATE)].filter((id, i, a) => id && list[id] && a.indexOf(id) === i), nameOf = (id) => SP_PRIVATE[id] || id[0].toUpperCase() + id.slice(1);
  const chips = ids.map((id) => [id, nameOf(id)]).map(([id, name]) => '<button type="button" class="wchip" onclick="spEngine(this.dataset.id)" data-id="' + spAttr(id) + '" title="' + spAttr(real ? 'Open the results on ' + name + ' in the Browser' : 'Open the results on ' + name + ' in a tab of the browser around the app') + '">' + spEsc(name) + '</button>').join('');
  return chips ? '<div class="sp-eng"><small>Search this on</small>' + chips + '</div>' : '';
}
function spResultsHtml(sp) {
  if (!sp) return '';
  if (!sp.result) return spEngineChips() + '<p class="note" role="status">Searching…</p>';
  const r = sp.result, eng = r.engine, bridge = typeof SP_BRIDGE !== 'undefined' ? SP_BRIDGE : null;
  const waiting = Object.entries(r.pending || {}).filter(([, on]) => on).map(([k]) => (k === 'web' ? 'the web' : 'Wikipedia')), none = !r.space.length && !r.web.length && !r.wiki.length && !waiting.length;
  const space = r.space.map((x, n) => spRow(x.label, 'spSpaceRun(' + n + ')', '', x.hint, '')).join('');
  const web = r.web.map((x) => spRow(x.title, 'spOpen(this.dataset.u)', 'data-u="' + spAttr(x.url) + '"', x.site, x.description)).join('');
  const wiki = r.wiki.map((x) => spRow(x.title, 'readWikipedia(this.dataset.t)', 'data-t="' + spAttr(x.title) + '"', 'en.wikipedia.org', x.snippet, '<button type="button" class="b g" onclick="spOutside(this.dataset.u)" data-u="' + spAttr(x.url) + '">Open in a browser tab</button>')).join('');
  const errs = Object.entries(r.errors).map(([k, e]) => '<p class="note" role="status">' + (k === 'web' ? (eng && eng.fallback ? 'The search engine this server has set did not answer (' + spEsc(e) + '), so the independent web index was asked instead.' : 'The web could not be reached: ' + spEsc(e)) : 'Wikipedia could not be reached: ' + spEsc(e)) + '</p>').join('');
  const webTitle = eng ? (eng.site === 'api.marginalia.nu' ? 'From the web index' : 'From ' + spEsc(eng.name)) + (eng.via && eng.via.length ? ' <small>(' + spEsc(eng.via.join(', ')) + ')</small>' : '') : 'From the web';
  const sent = [eng && eng.site, r.wiki.length || !r.errors.wiki ? 'en.wikipedia.org' : ''].filter(Boolean);
  const where = (eng && eng.site === 'api.marginalia.nu'
    ? 'The web results are from api.marginalia.nu, an independent index of the small web, not from a big index: it finds different things (personal sites, essays, documentation) and fewer of the rest.' + (bridge && !bridge.active ? ' For mainstream results here, set BRAVE_API_KEY (Brave\u2019s own index) or SEARXNG_URL (a SearXNG you run, which merges several engines) on the server that runs this app, and restart it' + (bridge.why ? ' (' + spEsc(bridge.why) + ')' : '') + '. Startpage itself has no way for a program to ask it, so it is offered above as a page to open.' : '')
    : eng ? 'The web results came from ' + spEsc(eng.name) + ' (' + spEsc(eng.site) + '), asked by the server that runs this app, so the key or address for it never reaches this page.' : '')
    + ' The words you searched were sent to ' + sent.map(spEsc).join(' and ') + '; the answers are kept on this device. What is in your space was not sent anywhere.';
  return spEngineChips() + (waiting.length ? '<p class="note" role="status">Still asking ' + waiting.join(' and ') + '…</p>' : '') + errs
    + (r.space.length ? '<h4>In your space</h4>' + space : '') + (r.web.length ? '<h4>' + webTitle + '</h4>' + web : '') + (r.wiki.length ? '<h4>From Wikipedia (opens as a page you can click)</h4>' + wiki : '')
    + (none && !errs ? '<p class="note">Nothing came back for \u201c' + spEsc(sp.q) + '\u201d.</p>' : '')
    + '<h4>Where these come from</h4><p class="note">' + where + '</p>' + (typeof wpAsked === 'function' ? wpAsked(4) : '');
}
/** open the search page for what was typed, and ask */
async function openSearch(q) {
  const text = String(q || '').trim(); if (!text) return;
  let layer = document.getElementById('sp-layer'); if (!layer) { layer = document.createElement('div'); layer.id = 'sp-layer'; document.body.append(layer); }
  layer.hidden = false;
  layer.innerHTML = '<div class="pr-head"><button class="b g" aria-label="Close" onclick="closeSearch()">' + ic('arrow-left') + '</button><form class="sp-f" onsubmit="event.preventDefault();openSearch(this.q.value)">' + ic('magnifying-glass') + '<input name="q" type="text" value="' + spAttr(text) + '" aria-label="Search the space and the web" autocomplete="off"></form></div><div class="sp-body" id="sp-body"></div>';
  SP = { q: text, state: 'asking', result: { space: spSpace(text), web: [], wiki: [], engine: null, errors: {}, from: {}, pending: { web: true, wiki: true } } }; spPaint();   // what is here is shown at once: the web may take a long time to fail
  const show = (res) => { if (!SP || SP.q !== text) return; SP = { q: text, state: res.pending.web || res.pending.wiki ? 'asking' : 'done', result: res }; spPaint(); };   // a newer search replaces this one
  try { show(await spSearch(text, webGet, show, await spBridge())); } catch (e) { SP = { q: text, state: 'done', result: { space: [], web: [], wiki: [], engine: null, errors: { web: String((e && e.message) || e) }, from: {}, pending: { web: false, wiki: false } } }; spPaint(); }
}
function spPaint() { const b = document.getElementById('sp-body'); if (b) b.innerHTML = spResultsHtml(SP); }
function closeSearch() { const l = document.getElementById('sp-layer'); if (l) l.hidden = true; }
/** a result, in the app's own Browser (and the search page steps aside) */
function spOpen(url) { closeSearch(); if (typeof webGo === 'function') webGo(url); }
/** a thing from the space: the page steps aside and it opens as it would from the jump palette */
function spSpaceRun(n) { const x = SP && SP.result && SP.result.space[n]; if (!x) return; closeSearch(); if (typeof closeM === 'function') closeM(); x.run(); }
/** the same words on an engine's own page: in the desktop app's Browser (a real Chromium shows it); elsewhere it cannot be framed, so in a tab of the browser around the app */
function spEngine(id) {
  const list = typeof BZC !== 'undefined' && BZC && BZC.SEARCH, q = SP && SP.q; const pick = typeof bzSetting === 'function' ? bzSetting('search') : null; if (!q || !list || !list[id] || !(SP_PRIVATE[id] || id === pick)) return;   // an engine on the short list, or the one the person chose
  const url = list[id] + encodeURIComponent(q);
  if (window.foldbaseHost && window.foldbaseHost.browser && typeof webGo === 'function') { closeSearch(); webGo(url); } else spOutside(url);
}
/** a result in a tab of the browser around the app: only when you press for it */
function spOutside(url) { window.open(url, '_blank', 'noopener,noreferrer'); }
