// page.mjs: somebody else's page, shown at hyphae.social/?<address> under a banner that says it is not ours. build.mjs makes one file of this; README.md says where it is put.
//
// WHERE IT IS. Not with us. The address is the page's own hash (an IPFS address, bafkrei…: one file), or a domain of the publisher's whose DNS says which (TXT _dnslink.<domain> = dnslink=/ipfs/bafkrei…). The reader's browser asks public IPFS gateways for
// the bytes, and shows them only if they hash to the address: no gateway can change a page, and we hold neither the page, its name nor who asked for it. Nobody has to ask us to publish.
// WHAT IT MAY DO. Nothing but be read. It is in a frame with no rights at all (`sandbox`), and a policy that lets it load nothing: no script, form, tracker, link out or picture from elsewhere. The banner is outside the frame.
// And this page itself is given no origin by the server (build.mjs HEAD): people sign in to chat at the same address, and a fault here could still not reach what their browser keeps for it.
// SHORT NAMES (?example) are a list of ours (names.json), so each one is a choice of ours, unlike the two above. CLOSED ("open": false): only that list is shown.
// WHAT WE KEEP. That list, and a way to say no: off.json, the addresses that are not shown here. It does not take a page off IPFS, and does not pretend to.
// Typed gaps: a page can still SAY anything, under our name in the address bar. A page changed by one byte has another address. Whether gateways answer is not ours to promise.
export const MOST = 1024 * 1024;   // typed gap: hand-set. One block of IPFS, so that its address is the plain hash of the file
export const GATES = ['https://ipfs.filebase.io/ipfs/', 'https://gateway.pinata.cloud/ipfs/', 'https://ipfs.orbitor.dev/ipfs/'], DNS = 'https://cloudflare-dns.com/dns-query?type=TXT&name=_dnslink.';
const CID = /^bafkrei[a-z2-7]{52}$/, NAME = /^[a-z0-9][a-z0-9-]{1,40}$/, HOST = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/, LINK = /^"?dnslink=\/ipfs\/(bafkrei[a-z2-7]{52})\/?"?$/;   // regex-ok: the formats of an address, a host name and a DNS record
/** '?bafkrei…', '?garden.example.org' or '?example' -> { cid }, { host } or { name }; anything else is not one */
export function read(search) { const q = String(search).slice(1).toLowerCase(); return CID.test(q) ? { cid: q } : HOST.test(q) ? { host: q } : NAME.test(q) ? { name: q } : null; }
const B32 = 'abcdefghijklmnopqrstuvwxyz234567';
/** the address of these bytes: CIDv1, raw, sha2-256 */
export async function addressOf(bytes) {
  const b = new Uint8Array([1, 0x55, 0x12, 32, ...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))]); let out = 'b', n = 0, v = 0; for (const x of b) { v = (v << 8) | x; n += 8; while (n >= 5) { out += B32[(v >>> (n - 5)) & 31]; n -= 5; } v &= (1 << n) - 1; } return n ? out + B32[(v << (5 - n)) & 31] : out;
}
async function some(url, go, signal) {   // no more than MOST is ever taken in
  const r = await go(url, { signal, credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store' }); if (!r.ok) throw new Error('it said ' + r.status); const parts = []; let n = 0; for (const R = r.body.getReader(); ;) { const { done, value } = await R.read(); if (done) break; if ((n += value.length) > MOST) { R.cancel().catch(() => {}); throw new Error('too long'); } parts.push(value); }
  const out = new Uint8Array(n); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out;
}
/** -> { cid, text, from } or an Error that says why, in words for a reader. off: addresses not shown here */
export async function bring(want, { off = [], names = {}, open = true, gates = GATES, dns = DNS, go = (...a) => fetch(...a), ms = 20_000 } = {}) {
  const no = new Error('This page is not shown here.'); let cid = want.cid || (want.name && Object.hasOwn(names, want.name) ? names[want.name] : ''); if (want.name && !cid) throw new Error('That name has no page.'); if (!open && !want.name) throw new Error('Other pages are not open yet.'); if (want.host && off.includes(want.host)) throw no;
  if (!cid) { let j; try { const r = await go(dns + want.host, { headers: { accept: 'application/dns-json' }, credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(ms) }); j = await r.json(); } catch { throw new Error('That name could not be looked up.'); } for (const a of j.Answer || []) cid ||= (LINK.exec(a.data) || [])[1]; if (!cid) throw new Error('That name has no page.'); }
  if (off.includes(cid)) throw no; const all = new AbortController(), t = setTimeout(() => all.abort(), ms);
  try { return await Promise.any(gates.map(async (g) => { const b = await some(g + cid, go, all.signal); if (await addressOf(b) !== cid) throw new Error('not what was asked for'); return { cid, text: new TextDecoder().decode(b), from: new URL(g).host }; })); } catch { throw new Error('No copy of this page answers right now.'); } finally { clearTimeout(t); all.abort(); }
}
export const POLICY = "default-src 'none'; img-src data:; font-src data:; media-src data:; style-src 'unsafe-inline'";
/** the page as it goes in the frame: our policy before its first byte, and plain text as text */
export const framed = (text) => '<!doctype html><meta http-equiv="Content-Security-Policy" content="' + POLICY + '"><meta name="referrer" content="no-referrer"><meta name="viewport" content="width=device-width,initial-scale=1">' + (/<[a-z!]/i.test(text) ? text : '<pre style="white-space:pre-wrap;font:16px/1.5 system-ui;padding:16px">' + text.replace(/&/g, '&amp;').replace(/</g, '&lt;') + '</pre>');   // regex-ok: is there a tag
export const SAYS = 'Not managed by hyphae.social. Somebody else made this page and keeps it.';
/** draw it. doc: an empty page */
export async function show(doc, want, o = {}) {
  const el = (t, css, text) => { const e = doc.createElement(t); e.style.cssText = css; if (text) e.textContent = text; return e; }, name = want.host || want.name || want.cid; doc.title = 'Not managed by hyphae.social'; for (const [k, v] of [['robots', 'noindex,nofollow'], ['referrer', 'no-referrer']]) { const m = doc.createElement('meta'); m.name = k; m.content = v; doc.head.append(m); }
  doc.body.style.cssText = 'margin:0;height:100dvh;display:flex;flex-direction:column;background:#fff;color:#1b1b1f;font:15px/1.4 system-ui,sans-serif'; const bar = el('header', 'display:flex;gap:4px 16px;align-items:center;flex-wrap:wrap;padding:10px 16px;background:#fff3cd;border-bottom:2px solid #b98900'), rep = el('a', 'color:#1b1b1f;padding:10px 0', 'Report'), main = el('main', 'flex:1;min-height:0;display:grid', ''); bar.setAttribute('role', 'banner');
  rep.href = 'mailto:archon@intelechia.com?subject=' + encodeURIComponent('Report a page: ' + name); bar.append(el('b', 'flex:1 1 240px', SAYS), rep); main.append(el('p', 'place-self:center', 'Looking\u2026')); doc.body.replaceChildren(bar, main);
  try { const got = await bring(want, o), f = el('iframe', 'border:0;width:100%;height:100%'); f.setAttribute('sandbox', ''); f.setAttribute('referrerpolicy', 'no-referrer'); f.title = 'A page by somebody else'; f.srcdoc = framed(got.text); main.replaceChildren(f); return got; } catch (e) { main.replaceChildren(el('p', 'place-self:center;padding:16px', e.message)); return null; }
}
