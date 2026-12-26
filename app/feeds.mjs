// feeds.mjs: what a feed says, and where a site keeps its feed. No page and no network here: feeds-ui.js draws and fetches.
import { parseRss } from './automation.mjs';
import { htmlWords, tagsNamed, unentity } from './mime.mjs';

export const isFeed = (text) => /<(rss|feed|rdf:RDF)[\s>]/i.test(String(text).slice(0, 4000));   // regex-ok: XML element names
const web = (href, base) => { try { const u = new URL(href, base); return ['https:', 'http:'].includes(u.protocol) ? u.href : ''; } catch { return ''; } };
/** what the person typed, as an address; '' when it is not one */
export const siteAddress = (s) => { const t = String(s || '').trim().replace(/^feed:(\/\/)?/i, ''); const u = web(/^https?:\/\//i.test(t) ? t : `https://${t}`); return u && new URL(u).hostname.includes('.') ? u.replace(/^http:/i, 'https:') : ''; };   // regex-ok: an address scheme
const attr = (tag, name) => { const m = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag); return m ? unentity(m[1] ?? m[2] ?? m[3]) : ''; };   // regex-ok: HTML attributes
/** a feed's name as words: "NYT &gt; Top Stories" is "NYT > Top Stories". Also for a name kept before it was read so */
export const feedTitle = (t) => unentity(String(t || '')).trim();
/** what a followed feed is called; with no name its site, never its address, which can be a secret. A name kept before it was read as words ("NYT &gt; Top Stories") is shown as words */
export const feedName = (f) => { const t = feedTitle(f.title); if (t) return t; try { return new URL(f.url).hostname; } catch { return 'Feed'; } };
/** the feeds a page names in its head */
export function feedsIn(html, base) {
  return tagsNamed(html, 'link')
    .filter((t) => /\balternate\b/i.test(attr(t, 'rel')) && /^application\/(rss|atom)\+xml/i.test(attr(t, 'type')))   // regex-ok: HTML attribute values
    .map((t) => ({ url: web(attr(t, 'href'), base), title: attr(t, 'title') })).filter((f) => f.url);
}
/** what goes with a sound: its length, its chapters (Podlove), or the address of a file of them (Podcasting 2.0) */
const soundOf = (i, url) => {
  const file = attr(i.chapterFile, 'url'), chapters = i.chapters.map((t) => ({ t: seconds(attr(t, 'start')), title: attr(t, 'title') })).filter((c) => c.t !== null && c.title).slice(0, 300);
  return { secs: seconds(i.duration) || 0, chapters, chapterFile: file ? web(file, url).replace(/^http:/i, 'https:') : '' };   // regex-ok: an address scheme
};
/** "1:02:03", "02:03.5" or "123" as seconds, or null */
export function seconds(t) {
  const p = String(t ?? '').trim().split(':').map(Number); if (!String(t ?? '').trim() || p.length > 3 || p.some((n) => !Number.isFinite(n) || n < 0)) return null;
  return p.reduce((a, n) => a * 60 + n, 0);
}
/** does this address hold a secret, as a paid podcast's does: a password, or a long made-up word in it? Only its shape can be seen, so an address with a long id reads as one too */
export function secretAddress(url) {
  try {
    const u = new URL(url); if (u.username || u.password) return true;
    const made = (w, least) => w.length >= least && /[0-9]/.test(w) && /[a-z]/i.test(w) && !/[-_.]?[a-z]{3,}[-_.][a-z]{3,}/i.test(w);   // regex-ok: a key, not words
    return [...u.searchParams.values()].some((w) => made(w, 8)) || u.pathname.split('/').some((w) => made(w, 16));
  } catch { return false; }
}
/** -> { title, image, items: [{ id, title, link, date, text, audio, secs, chapters, chapterFile }] }, newest first */
export function readFeed(xml, url) {
  const f = parseRss(String(xml)), words = (s) => { const t = String(s || ''); return htmlWords(/<(p|br|div|li)\b/i.test(t) ? t.split('\n').map((x) => x.trim()).filter(Boolean).join(' ') : t).replace(/\n +/g, '\n').trim(); };   // regex-ok: a line break in markup is only a space
  const items = f.items.map((i) => { const at = new Date(i.date), link = web(i.link, url); return { id: i.guid || link || i.title, title: words(i.title) || 'Untitled', link, date: Number.isNaN(at.getTime()) ? '' : at.toISOString(), text: words(i.content || i.description), audio: i.audio ? web(i.audio, url) : '', ...(i.audio ? soundOf(i, url) : {}) }; });
  return { title: words(f.title) || new URL(url).hostname, image: feedImage(xml, url), items: items.sort((a, b) => (b.date || '').localeCompare(a.date || '')) };
}
/** follow a typed address to its feed: get(url) -> text */
export async function findFeed(typed, get) {
  const url = siteAddress(typed); if (!url) return null;
  const text = await get(url); if (isFeed(text)) return { url, ...readFeed(text, url) };
  for (const f of feedsIn(text, url).slice(0, 3)) { const t = await get(f.url).catch(() => ''); if (isFeed(t)) return { url: f.url, ...readFeed(t, f.url) }; }
  return null;
}
/** the feeds in an OPML file */
export const readOpml = (text) => [...String(text).matchAll(/<outline\b[^>]*>/gi)].map((m) => ({ url: siteAddress(attr(m[0], 'xmlUrl')), title: attr(m[0], 'title') || attr(m[0], 'text') })).filter((f) => f.url);   // regex-ok: XML element
/** a feed's own picture (a podcast's cover, else its channel's image or logo), as a full https address; '' when it gives none */
export function feedImage(xml, url) {
  const s = String(xml), low = s.toLowerCase(), first = [low.indexOf('<item'), low.indexOf('<entry')].filter((i) => i >= 0), end = first.length ? Math.min(...first) : s.length;
  const head = s.slice(0, end), lowHead = low.slice(0, end);
  const between = (open, close, from = 0) => { const a = lowHead.indexOf(open, from); if (a < 0) return ''; const b = lowHead.indexOf(close, a); return b < 0 ? '' : head.slice(a + open.length, b).replace('<![CDATA[', '').replace(']]>', '').replace(/&amp;/g, '&').trim(); };   // regex-ok: an XML entity
  const image = lowHead.indexOf('<image'), url0 = image >= 0 ? lowHead.indexOf('<url>', image) : -1, shut = lowHead.indexOf('</image>', image);
  const cover = tagsNamed(head, 'itunes:image').map((t) => attr(t, 'href')).find(Boolean) || (url0 >= 0 && (shut < 0 || url0 < shut) ? between('<url>', '</url>', image) : '') || between('<logo>', '</logo>') || between('<icon>', '</icon>');
  return cover ? web(cover, url).replace(/^http:/i, 'https:') : '';   // regex-ok: an address scheme
}
const showName = new Intl.Collator('en', { sensitivity: 'base', numeric: true });
/** the shows among the followed feeds: one for each feed with episodes, and one for each that could not be read and has nothing yet, as it may be one.
 *  feeds [{ id, title }], got Map id -> { items, err, image }, heard Set of 'feed|episode' keys, order 'last' (newest episode first) or 'name'
 *  -> [{ id, title, image, err, last, fresh, episodes: [{ ...item, key, feed, podcast }] }], each show's episodes newest first */
export function podcastShows(feeds, got, heard, order = 'last') {
  const out = [];
  for (const f of feeds) {
    const g = got.get(f.id) || { items: [] }, items = g.items || [];
    const name = feedName(f);
    const episodes = items.filter((i) => i.audio).slice(0, 60).map((i) => ({ ...i, key: f.id + '|' + i.id, feed: name, podcast: true, image: g.image || '' })).sort((a, b) => (b.date || '').localeCompare(a.date || ''));
    if (!episodes.length && !(g.err && !items.length)) continue;
    out.push({ id: f.id, title: name, image: g.image || '', err: g.err || '', last: (episodes[0] && episodes[0].date) || '', fresh: episodes.filter((i) => !heard.has(i.key)).length, episodes });
  }
  const byName = (a, b) => showName.compare(a.title, b.title) || a.id.localeCompare(b.id);
  return out.sort(order === 'name' ? byName : (a, b) => b.last.localeCompare(a.last) || byName(a, b));
}
/** the episode a show lists under this key, wherever it stands in its feed, so what a show lists is what opens */
export function showEpisode(feeds, got, key) {
  for (const s of podcastShows(feeds, got, new Set())) { const i = s.episodes.find((e) => e.key === key); if (i) return i; }
  return null;
}
