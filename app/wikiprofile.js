// wikiprofile.js: what Wikipedia and Wikidata say about a name on a page you are reading, and a way to say "this is that", which connects the pages that have it.
//
// THE RULES ARE HOLODECK'S (holodeck-lookup.js, holodeck-links.js), kept:
//   NOTHING GOES OUT UNASKED. A name is looked up only when you press the button on it, and the button says what will be sent.
//   EVERY CALL IS DISCLOSED. The panel lists what was asked, of which site, and whether it came from here (webcache.js).
//   WHAT COMES BACK IS A WITNESS. It is shown as a candidate, with where it came from, and never decides anything: Wikidata may score or confirm, never be required, and a name is not an identity.
//   THE PERSON IS THE ORACLE. Holodeck's identity gate refused namesakes by matching word lists of English (what a descriptor is, what a place is). That is a pattern over language, which this repo forbids (the reader reads
//   language), and the archive's own measurement of binding by name is poor. So nothing is bound automatically. Each candidate is shown with its CORROBORATION, which the reader measures: the names it finds in the
//   candidate's own description and summary that are also names on this page. That is shown, and you choose "Use this" or not.
//
// A CONFIRMED NAME CONNECTS PAGES. "Use this" keeps, on this device, that this name (in the reader's normal form) is that Wikidata item. A page that has any name bound to the same item then appears in the panel of
// every other name bound to it: "Babbage" and "Charles Babbage" are joined by what you confirmed, not by how they are spelled. "Not this" takes it back.
//
// The calls, the corroboration and the keeping of choices are plain functions of what they are given and are tested without a page; the glue reads the page's own names when called.
'use strict';

const WP_WIKIDATA = 'https://www.wikidata.org/w/api.php', WP_SUMMARY = 'https://en.wikipedia.org/api/rest_v1/page/summary/';
const WP_CANDIDATES = 5;   // typed gap: a hand-set number of candidates asked for, the first few a search returns

/** the candidates a search of Wikidata gives for a name: [{ id, label, description, url }]. Through the cache; the name is all that goes. */
async function wpSearch(name, get = webGet) {
  const u = WP_WIKIDATA + '?action=wbsearchentities&format=json&origin=*&language=en&uselang=en&type=item&limit=' + WP_CANDIDATES + '&search=' + encodeURIComponent(name);
  const got = await get(u, { as: 'json', age: WEB_AGE.search });
  return { from: got.from, at: got.at, candidates: ((got.data && got.data.search) || []).filter((c) => c && /^Q\d+$/.test(c.id)).map((c) => ({ id: c.id, label: String(c.label || c.id), description: String(c.description || ''), url: 'https://www.wikidata.org/wiki/' + c.id })) };   // regex-ok: the shape of a Wikidata item id
}
/** the English Wikipedia article title of a Wikidata item, when it has one */
async function wpTitleOf(id, get = webGet) {
  const u = WP_WIKIDATA + '?action=wbgetentities&format=json&origin=*&props=sitelinks&sitefilter=enwiki&ids=' + encodeURIComponent(id);
  const got = await get(u, { as: 'json', age: WEB_AGE.summary }), e = got.data && got.data.entities && got.data.entities[id], link = e && e.sitelinks && e.sitelinks.enwiki;
  return link && link.title ? String(link.title) : null;
}
/** a Wikipedia article's summary: { title, description, extract, image, url } */
async function wpSummary(title, get = webGet) {
  const got = await get(WP_SUMMARY + encodeURIComponent(String(title).split(' ').join('_')), { as: 'json', age: WEB_AGE.summary }), d = got.data || {};
  return { from: got.from, at: got.at, title: String(d.title || title), description: String(d.description || ''), extract: String(d.extract || ''), image: (d.thumbnail && d.thumbnail.source) || '', url: (d.content_urls && d.content_urls.desktop && d.content_urls.desktop.page) || '' };
}

