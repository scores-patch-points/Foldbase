// publish-site.mjs: a person's public website, built from what they explicitly made public and from nothing else.
// Publishing cannot be taken back, so the rule holds by construction, not by a filter: "Make public" writes a COPY of what a page says right
// then (a 'site-page=' entry), and buildSite() reads only those copies and the site's name and domain. It has no path to a document's words,
// a table, a file or a comment. Editing a page afterwards changes nothing public until the person approves it again. Every doubt is resolved
// toward private: an undone approval, an undone "make private", an approval that had not seen a "make private" from another device.
// The preview is drawn by the same builder, so what is shown is what goes out.
import { deadSet } from './history.mjs';

const KINDS = new Set(['doc', 'note']);
const BLOCKS = new Set(['p', 'h1', 'h2', 'li', 'ol', 'todo', 'quote']);
const TITLE_MAX = 200;

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" };
const unent = (s) => String(s).replace(/&(amp|lt|gt|quot|#39);/g, (_, n) => ENTITIES[n]);   // regex-ok: HTML entities
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));   // regex-ok: HTML escaping

/* ---- what a paragraph may carry ---- */
const MARKS = ['b', 'i', 'u', 's', 'code'];
const LINKS = new Set(['http:', 'https:', 'mailto:']);
const linkOf = (href) => { try { return LINKS.has(new URL(href).protocol) ? href : null; } catch { return null; } };

/** the marks the editor writes (bold, italic, underline, strike, code, line break, link) and nothing else: any other tag is shown as text */
export function safeInline(html) {
  const s = String(html ?? ''), open = [];
  let out = '', from = 0, i = 0;
  const text = (to) => { out += esc(unent(s.slice(from, to))); };
  while ((i = s.indexOf('<', i)) >= 0) {
    const end = s.indexOf('>', i);
    if (end < 0) break;
    const tag = s.slice(i + 1, end);
    let made = null;
    if (tag === 'br') made = '<br>';
    else if (MARKS.includes(tag)) { made = `<${tag}>`; open.push([tag, `</${tag}>`]); }
    else if (tag.startsWith('a href="') && tag.indexOf('"', 8) >= 0) {
      const href = linkOf(unent(tag.slice(8, tag.indexOf('"', 8))));
      made = href ? `<a href="${esc(href)}" rel="noopener">` : '';   // a link elsewhere than the web or mail keeps its words and loses the link
      open.push(['a', href ? '</a>' : '']);
    } else if (tag[0] === '/' && open.some(([name]) => name === tag.slice(1))) {
      made = '';
      for (let last = null; last !== tag.slice(1);) { const [name, close] = open.pop(); made += close; last = name; }
    }
    if (made === null) { i += 1; continue; }
    text(i);
    out += made;
    i = from = end + 1;
  }
  text(s.length);
  while (open.length) out += open.pop()[1];
  return out;
}

const blockOf = (t, html, done) => ({ t: BLOCKS.has(t) ? t : 'p', html: safeInline(html), ...(t === 'todo' ? { done: !!done } : {}) });
const pageOf = (title, blocks) => {
  const kept = blocks.slice();
  while (kept.length && !kept.at(-1).html) kept.pop();
  return { title: String(title ?? '').trim().slice(0, TITLE_MAX), blocks: kept };
};
/** a document as the app holds it -> what would go out: its title and its paragraphs. No comments, voice notes, files or history. */
export const snapshotOf = (doc) => pageOf(doc?.title, (doc?.blocks || []).map((b) => blockOf(b.t, b.h != null ? b.h : esc(b.x).split('\n').join('<br>'), b.done)));
/** a page as it came from an entry or a link, made safe again */
export const cleanPage = (body) => pageOf(body.title, (Array.isArray(body.blocks) ? body.blocks : []).map((b) => blockOf(b?.t, b?.html, b?.done)));
/** has the document changed since it was approved? Both are rebuilt first: an entry comes back with its keys in whatever order the log keeps them */
export const changed = (page, doc) => JSON.stringify(cleanPage(snapshotOf(doc))) !== JSON.stringify(cleanPage(page));

