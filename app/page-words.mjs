// page-words.mjs: a web page as its words, small enough for radio. Used by a person's own home node to read a page for their other device
// (lxmf-bot.mjs `read`). Fetched with fetchurl.mjs (no private addresses). Nothing is kept: no copy, no list of addresses.
import { fetchUrl } from './fetchurl.mjs';

export const WORDS_MAX = 4096, PIECE = 280, PAGE_MAX = 2 * 1048576;   // typed gap: bytes of words sent back, per piece (one Reticulum packet is 500 bytes, LXMF adds about 112), and the most of a page fetched

const point = (n) => (Number.isInteger(n) && n >= 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '\ufffd');   // a number no character has: the replacement mark
/** the text of an HTML page: markup, scripts and styles left out. A walk over the markup, not a reading of language. */
export function htmlText(html) {
  const s = String(html), low = s.toLowerCase(); let out = '', i = 0;   // lower-cased once: per tag it made long pages quadratic
  const skip = ['script', 'style', 'noscript', 'svg', 'template'];
  while (i < s.length) {
    const lt = s.indexOf('<', i);
    if (lt < 0) { out += s.slice(i); break; }
    out += s.slice(i, lt);
    const gt = s.indexOf('>', lt); if (gt < 0) break;
    const tag = s.slice(lt + 1, gt).trim().toLowerCase(), close = tag[0] === '/', name = (close ? '/' : '') + tag.slice(close ? 1 : 0).split(/[\s/]/)[0];   // regex-ok: markup
    if (tag.startsWith('!--')) { const end = s.indexOf('-->', lt); i = end < 0 ? s.length : end + 3; continue; }
    if (skip.includes(name)) { const end = low.indexOf(`</${name}`, gt); i = end < 0 ? s.length : s.indexOf('>', end) + 1 || s.length; continue; }
    if (['p', 'div', 'br', 'li', 'tr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', '/p', '/div', '/li', '/tr', '/h1', '/h2', '/h3', 'title', '/title'].includes(name)) out += '\n';
    i = gt + 1;
  }
  const ent = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
  out = out.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => (e[0] === '#' ? point(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ent[e.toLowerCase()] ?? m));   // regex-ok: HTML entities
  return out.split('\n').map((l) => l.replace(/[ \t\r\f\v]+/g, ' ').trim()).filter(Boolean).join('\n');   // regex-ok: whitespace
}

/** cut to at most `max` UTF-8 bytes, never inside a character */
export function cutBytes(text, max) {
  const b = Buffer.from(text, 'utf8'); if (b.length <= max) return text;
  let n = max; while (n > 0 && (b[n] & 0xc0) === 0x80) n--; return b.subarray(0, n).toString('utf8');
}
/** split into pieces of at most `size` UTF-8 bytes each */
export function splitBytes(text, size) {
  const out = []; let rest = text;
  while (rest.length) { const p = cutBytes(rest, size); out.push(p); rest = rest.slice(p.length); }
  return out;
}

/** -> { text, cut } the words of one page, at most `max` bytes. Throws with words a person can read. */
export async function pageWords(url, { fetch, allowPrivate = false, max = WORDS_MAX } = {}) {
  const r = await fetchUrl(url, { fetch, allowPrivate, max: PAGE_MAX });
  const raw = new TextDecoder('utf-8', { fatal: false }).decode(r.bytes);
  let text;
  if (r.type === 'text/html' || r.type === 'application/xhtml+xml') text = htmlText(raw);
  else if (r.type.startsWith('text/')) text = raw.trim();
  else throw new Error('that is not a page of words, so it is not sent over radio');
  const cut = cutBytes(text, max);
  return { text: cut, cut: cut.length < text.length };
}
