// mime.mjs: reading and writing the text of an email message (RFC 5322 / MIME), with no dependencies. Mail is untrusted bytes from anyone:
// this only decodes it to plain text and a list of attachment names, and, only when asked (`page`), hands on the sender's own HTML as it came, for gmail-page.mjs to make safe. It never fetches anything.
// A pattern here is on message framing (header lines, encoded words, boundaries), not on language.   // regex-ok: mail framing
const td = (cs) => { try { return new TextDecoder((cs || 'utf-8').toLowerCase()); } catch (e) { return new TextDecoder('utf-8'); } };
const latin = new TextDecoder('latin1');

/** "=?utf-8?B?...?=" words in a header */
export function decodeWords(s) {
  return String(s || '').replace(/=\?([^?]+)\?([bBqQ])\?([^?]*)\?=/g, (all, cs, enc, text) => {   // regex-ok: RFC 2047 framing
    try {
      const bytes = enc.toLowerCase() === 'b' ? Uint8Array.from(Buffer.from(text, 'base64')) : Uint8Array.from(Buffer.from(text.replace(/_/g, ' ').replace(/=([0-9A-Fa-f]{2})/g, (m, h) => String.fromCharCode(parseInt(h, 16))), 'latin1'));   // regex-ok: RFC 2047 framing
      return td(cs).decode(bytes);
    } catch (e) { return all; }
  }).replace(/\?=\s+=\?/g, '?==?');   // regex-ok: RFC 2047 framing
}
const unfold = (h) => h.replace(/\r?\n[ \t]+/g, ' ');   // regex-ok: header folding
function headersOf(block) {
  const out = {}; for (const line of unfold(block).split(/\r?\n/)) { const i = line.indexOf(':'); if (i > 0) { const k = line.slice(0, i).trim().toLowerCase(); (out[k] ||= line.slice(i + 1).trim()); } }   // regex-ok: header lines
  return out;
}
function param(h, name) {
  const m = new RegExp(`${name}\\*?=\\s*(?:"([^"]*)"|([^;\\s]+))`, 'i').exec(h || ''); return m ? (m[1] ?? m[2]) : '';   // regex-ok: header parameter
}
const first = (h) => String(h || '').split(';')[0].trim().toLowerCase();