/* ---- keys must never go out ---- */
// Publishing a link that opens the space, or a key, hands it to strangers for good. This reads formats, not words: it catches these, not every secret.
const SECRETS = [
  [/eodb-join:|#(join|pjoin|file)=|#p=[\w-]{8}/i, 'a link that opens your space'],   // regex-ok: Foldbase's own link formats
  [/eok_[\w-]{8}/, 'an API key'],                                                    // regex-ok: a key format
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, 'a private key'],                           // regex-ok: a key file format
];
export function secretsIn(page) {
  const all = [page.title, ...page.blocks.flatMap((b) => [unent(b.html), unent(b.html.replace(/<[^>]*>/g, ''))])].join('\n');   // regex-ok: stripping the tags made above
  return SECRETS.filter(([format]) => format.test(all)).map(([, what]) => what);
}

/* ---- names and domains ---- */
const KEPT = /[\p{L}\p{M}\p{N}]/u;   // regex-ok: the characters a file name keeps
export function slugOf(title) {
  const s = [...String(title ?? '').normalize('NFC').toLowerCase()].map((c) => (KEPT.test(c) ? c : ' ')).join('').split(' ').filter(Boolean).join('-').slice(0, 60);
  return s.endsWith('-') ? s.slice(0, -1) : s;
}
const nameOk = (n) => typeof n === 'string' && n !== '' && n !== '404' && n === slugOf(n);

const LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;   // regex-ok: a domain label
const DIGITS = /^[0-9]+$/;                              // regex-ok: a number
/** what a person typed -> { domain } (empty when nothing was typed) or { error } */
export function checkDomain(typed) {
  let s = String(typed ?? '').trim().toLowerCase();
  if (!s) return { domain: '' };
  let u;
  try { u = new URL(s.includes('://') ? s : `http://${s}`); } catch { return { error: 'That is not a domain.' }; }
  if (u.port || u.username || u.password || u.search || u.hash || u.pathname !== '/') return { error: 'Type the domain alone, like example.com.' };
  const host = u.hostname.endsWith('.') ? u.hostname.slice(0, -1) : u.hostname, labels = host.split('.');
  if (labels.length < 2 || host.length > 253 || !labels.every((l) => LABEL.test(l)) || DIGITS.test(labels.at(-1))) return { error: 'That is not a domain.' };
  if (host === 'github.io' || host.endsWith('.github.io')) return { error: 'Type your own domain, not a github.io address.' };
  return { domain: host };
}

/* ---- the site, folded from the log ---- */
export function foldSite(entries) {
  const dead = deadSet(entries), exists = new Set(), marks = new Map(), used = new Set();
  let settings = { title: '', domain: '', sent: [] };
  for (const e of entries) {
    const b = e.body;
    if (!b) continue;
    if (e.op === 'doc+' && !dead.has(e.id)) exists.add(b.id);
    else if (e.op === 'site=' && !dead.has(e.id)) settings = { title: String(b.title ?? '').trim().slice(0, TITLE_MAX), domain: String(b.domain ?? ''), sent: (Array.isArray(b.sent) ? b.sent : []).filter((f) => typeof f === 'string') };
    else if (e.op === 'site-page=' && typeof b.doc === 'string') {
      if (!marks.has(b.doc)) marks.set(b.doc, []);
      marks.get(b.doc).push(e);
      if (b.public === true && nameOk(b.name)) used.add(b.name);
    }
  }
  const pages = [];
  for (const [doc, list] of marks) {
    const last = list.at(-1), saw = new Set(Array.isArray(last.body.saw) ? last.body.saw : []);
    if (dead.has(last.id) || last.body.public !== true || !nameOk(last.body.name) || !exists.has(doc)) continue;
    if (list.some((e) => e.body.public !== true && !saw.has(e.id))) continue;
    pages.push({ doc, name: last.body.name, ...cleanPage(last.body) });
  }
  return { settings, pages, marks, used };
}

