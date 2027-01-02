// one-page.mjs: one public page as one file on IPFS: what it is made of, its address, putting it in the person's own storage account, and reading it back as a stranger would.
// Used by make-page.mjs here and, built into single files, at hyphae.social (others/). Nothing of a page comes to us: it goes from the browser to the person's own account, or stays on their own computer (public-ipfs.mjs).
export const SITE = 'https://hyphae.social/';
/** are other people's pages shown at SITE? The owner's switch: README.md in others/ says what comes first. others/build.mjs reads it */
export const OPEN = false;
export const MOST = 256 * 1024;   // one block as every IPFS program cuts files, so that a page's address is the plain hash of it
/** asked for the block itself (format=raw): asked for a page, one gateway puts a script of its own in it, and others refuse web pages (tried 2027-01-01) */
export const GATES = ['https://ipfs.filebase.io/ipfs/', 'https://ipfs.orbitor.dev/ipfs/', 'https://trustless-gateway.link/ipfs/'];
const B32 = 'abcdefghijklmnopqrstuvwxyz234567';
/** the address of these bytes: CIDv1, raw, sha2-256 */
export async function addressOf(bytes) {
  const b = new Uint8Array([1, 0x55, 0x12, 32, ...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))]); let out = 'b', n = 0, v = 0; for (const x of b) { v = (v << 8) | x; n += 8; while (n >= 5) { out += B32[(v >>> (n - 5)) & 31]; n -= 5; } v &= (1 << n) - 1; } return n ? out + B32[(v << (5 - n)) & 31] : out;
}
async function some(url, go, signal) {   // no more than MOST is ever taken in
  const r = await go(url, { signal, credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store' }); if (!r.ok) throw new Error('it said ' + r.status); const parts = []; let n = 0; for (const R = r.body.getReader(); ;) { const { done, value } = await R.read(); if (done) break; if ((n += value.length) > MOST) { R.cancel().catch(() => {}); throw new Error('too long'); } parts.push(value); }
  const out = new Uint8Array(n); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out;
}
/** the page at this address, from whichever gateway has it first: only bytes that hash to the address are believed. -> { text, from } or null */
export async function take(cid, { gates = GATES, go = (...a) => fetch(...a), ms = 20_000 } = {}) {
  const all = new AbortController(), t = setTimeout(() => all.abort(), ms);
  try { return await Promise.any(gates.map(async (g) => { const b = await some(g + cid + '?format=raw', go, all.signal); if (await addressOf(b) !== cid) throw new Error('not what was asked for'); return { text: new TextDecoder().decode(b), from: new URL(g).host }; })); } catch { return null; } finally { clearTimeout(t); all.abort(); }
}
export const POLICY = "default-src 'none'; img-src data:; font-src data:; media-src data:; style-src 'unsafe-inline'";
const plain = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
/** the page as it goes in a frame with no rights: our policy before its first byte, and plain text as text */
export const framed = (text) => '<!doctype html><meta http-equiv="Content-Security-Policy" content="' + POLICY + '"><meta name="referrer" content="no-referrer"><meta name="viewport" content="width=device-width,initial-scale=1">' + (/<[a-z!]/i.test(text) ? text : '<pre style="white-space:pre-wrap;font:16px/1.5 system-ui;padding:16px">' + plain(text) + '</pre>');   // regex-ok: is there a tag
/** a page of a title, words and a picture (a data: address) */
export const compose = ({ title = '', words = '', picture = '', about = '' }) => '<!doctype html>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width,initial-scale=1">\n<title>' + plain(title || 'A page') + '</title>\n<style>body{font:18px/1.6 system-ui,sans-serif;max-width:36em;margin:0 auto;padding:32px 22px;color:#1b1b1f;background:#fff;overflow-wrap:anywhere}h1{line-height:1.2;margin:0 0 .6em}img{display:block;max-width:100%;height:auto;border-radius:10px;margin:0 0 1.2em}p{white-space:pre-line}</style>\n'
  + (title ? '<h1 dir="auto">' + plain(title) + '</h1>\n' : '') + (picture ? '<img src="' + plain(picture) + '" alt="' + plain(about) + '">\n' : '') + String(words).replace(/\r/g, '').split(/\n\s*\n/).filter((p) => p.trim()).map((p) => '<p dir="auto">' + plain(p.trim()) + '</p>\n').join('');   // regex-ok: a blank line between paragraphs
/** into the person's own account at Pinata, with their key, straight from here. -> the address, or an Error in words for them */
export const PINATA = { at: 'https://uploads.pinata.cloud/v3/files', join: 'https://app.pinata.cloud/register', keys: 'https://app.pinata.cloud/developers/api-keys' };
export async function toPinata(text, key, name = 'page', { go = (...a) => fetch(...a) } = {}) {
  const bytes = new TextEncoder().encode(text), cid = await addressOf(bytes), f = new FormData(); f.append('network', 'public'); f.append('cid_version', 'v1'); f.append('name', name.slice(0, 50) + '.html'); f.append('file', new Blob([bytes], { type: 'text/html' }), 'page.html');
  let r; try { r = await go(PINATA.at, { method: 'POST', headers: { authorization: 'Bearer ' + key.trim() }, body: f, credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(60_000) }); } catch { throw new Error('Pinata did not answer. Try again.'); }
  if (r.status === 401 || r.status === 403) throw new Error('Pinata did not take that key.'); if (!r.ok) throw new Error('Pinata said no (' + r.status + ').'); const j = await r.json().catch(() => ({})), got = (j.data || j).cid; if (got !== cid) throw new Error('Pinata gave it another address than it should have.'); return cid;
}
