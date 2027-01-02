// vlc.js: VLC as the player, from inside the app. Where this computer's server (serve.mjs, which starts with the Mac app and with `node app/serve.mjs`) can reach VLC, pressing Play on a video, or Play in VLC on a recording,
// sends the file to the server once, VLC opens it in its own window (so every VLC function is there: subtitles, audio tracks, filters, casting, any format), and a small controller stays here in the app (play, pause, seek,
// speed, volume, full screen) that tells VLC what to do and shows where it is. Where there is no such server (a page on the web, a phone) none of this exists: the page's own player is used, exactly as before.
//
// VLC is not installed for anyone silently. A file the browser cannot play, with VLC missing, shows a sheet that says so and opens VLC's own download page; a file the browser can play just plays here.
// A choice in Settings > Advanced (kept on this device) turns VLC off for people who want the app's player.
//
// playhead() is for anything that follows the picture (the transcript pane): { source, id, time, playing } in seconds, from VLC's polled time carried forward by the clock, or from the app's own <video>.
// The sending, the controls and the playhead are plain functions of what they are given and are tested without a page; the bridge is vlc-bridge.mjs.
'use strict';

const VLC_PREF = 'eodb-player';
const VLC_POLL_MS = 1000;   // typed gap: a hand-set pause between asking VLC where it is
const VLC_GONE = 3;         // typed gap: how many polls in a row may find VLC closed before the controller goes away
const VLC_SAVE_S = 4;       // typed gap: how far the playhead moves, in seconds, before the place is kept for Resume
const VLC_EXT = { 'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov', 'video/x-matroska': 'mkv', 'video/ogg': 'ogv', 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/aac': 'aac', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/ogg': 'ogg', 'audio/flac': 'flac', 'audio/webm': 'webm' };
let VLC_STATE = null, VLC_BAR = null, VLC_SKIP = null, VLC_TIMER = null;

const vlcPref = () => { try { return localStorage.getItem(VLC_PREF) === 'app' ? 'app' : 'vlc'; } catch (e) { return 'vlc'; } };
function setVlcPref(v) { try { if (v === 'app') localStorage.setItem(VLC_PREF, 'app'); else localStorage.removeItem(VLC_PREF); } catch (e) { /* this page only */ } if (typeof render === 'function') render(); }
/** the file's extension, from its name or else its type: whole media extensions only */
const vlcExt = (name, type) => { const m = /\.([a-z0-9]{2,5})$/i.exec(String(name || '')); return (m ? m[1] : VLC_EXT[String(type || '').toLowerCase()] || '').toLowerCase(); };   // regex-ok: a file extension

/** whether this page has a server that can reach VLC, and whether VLC is there: { supported, installed, running } or { unavailable, why } */
async function vlcState(f = (u, i) => fetch(u, i)) {
  try {
    const r = await f('./vlc/state', { credentials: 'same-origin', cache: 'no-store', ...(typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? { signal: AbortSignal.timeout(3000) } : {}) });
    VLC_STATE = r.ok ? await r.json() : { unavailable: true, why: r.status === 401 ? 'pair' : 'none' };
  } catch (e) { VLC_STATE = { unavailable: true, why: 'none' }; }
  return VLC_STATE;
}
const vlcKnown = (s = VLC_STATE) => !!(s && !s.unavailable && s.supported);
const vlcUsable = (s = VLC_STATE) => vlcKnown(s) && !!s.installed;

/** give VLC a file: asked for without it first (the server may have it), sent when it says it has not. */
async function vlcSend({ id, blob, ext, from = 0 }, f = (u, i) => fetch(u, i)) {
  const base = './vlc/play?id=' + encodeURIComponent(id) + '&ext=' + encodeURIComponent(ext) + '&size=' + blob.size + '&start=' + Math.max(0, Math.floor(from || 0)), o = { method: 'POST', credentials: 'same-origin' };
  let r = await f(base, o);
  if (r.status === 409) { if (typeof snack === 'function') snack('Sending it to VLC…'); r = await f(base, { ...o, body: blob, headers: { 'content-type': 'application/octet-stream' } }); }
  if (r.ok) return { ok: true };
  let j = {}; try { j = (await r.json()) || {}; } catch (e) { /* no body, or one that is not an object */ }
  return { ok: false, code: j.code || String(r.status), why: j.error || 'it answered ' + r.status };
}

