// box-piece.mjs: a socket's messages cut to fit a line (box-line.mjs), for both ends.
const TEXT = 1, MORE = 2;   // the first byte of a piece
/** a socket's message in pieces: its first byte says if it is words, and if more follows */
export async function sendMessage(s, d) { const t = typeof d === 'string', b = t ? new TextEncoder().encode(d) : new Uint8Array(d), P = 32 * 1024 - 1; let at = 0; do { const e = Math.min(b.length, at + P), m = new Uint8Array(1 + e - at); m[0] = (t ? TEXT : 0) | (e < b.length ? MORE : 0); m.set(b.subarray(at, e), 1); at = e; await s.write(m); } while (at < b.length); }
/** the pieces put together again */
export function messages(each) { let parts = []; return (b) => { parts.push(b.slice(1)); if (b[0] & MORE) return; const n = parts.reduce((a, x) => a + x.length, 0), all = new Uint8Array(n); let at = 0; for (const x of parts) { all.set(x, at); at += x.length; } parts = []; each(b[0] & TEXT ? new TextDecoder().decode(all) : all.buffer); }; }