/** what of `doc` may go out, on a website or by link. Throws, with words for the person, when it must not. */
export function checkedPage(doc) {
  if (!doc || !KINDS.has(doc.kind || 'doc')) throw new Error('Only a document or a note can be made public.');
  const page = snapshotOf(doc), found = secretsIn(page);
  if (found.length) throw new Error(`This cannot be made public: it contains ${found.join(' and ')}.`);
  if (!page.title && !page.blocks.length) throw new Error('This page is empty.');
  return page;
}
/** the body of the entry that makes `doc` public on the website as it stands now */
export function approve(entries, doc, now = Date.now()) {
  const page = checkedPage(doc), { marks, pages } = foldSite(entries), mine = marks.get(doc.id) || [];
  const taken = new Set(pages.filter((p) => p.doc !== doc.id).map((p) => p.name));
  // a page keeps its address, even after being private for a while; the first public page is the home page
  const had = mine.findLast((e) => e.body.public === true && nameOk(e.body.name))?.body.name;
  let name = had && !taken.has(had) ? had : !taken.has('index') ? 'index' : null;
  if (!name) {
    const base = slugOf(page.title) || 'page';
    name = base;
    for (let n = 2; taken.has(name) || name === 'index' || name === '404'; n++) name = `${base}-${n}`;
  }
  // `after` names the mark before this one, so that saying the same thing again is never read as the same entry (and dropped)
  return { doc: doc.id, public: true, name, title: page.title, blocks: page.blocks, saw: mine.filter((e) => e.body.public !== true).map((e) => e.id), after: mine.at(-1)?.id || null, at: now };
}
/** the body of the entry that takes `doc` out of the site */
export const withdraw = (entries, doc, now = Date.now()) => ({ doc: doc.id, public: false, after: foldSite(entries).marks.get(doc.id)?.at(-1)?.id || null, at: now });

/* ---- pages ---- */
export const PAGE_CSS = 'body{margin:0 auto;max-width:42rem;padding:1.5rem 1rem 4rem;font:18px/1.6 system-ui,sans-serif;color:#1d1d1b;background:#fff;overflow-wrap:anywhere}' +
  'nav{display:flex;flex-wrap:wrap;gap:.25rem 1rem;font-size:.9rem;margin-bottom:2rem}nav a[aria-current]{font-weight:600}a{color:#1a5fb4}' +
  'blockquote{margin:1rem 0;padding-left:1rem;border-left:3px solid #ccc}ul.todo{list-style:none;padding-left:.25rem}code{font-family:ui-monospace,Menlo,monospace}' +
  '@media(prefers-color-scheme:dark){body{background:#121212;color:#e8e8e6}a{color:#8ab4f8}blockquote{border-color:#444}}';
// no script, no outside request and no form can run on a page, whatever is in it
const POLICY = "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'";

function bodyOf(blocks) {
  let out = '', list = null;
  const close = () => { if (list) out += list === 'ol' ? '</ol>' : '</ul>'; list = null; };
  for (const b of blocks) {
    if (b.t === 'li' || b.t === 'ol' || b.t === 'todo') {
      if (list !== b.t) { close(); list = b.t; out += b.t === 'ol' ? '<ol>' : b.t === 'todo' ? '<ul class="todo">' : '<ul>'; }
      out += `<li>${b.t === 'todo' ? (b.done ? '☑ ' : '☐ ') : ''}${b.html}</li>`;
      continue;
    }
    close();
    if (!b.html) continue;
    const el = { h1: 'h2', h2: 'h3', quote: 'blockquote' }[b.t] || 'p';
    out += `<${el}>${b.html}</${el}>`;
  }
  close();
  return out;
}
/** a page's title and words as HTML: only the marks safeInline writes */
export const contentOf = ({ title, blocks }) => `${title ? `<h1>${esc(title)}</h1>` : ''}${bodyOf(blocks)}`;
function htmlOf({ title, blocks }, { site, nav, here }) {
  const head = [title, site].filter((x, i, all) => x && all.indexOf(x) === i).join(' · ');
  const links = nav.length > 1 ? `<nav>${nav.map((n) => `<a href="${encodeURIComponent(n.file)}"${n.file === here ? ' aria-current="page"' : ''}>${esc(n.title || n.file)}</a>`).join('')}</nav>\n` : '';
  return `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="${POLICY}"><meta name="referrer" content="no-referrer">
<title>${esc(head)}</title><style>${PAGE_CSS}</style></head>
<body dir="auto">
${links}<main>${contentOf({ title, blocks })}</main>
</body></html>
`;
}

