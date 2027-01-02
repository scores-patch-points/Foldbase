// page.mjs: somebody else's page, shown at hyphae.social/?<address> under a banner that says it is not ours. build.mjs makes one file of this; README.md says where it is put.
//
// WHERE IT IS. Not with us. The address is the page's own hash (an IPFS address, bafkrei…: one file), or a domain of the publisher's whose DNS says which (TXT _dnslink.<domain> = dnslink=/ipfs/bafkrei…). The reader's browser asks public IPFS gateways for
// the bytes, and shows them only if they hash to the address: no gateway can change a page, and we hold neither the page, its name nor who asked for it. Nobody has to ask us to publish.
// WHAT IT MAY DO. Nothing but be read. It is in a frame with no rights at all (`sandbox`), and a policy that lets it load nothing: no script, form, tracker, link out or picture from elsewhere. The banner is outside the frame.
// And this page itself is given no origin by the server (build.mjs HEAD): people sign in to chat at the same address, and a fault here could still not reach what their browser keeps for it.
// SHORT NAMES (?example) are a list of ours (names.json), so each one is a choice of ours, unlike the two above. CLOSED ("open": false): only that list is shown.
// WHAT WE KEEP. That list, and a way to say no: off.json, the addresses that are not shown here. It does not take a page off IPFS, and does not pretend to.
// Typed gaps: a page can still SAY anything, under our name in the address bar. A page changed by one byte has another address. Whether gateways answer is not ours to promise.
import { GATES, take, framed } from '../app/one-page.mjs';
export const DNS = 'https://cloudflare-dns.com/dns-query?type=TXT&name=_dnslink.';
const CID = /^bafkrei[a-z2-7]{52}$/, NAME = /^[a-z0-9][a-z0-9-]{1,40}$/, HOST = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/, LINK = /^"?dnslink=\/ipfs\/(bafkrei[a-z2-7]{52})\/?"?$/;   // regex-ok: the formats of an address, a host name and a DNS record
/** '?bafkrei…', '?garden.example.org' or '?example' -> { cid }, { host } or { name }; anything else is not one */
export function read(search) { const q = String(search).slice(1).toLowerCase(); return CID.test(q) ? { cid: q } : HOST.test(q) ? { host: q } : NAME.test(q) ? { name: q } : null; }
/** -> { cid, text, from } or an Error that says why, in words for a reader. off: addresses not shown here */
export async function bring(want, { off = [], names = {}, open = true, gates = GATES, dns = DNS, go = (...a) => fetch(...a), ms = 20_000 } = {}) {
  const no = new Error('This page is not shown here.'); let cid = want.cid || (want.name && Object.hasOwn(names, want.name) ? names[want.name] : ''); if (want.name && !cid) throw new Error('That name has no page.'); if (!open && !want.name) throw new Error('Other pages are not open yet.'); if (want.host && off.includes(want.host)) throw no;
  if (!cid) { let j; try { const r = await go(dns + want.host, { headers: { accept: 'application/dns-json' }, credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(ms) }); j = await r.json(); } catch { throw new Error('That name could not be looked up.'); } for (const a of j.Answer || []) cid ||= (LINK.exec(a.data) || [])[1]; if (!cid) throw new Error('That name has no page.'); }
  if (off.includes(cid)) throw no; const got = await take(cid, { gates, go, ms }); if (!got) throw new Error('No copy of this page answers right now.'); return { cid, ...got };
}
export const SAYS = 'Not managed by hyphae.social. Somebody else made this page and keeps it.';
/** draw it. doc: an empty page */
export async function show(doc, want, o = {}) {
  const el = (t, css, text) => { const e = doc.createElement(t); e.style.cssText = css; if (text) e.textContent = text; return e; }, name = want.host || want.name || want.cid; doc.title = 'Not managed by hyphae.social'; for (const [k, v] of [['robots', 'noindex,nofollow'], ['referrer', 'no-referrer']]) { const m = doc.createElement('meta'); m.name = k; m.content = v; doc.head.append(m); }
  doc.body.style.cssText = 'margin:0;height:100dvh;display:flex;flex-direction:column;background:#fff;color:#1b1b1f;font:15px/1.4 system-ui,sans-serif'; const bar = el('header', 'display:flex;gap:4px 16px;align-items:center;flex-wrap:wrap;padding:10px 16px;background:#fff3cd;border-bottom:2px solid #b98900'), rep = el('a', 'color:#1b1b1f;padding:10px 0', 'Report'), main = el('main', 'flex:1;min-height:0;display:grid', ''); bar.setAttribute('role', 'banner');
  rep.href = 'mailto:archon@intelechia.com?subject=' + encodeURIComponent('Report a page: ' + name); bar.append(el('b', 'flex:1 1 240px', SAYS), rep); main.append(el('p', 'place-self:center', 'Looking\u2026')); doc.body.replaceChildren(bar, main);
  try { const got = await bring(want, o), f = el('iframe', 'border:0;width:100%;height:100%'); f.setAttribute('sandbox', ''); f.setAttribute('referrerpolicy', 'no-referrer'); f.title = 'A page by somebody else'; f.srcdoc = framed(got.text); main.replaceChildren(f); return got; } catch (e) { main.replaceChildren(el('p', 'place-self:center;padding:16px', e.message)); return null; }
}
