// heimdall-ui.js: the Heimdall screen: which AIs and devices reached into this Foldbase today, and ending an AI's pass (heimdall.mjs makes the rows). A classic script: it uses the page's helpers.
// What AIs on a pass did is in the record of the Foldbase unlocked on this computer (connect/keeper.mjs), which opens to the person's words. The words go to this computer's own server and are not kept;
// what comes back is a key to look, held only in this page's memory, that ends when that Foldbase locks.
'use strict';
let HM = null; import('./heimdall.mjs').then((m) => { HM = m; if (U.sel === 'heimdall') render(); }).catch(() => {});
const HEIM = { f: 'All', pick: null, key: null, far: null, say: '', busy: false, net: null, netSay: '' };
const heimHere = () => !FRAMED && !window.EODB_SHELL && ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
const heimTime = (at) => new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
async function heimAsk(what, body) {
  const r = await fetch('./ai-record/' + what, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }), j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(r.status === 401 ? 'This browser is not paired with this computer\u2019s server.' : j.error || 'No answer.'), { status: r.status }); return j;
}
function heimToday() {
  const own = [], E = acctEngine(); if (E) own.push(...EODB_AI_LOG(E.view())); try { own.push(...JSON.parse(localStorage.getItem(AI_ROWS) || '[]')); } catch (e) { /* none */ }
  const names = new Map(ENGINE.people().map((p) => [p.id, personName(p)])), me = HM.deviceOf(ENGINE.writer);
  const T = HM.today({ ai: own, kept: HEIM.far && HEIM.far.rows, log: [...LOG.filter((e) => e.op !== 'app='), ...flowEntries()], me, nameOf: (d) => names.get(d) });
  if (MAC.it) T.rows = [...T.rows, ...HM.macRows(MAC.it.rows, MAC.names)].sort((a, b) => b.at - a.at); return T;
}
/* the programs on this Mac (hyphae/flows.mjs, and hyphae/load.mjs for how it is here): asked of this computer's own server, held in this page's memory only */
const MAC = { it: null, names: {}, busy: false }, heimMacHas = () => !!(MAC.it && MAC.it.can);
async function heimMac(what = 'look', body = {}) {
  if (!heimHere() || MAC.busy) return; MAC.busy = true; const was = JSON.stringify(MAC.it);
  try { const r = await heimAsk('mac-' + what, body); if (r.names) Object.assign(MAC.names, r.names); else MAC.it = r; } catch (e) { MAC.it = null; if (what !== 'look') alert('Not done: ' + ((e && e.message) || e)); }
  MAC.busy = false; if ((what !== 'look' || was !== JSON.stringify(MAC.it)) && U.sel === 'heimdall') render();
}
/* how this Mac is just now, as hyphae feels it, and the heavy work it keeps in line */
function heimMacHow() {
  const d = MAC.it.device; if (!d) return ''; const mins = (ms) => (ms < 6e4 ? 'under a minute' : Math.round(ms / 6e4) + ' min'), part = (t, l) => (l.length ? '<details class="hmline"><summary>' + l.length + ' ' + t + '</summary>' + l.map((x) => '<div class="hmfact"><span>' + esc(x.what) + '</span><b>' + mins(x.for) + '</b></div>').join('') + '</details>' : '');
  return '<div class="hmtile hmhow' + (d.slower || d.tight ? ' stop' : '') + '"><b>' + (d.tight ? 'Short of memory' : d.slower ? 'Slower than usual' : d.slower === false ? 'As quick as usual' : 'Still learning what is usual') + '</b><span>Heavy work</span>' + (part('running', d.running) + part('waiting', d.line) || '<span>none</span>') + '</div>';
}
function heimMacBar() {
  const on = MAC.it.on, kept = MAC.it.rows.length; return '<div class="hmmac">' + (MAC.it.problem ? '<span class="note" role="alert">' + esc(MAC.it.problem) + '</span>' : '') + '<button class="b' + (on ? '' : ' p') + '" onclick="heimMac(\'' + (on ? 'off' : 'on') + '\')">' + (on ? 'Stop watching' : 'Watch this Mac') + '</button>' + (kept ? '<button class="b" onclick="if(confirm(\'Delete the record of this Mac, every day of it?\'))heimMac(\'forget\')">Delete record</button>' : '') + '</div>';
}
function vHeimdall() {
  if (!HM) return '<h1>Heimdall</h1>';
  const T = heimToday(), far = HEIM.far, passes = HM.openPasses(far && far.leases), net = HM.isNet(HEIM.f), rows = net ? heimNet() : HM.shown(T.rows, HEIM.f), sel = rows.find((r) => r.key === HEIM.pick) || rows[0];
  const tile = (cls, head, sub, more = '') => '<div class="hmtile ' + cls + '"><b>' + esc(head) + '</b><span>' + esc(sub) + '</span>' + more + '</div>';
  const idle = passes.filter((p) => !T.rows.some((r) => r.lease === p.id));   // a pass not used today has no row to end it from
  const mark = !far ? '' : far.problem ? '<span class="chip c-w">Record changed: ' + esc(far.problem) + '</span>' : '<span class="note">Record intact</span>';
  let h = '<div class="hmhead"><h1>Heimdall</h1><span class="note">Today</span>' + mark + '</div><div class="hmtiles">'
    + tile('look', T.looks ? 'Yes, AI looked in here ' + (T.looks === 1 ? 'once' : T.looks + ' times') : far ? 'No AI looked in here' : 'No AI asked in this app', T.by.map(([w, c]) => w + ' ' + c).join(' \u00b7 '))
    + (far ? tile('', passes.length + ' open pass' + (passes.length === 1 ? '' : 'es'), passes.map((p) => p.agent + ', ends ' + heimEnds(p.until)).join(' \u00b7 '), idle.map(heimEndButton).join('')) : '')
    + (far || T.stopped ? tile('stop', T.stopped + ' stopped', T.reasons.map(([w, c]) => c + ' ' + w).join(' \u00b7 ')) : '') + '</div>';
  if (!far) h += heimHere() ? '<form class="card hmwords" onsubmit="heimOpen(event)"><label for="hmwords">See AIs that use a pass</label><input id="hmwords" type="password" autocomplete="off" placeholder="Your words"><button class="b p"' + (HEIM.busy ? ' disabled' : '') + '>Show</button>' + (HEIM.say ? '<span class="note" role="alert">' + esc(HEIM.say) + '</span>' : '') + '</form>'
    : '<p class="note">AIs that use a pass are shown on the computer where Foldbase is unlocked for them.</p>';
  const moving = ENGINE.big && ENGINE.big.jobs().filter((j) => j.moving), line = moving && moving.length ? ENGINE.big.line() : null; if (line && line.share) h += '<div class="hmtile hmhow"><b>' + (line.gaveWay ? 'Large files are giving way' : 'Large files at full speed') + '</b><span>' + esc(moving.map((j) => j.name + ', ' + Math.floor(100 * j.done) + '%').join(' \u00b7 ')) + '</span></div>';
  h += '<nav class="kindbar" aria-label="What to show">' + HM.FILTERS.concat(heimMacHas() ? ['This Mac'] : []).map((f) => '<button aria-pressed="' + (f === HEIM.f) + '"' + (f === HEIM.f ? ' class="on"' : '') + ' onclick="heimFilter(\'' + f + '\')">' + f + '</button>').join('') + '</nav>';
  if (HEIM.f === 'This Mac' && heimMacHas()) h += heimMacHow() + heimMacBar();
  if (net) h += '<p class="note">' + esc(heimNetSay()) + ' <button class="tool" onclick="heimSave()">Save record</button></p>';
  if (!rows.length) h += HEIM.f === 'This Mac' && !(MAC.it && MAC.it.on) ? '' : '<p class="note">Nothing ' + (net ? 'yet' : 'today') + '.</p>';
  else h += '<div class="hmgrid"><div class="hmlist">' + rows.map((r, i) => '<button class="hmrow' + (r === sel ? ' on' : '') + '" aria-expanded="' + (r === sel) + '" onclick="heimPick(' + i + ')"><span class="hmt">' + heimTime(r.at) + '</span><span class="hmd">' + r.dir + '</span><span class="hmw"><b>' + esc(r.who) + '</b><small>' + esc(heimWhat(r)) + '</small></span><span class="hmo">' + r.door + '</span><span class="hms ' + r.status.toLowerCase().replace(' ', '') + '">' + r.status + '</span></button>'
    + (r === sel ? '<div class="hmin">' + heimDetail(r, passes) + '</div>' : '')).join('') + '</div><aside class="hmside">' + heimDetail(sel, passes) + '</aside></div>';
  return h + '<p class="note">Heimdall sees what passes through Foldbase. It cannot see an AI that reads your screen or your disk, a call an app makes straight to another browser' + (MAC.it && MAC.it.on ? ', or what other programs send, only how much and where. That record stays on this Mac.' : ', or what other programs do.') + '</p>';
}
const heimWhat = (r) => r.what + (r.count > 1 ? ', ' + r.count + ' times' : '');
const heimEnds = (at) => (at - Date.now() < 864e5 ? heimTime(at) : new Date(at).toLocaleDateString([], { day: 'numeric', month: 'short' }));
function heimDetail(r, passes) {
  const all = HEIM.far ? HEIM.far.leases : [], pass = r.lease ? all.find((l) => l.id === r.lease) : null, open = pass && passes.includes(pass);
  const facts = r.facts.concat(pass ? [['Pass', open ? 'until ' + heimEnds(pass.until) : 'ended']] : []);
  return '<h2>' + esc(r.who) + '</h2><div class="note">' + heimTime(r.at) + ' \u00b7 ' + r.door + ' \u00b7 ' + esc(heimWhat(r)) + '</div>' + facts.map(([k, v]) => '<div class="hmfact"><span>' + esc(k) + '</span><b>' + esc(v) + '</b></div>').join('')
    + (open ? heimEndButton(pass) : '') + (r.app && r.g === 'Stopped' && r.asks && !appMay(r.app, r.host) ? '<button class="b hmend" data-app="' + esc(r.app) + '" data-host="' + esc(r.host) + '" onclick="appAllow(this.dataset.app,this.dataset.host)">Allow ' + esc(r.host) + '</button>' : '')
    + (r.mac && r.far ? '<button class="b hmend" data-who="' + esc(r.mac) + '" onclick="heimMac(\'name\',{who:this.dataset.who})">Look up names</button>' : '')
    + (r.app ? appSeenHtml(r.app, r.host) : '')
    + (r.app && appMay(r.app, r.host) ? '<button class="b hmend" data-app="' + esc(r.app) + '" data-host="' + esc(r.host) + '" onclick="appAllow(this.dataset.app,this.dataset.host,false)">Stop ' + esc(r.host) + '</button>' : '');
}
const heimEndButton = (p) => '<button class="b hmend" data-lease="' + esc(p.id) + '" onclick="heimEnd(this.dataset.lease)">End ' + esc(p.agent) + '\u2019s access</button>';
function heimFilter(f) { HEIM.f = f; HEIM.pick = null; render(); if (HM.isNet(f)) heimNetLook(); }
/* every connection: this page's own, and on a computer that runs Foldbase's server, that server's, its programs' and the desktop window's */
function heimNet() {
  const routes = new Set(); try { for (const r of ENGINE.routeList()) { const at = r.uri.indexOf('://'); if (at > 0) routes.add(new URL('http' + r.uri.slice(at)).hostname); } } catch (e) { /* not shared */ }
  return HM.network({ page: [...window.EODB_TRAFFIC.rows.values()], server: HEIM.net, app: !!window.foldbaseHost, routes, local: HEIM.f === 'Local' });
}
function heimNetSay() {
  const s = HEIM.net, at = s ? Math.min(s.since, window.EODB_TRAFFIC.since) : window.EODB_TRAFFIC.since;
  const from = 'Since ' + (at < HM.startOfDay(Date.now()) ? new Date(at).toLocaleDateString([], { day: 'numeric', month: 'short' }) + ', ' : '') + heimTime(at) + '. Kept only while Foldbase is open.';
  if (!s) return from + (heimHere() ? ' Only this page: ' + (HEIM.netSay || 'asking the server\u2026') : ' Only this page.');
  const by = s.programs, soon = ' Checked with ' + by + ' every 15 seconds: a shorter connection of a program Foldbase starts can be missed.';
  return HM.wayWords(s.way) + ' ' + from + (by === null ? '' : by === false ? ' Programs Foldbase starts could not be looked at.' : soon + (s.missed ? ' ' + s.missed + ' of Foldbase\u2019s own connections were found only by ' + by + '.' : ''));
}
/* the record as other tools read it: Zeek's conn.log, one JSON line for each connection */
async function heimSave() {
  let text = HM.pageRecord([...window.EODB_TRAFFIC.rows.values()]); if (heimHere()) try { text = (await heimAsk('traffic-record', {})).record + text; } catch (e) { toast(String(e.message || e)); return; }
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'application/x-ndjson' })); a.download = 'foldbase-conn.log'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
async function heimNetLook() {
  if (!heimHere()) return; const was = JSON.stringify(HEIM.net);
  try { HEIM.net = await heimAsk('traffic', {}); HEIM.netSay = ''; } catch (e) { HEIM.net = null; HEIM.netSay = String(e.message || e); }
  if (U.sel === 'heimdall' && HM.isNet(HEIM.f) && (!HEIM.net || was !== JSON.stringify(HEIM.net))) render();
}
function heimPick(i) { const r = (HM.isNet(HEIM.f) ? heimNet() : HM.shown(heimToday().rows, HEIM.f))[i]; HEIM.pick = r ? r.key : null; render(); }
async function heimOpen(ev) {
  ev.preventDefault(); const box = document.getElementById('hmwords'), words = box.value; if (!words || HEIM.busy) return; box.value = ''; HEIM.busy = true; HEIM.say = '';
  try { HEIM.key = (await heimAsk('watch', { words })).view; await heimLook(); } catch (e) { HEIM.key = null; HEIM.say = String(e.message || e); }
  HEIM.busy = false; render();
}
async function heimLook() { HEIM.far = await heimAsk('look', { view: HEIM.key, since: HM.startOfDay(Date.now()) }); }
async function heimEnd(which) {
  try { await heimAsk('end', { view: HEIM.key, which }); await heimLook(); snack('Pass ended'); } catch (e) { alert('Not ended: ' + ((e && e.message) || e)); }
  render();
}
if (typeof setInterval === 'function') setInterval(() => { if (typeof U !== 'undefined' && U.sel === 'heimdall' && document.visibilityState === 'visible' && typeof ENGINE !== 'undefined' && ENGINE && (!MAC.it || MAC.it.can) && Date.now() - (MAC.at || 0) > (MAC.it ? 5000 : 30000)) { MAC.at = Date.now(); heimMac(); } }, 500);
if (typeof setInterval === 'function') setInterval(async () => {
  if (typeof U === 'undefined') return; if (U.sel === 'heimdall' && HM && HM.isNet(HEIM.f) && document.visibilityState === 'visible') { if (heimHere()) await heimNetLook(); else render(); }
  if (U.sel !== 'heimdall' || !HEIM.key || HEIM.busy || document.visibilityState !== 'visible') return; const was = JSON.stringify(HEIM.far);
  try { await heimLook(); } catch (e) { HEIM.key = HEIM.far = null; HEIM.say = String(e.message || e); }   // locked, or gone: what was shown is no longer known to be current
  if (was !== JSON.stringify(HEIM.far) && U.sel === 'heimdall') render();
}, 10_000);
