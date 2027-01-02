// own.mjs: a person's own domain for their page, at hyphae.social/own-name. It says the one record to add, who runs the domain (by its name servers) with links straight to them, and looks whether the record is there.
// We keep nothing and are told nothing: the record is at the person's own provider, and this page asks public DNS (Cloudflare's) from their browser.
// The record is looked for only when they ask: DNS remembers for a while that a thing was not there.
// Typed gaps: tried with no provider's own account. The links are theirs and may move. Forwarding cannot be looked at from a browser.
const G = 'https://www.godaddy.com', N = 'https://www.namecheap.com/support/knowledgebase/article.aspx/', Q = 'https://support.squarespace.com/hc/en-us/articles/', C = 'https://developers.cloudflare.com/', I = 'https://www.ionos.com/help/domains/';
/** ns: the ends of their name servers' names. at: where the person's domains are, after signing in. txt, forward: their own help (looked up 2027-01-01) */
export const PROVIDERS = [
  { name: 'GoDaddy', ns: ['domaincontrol.com'], at: 'https://dcc.godaddy.com/control/portfolio', txt: G + '/help/add-a-txt-record-19232', forward: G + '/help/forward-my-domain-12123' },
  { name: 'Namecheap', ns: ['registrar-servers.com', 'namecheaphosting.com'], at: 'https://ap.www.namecheap.com/domains/list/', txt: N + '317/2237/how-do-i-add-txtspfdkimdmarc-records-for-my-domain/', forward: N + '385/2237/how-to-set-up-a-url-redirect-for-a-domain/' },
  { name: 'Squarespace', ns: ['squarespacedns.com', 'googledomains.com'], at: 'https://account.squarespace.com/domains', txt: Q + '31120980444429-Adding-TXT-records', forward: Q + '214767107-Forwarding-a-domain' },
  { name: 'Cloudflare', ns: ['cloudflare.com'], at: 'https://dash.cloudflare.com/?to=/:account/:zone/dns/records', txt: C + 'dns/manage-dns-records/how-to/create-dns-records/', forward: C + 'rules/url-forwarding/single-redirects/create-dashboard/' },
  { name: 'Porkbun', ns: ['porkbun.com'], at: 'https://porkbun.com/account/domainsSpeedy', txt: 'https://kb.porkbun.com/article/231-how-to-add-dns-records-on-porkbun', forward: 'https://kb.porkbun.com/article/39-how-to-set-up-url-forwarding' },
  { name: 'IONOS', ns: ['ui-dns.com', 'ui-dns.de', 'ui-dns.org', 'ui-dns.biz'], at: 'https://my.ionos.com/domains', txt: I + 'configuring-txt-and-srv-records/managing-txt-records/', forward: I + 'forwarding-a-domain/forwarding-a-domain-to-a-different-domain/' },
  { name: 'Hostinger', ns: ['dns-parking.com', 'hostinger.com'], at: 'https://hpanel.hostinger.com/domains', txt: 'https://www.hostinger.com/support/1583249-how-to-manage-dns-records-at-hostinger/', forward: 'https://www.hostinger.com/ca/tutorials/how-to-redirect-a-domain' },
  { name: 'Name.com', ns: ['name.com'], at: 'https://www.name.com/account/domain', txt: 'https://www.name.com/support/articles/115004972547-adding-a-txt-record', forward: 'https://www.name.com/support/articles/205188658-adding-url-forwarding' },
  { name: 'Gandi', ns: ['gandi.net', 'gandi-ns.fr'], at: 'https://admin.gandi.net/domain', txt: 'https://docs.gandi.net/en/domain_names/common_operations/dns_records.html', forward: 'https://docs.gandi.net/en/domain_names/common_operations/web_forwarding.html' },
];
export const SITE = 'https://hyphae.social/?', ASK = 'https://cloudflare-dns.com/dns-query';
const CID = /(?:^|[^a-z0-9])(bafkrei[a-z2-7]{52})(?![a-z0-9])/;   // regex-ok: an address
/** what was typed or pasted -> the page's address, or '' */
export const pageOf = (t) => (CID.exec(String(t).trim().toLowerCase()) || [])[1] || '';
/** what was typed or pasted (garden.org, https://garden.org/x) -> the domain, or '' */
export function domainOf(t) { let h; try { h = new URL(String(t).trim().replace(/^(?!\w+:\/\/)/, 'https://')).hostname.replace(/\.$/, ''); } catch { return ''; } return h.length < 200 && /^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$/.test(h) ? h : ''; }   // regex-ok: the formats of a web address and a host name
export const providerOf = (servers) => PROVIDERS.find((p) => servers.some((s) => p.ns.some((e) => s === e || s.endsWith('.' + e)))) || null;
async function dns(name, type, go) { const r = await go(`${ASK}?type=${type}&name=${encodeURIComponent(name)}`, { headers: { accept: 'application/dns-json' }, credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(15_000) }); if (!r.ok) throw new Error('DNS did not answer. Try again.'); return ((await r.json()).Answer || []).filter((a) => a.type === { NS: 2, TXT: 16, A: 1 }[type]).map((a) => String(a.data)); }
/** -> what to do for this page and domain: { record, forward, provider, servers, used } */
export async function plan(cid, domain, go = (...a) => fetch(...a)) {
  let zone = domain, servers = []; for (const L = domain.split('.'); L.length > 1 && !servers.length; L.shift()) { zone = L.join('.'); servers = (await dns(zone, 'NS', go)).map((s) => s.toLowerCase().replace(/\.$/, '')); } if (!servers.length) throw new Error('No such domain was found.');   // regex-ok: the dot at the end of a DNS name
  const sub = domain === zone ? '' : domain.slice(0, -zone.length - 1), used = (await dns(domain, 'A', go).catch(() => [])).length > 0;
  return { domain, zone, servers, provider: providerOf(servers), used, record: { type: 'TXT', name: sub ? '_dnslink.' + sub : '_dnslink', value: 'dnslink=/ipfs/' + cid }, forward: { from: sub || '@', to: SITE + domain } };
}
/** is the record there? -> 'yes', 'other' (one for another page) or 'no' */
export async function there(cid, domain, go = (...a) => fetch(...a)) { const L = (await dns('_dnslink.' + domain, 'TXT', go)).map((t) => t.replaceAll('"', '').trim()).filter((t) => t.startsWith('dnslink=')); return !L.length ? 'no' : L.length === 1 && L[0].replace(/\/$/, '') === 'dnslink=/ipfs/' + cid ? 'yes' : 'other'; }   // regex-ok: a slash at the end

