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
/** the feeds a page names in its head */
export function feedsIn(html, base) {
  return tagsNamed(html, 'link')
    .filter((t) => /\balternate\b/i.test(attr(t, 'rel')) && /^application\/(rss|atom)\+xml/i.test(attr(t, 'type')))   // regex-ok: HTML attribute values
    .map((t) => ({ url: web(attr(t, 'href'), base), title: attr(t, 'title') })).filter((f) => f.url);
}
/** -> { title, items: [{ id, title, link, date, text, audio }] }, newest first */
export function readFeed(xml, url) {
  const f = parseRss(String(xml)), words = (s) => { const t = String(s || ''); return htmlWords(/<(p|br|div|li)\b/i.test(t) ? t.split('\n').map((x) => x.trim()).filter(Boolean).join(' ') : t).replace(/\n +/g, '\n').trim(); };   // regex-ok: a line break in markup is only a space
  const items = f.items.map((i) => { const at = new Date(i.date), link = web(i.link, url); return { id: i.guid || link || i.title, title: words(i.title) || 'Untitled', link, date: Number.isNaN(at.getTime()) ? '' : at.toISOString(), text: words(i.content || i.description), audio: web(i.audio, url) && i.audio ? web(i.audio, url) : '' }; });
  return { title: words(f.title) || new URL(url).hostname, items: items.sort((a, b) => (b.date || '').localeCompare(a.date || '')) };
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