/**
 * The folder GitHub Pages serves: { files: [{ path, text }], pages: [{ doc, title, file }], domain, left: [{ doc, title, why }], remove: [file] }.
 * `left` is what was approved but is held back; `remove` is pages that were public once and are not now (they stay online until deleted there).
 */
export function buildSite(entries) {
  const { settings, pages, used } = foldSite(entries), out = [], left = [], taken = new Set();
  for (const p of pages) {
    const found = secretsIn(p);
    if (found.length) { left.push({ doc: p.doc, title: p.title, why: found.join(' and ') }); continue; }
    let name = p.name;   // two devices can approve at once: the second is given an address of its own
    for (let n = 2; taken.has(name); n++) name = `${p.name}-${n}`;
    taken.add(name);
    out.push({ ...p, file: `${name}.html` });
  }
  // with pages left, index.html is written again; with none, the old one is still online and has to go too
  const remove = [...used].filter((n) => !taken.has(n) && (n !== 'index' || !out.length)).map((n) => `${n}.html`);
  if (!out.length) return { files: [], pages: [], domain: '', left, remove };

  out.sort((a, b) => (b.file === 'index.html') - (a.file === 'index.html'));
  const site = settings.title, nav = out.map((p) => ({ file: p.file, title: p.title }));
  const files = out.map((p) => ({ path: p.file, text: htmlOf(p, { site, nav, here: p.file }) }));
  if (!taken.has('index')) {
    const list = out.map((p) => ({ t: 'li', html: `<a href="${encodeURIComponent(p.file)}">${esc(p.title || p.file)}</a>` }));
    files.unshift({ path: 'index.html', text: htmlOf({ title: site, blocks: list }, { site, nav: [], here: 'index.html' }) });
  }
  const domain = checkDomain(settings.domain).domain || '';
  if (domain) files.push({ path: 'CNAME', text: `${domain}\n` });
  files.push({ path: '.nojekyll', text: '' });
  return { files, pages: out.map(({ doc, title, file }) => ({ doc, title, file })), domain, left, remove };
}

/* ---- one file to download ---- */
const CRC = Uint32Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (bytes) => { let c = 0xffffffff; for (const x of bytes) c = CRC[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
/** the files as one zip, stored without compression */
export function zipOf(files) {
  const te = new TextEncoder(), body = [], index = [];
  let at = 0;
  const record = (size) => { const bytes = new Uint8Array(size); return [bytes, new DataView(bytes.buffer)]; };
  for (const f of files) {
    const name = te.encode(f.path), data = te.encode(f.text), crc = crc32(data);
    const [local, l] = record(30 + name.length), [central, c] = record(46 + name.length);
    l.setUint32(0, 0x04034b50, true); l.setUint16(4, 20, true); l.setUint16(6, 0x800, true); l.setUint16(12, 0x21, true);
    l.setUint32(14, crc, true); l.setUint32(18, data.length, true); l.setUint32(22, data.length, true); l.setUint16(26, name.length, true); local.set(name, 30);
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x800, true); c.setUint16(14, 0x21, true);
    c.setUint32(16, crc, true); c.setUint32(20, data.length, true); c.setUint32(24, data.length, true); c.setUint16(28, name.length, true); c.setUint32(42, at, true); central.set(name, 46);
    body.push(local, data);
    index.push(central);
    at += local.length + data.length;
  }
  const [end, e] = record(22), size = index.reduce((n, x) => n + x.length, 0);
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, size, true); e.setUint32(16, at, true);
  const parts = [...body, ...index, end], out = new Uint8Array(parts.reduce((n, x) => n + x.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