/** Play was pressed on a video: true when VLC took it, false when the app's own player should */
async function vlcTry(m, from) {
  if (VLC_SKIP === m.id) { VLC_SKIP = null; return false; }
  if (vlcPref() === 'app') return false;
  const st = VLC_STATE || await vlcState(); if (!vlcKnown(st)) return false;   // no server for it: the app's own player, as before
  if (m.server !== (typeof myServer === 'function' ? myServer() : m.server)) return false;   // it is on another device: the app's own player streams it from there
  if (!st.installed) { if (m.playable === false) { vlcInstallSheet(m.id); return true; } return false; }
  let file = null; try { file = await EODB_MEDIA.fileFor(m.id); } catch (e) { /* not kept here */ }
  const ext = file && vlcExt(file.name, file.type || m.mime); if (!file || !ext) return false;
  const r = await vlcSend({ id: m.id, blob: file.whole ? await file.whole() : file, ext, from });
  if (!r.ok) { if (r.code === 'NO_VLC') VLC_STATE = { ...st, installed: false }; if (typeof snack === 'function') snack('VLC could not play it (' + r.why + '). Playing it here.'); return false; }
  vlcBarOpen({ kind: 'video', id: m.id, title: m.title || 'Video' }); return true;
}
/** the app's own player for one play, from the sheet that offers both */
function playApp(id, from) { VLC_SKIP = id; if (typeof play === 'function') play(id, from); }
/** a network address that is a stream: a scheme a browser cannot show (rtsp, rtmp, udp, rtp, mms), or a web address that is a playlist or manifest of one (.m3u8, .mpd and the like): the address itself, or null. A plain web page is not one. */
const VLC_STREAM_EXT = ['m3u8', 'm3u', 'mpd', 'pls', 'asx', 'sdp'];   // typed gap: a hand-picked list of the endings of stream playlists
function vlcStreamAddress(text) {
  const t = String(text || '').trim(); if (!/^[a-z][a-z0-9+.-]*:\/\/[^\s\u0000-\u001f\u007f]{1,2000}$/i.test(t)) return null;   // regex-ok: the shape of an address
  const scheme = t.slice(0, t.indexOf(':')).toLowerCase();
  if (['rtsp', 'rtsps', 'rtmp', 'rtmps', 'rtp', 'udp', 'mms', 'mmsh'].includes(scheme)) return t;
  if (scheme === 'http' || scheme === 'https') { let p = ''; try { p = new URL(t).pathname.toLowerCase(); } catch (e) { return null; } const e = p.slice(p.lastIndexOf('.') + 1); return p.includes('.') && VLC_STREAM_EXT.includes(e) ? t : null; }
  return null;
}
/** play a stream in VLC: where this page has a server and VLC; otherwise it says what is needed, because a browser cannot play it */
async function vlcStream(url, f = (u, i) => fetch(u, i)) {
  const st = VLC_STATE || await vlcState(); let host = ''; try { host = new URL(url).host; } catch (e) { host = 'stream'; }
  if (!vlcKnown(st)) { if (typeof snack === 'function') snack('A stream like this plays in VLC, on a computer that runs the Foldbase app.'); return false; }
  if (!st.installed) { vlcInstallSheet(''); return false; }
  const r = await f('./vlc/stream?url=' + encodeURIComponent(url), { method: 'POST', credentials: 'same-origin' });
  if (!r.ok) { let j = {}; try { j = (await r.json()) || {}; } catch (e) { /* no body */ } if (j.code === 'NO_VLC') VLC_STATE = { ...st, installed: false }; if (typeof snack === 'function') snack('VLC could not play it (' + (j.error || 'it answered ' + r.status) + ').'); return false; }
  vlcBarOpen({ kind: 'stream', id: null, title: host }); return true;
}
/** a recording or sound file in the Audio list */
async function vlcPlayAudio(hash) {
  const x = typeof audioItems === 'function' ? audioItems().find((a) => a.hash === hash) : null, b = typeof BLOBS !== 'undefined' ? BLOBS.get(hash) : null;
  if (!x || !b) { if (typeof snack === 'function') snack('It is not on this device yet.'); return false; }
  const ext = vlcExt(x.title, x.mime || b.type), blob = new Blob([b.bytes], { type: x.mime || b.type || 'audio/webm' });
  if (!ext) { if (typeof snack === 'function') snack('VLC is not given this kind of file.'); return false; }
  const r = await vlcSend({ id: hash.slice(0, 64), blob, ext }); if (!r.ok) { if (r.code === 'NO_VLC') VLC_STATE = { ...(VLC_STATE || {}), installed: false }; if (typeof snack === 'function') snack('VLC could not play it (' + r.why + ').'); return false; }
  vlcBarOpen({ kind: 'audio', id: hash, title: x.title || 'Recording' }); return true;
}
/** a small button for an audio row, only where VLC can be used */
const vlcAudioBtn = (x) => (vlcUsable() && vlcPref() === 'vlc' ? '<button class="b" onclick="vlcPlayAudio(\'' + String(x.hash).replace(/[^a-f0-9]/gi, '') + '\')">Play in VLC</button>' : '');   // regex-ok: a hash