function decodeBytes(bytes, encoding) {
  const e = String(encoding || '').toLowerCase();
  if (e === 'base64') return Uint8Array.from(Buffer.from(Buffer.from(bytes).toString('latin1').replace(/[^A-Za-z0-9+/=]/g, ''), 'base64'));   // regex-ok: base64 alphabet
  if (e === 'quoted-printable') { const s = latin.decode(bytes).replace(/=\r?\n/g, ''), out = []; for (let i = 0; i < s.length; i++) { if (s[i] === '=' && /^[0-9A-Fa-f]{2}$/.test(s.slice(i + 1, i + 3))) { out.push(parseInt(s.slice(i + 1, i + 3), 16)); i += 2; } else out.push(s.charCodeAt(i) & 255); } return Uint8Array.from(out); }   // regex-ok: quoted-printable framing
  return Uint8Array.from(bytes);
}
function decodeBody(bytes, encoding, charset) {
  const e = String(encoding || '').toLowerCase();
  let raw = bytes;
  if (e === 'base64') raw = Uint8Array.from(Buffer.from(Buffer.from(bytes).toString('latin1').replace(/[^A-Za-z0-9+/=]/g, ''), 'base64'));   // regex-ok: base64 alphabet
  else if (e === 'quoted-printable') {
    const s = latin.decode(bytes).replace(/=\r?\n/g, ''), out = [];   // regex-ok: quoted-printable framing
    for (let i = 0; i < s.length; i++) { if (s[i] === '=' && /^[0-9A-Fa-f]{2}$/.test(s.slice(i + 1, i + 3))) { out.push(parseInt(s.slice(i + 1, i + 3), 16)); i += 2; } else out.push(s.charCodeAt(i) & 255); }   // regex-ok: quoted-printable framing
    raw = Uint8Array.from(out);
  }
  return td(charset).decode(raw);
}
const split = (u8) => {   // headers and body at the first blank line
  const s = latin.decode(u8), m = /\r?\n\r?\n/.exec(s); if (!m) return [s, new Uint8Array(0)];   // regex-ok: header end
  return [s.slice(0, m.index), u8.subarray(m.index + m[0].length)];
};
// Markup comes from anyone, so it is walked once from start to end. A pattern like <[^>]*> looks to the end again from every "<": 1 MB of them is half an hour (test/hostile-text.test.mjs).
const lowered = (s) => s.replace(/[A-Z]+/g, (x) => x.toLowerCase());   // regex-ok: tag names; the length stays, so places in one are places in the other
/** the first <name ...>...</name> from a place on: { from, to, inner }, or null */
export function element(s, low, name, from = 0) {
  for (let i = low.indexOf('<' + name, from); i >= 0; i = low.indexOf('<' + name, i + 1)) {
    if (/[\w]/.test(low[i + name.length + 1] || '')) continue;   // regex-ok: the end of a tag's name
    const gt = s.indexOf('>', i), end = gt < 0 ? -1 : low.indexOf(`</${name}>`, gt + 1);
    return end < 0 ? null : { from: i, to: end + name.length + 3, inner: s.slice(gt + 1, end) };
  }
  return null;
}
/** every <name ...> tag, as written */
export function tagsNamed(text, name) {
  const s = String(text), low = lowered(s), out = [];
  for (let i = low.indexOf('<' + name); i >= 0;) { const gt = s.indexOf('>', i); if (gt < 0) break; if (!/[\w]/.test(low[i + name.length + 1] || '')) out.push(s.slice(i, gt + 1).slice(0, 4000)); i = low.indexOf('<' + name, gt); }   // regex-ok: the end of a tag's name
  return out;
}
/** the words with each tag replaced by what `instead(tag)` says: '' or a line break */
export function untagged(s, instead = () => '') {
  const out = []; let at = 0;
  for (let i = s.indexOf('<'); i >= 0; i = s.indexOf('<', at)) { const gt = s.indexOf('>', i); if (gt < 0) break; out.push(s.slice(at, i), instead(s.slice(i, Math.min(gt + 1, i + 12)))); at = gt + 1; }
  out.push(s.slice(at)); return out.join('');
}
/** without the parts nobody reads: scripts, styles and the head */
function shown(s) {
  for (const name of ['script', 'style', 'head']) { const low = lowered(s), out = []; let at = 0; for (let e = element(s, low, name); e; e = element(s, low, name, at)) { out.push(s.slice(at, e.from)); at = e.to; } if (at) s = out.join('') + s.slice(at); }
  return s;
}
const MOST_HTML = 4e6;   // typed in: far more markup than any letter has
/** html to its words: tags dropped, entities for the common few turned back, line breaks kept at blocks */
export function htmlWords(html) {
  return unentity(untagged(shown(String(html).slice(0, MOST_HTML)), (t) => (/^<(br|\/p|\/div|\/li|\/tr|\/h[1-6])\b/i.test(t) ? '\n' : '')))   // regex-ok: markup
    .replace(/\n{3,}/g, '\n\n').trim();   // regex-ok: markup
}
const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '\u2013', mdash: '\u2014', lsquo: '\u2018', rsquo: '\u2019', ldquo: '\u201c', rdquo: '\u201d', hellip: '\u2026', laquo: '\u00ab', raquo: '\u00bb', copy: '\u00a9', reg: '\u00ae', trade: '\u2122', middot: '\u00b7', bull: '\u2022', deg: '\u00b0', euro: '\u20ac', pound: '\u00a3' };
/** character references (&gt; &#8217; &#x2019;) as the characters they stand for, once; one it does not know is left as it is */
export const unentity = (s) => String(s ?? '').replace(/&(#x[0-9a-f]{1,6}|#[0-9]{1,7}|[a-z]{2,8});/gi, (m, e) => {   // regex-ok: character references, not language
  if (e[0] !== '#') return Object.hasOwn(NAMED, e.toLowerCase()) ? NAMED[e.toLowerCase()] : m;
  const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return n > 0 && n < 0x110000 && !(n >= 0xd800 && n < 0xe000) ? String.fromCodePoint(n) : m;
});
const MOST_PICTURE = 8e6;   // typed in
const escaped = (s) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
/** the letter as one page: its HTML, any plain part beside it as it was typed, and the pictures it carries in their places. '' when it is words only */
function pageOf(state) {
  if (!state.show.some((x) => x.html)) return '';
  let html = state.show.map((x) => x.html || (x.text.trim() ? `<pre>${escaped(x.text)}</pre>` : '')).join('\n').slice(0, MOST_HTML);
  for (const p of state.pictures) for (const as of new Set([p.cid, encodeURIComponent(p.cid)])) if (html.includes(`cid:${as}`)) { p.used = true; html = html.replaceAll(`cid:${as}`, p.url); }
  return html;
}
function walk(u8, state, depth) {   // state.keep: also decode attachment bytes
  if (depth > 8) return;
  const [head, body] = split(u8), h = headersOf(head), type = first(h['content-type']) || 'text/plain';
  if (type.startsWith('multipart/')) {
    const b = param(h['content-type'], 'boundary'); if (!b) return;
    const s = latin.decode(body), parts = s.split('--' + b).slice(1);
    const from = state.show.length;
    for (const p of parts) { if (p.startsWith('--')) break; const bytes = Uint8Array.from(Buffer.from(p.replace(/^\r?\n/, ''), 'latin1')); walk(bytes, state, depth + 1); }   // regex-ok: part framing
    if (type === 'multipart/alternative') { const ways = state.show.splice(from), rich = ways.filter((x) => x.html); state.show.push(...(rich.length ? rich.slice(-1) : ways.slice(-1))); }   // the same words written several ways, the best last: one is shown
    return;
  }
  const disp = h['content-disposition'] || '', name = decodeWords(param(disp, 'filename') || param(h['content-type'], 'name'));
  const cid = (h['content-id'] || '').replace(/[<>\s]/g, '');   // regex-ok: id framing
  if (state.page && cid && type.startsWith('image/') && type !== 'image/svg+xml' && body.length < MOST_PICTURE) {   // a picture the letter carries and points to
    const bytes = decodeBytes(body, h['content-transfer-encoding']); state.pictures.push({ cid, name: name || 'picture', type, size: bytes.length, url: `data:${type};base64,${Buffer.from(bytes).toString('base64')}` }); return;
  }
  if (name || /^attachment/i.test(disp) || (!type.startsWith('text/') && type !== 'message/rfc822')) {
    const a = { name: (name || 'attachment').replace(/[\\/\r\n]/g, '_').slice(0, 200), type, size: body.length };   // regex-ok: a file name, not language
    if (state.keep) { const bytes = decodeBytes(body, h['content-transfer-encoding']); a.size = bytes.length; if (bytes.length <= state.keep) a.data = bytes; }
    state.attachments.push(a); return;
  }
  if (type === 'text/plain') { const t = decodeBody(body, h['content-transfer-encoding'], param(h['content-type'], 'charset')); state.text += (state.text ? '\n' : '') + t; state.show.push({ text: t }); }
  else if (type === 'text/html') { const t = decodeBody(body, h['content-transfer-encoding'], param(h['content-type'], 'charset')); state.html += t; state.show.push({ html: t }); }
}
function addrs(v) {   // split at the commas outside quotes
  const s = decodeWords(String(v || '')), out = []; let at = 0, quoted = false;
  for (let i = 0; i <= s.length; i++) { if (s[i] === '"') quoted = !quoted; else if (i === s.length || (s[i] === ',' && !quoted)) { const x = s.slice(at, i).trim(); if (x) out.push(x); at = i + 1; } }
  return out;
}
export const emailOf = (v) => { const a = String(v || '').slice(0, 1000), m = /<([^<>\s]+@[^<>\s]+)>/.exec(a) || /([^\s<>"]+@[^\s<>"]+)/.exec(a); return m ? m[1].toLowerCase() : ''; };   // regex-ok: address framing
/** a raw message (bytes) -> { messageId, inReplyTo, from, to, cc, subject, date, text, attachments } ; text is words only, never markup. With `page`, also `html`: the sender's markup, unsafe as it is */
export function parseMessage(raw, { keepFiles = 0, page = false } = {}) {
  const u8 = raw instanceof Uint8Array ? raw : Uint8Array.from(Buffer.from(String(raw), 'utf8'));
  const [head] = split(u8), h = headersOf(head), state = { text: '', html: '', attachments: [], keep: keepFiles, page, show: [], pictures: [] };
  walk(u8, state, 0);
  const html = page ? pageOf(state) : ''; for (const { cid, used, url, ...p } of state.pictures) if (!used) state.attachments.push(p);
  const date = h.date ? new Date(h.date) : null;
  return {
    messageId: (h['message-id'] || '').replace(/[<>\s]/g, ''), inReplyTo: (h['in-reply-to'] || '').replace(/[<>\s]/g, '') || (h.references || '').trim().split(/\s+/).pop().replace(/[<>]/g, ''),   // regex-ok: id framing
    from: decodeWords(h.from || ''), to: addrs(h.to), cc: addrs(h.cc), subject: decodeWords(h.subject || ''),
    date: date && !Number.isNaN(date.getTime()) ? date.toISOString() : '',
    text: (state.text || htmlWords(state.html)).replace(/\r\n/g, '\n').slice(0, 200000), attachments: state.attachments.slice(0, 50), ...(html ? { html } : {}),
  };
}

