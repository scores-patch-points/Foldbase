// mesh-ui.js: a MeshCore radio on this screen (meshcore.mjs): connecting it, the network it hears, and its channels and people as talks in Messages.
// Every name here was typed by a stranger somewhere on the mesh: shown through esc(), and never put into a handler (handlers hold a place in a list).
'use strict';
const MESH = { radio: null, chat: null, device: null, state: '', err: '', want: false, tries: 0, open: false, list: [], soon: null };
const meshCan = () => !!(navigator.bluetooth && navigator.bluetooth.requestDevice) && !window.EODB_SHELL;
const meshName = (peer, who) => (peer.startsWith('c:') ? peer.slice(2) : who || (MESH.radio && MESH.radio.nodeName(peer.slice(2))) || peer.slice(2, 10));

/** the reader that makes messages between Foldbases short (few-bytes.mjs), in a worker. Made when first wanted; if it cannot be had, all goes plain */
function meshWords() {
  if (MESH.words !== undefined) return MESH.words;
  try {
    const w = new Worker('./few-bytes-worker.mjs', { type: 'module' }), asked = new Map(); let n = 0;
    w.onmessage = ({ data: { id, y, why, model } }) => { if (model) { MESH.model = model; if (model === 'ready') meshReopen(); return meshDraw(true); } const a = asked.get(id); asked.delete(id); if (a) why ? a[1](new Error(why)) : a[0](y); };
    w.onerror = () => { for (const a of asked.values()) a[1](new Error('no reader')); asked.clear(); MESH.words = null; };
    const ask = (what) => (...x) => new Promise((ok, no) => { asked.set(++n, [ok, no]); w.postMessage({ id: n, what, x }); });
    MESH.words = { pack: ask('pack'), open: ask('open'), read: ask('read'), level: ask('level'), engines: ask('engines'), get: ask('get'), drop: ask('drop') };
  } catch { MESH.words = null; }
  return MESH.words;
}
/** messages that came packed with the model before it was here: read now */
async function meshReopen() { const C = await import('./mesh-chat.mjs'), F = await import('./few-bytes.mjs'); MESH.late = MESH.late || new Map(); for (const e of talkLog()) if (e.op === 'mesh+' && e.body.wire && !MESH.late.has(e.body.wire)) await meshWords().read(e.body.wire, C.heldWith(talkLog(), e.body.peer, F.saysOf(e.body.wire).talk)).then((r) => MESH.late.set(e.body.wire, r.text), () => {}); if (MESH.late.size) meshDraw(true); }
/** how much of one radio message is left, packed again at every change: a share, never letters, as how many fit depends on the words still to come */
let meshSized = 0;
document.addEventListener('input', (e) => {
  const o = MSG.open; if (e.target.id !== 'msgq' || !o || o.via !== 'mesh') return; const mine = ++meshSized, x = e.target.value.trim();
  setTimeout(async () => { if (mine !== meshSized) return; const r = await meshSize(o.id, x).catch(() => null), el = document.getElementById('meshroom'); if (el && mine === meshSized) el.textContent = !x || !r ? '' : r.used > r.most ? 'Too long for one radio message' : Math.floor(100 * (r.most - r.used) / r.most) + '% left'; }, 150);
});
async function meshSize(peer, x) {
  const M = await import('./meshcore.mjs'), C = await import('./mesh-chat.mjs'), { bytes } = await C.dressed(talkLog(), peer, M.carried(x), { words: meshWords() });
  return { used: bytes, most: M.roomFor(peer, MESH.radio ? MESH.radio.info.name : 'x'.repeat(31)) };   // another device's radio: room is left for the longest name
}

