// ai-shapes.mjs: secrets, numbers and addresses that have a shape in every language. Ported from the Fold's sealwall (scripts/sealwall/src/pii.mjs),
// without its rules that find names by capitals. Words are not looked for here: ai-wall.mjs seals every word it cannot clear.
// `once: true` is removed one way: there is no stand-in and no way back.
const digits = (s) => s.replace(/\D/g, '');   // regex-ok: digits
const luhn = (s) => { const d = digits(s); if (d.length < 13 || d.length > 19) return false; let sum = 0, alt = false; for (let i = d.length - 1; i >= 0; i--) { let n = +d[i]; if (alt) { n *= 2; if (n > 9) n -= 9; } sum += n; alt = !alt; } return sum % 10 === 0; };
const spread = (s) => { const f = {}; for (const c of s) f[c] = (f[c] || 0) + 1; return -Object.values(f).reduce((a, n) => a + (n / s.length) * Math.log2(n / s.length), 0); };
const kind = (c) => (c >= '0' && c <= '9' ? 'd' : c >= 'a' && c <= 'z' ? 'l' : c >= 'A' && c <= 'Z' ? 'u' : '-');
/** long, mixed and random: a key rather than a word */
export function looksRandom(s) {
  let flips = 0, n = 0, prev = null, d = false, l = false;
  for (const c of s) { const k = kind(c); if (k === '-') { prev = null; continue; } if (k === 'd') d = true; else l = true; if (prev && prev !== k) flips++; prev = k; n++; }
  return d && l && spread(s) >= 3.7 && flips / Math.max(n, 1) >= 0.3;   // typed gaps: sealwall's two lines
}

