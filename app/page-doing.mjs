// page-doing.mjs: "What this page is doing", from what a host saw a page do (desktop/page-watch.cjs) to words. Pure: no DOM, no network. The checks are the ones The Markup's Blacklight
// made familiar (who listens for keys, session recorders, canvas fingerprinting), seen here on the person's own page instead of a test visit.
//
// A SENTENCE CLAIMS ONLY WHAT WAS SEEN. "Can see what you type" is: another company's script listens for keys on this page. It is not that it keeps or sends them, which was not seen, and
// the detail under it says so. What was not looked at is said to be not looked at, never "none".
//
// WHO IS WHO: made by hand from the companies' own addresses, a few dozen of the ones met most, and nothing taken from anybody's list. An address that is not here has an unknown owner,
// and that is what it is called. A script a site serves from its own address counts as the site's, whoever wrote it.
import { operatorOf } from './repack.mjs';

const WHO = {
  Google: 'google.com googleapis.com gstatic.com googleusercontent.com googletagmanager.com google-analytics.com doubleclick.net googlesyndication.com googleadservices.com googletagservices.com youtube.com youtube-nocookie.com ytimg.com ggpht.com recaptcha.net gmail.com firebaseio.com',
  Meta: 'facebook.com facebook.net fbcdn.net instagram.com cdninstagram.com whatsapp.com whatsapp.net meta.com threads.net',
  Microsoft: 'microsoft.com live.com office.com office.net office365.com microsoftonline.com msn.com bing.com bing.net clarity.ms azureedge.net outlook.com sharepoint.com linkedin.com licdn.com github.com githubassets.com githubusercontent.com',
  Amazon: 'amazon.com media-amazon.com ssl-images-amazon.com amazon-adsystem.com amazonaws.com cloudfront.net twitch.tv',
  Apple: 'apple.com icloud.com mzstatic.com cdn-apple.com', TikTok: 'tiktok.com tiktokcdn.com ttwstatic.com', X: 'twitter.com x.com twimg.com t.co ads-twitter.com', Pinterest: 'pinterest.com pinimg.com', Snap: 'snapchat.com sc-static.net', Reddit: 'reddit.com redd.it redditstatic.com redditmedia.com',
  Adobe: 'adobe.com adobedtm.com omtrdc.net demdex.net everesttech.net typekit.net', Oracle: 'oracle.com bluekai.com addthis.com', Salesforce: 'salesforce.com force.com krxd.net pardot.com exacttarget.com', HubSpot: 'hubspot.com hs-scripts.com hs-analytics.net hsforms.net hsforms.com hs-banner.com hscollectedforms.net usemessages.com',
  Yahoo: 'yahoo.com yimg.com', Yandex: 'yandex.ru yandex.com yandex.net yastatic.net', Criteo: 'criteo.com criteo.net', Taboola: 'taboola.com', Outbrain: 'outbrain.com', 'The Trade Desk': 'adsrvr.org', Xandr: 'adnxs.com', Magnite: 'rubiconproject.com', PubMatic: 'pubmatic.com', Quantcast: 'quantserve.com quantcast.com', Comscore: 'scorecardresearch.com', Chartbeat: 'chartbeat.com chartbeat.net', Nielsen: 'imrworldwide.com',
  Hotjar: 'hotjar.com hotjar.io', FullStory: 'fullstory.com', Mouseflow: 'mouseflow.com', 'Lucky Orange': 'luckyorange.com luckyorange.net', LogRocket: 'logrocket.com logrocket.io lr-ingest.com lr-ingest.io lr-in.com', Smartlook: 'smartlook.com smartlook.cloud', Inspectlet: 'inspectlet.com', Contentsquare: 'contentsquare.net contentsquare.com', 'Quantum Metric': 'quantummetric.com', 'Crazy Egg': 'crazyegg.com',
  Segment: 'segment.com segment.io', Mixpanel: 'mixpanel.com mxpnl.com', Amplitude: 'amplitude.com', Heap: 'heap.io heapanalytics.com', Optimizely: 'optimizely.com', 'New Relic': 'newrelic.com nr-data.net', Sentry: 'sentry.io sentry-cdn.com', Datadog: 'datadoghq.com datadoghq-browser-agent.com', Intercom: 'intercom.io intercom.com intercomcdn.com', Zendesk: 'zendesk.com zdassets.com', Klaviyo: 'klaviyo.com', OneTrust: 'onetrust.com cookielaw.org', TrustArc: 'trustarc.com', Stripe: 'stripe.com stripe.network', PayPal: 'paypal.com paypalobjects.com', Shopify: 'shopify.com shopifycdn.com', Cloudflare: 'cloudflare.com cloudflareinsights.com', Akamai: 'akamaihd.net go-mpulse.net', Fastly: 'fastly.net', jsDelivr: 'jsdelivr.net', Vimeo: 'vimeo.com vimeocdn.com', Spotify: 'spotify.com scdn.co', Dropbox: 'dropbox.com dropboxstatic.com',
  // sites that serve their own pages from a second address, so that it is not called somebody else's
  BBC: 'bbc.com bbc.co.uk bbci.co.uk', 'The New York Times': 'nytimes.com nyt.com', Wikimedia: 'wikipedia.org wikimedia.org wiktionary.org', eBay: 'ebay.com ebaystatic.com ebayimg.com', Netflix: 'netflix.com nflxext.com nflximg.net nflxvideo.net',
  Piano: 'piano.io tinypass.com cxense.com', Permutive: 'permutive.com permutive.app',
};
const BY_DOMAIN = new Map(Object.entries(WHO).flatMap(([name, list]) => list.split(' ').map((d) => [d, name])));
/** what these are sold for is recording a visit so that it can be played back */
const RECORDERS = { 'hotjar.com': 'Hotjar', 'hotjar.io': 'Hotjar', 'clarity.ms': 'Microsoft Clarity', 'fullstory.com': 'FullStory', 'mouseflow.com': 'Mouseflow', 'luckyorange.com': 'Lucky Orange', 'luckyorange.net': 'Lucky Orange', 'logrocket.com': 'LogRocket', 'logrocket.io': 'LogRocket', 'lr-ingest.com': 'LogRocket', 'lr-ingest.io': 'LogRocket', 'lr-in.com': 'LogRocket', 'smartlook.com': 'Smartlook', 'smartlook.cloud': 'Smartlook', 'inspectlet.com': 'Inspectlet', 'contentsquare.net': 'Contentsquare', 'quantummetric.com': 'Quantum Metric' };

