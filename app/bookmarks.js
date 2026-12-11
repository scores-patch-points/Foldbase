// bookmarks.js: bookmarks on the home page, brought in from any browser, and saved from here. The bookmarks themselves are the Browser's own (browser-core.mjs: `browse+` entries of kind bm in the space, so every
// device and surface that holds the space sees them): this file only adds three ways to reach them from the home page, and writes through the Browser's own writer, never a second one.
//
//   Bring in    a bookmarks file exported from Chrome, Brave, Edge, Firefox or Safari (the one old format they all write: a nested list of folders and links). Folders become the bookmark's folder, as a path.
//               Anything already bookmarked is skipped, and anything that is not a web address (javascript:, file:, a place in the browser's own pages) is left out and counted, not hidden.
//   Save        one address, with a title if you give one.
//   Widgets     the home page's cards: a search box (an address or a search of the web) and the bookmarks. More cards can be added the same way: a function that returns a card.
//
// Reading the file and choosing what to write are plain functions of what they are given and are tested without a page; the glue reads the page's own names when called.
'use strict';


const bmEntities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const bmDecode = (s) => String(s).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {   // regex-ok: the character references of the bookmarks file format
  if (e[0] === '#') { const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m; }
  return Object.prototype.hasOwnProperty.call(bmEntities, e.toLowerCase()) ? bmEntities[e.toLowerCase()] : m;
});
const bmStrip = (s) => bmDecode(String(s).replace(/<[^>]*>/g, '')).replace(/\s+/g, ' ').trim();   // regex-ok: markup in the bookmarks file format, not language

/** the links in a bookmarks file, as [{ url, title, folder }]: folder is the path of the folders it sits in, joined with " / ". Reads the format every browser writes: nested <DL> lists, <H3> for a folder, <A HREF> for a link. */
function bmParse(html) {
  const out = [], path = []; let name = '';
  const tag = /<(\/?)(h3|a|dl)\b([^>]*)>/gi;   // regex-ok: the tags of the bookmarks file format
  const src = String(html || ''); let m;
  while ((m = tag.exec(src))) {
    const close = m[1] === '/', kind = m[2].toLowerCase(), attrs = m[3];
    if (kind === 'dl') { if (close) path.pop(); else { path.push(name); name = ''; } continue; }
    if (close) continue;
    const end = src.toLowerCase().indexOf(kind === 'h3' ? '</h3' : '</a', tag.lastIndex); if (end < 0) continue;
    const inner = bmStrip(src.slice(tag.lastIndex, end));
    if (kind === 'h3') { name = inner; continue; }
    const href = /\bhref\s*=\s*("([^"]*)"|'([^']*)')/i.exec(attrs);   // regex-ok: an attribute of the bookmarks file format
    if (href) out.push({ url: bmDecode(href[2] !== undefined ? href[2] : href[3]).trim(), title: inner, folder: path.filter(Boolean).join(' / ') });
    tag.lastIndex = end;
  }
  return out;
}
/** what to write for a parsed file: the entries ({ op, body }) for links that are web addresses and not already bookmarked, and the counts of what was not written. `write` is the Browser's writer (browser-core.mjs write.bookmark). */
function bmPlan(links, have, write) {
  const seen = new Set(have), entries = []; let dup = 0, refused = 0;
  for (const l of links) {
    const e = write.bookmark({ url: l.url, title: l.title, folder: l.folder });
    if (!e) { refused++; continue; }
    if (seen.has(e.body.url)) { dup++; continue; }
    seen.add(e.body.url); entries.push(e);
  }
  return { entries, skipped: dup, refused };
}

/* ---- the page ---- */
const bmEsc = (s) => (typeof esc === 'function' ? esc(s) : String(s));
/** the bookmarks in the space, newest first */
function bmAll() { try { return BZC.fold(ENGINE.view()).bookmarks.slice().sort((a, b) => (b.ts || 0) - (a.ts || 0)); } catch (e) { return []; } }
async function bmImportText(html) {
  if (!BZC) throw new Error('the Browser\'s code is not loaded yet');
  const links = bmParse(html), plan = bmPlan(links, bmAll().map((b) => b.url), BZC.write);
  for (const e of plan.entries) await appendQ(e.op, e.body);
  return { found: links.length, added: plan.entries.length, skipped: plan.skipped, refused: plan.refused };
}
function bmPickFile() {
  let i = document.getElementById('bmfile'); if (!i) { i = document.createElement('input'); i.type = 'file'; i.id = 'bmfile'; i.accept = '.html,.htm,text/html'; i.hidden = true; i.setAttribute('aria-label', 'Bookmarks file'); document.body.appendChild(i); }
  i.onchange = async () => { const f = i.files[0]; i.value = ''; if (!f) return; try { const r = await bmImportText(await f.text()); const msg = 'Brought in ' + r.added + ' of ' + r.found + ' bookmarks' + (r.skipped ? ', ' + r.skipped + ' already here' : '') + (r.refused ? ', ' + r.refused + ' were not web addresses' : '') + '.'; if (typeof snack === 'function') snack(msg); }
    catch (e) { alert('Could not read that file: ' + (e && e.message || e)); } };
  i.click();
}
function searchWidgetHtml() {
  return '<section class="wcard wsearch" aria-label="Search"><form onsubmit="event.preventDefault();webGo(this.q.value);this.q.value=\'\'">' + ic('magnifying-glass') + '<input name="q" type="text" aria-label="Search the web or enter an address" placeholder="Search the web or enter an address" autocomplete="off"></form></section>';
}
/** the cards on the home page: a function for each, so another card is one more line here */
const HOME_WIDGETS = [searchWidgetHtml];
function homeWidgetsHtml() { try { return '<div class="widgets">' + HOME_WIDGETS.map((w) => w()).join('') + '</div>'; } catch (e) { return ''; } }