/* ---- the radio ---- */
/** pressed: the browser shows the radios nearby */
async function meshConnect() {
  MESH.err = '';
  try { MESH.device = await (await import('./meshcore.mjs')).pickRadio(); } catch (e) { if (e.name !== 'NotFoundError') MESH.err = String(e.message || e); return meshDraw(true); }
  MESH.want = true; MESH.tries = 0; return meshJoin();
}
async function meshJoin() {
  if (MESH.radio || MESH.state || !MESH.device) return;
  MESH.state = 'Connecting. If a code is asked for, it is on the radio’s screen.'; meshDraw(true);
  let link = null;
  try {
    if (navigator.locks && !MESH.unlock && !await new Promise((ok) => { navigator.locks.request('foldbase-mesh', { ifAvailable: true }, (l) => { ok(!!l); return l ? new Promise((end) => { MESH.unlock = end; }) : null; }); })) { MESH.want = false; throw new Error('The radio is in use in another tab.'); }
    const M = await import('./meshcore.mjs'), C = await import('./mesh-chat.mjs');
    link = await M.bluetoothLink(MESH.device);
    const radio = await M.openRadio(link, { onChange: (what) => { if (what === 'closed') meshLost(radio); else if (what === 'waiting') meshTick(); meshDraw(what === 'info'); } });
    MESH.M = M; MESH.C = C; MESH.D = await import('./mesh-data.mjs'); MESH.radio = radio; MESH.tries = 0; MESH.err = '';
    if (radio.closed) meshLost(radio);
  } catch (e) { if (link) link.close(); MESH.err = String(e.message || e); if (MESH.want) meshAgain(); }
  MESH.state = ''; meshDraw(true); meshTick();
}
function meshLost(radio) { if (!radio || MESH.radio !== radio) return; MESH.radio = null; if (MESH.want) { MESH.err = 'The radio went out of reach. Looking for it.'; meshAgain(); } meshDraw(true); }
/** out of reach: looked for again, less and less often, until the person says stop */
function meshAgain() { clearTimeout(MESH.again); MESH.again = setTimeout(meshJoin, Math.min(5000 * 2 ** MESH.tries++, 120_000)); }
function meshStop() { MESH.want = false; clearTimeout(MESH.again); const r = MESH.radio; MESH.radio = null; MESH.err = ''; if (r) r.close(); if (MESH.unlock) { MESH.unlock(); MESH.unlock = null; } meshDraw(true); }
/** the log as it is now: keepNow() puts a saved space in the place of the unsaved one, and what is written to the old one is lost */
/** changes of this Foldbase over the radio (mesh-data.mjs). What is on, and the time used, is kept on this device, under the Foldbase's own name */
function meshDataOf(space, radio) {
  const k = 'foldbase-mesh-data:' + space.logName, store = { get: () => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } }, set: (o) => { try { if (Object.keys(o.on).length || o.spent.length) localStorage.setItem(k, JSON.stringify(o)); } catch { /* no room: it starts again after a reload */ } } };
  const waits = () => { const L = talkLog(), done = new Set(L.filter((e) => e.op === 'mesh-done+').map((e) => e.body.of)); return L.some((e) => e.op === 'mesh-out+' && !done.has(e.body.id)); };
  return MESH.D.meshData(space, radio, { store, busy: () => UNSAVED || !!space.mirror || waits() });
}
/** every so often: one piece, if a good neighbour may (MESH.data.tick says) */
setInterval(async () => { const r = MESH.radio; if (!r || r.closed || MESH.busy || !ENGINE || FRAMED || MESH.space !== ENGINE || !MESH.data) return; MESH.busy = true; try { await MESH.data.tick(); } catch (e) { console.warn('mesh data:', e && e.message || e); } finally { MESH.busy = false; } if (MESH.radio && MESH.radio.waiting) meshTick(); }, 30_000);
function meshKeep(peer, yes) { meshLog(); MESH.data.set(peer.slice(2), yes); closeM(); msgDraw(); }
/** what each private talk shares for the radio (mesh-seal.mjs) */
async function meshPeople() { const P = await pairsNow().catch(() => null), l = P ? P.list().pairs.filter((p) => !p.blocked && p.s) : []; return Promise.all(l.map(async (p) => ({ pair: p.id, q: await P.sharedBits(p.id, 'mesh'), side: p.side, name: p.name }))); }
/** whose radio this is: chosen from the people this person has a private talk with. From then on only they can read what goes there */
async function meshWho(peer) {
  const l = await meshPeople(), was = meshKnown(peer); MESH.people = l;
  msgSheet('Whose radio is this?', (l.length ? '<div class="ibox">' + l.map((p, i) => '<button class="irow" onclick="meshIs(\'' + esc(peer) + '\',' + i + ')">' + avatar(p.name) + '<b>' + esc(p.name) + '</b>' + (was === p.pair ? ic('check') : '') + '</button>').join('') + '</div>' : '<p class="note">Connect with them in Foldbase first. After that it works with no internet.</p>')
    + (MESH.radio && !UNSAVED && ENGINE.role !== 'solo' ? '<label class="note" style="display:block;margin:12px 0"><input type="checkbox" ' + ((meshLog(), MESH.data.on(peer.slice(2))) ? 'checked ' : '') + 'onchange="meshKeep(\'' + esc(peer) + '\',this.checked)"> Send changes to this radio. For a device that has this same Foldbase, turned on there too. Small changes only, and slowly: the channel is shared.</label><div id="meshq"></div>' : '')
    + (was ? '<button class="b" onclick="meshIs(\'' + esc(peer) + '\',-1)">Not any of them</button>' : '')); meshQueue(peer);
}
const meshLong = (ms) => (ms === Infinity ? '' : ms < 90_000 ? 'about a minute' : ms < 5_400_000 ? 'about ' + Math.round(ms / 60_000) + ' minutes' : ms < 129_600_000 ? 'about ' + Math.round(ms / 3_600_000) + ' hours' : 'about ' + Math.round(ms / 86_400_000) + ' days');
/** what waits to go to this radio, how long it takes, and what goes next if the person says so */
async function meshQueue(peer) {
  const key = peer.slice(2), D = MESH.data, s = D && D.state(key), el = () => document.getElementById('meshq'); if (!s || !el()) return;
  let rows = [], going = []; try { const l = await D.list(key), w = new Set(l.ids), g = new Set(l.going), all = (await import('./history.mjs')).actions(LOG, { limit: Infinity }); rows = all.filter((a) => a.entries.some((id) => w.has(id))); going = all.filter((a) => a.entries.some((id) => g.has(id))); } catch (e) { console.warn('mesh queue:', e && e.message || e); } if (!el()) return;
  MESH.queue = rows; const line = (a, more) => '<div class="irow"><span>' + esc(a.verb + ' ' + a.what) + '</span>' + more + '</div>', long = meshLong(s.ms);
  el().innerHTML = '<p class="note" role="status">' + esc(s.why || (s.waiting ? (long ? 'All sent in ' + long + ', longer if the channel is busy.' : 'Too long a way for radio.') : rows.length ? 'Getting ready.' : 'Nothing is waiting.')) + '</p>'
    + (rows.length || going.length ? '<div class="ibox">' + going.map((a) => line(a, '<span class="note">Sending</span>')).join('') + rows.slice(0, 30).map((a, i) => line(a, '<button class="b" onclick="meshNext(\'' + esc(peer) + '\',' + i + ')">Send next</button>')).join('') + '</div>' + (rows.length > 30 ? '<p class="note">and ' + (rows.length - 30) + ' more</p>' : '') : '');
}
async function meshNext(peer, i) { const a = MESH.queue[i]; if (a) await MESH.data.first(peer.slice(2), a.entries); return meshQueue(peer); }
async function meshIs(peer, i) { closeM(); const p = i < 0 ? null : MESH.people[i]; return msgTry(async () => { await (await import('./mesh-chat.mjs')).isWhose(talkIn(), peer, p); refreshLog(); }); }
/** the private talk this radio belongs to, or '' */
const meshKnown = (peer) => { const e = talkLog().findLast((x) => x.op === 'mesh-key+' && x.body.peer === peer && 'pair' in x.body); return e ? e.body.pair : ''; };
/** is what goes there locked by Foldbase itself */
const meshLocked = (peer) => !!meshKnown(peer) || talkLog().some((e) => e.op === 'mesh-key+' && e.body.peer === peer && e.body.k);
const meshLog = () => { if (MESH.space !== ENGINE || MESH.talk !== talkIn() || MESH.of !== MESH.radio) { MESH.space = ENGINE; MESH.talk = talkIn(); MESH.of = MESH.radio; MESH.data = meshDataOf(ENGINE, MESH.radio); MESH.chat = MESH.C.meshChat(talkIn(), MESH.radio, { data: MESH.data, words: meshWords(), people: async () => (await meshPeople()).map(({ name, ...p }) => p) }); } return MESH.chat; };
/** what the radio heard goes into the log, and what is waiting goes out */
async function meshTick() {
  const r = MESH.radio; if (!r || MESH.busy || !ENGINE || FRAMED || ENGINE.mirror || !talkIn()) return; MESH.busy = true;   // locked: what came waits in the radio
  try {
    let n = 0;
    if (r.waiting) { if (UNSAVED && !await keepNow()) return; if (!await privReady()) return; n += await meshLog().take(); }
    n += await meshLog().flush();
    if (n) { await talkIn().settle(); refreshLog(); render(); }
  } catch (e) { console.warn('mesh:', e && e.message || e); } finally { MESH.busy = false; }
}
setInterval(meshTick, 4000);
const meshDo = async (f) => { try { await f(MESH.radio); } catch (e) { alert(String(e && e.message || e)); } meshDraw(true); };

