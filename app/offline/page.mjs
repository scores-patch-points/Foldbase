// page.mjs: offline.html. Choose a note or a file, send it as flashing codes or as sound; on the other device, watch or listen. Both show the size, a short
// code of the content to compare, the time, the speed and the way it went. Camera and microphone run only after a press, with a red bar and a Stop button.
import { encoder, decoder } from './fountain.mjs';
import { newKey, isKey, pack, unpack, shortCode, sample } from './pack.mjs';
import { MODES, modulate, demodulator, frameSeconds, supports, toneStrength } from './modem.mjs';
import { draw, reader } from './qr.mjs';

const $ = (id) => document.getElementById(id);
const query = new URLSearchParams(location.search), frag = new URLSearchParams(location.hash.slice(1));
const made = !isKey(frag.get('k')), key = made ? newKey() : frag.get('k');
if (made) history.replaceState(null, '', `${location.pathname}${location.search}#k=${key}`);
const size = (n) => (n < 1024 ? `${n} bytes` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(2)} MB`);
const line = (...parts) => { const d = document.createElement('div'); d.append(...parts); return d; };
const code = (text) => { const s = document.createElement('span'); s.className = 'code'; s.textContent = text; return s; };
const say = (el, ...rows) => el.replaceChildren(...rows.map((r) => (r instanceof Node ? r : line(r))));

/* ---- proof that nothing uses a network ---- */
let loaded = null, blocked = '', tried = 0;   // `tried`: our own refused attempts, which the browser lists too
addEventListener('load', () => { loaded = performance.getEntriesByType('resource').length; });
const net = () => say($('net'),
  `This device is ${navigator.onLine ? 'online (you can switch on airplane mode now: nothing here needs it)' : 'OFFLINE'}.`,
  `Network requests since this page loaded: ${loaded === null ? '…' : Math.max(0, performance.getEntriesByType('resource').length - loaded - tried)}. The page is forbidden to make any (its security policy: connect-src 'none').`, tryit, blocked);
const tryit = document.createElement('button');
tryit.textContent = 'Try to reach the network anyway';
tryit.onclick = async () => { tried++; try { await fetch(location.pathname); blocked = 'It got through: the policy is NOT in force.'; } catch { blocked = 'Refused by the browser, as it should be.'; } net(); };
addEventListener('online', net); addEventListener('offline', net); setInterval(net, 2000); setTimeout(net, 100);

/* ---- the red bar ---- */
let running = null;   // what to call to stop
function live(text, stop) { running = stop; $('livetext').textContent = `● ${text}`; $('live').hidden = false; }
function halt() { const s = running; running = null; $('live').hidden = true; if (s) s(); }
$('stop').onclick = halt; addEventListener('pagehide', halt);

/* ---- pairing: the key rides after # , which a browser never sends anywhere ---- */
if (made) {
  const link = `${location.origin}${location.pathname}#k=${key}`;
  $('pairbox').hidden = false; $('pairlink').textContent = link;
  const { modules } = QRCodeLib.create(link, { errorCorrectionLevel: 'M' }), n = modules.size, c = $('pair'), g = c.getContext('2d');
  c.width = c.height = (n + 8) * 6; g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.fillStyle = '#000';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (modules.data[y * n + x]) g.fillRect((x + 4) * 6, (y + 4) * 6, 6, 6);
  c.style.maxWidth = '16rem';
} else say($('nokey'), 'This page holds the key from the other device: what it sends, you can open.'), $('nokey').hidden = false;

/* ---- sending ---- */
let content = null;
function choose(c) {
  content = c; $('send').disabled = !c;
  if (c) say($('chosen'), `${c.name}: ${size(c.bytes.length)}. Content code:`, line(code(shortCode(c.bytes))));
}
$('note').oninput = () => { const t = $('note').value; choose(t ? { name: 'note.txt', type: 'text/plain', bytes: new TextEncoder().encode(t) } : null); };
$('file').onchange = async () => { const f = $('file').files[0]; if (f) choose({ name: f.name, type: f.type, bytes: new Uint8Array(await f.arrayBuffer()) }); };
$('usesample').onclick = () => choose({ name: 'sample.bin', type: 'application/octet-stream', bytes: sample() });

