// storage-ui.js: the person's own storage as a place for locked copies, in Settings > Copies and files: a NAS (by its WebDAV address, or in the desktop app its mounted folder) and IPFS.
// Each says whether it is connected, whether it works, and has one way out. A classic script: it uses the page's helpers (esc, ic, render, ENGINE, bigForm, placeAdd).
'use strict';
const stoRoutes = () => ENGINE.routeList().map((r, i) => ({ r, i }));
const stoDav = () => stoRoutes().filter(({ r }) => r.uri.startsWith('webdav:'));
/** a place only this computer's program reaches says which in its address (net.mjs placeBehind) */
const stoLocal = (place) => stoRoutes().filter(({ r }) => r.local && r.uri.includes('/at/' + place + '#'));
const stoHost = (uri) => { try { return new URL(uri.slice(uri.indexOf(':') + 1)).host; } catch (e) { return ''; } };
const stoState = (r) => (r.ok === false ? 'Not working: ' + (r.error || 'no answer') : r.ok ? 'Working' : 'Not tried yet');
const stoRow = (icon, name, say, buttons) => '<div class="mrow">' + ic(icon) + '<span class="u-grow"><b>' + esc(name) + '</b><div class="note">' + esc(say) + '</div></span>' + buttons + '</div>';
const stoBtn = (words, run, primary) => '<button class="b' + (primary ? ' p' : '') + '" onclick="' + run + '">' + words + '</button>';

function storageCard() {
  if (!window.ENGINE || !ENGINE.routeList || ENGINE.mirror) return '';
  const first = ENGINE.role !== 'guest', app = !!placesHost(), alone = guard('private');
  // NAS
  let nas = stoDav().map(({ r, i }) => stoRow('folder', 'NAS at ' + stoHost(r.uri), stoState(r), (r.ok === false ? stoBtn('Sign in', 'nasSignIn(' + i + ')', true) : '') + (first ? stoBtn('Disconnect', 'stoDrop(' + i + ')') : ''))).join('')
    + stoLocal('folder').map(({ r, i }) => stoRow('folder', 'Folder on this computer', stoState(r), stoBtn('Disconnect', 'stoDrop(' + i + ')'))).join('');
  const add = (app && placesHost().find ? stoBtn('Network', 'netOpen()', true) : '') + (app ? stoBtn('Choose folder', 'placeAdd(\'folder\')') : '') + (first ? stoBtn('Address', 'nasAdd()') : '');
  if (add) nas += stoRow('folder', nas ? 'Add another' : 'NAS or synced folder', app ? 'Its mounted folder is surest.' : 'Its WebDAV address.', add);
  if (!nas) nas = stoRow('folder', 'NAS', 'Add it on your first device.', '');
  // IPFS
  let ipfs;
  const on = stoLocal('ipfs');
  if (on.length) ipfs = on.map(({ r, i }) => stoRow('broadcast', 'IPFS', stoState(r), stoBtn('Disconnect', 'stoDrop(' + i + ')'))).join('') + '<div class="note">Only with devices this space is shared with. Copies they hold cannot be recalled.</div>';
  else if (!app) ipfs = stoRow('broadcast', 'IPFS', 'Desktop app only.', '');
  else if (alone) ipfs = stoRow('broadcast', 'IPFS', '\u201cUse no outside services\u201d is on.', '');
  else if (!ENGINE.report().share) ipfs = stoRow('broadcast', 'IPFS', 'Add a second device first.', '');
  else ipfs = IPFS.busy ? stoRow('broadcast', 'IPFS', 'Starting\u2026', '') : stoRow('broadcast', 'IPFS', IPFS.error || (localStorage.getItem('eodb-ipfs') === 'off' ? 'Off.' : 'Connects by itself.'), stoBtn('Connect', 'ipfsOn()'));
  return '<div class="gt">YOUR STORAGE</div><div class="card" id="storage"><div class="note u-mb8">Holds locked copies only.</div>' + nas + ipfs + '</div>';
}