const hostOf = (at) => { const s = String(at || ''); try { return s.includes('://') ? new URL(s).hostname : s.replace(/^\./, '').split(':')[0]; } catch { return ''; } };   // regex-ok: a cookie's domain
const under = (host, look) => { const l = host.split('.'); for (let i = 0; i < l.length; i++) { const hit = look(l.slice(i).join('.')); if (hit) return hit; } return null; };

/** who an address belongs to, seen from a page: { name, known, first }; `first` is the site itself */
export function ownerOf(at, page) {
  const host = hostOf(at), home = hostOf(page), name = under(host, (d) => BY_DOMAIN.get(d));
  if (!host || operatorOf(host) === operatorOf(home) || (name && name === under(home, (d) => BY_DOMAIN.get(d)))) return { name: 'This site', known: true, first: true };
  return name ? { name, known: true, first: false } : { name: `Unknown owner (${operatorOf(host)})`, known: false, first: false };
}

const KEYS = new Set(['keydown', 'keyup', 'keypress', 'input', 'beforeinput']);
const KINDS = [['keys', 'what you type', KEYS], ['mouse', 'your mouse or finger', new Set(['mousemove', 'mousedown', 'mouseup', 'mouseover', 'mouseout', 'mouseenter', 'mouseleave', 'click', 'dblclick', 'contextmenu', 'wheel', 'pointermove', 'pointerdown', 'pointerup', 'pointerover', 'touchstart', 'touchmove', 'touchend'])], ['scroll', 'scrolling', new Set(['scroll', 'scrollend'])],
  ['clipboard', 'copying and pasting', new Set(['copy', 'cut', 'paste'])], ['leaving', 'when you look away or leave', new Set(['visibilitychange', 'pagehide', 'beforeunload', 'unload', 'blur', 'focus'])], ['forms', 'forms and choices', new Set(['change', 'submit', 'focusin', 'focusout', 'select'])]];
const kindOf = (type) => KINDS.find(([, , set]) => set.has(type)) || ['other', 'other events'];
const PRINTS = { canvas: 'drew text on a canvas and read the picture back', audio: 'made a sound nobody hears and measured it', font: 'measured text in many fonts', graphics: 'read the name of the graphics chip', hardware: 'read several facts about this computer together (processor, memory, screen, languages)' };
const ASKS = { media: 'your camera or microphone', geolocation: 'your location', notifications: 'to show notifications', 'clipboard-read': 'to read what you copied', 'display-capture': 'to see your screen', midi: 'your MIDI devices', pointerLock: 'to capture the pointer', fullscreen: 'to go full screen' };