/* ---- the network ---- */
const meshAgo = (at) => { const s = (Date.now() - at) / 1000; return !at || s > 9e8 ? 'not heard yet' : s < 90 ? 'just now' : s < 5400 ? Math.round(s / 60) + ' min ago' : s < 129600 ? Math.round(s / 3600) + ' h ago' : Math.round(s / 86400) + ' days ago'; };
const meshNet = () => { const r = MESH.radio, k = r && MESH.M.networkOf(r.info); return k ? MESH.M.NETWORKS[k].name : ''; };
function meshLive() {
  const r = MESH.radio; if (!r) return '';
  const l = MESH.list = r.nodes(), h = r.heard, last = h.last[0], by = (k) => l.filter((n) => n.kind === k).length;
  return '<div class="note">' + (h.count ? h.count + ' heard since connecting. Last: ' + esc(last.what) + ', ' + meshAgo(last.at) + ', signal ' + last.snr + ' dB' + (last.hops ? ', passed on ' + last.hops + (last.hops === 1 ? ' time' : ' times') : '') + '.' : 'Listening. Nothing heard yet.') + '</div>'
    + (l.length ? '<div class="note u-mt6">' + 'Known to this radio: ' + l.length + '. Repeaters: ' + by('repeater') + '. People: ' + by('person') + '.</div>'
      + l.slice(0, 60).map((n, i) => '<div class="mrow">' + ic(n.kind === 'person' ? 'user' : 'broadcast') + '<span><b>' + esc(n.name || n.key.slice(0, 8)) + '</b><div class="note">' + esc(n.kind || 'unknown') + ', ' + meshAgo(n.seen || n.at) + '</div></span>' + (n.kind === 'person' ? '<button class="b" onclick="meshWrite(' + i + ')">Message</button>' : '') + '</div>').join('') : '');
}
/** Settings > Connected apps */
function vMesh() {
  const r = MESH.radio, i = r && r.info; let h = '<div class="gt">MESH RADIO (MESHCORE)</div><div class="card">';
  if (!r) {
    h += '<div class="note">' + (meshCan() ? 'See a mesh such as TennMesh and write on it, with no internet. Disconnect the radio from its own app first: it talks to one at a time.' : 'This device cannot reach a radio itself: use Chrome or Edge on a computer. What you write here is sent by your device that has one.') + '</div>'
      + (MESH.state ? '<div class="note u-mt8" role="status">' + MESH.state + '</div>' : '') + (MESH.err ? '<div class="note u-mt8" role="status">' + esc(MESH.err) + '</div>' : '')
      + (meshCan() ? '<div class="u-mt10">' + (MESH.want ? '<button class="b" onclick="meshStop()">Stop</button>' : '<button class="b p" onclick="meshConnect()">Connect a radio</button>') + '</div>' : '');
    return h + '</div>';
  }
  const net = meshNet(), T = MESH.M.NETWORKS.tennmesh, chans = MESH.chans = r.channels, more = net ? T.channels.filter((c) => !chans.includes(c)) : [];
  h += '<div class="mrow">' + ic('broadcast') + '<span><b>' + esc(i.name) + '</b><div class="note">' + esc(i.model) + ' ' + esc(i.version) + '. ' + (net || 'No network known here') + ': ' + i.freq + ' MHz, ' + i.bw + ' kHz, SF' + i.sf + '</div></span><button class="b g" onclick="meshStop()">Disconnect</button></div>';
  if (!net) h += '<div class="note u-mt8">These are not TennMesh’s settings, so it is not heard. Change them only where 902 to 928 MHz is allowed, as in the United States.</div><button class="b p u-mt8" onclick="meshDo((r)=>r.setRadio(MESH.M.NETWORKS.tennmesh))">Use TennMesh’s settings</button>';
  h += '<div class="u-mt10">' + chans.map((c, n) => '<button class="b" onclick="meshOpen(\'c:\'+MESH.chans[' + n + '],MESH.chans[' + n + '])">' + esc(c) + '</button> ').join('') + more.map((c) => '<button class="b g" onclick="meshDo((r)=>r.joinChannel(\'' + c + '\'))">Join ' + c + '</button> ').join('') + '</div>'
    + '<div class="u-mt10"><button class="b" onclick="meshRename()">Rename</button> <button class="b" onclick="meshAnnounce()">Announce</button></div><div class="note u-mt6">Anyone on the mesh can see the name. Announcing sends it, so that people can write to you.</div>'
    + meshModel() + '<div id="meshlive" class="u-mt10">' + meshLive() + '</div>';
  return h + '</div>';
}
/** the model that makes messages between Foldbases smallest: fetched once, by a press */
function meshModel() {
  if (!meshWords()) return ''; const m = MESH.model || '';
  return '<div class="u-mt10">' + (m === 'ready' ? '<button class="b g" onclick="meshDrop()">Remove the smaller-messages download</button>' : m === 'opening' ? '<span class="note">Opening the smaller-messages download</span>' : m.endsWith('%') ? '<span class="note" role="status">Getting it: ' + esc(m) + '</span>' : '<button class="b" onclick="meshGet()">Fit more in each message (145 MB)</button><div class="note u-mt6">One download from huggingface.co, kept on this device. It works with people whose Foldbase has it too.</div>') + '</div>';
}
const meshGet = () => meshDo(() => meshWords().get());
const meshDrop = () => { if (confirm('Remove it from this device? Messages packed with it cannot be read here without it.')) return meshDo(() => meshWords().drop()); };
function meshRename() { const n = prompt('The name others on the mesh see', MESH.radio.info.name); if (n && n.trim()) return meshDo((r) => r.setName(n)); }
function meshAnnounce() { if (confirm('Send this radio’s name, “' + MESH.radio.info.name + '”, to everyone on the mesh?')) return meshDo((r) => r.announce()); }
/** heard packets only change their own lines, so that a page being typed on is left alone */
function meshDraw(all) {
  if (all) { if (U.sel === 'profile' || U.sel === 'messages') render(); return; }
  clearTimeout(MESH.soon); MESH.soon = setTimeout(() => { const el = document.getElementById('meshlive'); if (el) el.innerHTML = meshLive(); }, 500);
}

