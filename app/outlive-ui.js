// outlive-ui.js: "What if something goes away?", in Settings > Copies and files: what outlive.mjs works out, and one switch for each way to do better. And, in the desktop app, the part that keeps this computer's
// public address (desktop/reach.cjs) told to the space's other devices. Nothing here is a secret: the addresses go in the sealed log.
'use strict';
let OUTLIVE = null; import('./outlive.mjs').then((m) => { OUTLIVE = m; if (U && U.setsec === 'backup') render(); }).catch((e) => console.warn('outlive:', e && e.message || e));
const REACH = { now: null, told: '', busy: false, places: [], error: '' };
const reachHost = () => (window.foldbaseHost && window.foldbaseHost.reach) || null;
const placesHost = () => (window.foldbaseHost && window.foldbaseHost.places) || null;
const outliveMaker = () => !!ENGINE && ENGINE.role !== 'guest' && !ENGINE.mirror;
/** on by itself in the desktop app once the space is shared with anything, until the person turns it off or uses no outside services */
const reachWanted = () => !!reachHost() && !!ENGINE && !UNSAVED && outliveMaker() && !!ENGINE.report().share && !guard('private') && localStorage.getItem('eodb-reach') !== 'off';

async function reachKeep() {
  const host = reachHost(); if (!host || !window.ENGINE || REACH.busy) return; REACH.busy = true; const e = ENGINE;
  try {
    const want = reachWanted(), was = JSON.stringify(REACH.now); REACH.now = want ? await host.start() : await host.status();
    if (!want && REACH.now.on && (guard('private') || localStorage.getItem('eodb-reach') === 'off')) REACH.now = await host.stop();
    if (e !== ENGINE || !outliveMaker() || !e.report().share) return;
    const uri = want && REACH.now.url ? 'relay:' + REACH.now.url : '';
    if (uri) await host.allow(await e.boxesAt(uri), openingSpace());   // the boxes first: an address told before this computer takes them would answer no
    if (uri || !want) { if (REACH.told !== uri || !uri) await e.setReach(uri, { near: REACH.now.near || null, slow: !!REACH.now.slow }); REACH.told = uri; }   // while there is no address for a moment, the last one stands: saying so at every break would fill the log
    if (was !== JSON.stringify(REACH.now) && U.setsec === 'backup') render();
  } catch (x) { REACH.error = String(x && x.message || x); console.warn('reach:', REACH.error); } finally { REACH.busy = false; }
}
if (reachHost()) { reachHost().subscribe(() => reachKeep()); setTimeout(reachKeep, 8000); setInterval(reachKeep, 60_000); }
async function reachSet(on) { localStorage.setItem('eodb-reach', on ? 'on' : 'off'); await reachKeep(); render(); }

