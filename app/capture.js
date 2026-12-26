// capture.js: record the screen or the camera (with sound) inside the app, and keep it in Videos like any other video. It uses only what the browser itself offers (getDisplayMedia, getUserMedia, MediaRecorder), so it
// works in the browser-only version with no server and nothing installed; where a browser has no screen capture (a phone), that button is not there. Nothing leaves the device: the browser asks first, a bar says it is recording
// the whole time, and the file goes into the library the way an imported one does. A recording of the microphone alone is the Audio page's Record button (voice notes), which already exists.
//
// KNOWN LIMITS (typed gaps, said here and not hidden): the pieces are held in memory until Stop, so a very long recording is held in memory (it stops by itself after CAP_MAX_S, which is a hand-set number); a browser's
// recording has no length written in it until it is played, so the library may show no length for it, and seeking in it can be coarse in some browsers.
'use strict';

const CAP_MAX_S = 5400;   // typed gap: a hand-set number of seconds after which a recording stops by itself, so memory is not used without end
const CAP_SLICE_MS = 1000;   // typed gap: how often the recorder hands over a piece
const CAP_KINDS = { screen: 'Screen', camera: 'Camera' };
let CAP = null;

const capMedia = () => (typeof navigator !== 'undefined' && navigator.mediaDevices) || null;
/** whether this browser can record this kind: the screen needs getDisplayMedia (not on a phone), the camera needs getUserMedia, both need MediaRecorder */
function capSupported(kind) {
  const m = capMedia(); if (!m || typeof MediaRecorder === 'undefined') return false;
  if (kind === 'camera' && typeof canCapture === 'function' && !canCapture()) return false;   // the page's word (index.html): the Android app is not given the camera or the microphone
  return kind === 'screen' ? typeof m.getDisplayMedia === 'function' : kind === 'camera' ? typeof m.getUserMedia === 'function' : false;
}
/** the best type this browser records in, or '' to let it choose */
const capMime = () => ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4'].find((t) => { try { return MediaRecorder.isTypeSupported(t); } catch (e) { return false; } }) || '';
const capClock = (s) => Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');
const capEsc = (s) => (typeof esc === 'function' ? esc(s) : String(s));
const capNow = () => Date.now();

/** the words for why a recording did not start */
function capWhy(e) {
  const n = e && e.name;
  if (n === 'NotAllowedError' || n === 'SecurityError') return 'It was not allowed. Allow it in the browser to record.';
  if (n === 'NotFoundError') return 'No camera or microphone was found.';
  if (n === 'NotReadableError') return 'The camera or microphone is in use by something else.';
  if (n === 'AbortError') return 'It was cancelled.';
  return 'It could not start' + (e && e.message ? ' (' + e.message + ')' : '') + '.';
}