/* ---- as talks in Messages ---- */
const meshRows = () => { const L = talkLog(), out = new Map(), done = new Map(), off = new Set(L.filter((e) => e.op === 'retract').map((e) => e.body.of)); for (const e of L) if (e.op === 'mesh-done+') done.set(e.body.of, e.body);
  for (const e of L) if ((e.op === 'mesh+' || e.op === 'mesh-out+') && !off.has(e.id)) { const b = e.body, mine = e.op === 'mesh-out+', d = mine ? done.get(b.id) : null, peer = String(b.peer);
    (out.get(peer) || out.set(peer, []).get(peer)).push({ eid: e.id, mine, x: String((b.wire && MESH.late && MESH.late.get(b.wire)) || b.x), at: b.was || e.ts, name: mine || peer.startsWith('n:') ? '' : String(b.who || 'No name'), who: peer.startsWith('n:') ? b.who : '',
      state: mine ? (!d ? (MESH.radio ? 'sending' : 'waiting for a radio') : !d.ok ? String(d.why) : (d.got === true ? 'delivered' : d.got === false ? 'sent, no receipt' : 'sent') + (d.b ? ', ' + Number(d.b) + ' bytes' : '')) : b.cut && !b.wire ? 'the end may be missing' : b.missed ? Number(b.missed) + ' before this did not arrive' : b.rekeyed ? 'their lock changed: a new device, or someone else' : b.bare ? 'without Foldbase’s encryption' : b.hops ? 'passed on ' + Number(b.hops) + '×' : '' }); }
  return out; };