/** how much of a candidate's own words the page shares: the names the reader finds in `text` (the candidate's description and summary) that are also names on this page. Shown beside the candidate, never decisive. */
function wpCorroboration(text, pageNames, K, key) {
  if (!text || !pageNames.length) return { shared: [], n: 0 };
  const there = new Set(pageNames.map(key)), s = K.splitSentences(String(text)), mine = K.extractSurfaces(s).map((x) => x.surface), shared = [...new Set(mine.filter((n) => there.has(key(n))))];
  return { shared, n: shared.length };
}

/* ---- what the person confirmed, on this device ---- */
let WP_MEM = {};
function wpBinds() { return WP_MEM; }
function wpSaveBinds(v) { WP_MEM = v; const k = typeof prKept === 'function' ? prKept() : null; if (k) k.keepNote('binds', v).catch(() => {}); }   // in this Foldbase's own sealed store (readings.mjs)
/** bring back what was confirmed */
async function wpLoad(kept) { const v = await kept.note('binds').catch(() => null); if (v && typeof v === 'object' && !Array.isArray(v)) WP_MEM = v; }
/** "Use this": the name (in the reader's normal form) is that item. `page` is where it was confirmed, kept so the choice can be explained later. */
function wpBind(key, entity, page) { const all = Object.assign({}, wpBinds()); all[key] = { id: entity.id, label: String(entity.label).slice(0, 120), description: String(entity.description || '').slice(0, 200), page: String(page || '').slice(0, 120), at: Date.now() }; wpSaveBinds(all); return all[key]; }
function wpUnbind(key) { const all = Object.assign({}, wpBinds()); delete all[key]; wpSaveBinds(all); }
const wpBound = (key) => wpBinds()[key] || null;
/** the items any of these names are bound to */
const wpBoundIds = (keys) => [...new Set(keys.map((k) => (wpBinds()[k] || {}).id).filter(Boolean))];
/** every name bound to an item: [{ key, label }] */
const wpNamesFor = (id) => Object.entries(wpBinds()).filter(([, v]) => v.id === id).map(([key, v]) => ({ key, label: v.label }));