const b64lines = (s) => Buffer.from(s, 'utf8').toString('base64').replace(/(.{76})/g, '$1\r\n');   // regex-ok: base64 line length
const word = (s) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?utf-8?B?${Buffer.from(s, 'utf8').toString('base64')}?=`);   // regex-ok: header charset
const plainAddr = (a) => String(a).replace(/[\r\n]/g, ' ');   // regex-ok: header injection
/** a message to send, as the text of the SMTP DATA: CRLF lines, UTF-8 body in base64 so nothing in it can be mistaken for protocol */
export function buildMessage({ from, to = [], cc = [], subject = '', text = '', messageId, inReplyTo, date = new Date(), attachments = [] }) {
  const lines = [`From: ${plainAddr(from)}`, `To: ${to.map(plainAddr).join(', ')}`];
  if (cc.length) lines.push(`Cc: ${cc.map(plainAddr).join(', ')}`);
  lines.push(`Subject: ${word(plainAddr(subject))}`, `Date: ${date.toUTCString()}`, `Message-ID: <${messageId}>`);
  if (inReplyTo) lines.push(`In-Reply-To: <${plainAddr(inReplyTo)}>`, `References: <${plainAddr(inReplyTo)}>`);
  lines.push('MIME-Version: 1.0');
  if (!attachments.length) return [...lines, 'Content-Type: text/plain; charset="utf-8"', 'Content-Transfer-Encoding: base64', '', b64lines(String(text))].join('\r\n');
  const edge = `fb${Buffer.from(messageId).toString('hex').slice(0, 24)}`;
  const parts = [`--${edge}`, 'Content-Type: text/plain; charset="utf-8"', 'Content-Transfer-Encoding: base64', '', b64lines(String(text))];
  for (const a of attachments) {
    const name = word(String(a.name).replace(/[\r\n"\\]/g, '_')), body = Buffer.from(a.bytes).toString('base64').replace(/(.{76})/g, '$1\r\n');   // regex-ok: a file name and base64 line length
    parts.push(`--${edge}`, `Content-Type: ${String(a.type || 'application/octet-stream').replace(/[\r\n;]/g, '')}; name="${name}"`, 'Content-Transfer-Encoding: base64', `Content-Disposition: attachment; filename="${name}"`, '', body);   // regex-ok: header value
  }
  parts.push(`--${edge}--`, '');
  return [...lines, `Content-Type: multipart/mixed; boundary="${edge}"`, '', ...parts].join('\r\n');
}