function meshTalks() {
  const out = [];
  for (const [peer, m] of meshRows()) { const l = m[m.length - 1], i = m.filter((x) => !x.mine).pop(); out.push({ via: 'mesh', id: peer, name: meshName(peer, (m.filter((x) => x.who).pop() || {}).who), last: (l.name ? l.name + ': ' : '') + l.x, at: l.at, inAt: i ? i.at : -1, mine: l.mine }); }
  const o = MSG.open; if (o && o.via === 'mesh' && !out.some((c) => c.id === o.id)) out.push({ via: 'mesh', id: o.id, name: meshName(o.id, o.name), last: '', at: Date.now(), inAt: -1, mine: false });
  return out;
}
const meshOpen = (id, name) => { MSG.open = { via: 'mesh', id, name }; MSG.draft = ''; MSG.focus = true; goSection('messages'); };
const meshWrite = (i) => { const n = MESH.list[i]; if (n) meshOpen('n:' + n.key, n.name); };
/** queued in the log: the device that has the radio sends it, this one or another */
async function meshSay(o, x) {
  const C = await import('./mesh-chat.mjs'); x = (await import('./meshcore.mjs')).carried(x); if (!x) return;
  if (!C.PEER(o.id)) throw new Error('The radio has not heard enough of them to write back yet.');
  const s = await meshSize(o.id, x); if (s.used > s.most) throw new Error('Too long for one radio message: it would take ' + (s.used / s.most).toFixed(1) + ' of them.');
  if (MESH.radio && o.id.startsWith('c:#')) await MESH.radio.joinChannel(o.id.slice(2));   // written to by name: joined first
  await talkPut('mesh-out+', { id: newId(), peer: o.id, x, ...(o.id.startsWith('n:') ? { who: meshName(o.id, o.name) } : {}) }); meshTick();
}
const meshNote = (c) => '<p class="note iday">' + (c.id.startsWith('c:#') || c.id === 'c:Public' ? 'Anyone on the mesh can read this channel, and use any name on it.' : c.id.startsWith('c:') ? 'Everyone with this channel’s key can read it, and use any name on it.' : (meshKnown(c.id) ? 'Locked by Foldbase for ' + esc((pairOf(meshKnown(c.id)) || { name: 'this person' }).name) + '. Nobody else can read it, even with their radio.' : meshLocked(c.id) ? 'Locked by Foldbase with a key that came by radio.' : 'Encrypted by the radio for this person.') + (talkLog().some((e) => e.op === 'mesh+' && e.body.fb && e.body.peer === c.id) ? ' They use Foldbase too, so more fits in each message.' : '')) + '</p><p class="note iday" id="meshroom" role="status"></p>';
const meshBar = () => (MESH.radio ? '<button class="b g" onclick="goSection(\'logins\')">' + ic('broadcast') + ' ' + esc(meshNet() || 'Mesh radio') + ' connected</button>' : '');