/* ---- the panel ---- */
let WP = null;   // { surface, state: 'idle'|'asking'|'done'|'failed', candidates, error, summaries: { id: summary } }
const wpEsc = (s) => (typeof esc === 'function' ? esc(s) : String(s));
const wpAsked = (n = 5) => webLog().slice(-n).map((x) => '<div class="note">' + wpEsc(x.site) + ' · ' + wpEsc(x.how === 'network' ? 'asked' : x.how === 'cache' ? 'from here' : x.how === 'cache-older' ? 'older copy from here' : 'could not be reached') + '<br><small>' + wpEsc(x.what.slice(0, 90)) + '</small></div>').join('');
/** the section of a name's panel that is about the outside: the button, the candidates with their corroboration, or what was confirmed */
function wpSectionHtml(P, read) {
  if (!P || !P.surface) return '';
  const key = read.key(P.surface), bound = wpBound(key), here = WP && WP.surface === P.surface ? WP : null, q = wpEsc(P.surface).split("'").join('&#39;');
  if (bound) {
    const same = wpNamesFor(bound.id).filter((n) => n.key !== key), s = WP && WP.summaries && WP.summaries[bound.id];
    return '<h4>On Wikipedia</h4><p><b>' + wpEsc(bound.label) + '</b> <small>' + wpEsc(bound.id) + '</small></p><p class="note">' + wpEsc(bound.description) + '</p>' + (s ? '<p class="note">' + wpEsc(s.extract.slice(0, 400)) + (s.extract.length > 400 ? '…' : '') + '</p>' : '<button class="b" onclick="wpShowSummary(\'' + wpEsc(bound.id) + '\')">Show the summary</button>')
      + '<p class="note">Confirmed by you on this device.' + (same.length ? ' Also: ' + same.map((n) => wpEsc(n.key)).join(', ') + '.' : '') + '</p><button class="b g" onclick="wpUnbindPick()">Not this</button> <a class="b g" href="' + wpEsc('https://www.wikidata.org/wiki/' + bound.id) + '" target="_blank" rel="noopener noreferrer">Open</a>';
  }
  if (!here || here.state === 'idle') return '<h4>On Wikipedia</h4><button class="b" onclick="wpLookupPick()">' + ic('magnifying-glass') + ' Look up “' + wpEsc(P.surface) + '”</button><p class="note">This sends “' + wpEsc(P.surface) + '” to wikidata.org. Nothing is sent until you press it, and the answer is kept on this device.</p>';
  if (here.state === 'asking') return '<h4>On Wikipedia</h4><p class="note" role="status">Asking wikidata.org…</p>';
  if (here.state === 'failed') return '<h4>On Wikipedia</h4><p class="note" role="status">Could not look it up: ' + wpEsc(here.error) + '</p><button class="b" onclick="wpLookupPick()">Try again</button>' + wpAsked(2);
  const list = here.candidates.length ? here.candidates.map((c, i) => {
    const co = c.corroboration || { shared: [], n: 0 };
    return '<div class="wp-c"><b>' + wpEsc(c.label) + '</b> <small>' + wpEsc(c.id) + '</small><div class="note">' + wpEsc(c.description || 'no description') + '</div><div class="note">' + (co.n ? 'Shares ' + co.n + (co.n === 1 ? ' name' : ' names') + ' with this page: ' + co.shared.map(wpEsc).join(', ') + '.' : 'Shares no name with this page.') + '</div>'
      + '<button class="b" onclick="wpUsePick(' + i + ')">Use this</button> <a class="b g" href="' + wpEsc(c.url) + '" target="_blank" rel="noopener noreferrer">Open</a></div>';
  }).join('') : '<p class="note">Wikidata has nothing under that name.</p>';
  return '<h4>On Wikipedia</h4><p class="note">Candidates, not confirmed. The share of names is what the reader finds in their descriptions that is also on this page; it is not a decision. You choose.' + (here.from === 'cache' ? ' (Kept from an earlier look.)' : '') + '</p>' + list + '<h4>What was asked</h4>' + wpAsked();
}
async function wpLookup(surface) {
  const read = PR.read; WP = { surface, state: 'asking', candidates: [], error: '', summaries: (WP && WP.summaries) || {} }; prRepaint();
  try {
    const found = await wpSearch(surface), names = PR.read.surfaces.map((s) => s.surface).filter((n) => n !== surface);
    for (const c of found.candidates) c.corroboration = wpCorroboration(c.description, names, window.KhoraText, read.key);   // the description is all there is before one is chosen: no further call until asked
    WP = { surface, state: 'done', candidates: found.candidates, from: found.from, error: '', summaries: WP.summaries };
  } catch (e) { WP = { surface, state: 'failed', candidates: [], error: String((e && e.message) || e), summaries: (WP && WP.summaries) || {} }; }
  prRepaint();
}
function wpLookupPick() { const n = prPicked(); if (n) wpLookup(n); }
function wpUsePick(i) {
  if (!WP || !WP.candidates[i] || !PR) return; const c = WP.candidates[i];
  wpBind(PR.read.key(WP.surface), c, PR.title); prRemember(PR.title, PR.source, PR.read, PR.out); prRepaint();
}
function wpUnbindPick() { const n = prPicked(); if (n) { wpUnbind(PR.read.key(n)); prRemember(PR.title, PR.source, PR.read, PR.out); prRepaint(); } }
async function wpShowSummary(id) {
  try { const title = await wpTitleOf(id); if (!title) { WP.summaries[id] = { extract: 'This item has no English Wikipedia article.' }; } else { WP.summaries[id] = await wpSummary(title); } } catch (e) { WP.summaries[id] = { extract: 'Could not load the summary: ' + ((e && e.message) || e) }; }
  prRepaint();
}