/** ask for the address and sign-in, try them, and only then add the place */
async function nasAdd(url) {
  const c = await bigForm('NAS', 'The password stays on this device.', [['url', 'WebDAV address (https)', 'url', url], ['user', 'User name'], ['password', 'Password', 'password']]); if (!c) return;
  const uri = 'webdav:' + c.url.replace(/\/*$/, '');   // regex-ok: a closing slash
  try {
    await nasTry(c.url, c);
    await ENGINE.setDavSignIn(uri, c); await ENGINE.addRoute(uri, DEFAULT_ROUTES);
  } catch (e) { return alert(nasWhy(e)); }
  refreshLog(); D = fold(); render();
}
async function nasSignIn(i) {
  const r = ENGINE.routeList()[i]; if (!r) return;
  const c = await bigForm('NAS at ' + stoHost(r.uri), 'The password stays on this device.', [['user', 'User name'], ['password', 'Password', 'password']]); if (!c) return;
  try { await nasTry(r.uri.slice('webdav:'.length), c); await ENGINE.setDavSignIn(r.uri, c); await ENGINE.syncOnce(); } catch (e) { return alert(nasWhy(e)); }
  refreshLog(); D = fold(); render();
}
const nasTry = async (url, c) => (await import('./webdav-carrier.mjs')).webdavCarrier(url, { auth: () => c }).list();
/** a page is told nothing about why a server did not answer it: off, a certificate it does not trust, or no leave for this site (CORS) */
const nasWhy = (e) => (e && (e.name === 'TypeError' || e.name === 'TimeoutError')
  ? 'No answer. The NAS must be on, use https, and allow this site (CORS).' + (placesHost() ? ' Or use Choose folder.' : '')
  : 'Not added: ' + ((e && e.message) || e));
async function stoDrop(i) {
  const r = ENGINE.routeList()[i]; if (!r || !confirm('Disconnect? What it holds stays there, locked.')) return;
  try { if (r.local && r.uri.includes('/at/ipfs#')) localStorage.setItem('eodb-ipfs', 'off'); await ENGINE.removeRoute(r.uri); if (r.local && placesHost() && placesHost().drop) await placesHost().drop(r.uri); if (r.uri.startsWith('webdav:')) await ENGINE.setDavSignIn(r.uri, null); } catch (e) { return alert('Not disconnected: ' + ((e && e.message) || e)); }
  refreshLog(); D = fold(); render();
}

/* ---- the network, as a file window shows it ---- */
let NET = [];
const NET_KIND = { smb: 'SMB', afp: 'AFP', nfs: 'NFS', webdav: 'WebDAV', webdavs: 'WebDAV' };
function netSheet(body) {
  openSheet('<div class="fh u-mb10"><h2>Network</h2><button class="b g u-push" aria-label="Look again" onclick="netOpen()">' + ic('arrow-clockwise') + '</button><button class="b g" aria-label="Close" onclick="closeM()">' + ic('x') + '</button></div>' + body);
  document.getElementById('modal').classList.add('on');
}
async function netOpen() {
  const host = placesHost(); if (!host || !host.find) return;
  netSheet('<div class="note" role="status">Looking\u2026</div>');
  const r = await host.find().catch((e) => ({ error: e.message })); if (!document.getElementById('modal').classList.contains('on')) return;
  if (r.error) return netSheet('<div class="note">Could not look: ' + esc(r.error) + '</div>');
  NET = r.servers;
  netSheet(NET.length ? '<div id="netlist">' + NET.map((s, i) => '<button class="srow" onclick="netPick(' + i + ')">' + ic('cpu') + '<span class="u-grow">' + esc(s.name) + '</span><small class="note">' + [...new Set(s.offers.map((o) => NET_KIND[o.kind]))].join(', ') + '</small></button>').join('') + '</div>'
    : '<div class="note">Nothing is announcing files here.</div>');
}
/** one machine: what it offers. A WebDAV one is added by its address; the others open in the system's file window, and then its folder is chosen */
function netPick(i) {
  const s = NET[i]; if (!s) return;
  const share = s.offers.find((o) => ['smb', 'afp', 'nfs'].includes(o.kind)), dav = s.offers.find((o) => o.kind === 'webdavs'), first = ENGINE.role !== 'guest';
  netSheet('<div class="note u-mb8">' + esc(s.name) + '</div>'
    + (share ? '<button class="b p wide" onclick="netMount(' + i + ')">' + ic('folder') + ' 1. Open</button><button class="b wide u-mt8" onclick="closeM();placeAdd(\'folder\')">' + ic('check') + ' 2. Choose its folder</button>' : '')
    + (dav && first ? '<button class="b wide u-mt8" onclick="netDav(' + i + ')">' + ic('link') + ' Sign in (WebDAV)</button>' : '')
    + (!share && !(dav && first) ? '<div class="note">It offers nothing Foldbase can use from here.</div>' : ''));
}
async function netMount(i) {
  const s = NET[i], o = s && s.offers.find((x) => ['smb', 'afp', 'nfs'].includes(x.kind)); if (!o) return;
  const r = await placesHost().open(s.host, o.kind).catch((e) => ({ error: e.message })); if (r.error) alert(r.error);
}
function netDav(i) {
  const s = NET[i], o = s && s.offers.find((x) => x.kind === 'webdavs'); if (!o) return;
  closeM(); nasAdd('https://' + s.host.replace(/\.$/, '') + ':' + o.port + '/');
}
/* IPFS connects by itself in the desktop app once there is a second device to meet (the owner, 30 Dec 2026), until it is disconnected here or "Use no outside services" is on.
   It is connected to the devices this space is shared with and to nobody else (the owner, 31 Dec 2026): what is shared with them goes to them this way by itself (ipfs-circle.mjs).
   The program is fetched the first time. A failure is said on the card, not in a box, and tried again later. */
const IPFS = { busy: false, error: '', failed: 0 };
const IPFS_AGAIN_MS = 10 * 60_000;   // typed gap: how long after a failure, hand-set
let IPFS_CIRCLE = null, CIRCLE_AT = 0;
/** the devices of this space tell each other where their IPFS programs are, and this computer's is told whom to know; and under which key each holds locked pieces for people it knows (others.mjs). With no `host` (a tab, a phone, IPFS off) only the second */
async function ipfsPeople(host, secret) {
  if (host && !host.people) host = null;   // an older desktop app
  CIRCLE_AT = Date.now();
  if (!IPFS_CIRCLE || IPFS_CIRCLE.secret !== secret || IPFS_CIRCLE.space !== ENGINE) { if (IPFS_CIRCLE) IPFS_CIRCLE.stop(); IPFS_CIRCLE = null; const M = await import('./ipfs-circle.mjs'); IPFS_CIRCLE = { secret, space: ENGINE, ...M.circle(ENGINE, async (l) => (host ? host.people(secret, l) : {}), peopleSides(ENGINE)) }; }
  await IPFS_CIRCLE.tick().catch((e) => console.warn('IPFS:', e.message));
}
/** devices of other people in this space: not this one, and not the person's own */
const peopleHere = (E = ENGINE) => E.members().filter((m) => !m.self && !m.mine && !m.changed).map((m) => m.pub);
/** what holds for others on this device: one for the device, in the app's own window */
const deviceOthers = () => { try { return window.EODB_OTHERS || accountsHost().EODB_OTHERS || null; } catch { return null; } };
/** what the page does in each shared space: says this device's key, and keeps whom it heard */
/** whose a device is, as far as is known: { pub -> marks } (others.mjs turns them into hashes) */
const whoseHere = (E) => new Map(E.members().map((m) => [m.pub, [nameMark(nicks()[m.id] || m.name)]]));
const nameMark = (n) => { const t = String(n || '').normalize('NFKC').trim().toLowerCase(); return t ? 'name|' + t : ''; };
const peopleSides = (E, there = () => peopleHere(E), whose = () => whoseHere(E)) => ({ hold: () => { const O = deviceOthers(); if (!O) return ''; if (there().length && !E.report().share?.removed) { const hold = O.peopleId(E.name, E.keySecret('others-hold')); return hold && { hold, ...O.passOn(E.name) }; } O.notPeople(E.name); return ''; }, heard: (m, more = new Map()) => { const O = deviceOthers(); if (!O) return; const w = whose(); O.setPeople(E.name, m, there(), new Map(there().map((d) => [d, { tags: w.get(d) || [], heard: more.has(d), ...more.get(d) }]))); } });
/** every shared space and folder this window has open, for holding only: where IPFS has its own circle that one says both. At most one for each, at most every two and a half minutes for the space shown */
const FOLDER_CIRCLES = new Map();
async function peopleCircles() {
  if (!window.ENGINE || UNSAVED || guard('private') || !navigator.onLine || !deviceOthers()) return;
  if (ENGINE.report().share && !ENGINE.mirror && Date.now() - CIRCLE_AT > 150_000) await ipfsPeople(null, null);
  if (!ENGINE.report().share) deviceOthers().notPeople(ENGINE.name);
  const F = !FRAMED && typeof CX !== 'undefined' && CX.of === ENGINE && CX.F, L = F ? F.list().filter((r) => !r.out && !ACCOUNTS.has(r.name)) : [];
  for (const [n, c] of FOLDER_CIRCLES) if (!L.some((r) => r.name === n)) { c.stop(); FOLDER_CIRCLES.delete(n); }
  for (const r of L) try {
    const E = await F.engine(r.id); let c = FOLDER_CIRCLES.get(r.name); if (c && c.of !== E) { c.stop(); c = null; }
    if (!c) { const M = await import('./ipfs-circle.mjs'); c = { of: E, at: 0, there: [], whose: new Map() }; const one = c; Object.assign(c, M.circle(E, async () => ({}), peopleSides(E, () => one.there, () => one.whose))); FOLDER_CIRCLES.set(r.name, c); }
    if (Date.now() - c.at > 55_000) { c.at = Date.now(); const l = (await F.people(r.id, typeof MSG !== 'undefined' && MSG.pairs ? MSG.pairs.vouched(r.id) : [])).filter((p) => !p.self); c.whose = new Map(l.map((p) => [p.pub, [nameMark(nicks()[p.pub.slice(0, 8)] || p.name), p.who ? 'talk|' + (p.who.ct || p.who.pair) : '']])); c.there = l.map((p) => p.pub); await c.tick(); }
  } catch (e) { console.warn('people:', e && e.message || e); }
}
async function ipfsKeep() {
  const host = window.foldbaseHost && window.foldbaseHost.places;
  if (IPFS.busy || !host || !host.drop || !window.ENGINE || UNSAVED || ENGINE.mirror || !ENGINE.report().share || guard('private') || !navigator.onLine) return;
  if (localStorage.getItem('eodb-ipfs') === 'off' || Date.now() - IPFS.failed < IPFS_AGAIN_MS) return;
  IPFS.busy = true;
  try {
    const secret = await ENGINE.meetingSecret('ipfs'); if (!secret) return;
    // a removed device changes the secret: the place under the old one is left, and the new one taken
    const mark = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('eodb-ipfs-mark|' + secret)))].slice(0, 8).join('.'), key = 'eodb-ipfs-at:' + ENGINE.name, had = stoLocal('ipfs');
    if (had.length && (localStorage.getItem(key) || mark) === mark) { localStorage.setItem(key, mark); await ipfsPeople(host, secret); return; }
    const r = await host.add('ipfs', secret); if (!r || r.error) throw new Error((r && r.error) || 'it did not start');
    for (const old of had) if (old.r.uri !== r.route) { await ENGINE.removeRoute(old.r.uri); await host.drop(old.r.uri); }
    await ENGINE.addLocalRoute(r.route, DEFAULT_ROUTES); localStorage.setItem(key, mark); IPFS.error = ''; refreshLog(); D = fold(); await ipfsPeople(host, secret);
  } catch (e) { IPFS.failed = Date.now(); IPFS.error = String((e && e.message) || e); console.warn('IPFS:', IPFS.error); }
  finally { IPFS.busy = false; if (U.setsec === 'backup') render(); }
}
function ipfsOn() { localStorage.removeItem('eodb-ipfs'); IPFS.failed = 0; IPFS.error = ''; ipfsKeep(); if (U.setsec === 'backup') render(); }
if (typeof setInterval === 'function') { setTimeout(ipfsKeep, 15_000); setInterval(ipfsKeep, 60_000); }