export const SHAPES = [   // regex-ok: every pattern below is a technical format, not language
  { kind: 'privkey', once: true, re: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g },   // regex-ok: a key file
  { kind: 'jwt', once: true, re: /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g },   // regex-ok: a token
  { kind: 'apikey', once: true, re: /\b(?:sk-[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{35}|xox[abprs]-[A-Za-z0-9-]{10,}|npm_[A-Za-z0-9]{30,}|hf_[A-Za-z0-9]{30,}|glpat-[A-Za-z0-9_-]{20,}|xapp-[A-Za-z0-9-]{20,}|dop_v1_[a-f0-9]{40,}|SG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}|shp(?:at|ca|pa)_[a-f0-9]{32}|ya29\.[A-Za-z0-9_-]{20,}|AC[a-f0-9]{32}|[rps]k_(?:live|test|[a-z]+)_[A-Za-z0-9]{16,}|pypi-[A-Za-z0-9_-]{30,}|(?:ssh-rsa|ssh-ed25519) AAAA[A-Za-z0-9+/=]{20,})/g },   // regex-ok: issuers' own prefixes
  { kind: 'fblink', once: true, re: /\b(?:eodb-join:|fbl_)[^\s"'<>]+/g },   // regex-ok: this app's own links and leases
  { kind: 'secret', once: true, re: /(?<=\b(?:Basic|Bearer)\s)[A-Za-z0-9._~+/=-]{8,}/gi },   // regex-ok: an HTTP header
  { kind: 'secret', once: true, re: /(?<=:\/\/)[^\s/@]+:[^\s/@]+(?=@)/g },   // regex-ok: a login inside a web address
  { kind: 'secret', once: true, re: /(?<=[?&#][\w.-]{1,40}=)[^\s&"'#]{6,}/g },   // regex-ok: a value inside a web address
  { kind: 'secret', once: true, re: /(?<=\b(?:password|passphrase|passcode|passwd|pwd|pin|secret|token|cvv|api[ _-]?key|access[_-]?key|auth)["']?\s*(?:[:=]|\s(?:is|was)\s)\s*["'`]?)[^\s"'`,;]{3,}/gi },   // regex-ok: a setting's name and its value; other languages' words are sealed as words
  { kind: 'secret', once: true, re: /(?<=\b[A-Z][A-Z0-9_]*(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|AUTH)[A-Z0-9_]*\s*[:=]\s*["']?)[^\s"'`,;]{3,}/g },   // regex-ok: an environment variable
  { kind: 'secret', once: true, re: /(?<![A-Za-z0-9_=-])[A-Za-z0-9_=-]{20,}(?![A-Za-z0-9_=-])/g, ok: looksRandom },   // regex-ok: a random token
  { kind: 'secret', once: true, re: /\b[0-9a-f]{32,}\b/gi },   // regex-ok: a hex token
  { kind: 'iban', once: true, re: /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]){11,30}\b/g },   // regex-ok: a bank account number
  { kind: 'card', once: true, re: /\b(?:\d[ -]?){12,18}\d\b/g, ok: luhn },   // regex-ok: a card number
  { kind: 'idnum', once: true, re: /\b\d{3}[- ]\d{2}[- ]\d{4}\b/g },   // regex-ok: a US social security number
  { kind: 'idnum', once: true, re: /(?<![\w])(?:[A-Z]{5}\d{4}[A-Z]|[A-Z]{2} ?\d{2} ?\d{2} ?\d{2} ?[A-D]|[A-Z]{1,2}\d{7,9}|\d{8}[A-Z]|[1-9]\d{16}[\dXx]|\d{6}-[1-8]\d{6})(?![\w])/g },   // regex-ok: national id numbers
  { kind: 'url', re: /\b[a-z][a-z0-9+.-]{1,15}:\/\/[^\s"'<>⟦⟧]+/gi },   // regex-ok: a web address
  { kind: 'email', re: /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/gu },   // regex-ok: an email address
  { kind: 'ip', re: /\b(?:\d{1,3}\.){3}\d{1,3}\b|\b(?:[0-9a-f]{0,4}:){3,7}[0-9a-f]{1,4}\b/gi },   // regex-ok: a network address
  { kind: 'mac', re: /\b(?:[0-9a-f]{2}[:-]){5}[0-9a-f]{2}\b/gi },   // regex-ok: a network card
  { kind: 'number', re: /[+(]?\d(?:[ ./:()\\-]{0,3}\d)*/g },   // regex-ok: any run of digits, a phone number among them
];

/** what the shapes find: [{ start, end, kind, once }], in order, none overlapping. One-way shapes win where two meet. */
export function shapesIn(text) {
  const found = [];
  SHAPES.forEach((s, rank) => { s.re.lastIndex = 0; for (const m of text.matchAll(s.re)) if (m[0] && (!s.ok || s.ok(m[0]))) found.push({ start: m.index, end: m.index + m[0].length, kind: s.kind, once: !!s.once, rank }); });
  return disjoint(found);
}
/** overlapping spans become one, which is one-way if any part of it was */
export function disjoint(spans) {
  const out = [];
  for (const s of [...spans].sort((a, b) => a.start - b.start || b.end - a.end)) {
    const last = out[out.length - 1];
    if (!last || s.start >= last.end) { out.push({ ...s }); continue; }
    if ((s.once && !last.once) || (s.once === last.once && s.rank < last.rank)) { last.kind = s.kind; last.rank = s.rank; }
    last.once ||= s.once; last.end = Math.max(last.end, s.end);
  }
  return out;
}

const ZEROES = [0x660, 0x6f0, 0x7c0, 0x966, 0x9e6, 0xa66, 0xae6, 0xb66, 0xbe6, 0xc66, 0xce6, 0xd66, 0xde6, 0xe50, 0xed0, 0xf20, 0x1040, 0x1090, 0x17e0, 0x1810];
const ascii = (d) => { const cp = d.codePointAt(0), z = ZEROES.find((x) => cp >= x && cp < x + 10); return z === undefined ? d : String(cp - z); };
/** the text with disguises taken off: one form for each letter, nothing invisible, every script's digits as 0-9, an address spelt out or percent-coded put back */
export function plainForm(text) {
  let t = String(text).normalize('NFKC').replace(/[\p{Cf}\p{Mn}\u034f\u115f\u1160\u3164\uffa0]/gu, (c) => (c >= '\u0300' && c <= '\u036f' ? '' : /\p{Mn}/u.test(c) ? c : '')).replace(/\p{Nd}/gu, ascii);   // regex-ok: characters, not words
  if (/%[0-9a-f]{2}/i.test(t)) try { t = decodeURIComponent(t); } catch { /* not percent-coded after all: sealed as it stands */ }   // regex-ok: percent coding
  return t.replace(/\s*[[(<{]\s*at\s*[\])>}]\s*/gi, '@').replace(/\s*[[(<{]\s*dot\s*[\])>}]\s*/gi, '.');   // regex-ok: a disguised email address
}