async function sendCodes(sealed) {
  const enc = encoder(sealed, { block: Number($('dense').value) }), c = $('out'), t0 = performance.now();
  let i = 0, on = true;
  c.hidden = false; live('SHOWING CODES', () => { on = false; c.hidden = true; });
  const step = () => {
    if (!on) return;
    draw(c, enc.frame(i++));
    say($('sendsay'), `Flashing codes. ${((performance.now() - t0) / 1000).toFixed(0)} s, ${i} shown, ${enc.K} needed. The other device says when it has it; then press Stop.`);
    setTimeout(step, 100);   // ten codes a second: a 30-per-second camera sees each about three times
  };
  step();
}

const MIC = { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 };
/** can this device hear itself at 18.75 kHz? It says nothing about the other device. */
async function hearsItself(ctx) {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: MIC });
  try {
    live('MICROPHONE ON (checking the speaker)', () => stream.getTracks().forEach((t) => t.stop()));
    const src = ctx.createMediaStreamSource(stream), an = ctx.createAnalyser(); an.fftSize = 4096; src.connect(an);
    const osc = ctx.createOscillator(), gain = ctx.createGain(); osc.frequency.value = 18750;
    gain.gain.setValueAtTime(0, ctx.currentTime); gain.gain.linearRampToValueAtTime(0.5, ctx.currentTime + 0.05); gain.gain.setValueAtTime(0.5, ctx.currentTime + 0.75); gain.gain.linearRampToValueAtTime(0, ctx.currentTime + 0.8);
    osc.connect(gain).connect(ctx.destination); osc.start();
    await new Promise((r) => setTimeout(r, 600));
    const x = new Float32Array(4096); an.getFloatTimeDomainData(x); osc.stop(ctx.currentTime + 0.3); src.disconnect();
    return toneStrength(x, ctx.sampleRate, 18750);
  } finally { stream.getTracks().forEach((t) => t.stop()); }
}

async function sendSound(sealed, how) {
  const ctx = new AudioContext(); await ctx.resume();
  let mode = MODES[how], note = `This device plays ${ctx.sampleRate} samples a second.`;
  if (mode === MODES.ultra && query.get('check') !== 'off') {   // ?check=off: for the proof, where no speaker reaches any microphone
    let heard = null; try { heard = supports(mode, ctx.sampleRate) ? await hearsItself(ctx) : 0; } catch { /* no microphone */ }
    if (heard === null || heard < 30) { mode = MODES.audible; note += heard === null ? ' Could not check the speaker (no microphone), so using sound you can hear.' : ' It did not hear itself at 18–20 kHz, so using sound you can hear.'; }
    else note += ' It heard itself at 18.75 kHz; whether the other device does is shown there.';
  }
  const enc = encoder(sealed, { block: mode.block }), t0 = performance.now();
  let i = 0, at = ctx.currentTime + 0.1, on = true;
  live(`PLAYING SOUND (${mode === MODES.ultra ? 'near-silent' : 'audible'})`, () => { on = false; ctx.close(); });
  const feed = () => {
    if (!on) return;
    while (at < ctx.currentTime + 2 * frameSeconds(mode)) {
      const samples = modulate(enc.frame(i++), mode, ctx.sampleRate), buf = ctx.createBuffer(1, samples.length, ctx.sampleRate);
      buf.copyToChannel(samples, 0); const src = ctx.createBufferSource(); src.buffer = buf; src.connect(ctx.destination);
      at = Math.max(at, ctx.currentTime); src.start(at); at += buf.duration;
    }
    say($('sendsay'), note, `${((performance.now() - t0) / 1000).toFixed(0)} s, ${i} pieces queued, ${enc.K} needed (about ${Math.ceil(enc.K * frameSeconds(mode))} s if all are heard). Press Stop when the other device has it.`);
    setTimeout(feed, 250);
  };
  feed();
}

$('send').onclick = async () => {
  halt();
  try {
    const sealed = await pack(key, content), how = $('how').value;
    if (how === 'qr') await sendCodes(sealed); else await sendSound(sealed, how);
  } catch (e) { halt(); say($('sendsay'), `Could not send: ${e.message}`); }
};