const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** those with a name first: they say more than an address does */
const namedFirst = (owners) => [...owners].sort((a, b) => b.known - a.known);
const UNNAMED = ' An unknown owner may be the site itself, using a second address.';
const listed = (names) => (names.length > 4 ? `${names.slice(0, 3).join(', ')} and ${names.length - 3} more` : names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0]);
/** "3 companies", or "3 others" when one of them is somebody nobody here can name */
const party = (owners) => count(owners.length, owners.every((o) => o.known) ? 'company' : 'other', owners.every((o) => o.known) ? 'companies' : 'others');
/** one owner by name, or how many and which */
const some = (owners, does) => (owners.length === 1 ? `${inWords(owners[0])[0].toUpperCase()}${inWords(owners[0]).slice(1)} ${does}.` : `${party(owners)} ${does}: ${listed(namedFirst(owners).map(inWords))}.`);
const inWords = (o) => (o.known ? o.name : `an ${o.name[0].toLowerCase()}${o.name.slice(1)}`);

/**
 * What to say about a page. `raw`: { url, deep (its scripts could be looked at), fromStart (watched since it began to load), listeners [{ type, on, script, line, top }], stored [{ origin, kind, names }],
 * cookies [{ name, domain, until }], talk [{ host, n, sent, by }], asked [{ permission, origin, said }], prints [{ kind, script }], gaps [words] }.
 * Gives { lines: [{ id, tone, text, detail }], groups: [{ name, first, flags, rows: [{ what, title, sub }] }] }: sentences first, the most telling at the top; then what was seen, by who it belongs to.
 */
