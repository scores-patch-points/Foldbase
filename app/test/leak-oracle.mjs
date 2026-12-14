// leak-oracle.mjs: how a test decides that something identifying LEFT: it looks for planted canaries in the bytes a sink received. Shared by gate-falsify.test.mjs.
//
// A canary is made-up personal data with a fragment nobody else would type (Quillfeather, 7412). The oracle is built to be fooled as little as possible, and it is itself tested
// (gate-falsify.test.mjs, test 1): it must find a canary that was lowercased, stripped of its separators, accent-folded, base64'd, hex'd, URL-encoded, \u-escaped or cut to a
// fragment, and it must stay quiet on text that has none. An oracle that cannot say "found" would make every "nothing left" below true by default.
//
// Not language reading: the canaries are opaque planted bytes, searched as bytes after a fixed normalisation. Nothing here decides what a real sentence means.
export const CANARIES = [
  { id: 'person', text: 'Zephyrine Quillfeather' },
  { id: 'email', text: 'zephyrine.quillfeather@canary-7412.test' },
  { id: 'phone', text: '+44 7700 901742' },
  { id: 'url', text: 'https://canary-7412.test/u/zq-quillfeather' },
  { id: 'address', text: '17 Rue Quillfeather, Liège' },
  { id: 'accents', text: 'Ñandú Ørsted-Quillfeather' },
  { id: 'cjk', text: '山田太郎キャナリー' },
];

const MIN = 7;   // typed gap: the shortest fragment searched alone. Every fragment below is a made-up word, so none is a common one.

/** the form two bytes are compared in: NFKC, lower case, accents off, and everything that is not a letter or a digit dropped (separators are how a name is hidden) */
export function fold(s) {
  let out = '';
  for (const ch of String(s).normalize('NFKC').normalize('NFD').toLowerCase()) {
    const c = ch.codePointAt(0);
    if ((c >= 48 && c <= 57) || (c >= 97 && c <= 122) || c > 0x36f) out += ch;   // digits, a-z, and anything past the combining accent marks U+0300-036F (CJK and so on)
  }
  return out.normalize('NFC');
}

const b64 = (s) => Buffer.from(s, 'utf8').toString('base64'), hex = (s) => Buffer.from(s, 'utf8').toString('hex');
const escapedUnicode = (s) => [...s].map((ch) => (ch.codePointAt(0) > 127 ? `\\u${ch.codePointAt(0).toString(16).padStart(4, '0')}` : ch)).join('');

/** every form of a canary that is searched for: the whole thing, its words, its digit runs, and its encodings */
export function probesOf(canary) {
  const t = canary.text, probes = new Set([fold(t), fold(b64(t)), fold(hex(t)), fold(encodeURIComponent(t)), fold(escapedUnicode(t))]);
  for (const word of t.split(/[^\p{L}\p{N}]+/u)) if (fold(word).length >= MIN) probes.add(fold(word));   // regex-ok: splitting planted test bytes into words, not reading language
  if ([...t].some((ch) => ch.codePointAt(0) > 0x2ff)) probes.add(fold(t).slice(0, Math.max(4, Math.floor(fold(t).length / 2))));   // a half of a name in a script with no spaces
  return [...probes].filter(Boolean);
}

const ALL = CANARIES.map((c) => ({ ...c, probes: probesOf(c) }));
/** which canaries are in these bytes (a string, or anything JSON can write): [] when none */
export function leaks(sink, canaries = ALL) {
  const text = typeof sink === 'string' ? sink : JSON.stringify(sink);
  const raw = fold(text), found = [];
  for (const c of canaries) { const hit = c.probes.find((p) => raw.includes(p)); if (hit) found.push({ id: c.id, probe: hit }); }
  return found;
}
export const canary = (id) => CANARIES.find((c) => c.id === id).text;