async function capStart(kind) {
  if (CAP) return false;
  if (!capSupported(kind)) { if (typeof snack === 'function') snack('This browser cannot record the ' + (CAP_KINDS[kind] || '').toLowerCase() + '.'); return false; }
  let stream;
  try { stream = kind === 'screen' ? await capMedia().getDisplayMedia({ video: true, audio: true }) : await capMedia().getUserMedia({ video: true, audio: true }); }
  catch (e) { if (typeof snack === 'function') snack(CAP_KINDS[kind] + ' recording: ' + capWhy(e)); return false; }
  const mime = capMime(); let rec;
  try { rec = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream); } catch (e) { stream.getTracks().forEach((t) => t.stop()); if (typeof snack === 'function') snack(CAP_KINDS[kind] + ' recording: ' + capWhy(e)); return false; }
  const c = CAP = { kind, rec, stream, chunks: [], t0: capNow(), paused: false, cancelled: false, timer: null, off: 0, pausedAt: 0 };
  rec.ondataavailable = (ev) => { if (ev.data && ev.data.size) c.chunks.push(ev.data); };
  rec.onstop = () => { capFinish(c); };
  const v = stream.getVideoTracks()[0]; if (v && v.addEventListener) v.addEventListener('ended', () => capStop());   // the browser's own "Stop sharing" ends it, and what was recorded is kept
  rec.start(CAP_SLICE_MS); c.timer = setInterval(capTick, 500); capPaint();
  return true;
}
/** seconds recorded so far, not counting a pause */
const capSeconds = (c = CAP) => (c ? Math.max(0, Math.floor((capNow() - c.t0 - c.off - (c.paused ? capNow() - c.pausedAt : 0)) / 1000)) : 0);
function capTick() { if (!CAP) return; if (capSeconds() >= CAP_MAX_S) { capStop(); return; } const e = typeof document !== 'undefined' && document.getElementById('cap-t'); if (e) e.textContent = capClock(capSeconds()); }
function capStop() { if (CAP && CAP.rec.state !== 'inactive') CAP.rec.stop(); }
function capCancel() { if (!CAP) return; CAP.cancelled = true; capStop(); }
function capPause() { const c = CAP; if (!c || c.paused || c.rec.state !== 'recording') return; c.rec.pause(); c.paused = true; c.pausedAt = capNow(); capPaint(); }
function capResume() { const c = CAP; if (!c || !c.paused) return; c.rec.resume(); c.off += capNow() - c.pausedAt; c.paused = false; capPaint(); }

/** the recorder has stopped: let go of the camera or screen at once, and keep what was recorded in the library */
async function capFinish(c) {
  clearInterval(c.timer); c.stream.getTracks().forEach((t) => t.stop()); if (CAP === c) CAP = null; capPaint();
  if (c.cancelled || !c.chunks.length) { if (!c.cancelled && typeof snack === 'function') snack('Nothing was recorded.'); return; }
  const type = (c.rec.mimeType || 'video/webm').split(';')[0], ext = type.includes('mp4') ? 'mp4' : 'webm', d = new Date(c.t0), p = (n) => String(n).padStart(2, '0');
  const name = CAP_KINDS[c.kind] + ' recording ' + d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + '.' + p(d.getMinutes()) + '.' + ext;
  const file = new File([new Blob(c.chunks, { type })], name, { type });
  try { await addVideos([file]); if (typeof snack === 'function') snack('Saved to Videos: ' + name.replace(/\.[a-z0-9]+$/i, '')); }   // regex-ok: a file extension
  catch (e) { if (typeof snack === 'function') snack('The recording could not be saved (' + ((e && e.message) || e) + ').'); }
}

/** the buttons for the Videos page: only the kinds this browser can do, and none while one is recording */
function capButtons() {
  if (CAP) return '';
  return ['screen', 'camera'].filter(capSupported).map((k) => '<button type="button" class="tool" onclick="capStart(\'' + k + '\')">' + CAP_KINDS[k] + ' recording</button>').join('');
}
/** the bar that is there the whole time something is recording */
function capPaint() {
  if (typeof document === 'undefined') return;
  let el = document.getElementById('capbar');
  if (typeof render === 'function' && typeof U !== 'undefined' && U.sel === 'videos') render();   // the buttons are there, or are not, while it records
  if (!CAP) { if (el) el.hidden = true; return; }
  if (!el) { el = document.createElement('div'); el.id = 'capbar'; el.setAttribute('role', 'status'); document.body.appendChild(el); }
  el.hidden = false;
  el.innerHTML = '<i class="cap-dot' + (CAP.paused ? ' paused' : '') + '" aria-hidden="true"></i><b>' + (CAP.paused ? 'Paused' : 'Recording') + ' the ' + capEsc(CAP_KINDS[CAP.kind].toLowerCase()) + '</b><span id="cap-t">' + capClock(capSeconds()) + '</span>'
    + (CAP.paused ? '<button type="button" class="b" onclick="capResume()">Resume</button>' : '<button type="button" class="b" onclick="capPause()">Pause</button>') + '<button type="button" class="b p" onclick="capStop()">Stop and save</button><button type="button" class="b g" onclick="capCancel()">Cancel</button>';
}
