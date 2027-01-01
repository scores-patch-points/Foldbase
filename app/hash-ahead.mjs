// hash-ahead.mjs: the log's hashes made by the browser itself, before they are asked for.
// Every entry is checked by its hash each time it is read, and that check is made in JavaScript, in one go, on the thread that draws the screen: with no compiler (GrapheneOS's web view) opening a synced
// Foldbase stood still for seconds. The browser has its own sha256 (crypto.subtle), many times quicker and off that thread, but it answers later, and the core asks at once. So whoever is about to read a piece
// has its hashes made first, here, and the core finds them (core.mjs `known`).
// WHAT IS TRUSTED: nothing new. A hash is kept under the very bytes it was made from, by this browser, never under a name or a claim; every check is still made, and a hash that is not here is made as before.
// Only bytes of the log are kept (never a key or a secret), up to MOST characters; the oldest go first. Typed gaps, hand-set: MOST, WIDE (how many hashes are asked for at once), TURN (ms of reading before the screen gets its turn).
import { configure, canonical, decode } from './vendor/pharos/core.mjs';
const MOST = 8_000_000, WIDE = 128, TURN = 8, MAGIC = 'PHR1';
const latin1 = new TextDecoder('latin1'), te = new TextEncoder(), made = new Map(); let size = 0;   // latin1: each byte its own character, so two texts are one only when the bytes are
const subtle = () => globalThis.crypto && globalThis.crypto.subtle;
configure({ known: (bytes) => { if (!made.size) return null; const d = made.get(latin1.decode(bytes)); return d ? d.slice() : null; } });
function keep(text, d) { if (made.has(text) || text.length > MOST >> 1) return; made.set(text, d); size += text.length; for (const k of made.keys()) { if (size <= MOST) break; made.delete(k); size -= k.length; } }
export const held = () => ({ count: made.size, size });
export const forget = () => { made.clear(); size = 0; };
/** the screen's turn: what waits to be drawn or pressed goes first */
export const breathe = () => (globalThis.scheduler && globalThis.scheduler.yield ? globalThis.scheduler.yield() : new Promise((r) => setTimeout(r, 0)));

/** make the hashes that reading these records will ask for: the piece whole (`whole`: its name carries that), each record's own, and each entry's id. Never throws: what cannot be read here is judged by the core, which says why. `each(entry)`: told of each entry read, for what else can be worked out early; it has the same turns. */
export async function ahead(bytes, { whole = true, each = null } = {}) {
  const s = subtle(); if (!s || !bytes || !bytes.length) return;
  let wait = [], turn = performance.now();
  const ask = (b) => { const text = latin1.decode(b); if (!made.has(text)) wait.push(s.digest('SHA-256', b).then((d) => keep(text, new Uint8Array(d)))); };
  try {
    if (whole) ask(bytes);
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (let i = 0; i + 12 <= bytes.length;) {
      if (latin1.decode(bytes.subarray(i, i + 4)) !== MAGIC) break;
      const len = dv.getUint32(i + 4, false); if (i + 12 + len > bytes.length) break;
      const payload = bytes.subarray(i + 8, i + 8 + len); i += 12 + len;
      if (len > MOST >> 2) continue;
      ask(payload);
      try { const e = decode(payload), { id, ...rest } = e; ask(te.encode(canonical(rest))); if (each) each(e); } catch (e) { /* the core says what is wrong with it */ }   // eslint-disable-line no-unused-vars
      if (wait.length >= WIDE) { await Promise.all(wait); wait = []; }
      if (performance.now() - turn > TURN) { await breathe(); turn = performance.now(); }
    }
    await Promise.all(wait);
  } catch (e) { await Promise.allSettled(wait); }
}
/** the same for a store about to be opened: every stream it holds */
export async function aheadOfStore(store) { try { for (const f of store.list()) await ahead(store.read(f, 0, store.stat(f).size), { whole: false }); } catch (e) { /* read as before */ } }