export function tell(raw) {
  const page = raw.url, groups = new Map(), lines = [];
  const groupOf = (at) => { const o = ownerOf(at, page); if (!groups.has(o.name)) groups.set(o.name, { ...o, flags: new Set(), rows: [] }); return groups.get(o.name); };
  const flagged = (flag) => [...groups.values()].filter((g) => !g.first && g.flags.has(flag));

  for (const l of raw.listeners || []) {
    const g = groupOf(l.script || page), [kind, words] = kindOf(l.type);
    if (kind === 'keys' && l.top) g.flags.add('keys');
    g.rows.push({ what: 'Listening', kind, title: `${l.type} on ${l.on}${l.n > 1 ? ` (${l.n} times)` : ''}`, sub: `${words}${l.top ? '' : `, only inside its own frame (${hostOf(l.frame)})`} \u00b7 ${l.script ? `${l.script}${l.line ? `, line ${l.line}` : ''}` : 'a script in the page itself'}` });
  }
  const recorders = new Set();
  for (const t of raw.talk || []) {
    const g = groupOf(t.host), rec = under(hostOf(t.host), (d) => RECORDERS[d]); if (rec && !g.first) { recorders.add(rec); g.flags.add('recorder'); }
    const by = [...new Set((t.by || []).map((u) => ownerOf(u, page).name))];
    g.rows.push({ what: 'Talking to', title: t.host, sub: [count(t.n, 'request'), t.sent ? `${t.sent.toLocaleString('en')} bytes sent in them` : '', by.length ? `asked for by ${listed(by)}` : ''].filter(Boolean).join(' \u00b7 ') });
  }
  for (const c of raw.cookies || []) groupOf(c.domain).rows.push({ what: 'Remembering', title: `Cookie ${c.name}`, sub: `${c.domain.replace(/^\./, '')} \u00b7 ${c.until ? `asks to be kept until ${new Date(c.until * 1000).toISOString().slice(0, 10)}` : 'until the browser closes'}` });   // regex-ok: a cookie's domain
  for (const s of raw.stored || []) if (s.names.length) groupOf(s.origin).rows.push({ what: 'Remembering', stored: true, title: `${s.kind}: ${listed(s.names.map((n) => (n.length > 40 ? `${n.slice(0, 40)}\u2026` : n)))}`, sub: hostOf(s.origin) });
  for (const p of raw.prints || []) if (PRINTS[p.kind]) { const g = groupOf(p.script || page); g.flags.add('print'); g.rows.push({ what: 'Fingerprinting', kind: p.kind, title: PRINTS[p.kind][0].toUpperCase() + PRINTS[p.kind].slice(1), sub: p.script || 'a script in the page itself' }); }
  for (const a of raw.asked || []) groupOf(a.origin).rows.push({ what: 'Asking for', title: `Asked ${ASKS[a.permission] ? (ASKS[a.permission].startsWith('to ') ? ASKS[a.permission] : `for ${ASKS[a.permission]}`) : `for ${a.permission}`}`, sub: a.said === true ? 'allowed' : a.said === false ? 'refused' : 'waiting for your answer' });

  // ---- the sentences: who sees what you type, and who records the visit, before anything else
  const typing = flagged('keys');
  if (typing.length) lines.push({ id: 'keys', tone: 'bad', text: some(typing, 'can see what you type here'), detail: 'A script of theirs listens for keys on this page, so it is told what you press. That is what was seen: not whether they keep it or send it anywhere.' + (typing.every((g) => g.known) ? '' : UNNAMED) });
  if (recorders.size) lines.push({ id: 'recorder', tone: 'bad', text: `${recorders.size === 1 ? 'A session recorder is' : `${recorders.size} session recorders are`} on this page: ${listed([...recorders])}.`, detail: 'These are made to record a visit (moves, clicks, scrolling, sometimes typing) so it can be played back. This page contacted them. What they recorded was not seen.' });
  if (!typing.length && raw.deep) lines.push({ id: 'keys', tone: 'good', text: 'No other company\u2019s script was listening for what you type when this was checked.', detail: 'A script this site serves from its own address counts as the site\u2019s, whoever wrote it.' });
  const prints = [...groups.values()].filter((g) => g.flags.has('print')), others = prints.filter((g) => !g.first);
  if (prints.length) lines.push({ id: 'print', tone: 'bad', text: others.length ? some(others, 'took readings that can tell this computer from others') : 'This site took readings that can tell this computer from others.', detail: 'The readings come out a little differently on each computer, so together they can work like a name that no cookie holds. Some sites take them for other reasons, such as drawing.' });
  else if (raw.deep) lines.push(raw.fromStart ? { id: 'print', tone: 'good', text: 'None of the fingerprinting checked for was seen.', detail: 'Checked: canvas pictures, sound, fonts measured on a canvas, the graphics chip, and several facts about the computer read together. There are other ways.' } : { id: 'print', tone: 'ask', text: 'Not checked for fingerprinting yet: that has to be watched from the moment the page loads.', detail: '' });
  for (const a of new Set((raw.asked || []).map((x) => x.permission))) if (ASKS[a]) lines.push({ id: `ask-${a}`, tone: 'note', text: `This page asked ${ASKS[a].startsWith('to ') ? ASKS[a] : `for ${ASKS[a]}`}.`, detail: '' });
  const reached = [...groups.values()].filter((g) => !g.first && g.rows.some((r) => r.what === 'Talking to'));
  if (reached.length) lines.push({ id: 'talk', tone: 'note', text: `This page contacted ${reached.length === 1 ? inWords(reached[0]) : `${party(reached)}: ${listed(namedFirst(reached).map(inWords))}`}.`, detail: 'Whoever answers sees the network address this tab comes from. What was sent was counted, not read.' + (reached.every((g) => g.known) ? '' : UNNAMED) });
  else if ((raw.talk || []).length) lines.push({ id: 'talk', tone: 'good', text: 'This page contacted nobody but the site itself.', detail: '' });
  const cookies = (raw.cookies || []).length, holders = [...groups.values()].filter((g) => g.rows.some((r) => r.what === 'Remembering')), kept = [...groups.values()].flatMap((g) => g.rows).filter((r) => r.stored).length;
  if (cookies || kept) lines.push({ id: 'keep', tone: 'note', text: `This tab holds ${[cookies ? count(cookies, 'cookie') : '', kept ? 'other stored data' : ''].filter(Boolean).join(' and ')}, from ${holders.every((g) => g.first) ? 'this site' : count(holders.length, 'owner')}.`, detail: 'Shared with the pages opened from this tab, and gone when the last of them closes, except a sign-in you keep.' });

  const weight = (g) => (g.first ? 0 : (g.flags.has('keys') ? 8 : 0) + (g.flags.has('recorder') ? 4 : 0) + (g.flags.has('print') ? 2 : 0) + 1);
  const FLAGS = { keys: 'listens for typing', recorder: 'session recorder', print: 'fingerprinting' }, ORDER = ['Fingerprinting', 'Listening', 'Asking for', 'Talking to', 'Remembering'];
  return { lines, gaps: raw.gaps || [],
    groups: [...groups.values()].sort((a, b) => weight(b) - weight(a) || b.rows.length - a.rows.length).map((g) => ({ name: g.name, first: g.first, flags: [...g.flags].map((f) => FLAGS[f]), rows: g.rows.sort((a, b) => (b.kind === 'keys') - (a.kind === 'keys') || ORDER.indexOf(a.what) - ORDER.indexOf(b.what)) })) };
}