/** Public relays are on by themselves, once, for a space that already goes over the internet: never for one kept on this computer or its own network, with \u201cUse no outside services\u201d, or after anyone turned them off. */
const PUBLIC = { busy: false };
const goesOut = () => ENGINE.routeList().some((r) => /^(relay|http|mailbox):https:/.test(r.uri) && !r.local && r.uri !== REACH.told && !/\.(lhr\.(life|rocks|pro)|trycloudflare\.com)$/.test(OUTLIVE_HOST(r.uri)));   // this computer's own public address does not count   // regex-ok: a route's scheme
async function publicKeep() {
  if (PUBLIC.busy || !OUTLIVE || !window.ENGINE || UNSAVED || !outliveMaker() || !ENGINE.report().share || guard('private')) return; PUBLIC.busy = true;
  try { const s = ENGINE.shelves(); if (!s.ever && localStorage.getItem('eodb-public') !== 'off' && goesOut()) { await ENGINE.setShelves(OUTLIVE.PUBLIC_RELAYS); refreshLog(); if (U.setsec === 'backup') render(); } } catch (e) { console.warn('public relays:', e && e.message || e); } finally { PUBLIC.busy = false; }
}
setTimeout(publicKeep, 12_000); setInterval(publicKeep, 60_000);
const publicOn = () => ENGINE.shelves().on.length > 0;
async function publicSet(on) {
  localStorage.setItem('eodb-public', on ? 'on' : 'off'); let failed = []; try { failed = await ENGINE.setShelves(on ? OUTLIVE.PUBLIC_RELAYS : []); } catch (e) { alert('That could not be changed: ' + (e && e.message || e)); }
  if (failed.length) alert('Off. ' + failed.length + ' of the relays did not empty everything yet. They are asked again while Foldbase is open. What is left stays locked, and is due to end within 90 days.'); refreshLog(); D = fold(); render();
}
async function placeAdd(kind) {
  const host = placesHost(); if (!host) return;
  try { const r = await host.add(kind, kind === 'ipfs' ? await ENGINE.meetingSecret('ipfs') : ''); if (!r) return; if (r.error) return alert(r.error); await ENGINE.addLocalRoute(r.route, DEFAULT_ROUTES); }
  catch (e) { return alert('That place was not added: ' + (e && e.message || e)); }
  refreshLog(); D = fold(); render();
}
function outliveCard() {
  if (!OUTLIVE || !ENGINE || !ENGINE.report().share) return '';
  const list = ENGINE.routeList(), told = REACH.told, o = OUTLIVE.outlive({ places: list, reach: told || (list.find((r) => /\.(lhr\.life|trycloudflare\.com)$/.test(OUTLIVE_HOST(r.uri))) || {}).uri || '', people: ENGINE.audience() === 'me' ? 1 : 2, direct: !!ENGINE.directOn, devices: ENGINE.devices().length });   // regex-ok: host names
  const row = (q, a) => '<div class="mrow"><i class="dot" style="flex:none;background:var(--' + (a.level === 'yes' ? 'ok' : a.level === 'no' ? 'bad' : 'warn') + ')"></i><span><b>' + q + '</b><div class="note">' + esc(a.say) + '</div></span></div>';
  const sw = (title, say, on, call) => '<div class="mrow"><span class="u-grow"><b>' + title + '</b><div class="note">' + say + '</div></span><button class="swt" role="switch" aria-checked="' + !!on + '" aria-label="' + title + '" onclick="' + call + '(' + !on + ')"><i></i></button></div>';
  let h = '<div class="gt">WILL IT STILL SYNC?</div><div class="card" id="outlive">' + row('If Foldbase disappears', o.ours) + row('If any one company goes down', o.company) + row('If the internet goes down', o.internet) + '</div>';
  if (!outliveMaker()) return h;
  const priv = guard('private'), ways = []; h += '<div class="gt">MORE WAYS TO STAY IN STEP</div><div class="card" id="outliveways">';
  if (priv) h += '<div class="note u-mb8">\u201cUse no outside services\u201d is on, so public relays and a public address are not offered.</div>';
  else {
    ways.push(sw('Public relays', 'Locked copies of small changes, on ' + OUTLIVE.PUBLIC_RELAYS.length + ' relays run by other people, so it syncs without Foldbase. They cannot read them. They can see your network address, and how much there is and when. Turning this off asks them to empty it.', publicOn(), 'publicSet'));
    if (reachHost() && (!REACH.now || REACH.now.can !== false)) { const n = REACH.now || {}; ways.push(sw('This computer as a server', localStorage.getItem('eodb-reach') === 'off' ? 'Your other devices could reach this computer from anywhere while Foldbase is open here.' : n.url ? 'On, at ' + esc(n.url.replace('https://', '')) + ', through ' + esc(n.by) + (n.slow ? ' (slow, so it is used only when nothing else answers)' : '') + '. It answers while this computer is awake and Foldbase is open. Only locked data goes through it, and it is shut off from everything else on this computer.' : n.error ? 'Trying again. ' + esc(n.error) + '.' : 'Setting up\u2026', localStorage.getItem('eodb-reach') !== 'off', 'reachSet')); }
  }
  const add = (title, say, kind) => '<div class="mrow"><span class="u-grow"><b>' + title + '</b><div class="note">' + say + '</div></span><button class="b" onclick="placeAdd(\'' + kind + '\')">' + (kind === 'folder' ? 'Choose a folder' : 'Connect') + '</button></div>';
  if (placesHost()) {
    ways.push(add('A folder that syncs', 'Syncthing, Dropbox, iCloud Drive, a NAS or a memory stick. Choose the same folder on each computer that is already linked.', 'folder'));
    if (!priv) ways.push(add('IPFS', 'For computers that run IPFS Desktop. Connect each one that is already linked. After you remove a device, connect again.', 'ipfs'));
  }
  return h + ways.join('') + '<div class="mrow"><span class="u-grow"><b>The app itself</b><div class="note">One file that opens with no website. Keep it with a backup.</div></span><button class="b" onclick="saveApp()">' + ic('download-simple') + ' Save the app</button></div></div>';
}
const OUTLIVE_HOST = (uri) => { try { return new URL(uri.slice(uri.indexOf(':') + 1)).hostname; } catch { return ''; } };