/* ---- receiving ---- */
function receiving() {
  let dec = decoder(), t0 = null, finished = false, strangers = 0;
  say($('result')); $('bar').hidden = false; $('bar').value = 0;
  return async function take(frame, method) {
    if (finished) return false;
    // whatever else is in view or in earshot must not wedge this: after many good frames of another transfer, and none of this one, start over on the new one
    if (!dec.add(frame)) { if (++strangers < 20) return false; dec = decoder(); t0 = null; strangers = 0; if (!dec.add(frame)) return false; }
    strangers = 0;
    t0 ??= performance.now();
    const p = dec.progress; $('bar').value = p.have / p.need;
    say($('recvsay'), `Receiving by ${method}: ${p.have} of ${p.need} parts.`);
    if (!dec.done) return false;
    finished = true;
    const secs = (performance.now() - t0) / 1000, got = await unpack(key, dec.result()).catch(() => null);
    if (!got) { dec = decoder(); t0 = null; finished = false; say($('result'), 'Something arrived that does not open with this device’s key, or was altered. Nothing of it is kept; still looking.'); return false; }
    halt();
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([got.bytes], { type: 'application/octet-stream' })); a.download = got.name; a.textContent = `Save ${got.name}`;
    const rows = [line('Received. Compare this code with the sending device:'), line(code(shortCode(got.bytes))),
      `${size(got.bytes.length)} in ${secs.toFixed(1)} s = ${size(Math.round(got.bytes.length / Math.max(secs, 0.1)))} a second (counted from the first part that arrived).`, `By: ${method}. Network used: none.`, a];
    if (got.type.startsWith('text/')) { const pre = document.createElement('pre'); pre.style.whiteSpace = 'pre-wrap'; pre.textContent = new TextDecoder().decode(got.bytes.subarray(0, 4000)); rows.push(pre); }
    say($('result'), ...rows); say($('recvsay')); $('bar').hidden = true;
    document.body.dataset.received = shortCode(got.bytes); document.body.dataset.secs = String(secs); document.body.dataset.method = method;
    return true;
  };
}

$('see').onclick = async () => {
  halt();
  const video = $('cam'), take = receiving();
  try {
    const read = reader({ force: query.get('decoder') });
    const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
    let on = true; video.hidden = false; video.srcObject = stream; await video.play();
    live('CAMERA ON', () => { on = false; stream.getTracks().forEach((t) => t.stop()); video.hidden = true; video.srcObject = null; });
    say($('recvsay'), `Point the camera at the flashing codes (reading with ${read.kind}).`);
    const look = async () => {
      if (!on) return;
      try { const f = await read.read(video); if (f) await take(f, `flashing codes (${read.kind})`); } catch { /* the next picture */ }
      setTimeout(look, 15);
    };
    look();
  } catch (e) { say($('recvsay'), `No camera: ${e.message}`); }
};

$('hear').onclick = async () => {
  halt();
  const take = receiving();
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: MIC }), ctx = new AudioContext(); await ctx.resume();
    const src = ctx.createMediaStreamSource(stream), tap = ctx.createScriptProcessor(4096, 1, 1), quiet = ctx.createGain(); quiet.gain.value = 0;
    const ears = Object.values(MODES).filter((m) => supports(m, ctx.sampleRate)).map((m) => ({ m, d: demodulator(m, ctx.sampleRate) }));
    let loud = 0, on = true;
    live('MICROPHONE ON', () => { on = false; tap.disconnect(); src.disconnect(); stream.getTracks().forEach((t) => t.stop()); ctx.close(); });
    const s = stream.getAudioTracks()[0].getSettings();
    const told = `Listening at ${ctx.sampleRate} samples a second (${ears.length > 1 ? 'audible and near-silent' : 'audible only'}). Echo cancelling ${s.echoCancellation ? 'ON (the browser would not turn it off)' : 'off'}, noise suppression ${s.noiseSuppression ? 'ON' : 'off'}, auto gain ${s.autoGainControl ? 'ON' : 'off'}.`;
    say($('recvsay'), told);
    tap.onaudioprocess = async (e) => {
      if (!on) return;
      const x = new Float32Array(e.inputBuffer.getChannelData(0));
      for (const v of x) loud = Math.max(loud * 0.99999, Math.abs(v));
      for (const { m, d } of ears) for (const f of d.push(x)) await take(f, m === MODES.ultra ? 'near-silent sound (18–20 kHz)' : 'audible sound');
      const d = document.body.dataset; d.heard = ears.map(({ m, d: x2 }) => `${m.name}:${x2.stats.frames}/${x2.stats.sweeps}`).join(' ');
      if (on && !$('recvsay').textContent.startsWith('Receiving')) say($('recvsay'), told, `Loudest heard: ${(loud * 100).toFixed(1)}%. Pieces heard: ${ears.map(({ m, d: x2 }) => `${x2.stats.frames} ${m.name}`).join(', ')}.`);
    };
    src.connect(tap); tap.connect(quiet).connect(ctx.destination);
  } catch (e) { say($('recvsay'), `No microphone: ${e.message}`); }
};