/** the page itself. open: whether pages are shown yet (build.mjs) */
export function draw(doc, { open = true, go } = {}) {
  const $ = (s) => doc.querySelector(s), el = (t, o = {}, ...kids) => { const e = doc.createElement(t); for (const [k, v] of Object.entries(o)) k in e ? e[k] = v : e.setAttribute(k, v); e.append(...kids); return e; }, out = (href, text, cls = '') => el('a', { href, target: '_blank', rel: 'noopener noreferrer', className: cls }, text);
  const copy = (label, text) => { const b = el('button', { type: 'button', className: 'copy', onclick: async () => { try { await doc.defaultView.navigator.clipboard.writeText(text); b.textContent = 'Copied'; } catch { doc.defaultView.getSelection().selectAllChildren(code); b.textContent = 'Selected'; } setTimeout(() => { b.textContent = 'Copy'; }, 2000); } }, 'Copy'), code = el('code', {}, text); b.setAttribute('aria-label', 'Copy ' + label); return el('div', { className: 'row' }, el('span', {}, label), code, b); };
  const say = (t) => { $('#said').textContent = t; };
  if (!open) $('#soon').hidden = false; const [a, b] = decodeURIComponent(doc.location.hash.slice(1)).split(' '); if (a) $('#page').value = a; if (b) $('#domain').value = b;
  $('form').onsubmit = async (ev) => {
    ev.preventDefault(); const cid = pageOf($('#page').value), domain = domainOf($('#domain').value); $('#steps').replaceChildren(); if (!cid) { say('That is not a page\u2019s address. It has bafkrei in it.'); $('#page').focus(); return; } if (!domain) { say('That is not a domain.'); $('#domain').focus(); return; }
    say('Looking\u2026'); let p; try { p = await plan(cid, domain, go); } catch (e) { say(/timeout|fetch/i.test(e.name + e.message) ? 'DNS did not answer. Try again.' : e.message); return; } const P = p.provider; say('');   // regex-ok: the browser's own words for no answer
    const found = el('p', { role: 'status' }), check = el('button', { type: 'button', className: 'main', onclick: async () => { check.disabled = true; found.textContent = 'Looking\u2026'; try { const r = await there(cid, domain, go); if (r === 'yes') found.replaceChildren('It is there. ', out(p.forward.to, 'Open your page')); else found.textContent = r === 'other' ? 'There is a record for another page. Keep only this one.' : 'Not there yet. It can take an hour.'; } catch { found.textContent = 'DNS did not answer. Try again.'; } check.disabled = false; } }, 'Check');
    const who = P ? el('p', {}, out(P.at, 'Open ' + P.name, 'main')) : el('div', {}, el('p', {}, 'Open the company that runs ' + p.zone + '. Its name servers: ' + p.servers.slice(0, 2).join(', ') + '.'), el('p', { className: 'all' }, ...PROVIDERS.map((x) => out(x.at, x.name))));
    $('#steps').append(el('section', {}, el('h2', {}, '1. Add a record'), who, copy('Type', p.record.type), copy('Name', p.record.name), copy('Value', p.record.value), ...(P ? [el('p', {}, out(P.txt, 'How, at ' + P.name))] : []), check, found),
      el('section', {}, el('h2', {}, '2. Forward ' + domain), ...(p.used ? [el('p', { className: 'warn' }, domain + ' already opens something. Forwarding replaces it. To keep it, skip this, or start again with a name like my.' + p.zone + '.')] : []), copy('From', p.forward.from), copy('To', p.forward.to), ...(P ? [el('p', {}, out(P.forward, 'How, at ' + P.name))] : [])),
      el('section', {}, el('h2', {}, 'When your page changes'), el('p', {}, 'It has a new address. Put that in Value.'))); $('#steps h2').tabIndex = -1; $('#steps h2').focus();
  };
}