function vlcInstallSheet(id) {
  if (typeof bottomSheet !== 'function') return;
  bottomSheet('This needs VLC', '<p class="note">This kind of file does not play in a browser. VLC is a free player that plays almost anything, with its own full controls. Get it, then press Play again.</p>'
    + '<a class="b p wide" href="https://www.videolan.org/vlc/" target="_blank" rel="noopener noreferrer">Get VLC</a>'
    + '<button type="button" class="b wide" onclick="closeM();vlcRecheck(\'' + String(id).replace(/[^A-Za-z0-9_-]/g, '') + '\')">I have installed it</button>');   // regex-ok: an id
}
async function vlcRecheck(id) { await vlcState(); if (vlcUsable() && typeof play === 'function') play(id, 0); else if (typeof snack === 'function') snack('VLC is still not found on this computer.'); }

/* ---- the controller, in the app ---- */
const vlcEsc = (s) => (typeof esc === 'function' ? esc(s) : String(s));
const vlcClock = (s) => (typeof clock === 'function' ? clock(s) : Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0'));
function vlcBarOpen(info) {
  VLC_BAR = { ...info, now: null, at: 0, gone: 0, saved: -999, drag: false };
  clearInterval(VLC_TIMER); VLC_TIMER = setInterval(vlcPoll, VLC_POLL_MS); vlcPaint(); vlcPoll();
}
function vlcBarHtml(b) {
  const n = b.now || { playing: false, time: 0, length: 0, volume: 256 }, t = Math.min(n.time || 0, n.length || n.time || 0), live = b.kind === 'stream' && !(n.length > 0);
  return '<div class="vb-top"><b>' + vlcEsc(b.title) + '</b><small>in VLC</small><button type="button" class="b g" aria-label="Stop and close" onclick="vlcStop()">' + (typeof ic === 'function' ? ic('x') : '×') + '</button></div>'
    + '<div class="vb-row">' + (live ? '' : '<button type="button" class="b" onclick="vlcCmd(\'seek\',Math.max(0,vlcTime()-10))">−10</button>') + '<button type="button" class="b p" onclick="vlcToggle()">' + (n.playing ? 'Pause' : 'Play') + '</button>'
    + (live ? '<span class="vb-t">Live</span>' : '<button type="button" class="b" onclick="vlcCmd(\'seek\',vlcTime()+10)">+10</button><input type="range" class="vb-seek" min="0" max="' + Math.max(1, n.length || 0) + '" value="' + t + '" aria-label="Position" onpointerdown="VLC_BAR&&(VLC_BAR.drag=true)" onchange="VLC_BAR.drag=false;vlcCmd(\'seek\',+this.value)"><span class="vb-t">' + vlcClock(t) + ' / ' + vlcClock(n.length || 0) + '</span>') + '</div>'
    + '<div class="vb-row"><button type="button" class="b" onclick="vlcCmd(\'slower\')">Slower</button><button type="button" class="b" onclick="vlcCmd(\'normal\')">Normal speed</button><button type="button" class="b" onclick="vlcCmd(\'faster\')">Faster</button>'
    + '<label class="vb-vol">Volume<input type="range" min="0" max="512" value="' + (n.volume == null ? 256 : n.volume) + '" aria-label="Volume" onchange="vlcCmd(\'volume\',+this.value)"></label>' + (b.kind !== 'audio' ? '<button type="button" class="b" onclick="vlcCmd(\'fullscreen\')">Full screen</button>' : '') + '</div>'
    + '<div class="note vb-note">Subtitles, audio tracks and the rest are in VLC’s own window and menus.</div>';
}
function vlcPaint() {
  if (typeof document === 'undefined') return;
  let el = document.getElementById('vlcbar');
  if (!VLC_BAR) { if (el) el.hidden = true; return; }
  if (!el) { el = document.createElement('div'); el.id = 'vlcbar'; el.setAttribute('role', 'region'); el.setAttribute('aria-label', 'VLC controls'); document.body.appendChild(el); }
  if (VLC_BAR.drag && el.querySelector('.vb-seek')) { const t = el.querySelector('.vb-t'); if (t) t.textContent = vlcClock(+el.querySelector('.vb-seek').value) + ' / ' + vlcClock((VLC_BAR.now || {}).length || 0); return; }   // a drag in progress is not redrawn under the finger
  el.hidden = false; el.innerHTML = vlcBarHtml(VLC_BAR);
}
async function vlcPoll(f = (u, i) => fetch(u, i)) {
  const b = VLC_BAR; if (!b) return;
  let n = null; try { const r = await f('./vlc/now', { credentials: 'same-origin', cache: 'no-store' }); n = r.ok ? await r.json() : null; } catch (e) { /* counted below */ }
  if (b !== VLC_BAR) return;
  if (!n || !n.running) { b.gone++; if (b.gone >= VLC_GONE) vlcClose(); return; }
  b.gone = 0; b.now = n; b.at = typeof performance !== 'undefined' ? performance.now() : Date.now();
  if (b.kind === 'video' && typeof setProgress === 'function') { if (n.length && n.time >= n.length - 2 && !n.playing) { if (b.saved !== 0) { setProgress(b.id, 0); b.saved = 0; } } else if (Math.abs(n.time - b.saved) >= VLC_SAVE_S) { setProgress(b.id, n.time, n.length); b.saved = n.time; } }   // so Resume works wherever it was played
  vlcPaint();
}
/** the playhead now, in seconds: VLC's last answer carried forward by the clock while it plays */
function vlcTime() { const b = VLC_BAR; if (!b || !b.now) return 0; const n = b.now, ahead = n.playing ? ((typeof performance !== 'undefined' ? performance.now() : Date.now()) - b.at) / 1000 : 0; return Math.min(n.length || Infinity, n.time + ahead); }
async function vlcCmd(name, value, f = (u, i) => fetch(u, i)) {
  try { const r = await f('./vlc/cmd?c=' + encodeURIComponent(name) + (value === undefined ? '' : '&v=' + encodeURIComponent(Math.round(value))), { method: 'POST', credentials: 'same-origin' }); if (r.ok && VLC_BAR) { VLC_BAR.now = await r.json(); VLC_BAR.at = typeof performance !== 'undefined' ? performance.now() : Date.now(); vlcPaint(); } } catch (e) { /* the next poll shows where it is */ }
}
const vlcToggle = () => vlcCmd(VLC_BAR && VLC_BAR.now && VLC_BAR.now.playing ? 'pause' : 'play');
function vlcClose() { clearInterval(VLC_TIMER); VLC_TIMER = null; VLC_BAR = null; vlcPaint(); }
async function vlcStop() { await vlcCmd('stop'); vlcClose(); }

/** what anything that follows the picture reads: the playhead of whichever player is playing, in seconds (null when nothing plays) */
function playhead() {
  if (VLC_BAR && VLC_BAR.now) return { source: 'vlc', id: VLC_BAR.id, time: vlcTime(), playing: !!VLC_BAR.now.playing };
  const v = typeof document !== 'undefined' ? document.getElementById('pvid') : null;
  return v ? { source: 'video', id: typeof PLAYER !== 'undefined' && PLAYER ? PLAYER.id : null, time: v.currentTime, playing: !v.paused } : null;
}

/** the Settings > Advanced card: only where a server can reach VLC */
function vlcCardHtml() {
  if (!vlcKnown()) return '';
  const on = vlcPref() === 'vlc', note = VLC_STATE.installed ? (on ? 'Videos and recordings open in VLC, with its own window and menus; the controls stay here.' : 'Videos and recordings play in the app’s own player.') : 'VLC was not found on this computer. It is a free player: <a href="https://www.videolan.org/vlc/" target="_blank" rel="noopener noreferrer">get it</a>.';
  return '<div class="gt">PLAYER</div><div class="card"><label class="mrow"><span><b>Use VLC to play videos and audio</b><div class="note">' + note + '</div></span><input type="checkbox" ' + (on ? 'checked ' : '') + 'aria-label="Use VLC" onchange="setVlcPref(this.checked?\'vlc\':\'app\')"></label></div>';
}
if (typeof setTimeout === 'function' && typeof document !== 'undefined') setTimeout(() => { vlcState().then(() => { if (typeof render === 'function' && typeof U !== 'undefined' && ['videos', 'audio', 'profile'].includes(U.sel)) render(); }); }, 800);   // asked once, after the page has drawn
