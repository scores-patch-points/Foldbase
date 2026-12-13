// beside-carry.mjs: other ways to carry a beside code (FBQ1.) between two devices next to each other.
//
// The code itself is framed by beside.mjs and authenticated by its SAS short code (sameSas): a carrier here
// delivers bytes, never trust. A tap (NFC) carries the whole invite when it fits the tag; a chirp (ultrasound)
// carries only the SAS — 16 letters, a couple of seconds — so two devices hear whether they hold the same code
// without anyone reading aloud. A carrier that cannot do its job is refused in plain words, and a browser that
// has no radio is never shown its button (offered). No network, no relay, nothing stored.

const te = new TextEncoder(), td = new TextDecoder();

/** user bytes by tag. A tag nobody named is the roomy one; a tag too small for the code is refused, not split. */
export const TAG_BYTES = Object.freeze({ ntag213: 144, ntag215: 504, ntag216: 888 });

/** NDEF overhead for one short MIME record: type string, ids and framing. Counted, not measured per tag. */
const NDEF_OVERHEAD = 16;

/** bytes the code takes on a tag, or null when it is not our code at all. */
export function tagBytes(text) {
  const t = String(text == null ? '' : text);
  if (!t.startsWith('FBQ1.')) return null;
  return te.encode(t).length + NDEF_OVERHEAD;
}

/** true when this code fits this tag whole. */
export function fitsTag(text, tag = 'ntag216') {
  const n = tagBytes(text);
  const cap = TAG_BYTES[tag] || 0;
  return n != null && n <= cap;
}

/** the NDEF records to write for an invite. Throws in plain words when it would not fit. */
export function ndefForInvite(text, { tag = 'ntag216' } = {}) {
  const t = String(text == null ? '' : text);
  if (!t.startsWith('FBQ1.')) throw new Error('that is not a code made by this app');
  if (!fitsTag(t, tag)) throw new Error('this code is too long for a tap tag. Show it as a QR code or carry it as text instead');
  return [{ recordType: 'mime', mediaType: 'text/plain', data: te.encode(t) }];
}

/** read an invite back out of tag records. Null when none holds one of ours. */
export function inviteFromNdef(records) {
  for (const rec of records || []) {
    try {
      const bytes = rec && rec.data instanceof Uint8Array ? rec.data : new Uint8Array(rec.data || []);
      const t = td.decode(bytes).trim();
      if (t.startsWith('FBQ1.')) return t;
    } catch { /* a record that will not decode is not ours */ }
  }
  return null;
}

// ---------------------------------------------------------------- the chirp: the SAS, and only the SAS
//
// 32 symbols = the SAS alphabet (beside.mjs B32), one tone each. Preamble + 16 tones is about two seconds.
// Hearing is measuring frequencies, never language: tonesToSas does arithmetic on Hertz.

export const CHIRP_PREAMBLE = 16800;   // Hz: a knock is coming
export const CHIRP_BASE = 17500;       // Hz of symbol 0
export const CHIRP_STEP = 150;
export const CHIRP_TONE_MS = 120;
export const CHIRP_TOLERANCE = 60;
export const SAS_ALPHABET = 'abcdefghijklmnopqrstuvwxyz234567';

const sasNorm = (s) => String(s || '').toLowerCase().replace(/[^a-z2-7]/g, '');   // regex-ok: letters of a short code a person reads aloud, not language

/** [preamble, ...16 data tones] for a SAS short code (`xxxx-xxxx-xxxx-xxxx` or bare). */
export function sasTones(sas) {
  const n = sasNorm(sas);
  if (n.length !== 16 || [...n].some((ch) => !SAS_ALPHABET.includes(ch))) throw new Error('a short code is sixteen letters in fours');
  return [CHIRP_PREAMBLE, ...[...n].map((ch) => CHIRP_BASE + SAS_ALPHABET.indexOf(ch) * CHIRP_STEP)];
}

const toneIndex = (freq) => {
  const f = Number(freq);
  if (!Number.isFinite(f)) return -1;
  if (Math.abs(f - CHIRP_PREAMBLE) <= CHIRP_TOLERANCE) return -2;
  const i = Math.round((f - CHIRP_BASE) / CHIRP_STEP);
  if (i < 0 || i >= SAS_ALPHABET.length) return -1;
  return Math.abs(f - (CHIRP_BASE + i * CHIRP_STEP)) <= CHIRP_TOLERANCE ? i : -1;
};

/** tone measures back to a grouped short code. The preamble then 16 tones, or null. */
export function tonesToSas(freqs) {
  const idx = (Array.isArray(freqs) ? freqs : []).map(toneIndex);
  const at = idx.indexOf(-2);
  if (at < 0) return null;
  const data = idx.slice(at + 1, at + 17).filter((i) => i >= 0);
  if (data.length !== 16) return null;
  const bare = data.map((i) => SAS_ALPHABET[i]).join('');
  return bare.match(/.{4}/g).join('-');   // regex-ok: grouping a code in fours
}

// ---------------------------------------------------------------- honesty: only the buttons this browser can honour

const hasNfc = (env) => { try { return !!(env && 'NDEFReader' in env); } catch { return false; } };
const hasAudio = (env) => { try { return !!((env && (env.AudioContext || env.webkitAudioContext)) || typeof AudioContext !== 'undefined'); } catch { return false; } };

/** carrier ids to offer for this invite in this browser, in order. QR, copy and typing always work. */
export function offered({ text = '', env = globalThis, tag = 'ntag216' } = {}) {
  const out = ['qr', 'copy'];
  if (hasNfc(env) && fitsTag(text, tag)) out.push('nfc');
  if (hasAudio(env)) out.push('chirp', 'listen');
  out.push('manual');
  return Object.freeze(out);
}
