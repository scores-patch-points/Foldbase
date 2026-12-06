// mime.mjs: reading and writing the text of an email message (RFC 5322 / MIME), with no dependencies. Mail is untrusted bytes from anyone:
// this only decodes it to plain text and a list of attachment names. It never produces markup, and it never fetches anything.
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
/** html to its words: tags dropped, entities for the common few turned back, line breaks kept at blocks */
export function htmlWords(html) {
  return String(html).replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, '').replace(/<(br|\/p|\/div|\/li|\/tr|\/h[1-6])\b[^>]*>/gi, '\n').replace(/<[^>]*>/g, '')   // regex-ok: markup
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&').replace(/\n{3,}/g, '\n\n').trim();   // regex-ok: markup
}
function walk(u8, state, depth) {   // state.keep: also decode attachment bytes
  if (depth > 8) return;
  const [head, body] = split(u8), h = headersOf(head), type = first(h['content-type']) || 'text/plain';
  if (type.startsWith('multipart/')) {
    const b = param(h['content-type'], 'boundary'); if (!b) return;
    const s = latin.decode(body), parts = s.split('--' + b).slice(1);
    for (const p of parts) { if (p.startsWith('--')) break; const bytes = Uint8Array.from(Buffer.from(p.replace(/^\r?\n/, ''), 'latin1')); walk(bytes, state, depth + 1); }   // regex-ok: part framing
    return;
  }
  const disp = h['content-disposition'] || '', name = decodeWords(param(disp, 'filename') || param(h['content-type'], 'name'));
  if (name || /^attachment/i.test(disp) || (!type.startsWith('text/') && type !== 'message/rfc822')) {
    const a = { name: (name || 'attachment').replace(/[\\/\r\n]/g, '_').slice(0, 200), type, size: body.length };   // regex-ok: a file name, not language
    if (state.keep) { const bytes = decodeBytes(body, h['content-transfer-encoding']); a.size = bytes.length; if (bytes.length <= state.keep) a.data = bytes; }
    state.attachments.push(a); return;
  }
  if (type === 'text/plain') { const t = decodeBody(body, h['content-transfer-encoding'], param(h['content-type'], 'charset')); state.text += (state.text ? '\n' : '') + t; }
  else if (type === 'text/html') state.html += decodeBody(body, h['content-transfer-encoding'], param(h['content-type'], 'charset'));
}
const addrs = (v) => decodeWords(String(v || '')).split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/).map((x) => x.trim()).filter(Boolean);   // regex-ok: address list framing
export const emailOf = (a) => { const m = /<([^<>\s]+@[^<>\s]+)>/.exec(a) || /([^\s<>"]+@[^\s<>"]+)/.exec(a); return m ? m[1].toLowerCase() : ''; };   // regex-ok: address framing
/** a raw message (bytes) -> { messageId, inReplyTo, from, to, cc, subject, date, text, attachments } ; text is words only, never markup */
export function parseMessage(raw, { keepFiles = 0 } = {}) {
  const u8 = raw instanceof Uint8Array ? raw : Uint8Array.from(Buffer.from(String(raw), 'utf8'));
  const [head] = split(u8), h = headersOf(head), state = { text: '', html: '', attachments: [], keep: keepFiles };
  walk(u8, state, 0);
  const date = h.date ? new Date(h.date) : null;
  return {
    messageId: (h['message-id'] || '').replace(/[<>\s]/g, ''), inReplyTo: (h['in-reply-to'] || '').replace(/[<>\s]/g, '') || (h.references || '').trim().split(/\s+/).pop().replace(/[<>]/g, ''),   // regex-ok: id framing
    from: decodeWords(h.from || ''), to: addrs(h.to), cc: addrs(h.cc), subject: decodeWords(h.subject || ''),
    date: date && !Number.isNaN(date.getTime()) ? date.toISOString() : '',
    text: (state.text || htmlWords(state.html)).replace(/\r\n/g, '\n').slice(0, 200000), attachments: state.attachments.slice(0, 50),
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
