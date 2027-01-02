// media.mjs: a home video library, the way a media server works. One device keeps the video files and SERVES them; any other device of the
// space browses the catalog (it travels in the log: title, length, a small poster) and plays on demand. Only the bytes being watched cross,
// directly between the two browsers (WebRTC data channel), and the viewer keeps none of them. The relay carries only the sealed introduction.
//
// WHO IS ON THE OTHER END. The introduction is sealed under the space key, and the space key is held by more people and programs than should be believed about who they are. So each
// introduction is also SIGNED by the device making it: a viewer takes an answer only from the full key of the device it asked for, and a serving device answers only a device that counts
// in the space now, once. The connection details that were signed include each end's certificate fingerprint, so the connection itself is with that device. Keys, signatures and who counts
// come from `auth` (engine.mjs, videoAuth); without it nothing is served and nothing is asked for. An unsigned introduction is never taken, from a device on an older version either.
//
// The server is this app, open in a browser: files are kept in this browser (or, for a chosen folder, read where they are). Nothing is
// converted, so a file plays where the viewing browser can play it (MP4/H.264 and WebM nearly everywhere).
// Two networks that cannot reach each other directly need a TURN server, and none is configured: that is reported, never hidden.

import { inVault, mediaKept } from './vault-page.mjs';
import { lockUp, openLocked, isLocked, pieceAt, PART } from './media-lock.mjs';
import { newKey } from './keys/seg-figure/sealed.mjs';
const te = new TextEncoder(), td = new TextDecoder();
const pipe = async (bytes, s) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(s)).arrayBuffer());
// an introduction is squeezed to fit a relay's one-time drop (also used by the direct sync route, direct.mjs and peers.mjs)
export const pack = async (o) => pipe(te.encode(JSON.stringify(o)), new CompressionStream('deflate-raw'));
export const unpack = async (b) => JSON.parse(td.decode(await pipe(b, new DecompressionStream('deflate-raw'))));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hex = (u) => [...u].map((x) => x.toString(16).padStart(2, '0')).join('');
export const PIECE = 1024 * 1024;                          // the most one request may ask for
const FRAME = 60 * 1024, HIGH = 4 * 1024 * 1024;           // typed gap: hand-set sizes, kept under data-channel limits
const POLL_MS = 1200, ANSWER_MS = 20000, REQUEST_MS = 20000;
const rand = (n) => hex(crypto.getRandomValues(new Uint8Array(n)));

// ---- introductions ------------------------------------------------------------------------------------------------
const FRESH_MS = 5 * 60_000;   // typed gap, hand-set: how far the date on an introduction may be from this device's clock, either way. An answered one is remembered until it could no longer pass.
const offerAt = (pub) => `media-offer/2|${pub}`, answerAt = (nonce) => `media-answer/2|${nonce}`;
// every field before the connection details has a fixed shape that holds no `|` (shaped), so one signed text reads one way only
const offerText = (space, m) => `eodb-media/2|offer|${space}|${m.from}|${m.to}|${m.nonce}|${m.at}|${m.sdp}`;
const answerText = (space, m, offer) => `eodb-media/2|answer|${space}|${m.from}|${m.to}|${m.nonce}|${offer}|${m.sdp}`;
const digest = async (text) => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', te.encode(text))));
const HEX8 = /^[0-9a-f]{8}$/, HEX32 = /^[0-9a-f]{32}$/, HEX64 = /^[0-9a-f]{64}$/, HEX128 = /^[0-9a-f]{128}$/;   // regex-ok: id, nonce, key and signature formats
const is = (re, v) => typeof v === 'string' && re.test(v);   // regex-ok: applies the formats above
const shaped = (m) => !!m && is(HEX64, m.from) && is(HEX64, m.to) && is(HEX32, m.nonce) && is(HEX128, m.sig) && typeof m.sdp === 'string' && m.sdp.length <= 65536;

/**
 * The full key of the device that keeps video `id` and calls itself `server` (the first 8 characters of its key), or null if that cannot be told.
 * 8 characters can be matched on purpose, so they choose nobody. The key is the one that signed the video's own entry, it must be a device that counts here now,
 * and if any other key could be meant as well, the video is asked of nobody. `entries` is the space's log as the page has it (engine.viewAll()).
 */
export function keeperOf(auth, entries, id, server) {
  if (!auth || !is(HEX8, server)) return null;
  const keys = new Set();
  for (const e of entries) {
    if (e.op !== 'media+' || !e.body || e.body.id !== id || e.body.server !== server) continue;
    const w = String(e.writer); if (!w.startsWith(`${server}.`) && !w.startsWith(`guest.${server}.`)) continue;
    for (const k of auth.signersOf(e.id)) if (k.startsWith(server)) keys.add(k);
  }
  if (keys.size !== 1) return null;
  const [key] = keys, here = auth.devices().filter((p) => p.startsWith(server));
  return here.length === 1 && here[0] === key ? key : null;
}

/**
 * Whether this device offers its file `id`: one of `videos` (the space's catalog as the page has it, each with its entry's id as `eid`) names it under this
 * device AND was written by this device. A browser keeps the files of all its spaces together, so another member's entry with that id is not an offer of it.
 */
export function keptHere(auth, videos, id) {
  return !!auth && videos.some((m) => m.id === id && m.server === auth.pub.slice(0, 8) && auth.wrote(m.eid));
}

const GATHER_MS = 4000, QUIET_MS = 250;   // typed gap: hand-set waits
/** `relay`: a TURN server is in use, so it is its address that is waited for. An outside address alone often comes first, and an introduction that left on it would not work where the server is needed. */
export async function described(pc, { relay = false, ms = GATHER_MS } = {}) {
  if (pc.iceGatheringState !== 'complete') await new Promise((r) => {
    let quiet = null; const end = () => { clearTimeout(quiet); r(); };
    const enough = (c) => c.includes(' typ relay') || (!relay && c.includes(' typ srflx'));
    pc.addEventListener('icegatheringstatechange', () => { if (pc.iceGatheringState === 'complete') end(); });
    pc.addEventListener('icecandidate', (e) => { if (e.candidate && enough(e.candidate.candidate)) { clearTimeout(quiet); quiet = setTimeout(end, QUIET_MS); } });
    setTimeout(end, ms);
  });
  return pc.localDescription.sdp;
}
/** how the open connection actually runs: 'direct on this network', 'direct over the internet' or 'through a relay (udp|tcp|tls)' */
export async function pathOf(pc) {
  try {
    const all = await pc.getStats(), by = new Map([...all.values()].map((x) => [x.id, x]));
    const t = [...by.values()].find((x) => x.type === 'transport' && x.selectedCandidatePairId);
    const pair = by.get(t && t.selectedCandidatePairId) || [...by.values()].find((x) => x.type === 'candidate-pair' && x.state === 'succeeded' && x.nominated);
    const a = by.get(pair && pair.localCandidateId), b = by.get(pair && pair.remoteCandidateId); if (!a || !b) return '';
    if (a.candidateType === 'relay' || b.candidateType === 'relay') return `relay ${a.relayProtocol || a.protocol || ''}`.trim();
    return a.candidateType === 'host' && b.candidateType === 'host' ? 'direct local' : 'direct internet';
  } catch (e) { return ''; }
}

// ---- the serving side -------------------------------------------------------------------------------------------
/** answer this space's devices for as long as it runs. `open(id)` -> a Blob of the whole file, or null if this device does not share that id. */
export function serve({ signal, auth, ice = () => [], open, onViewers = () => {}, pollMs = POLL_MS }) {
  if (!auth) throw new Error('videos are served only as a device of a Foldbase');
  let on = true; const peers = new Set(); const offers = signal(offerAt(auth.pub));
  const tell = () => onViewers([...peers].filter((p) => p.connectionState === 'connected').length);
  const drop = (pc) => { peers.delete(pc); pc.close(); tell(); };
  /** the introduction, if it is one to answer: for this device, signed by a device that counts here now, dated now, and not answered before. Anything else is left unanswered. */
  async function admitted(bytes) {
    let m; try { m = await unpack(bytes); } catch { return null; }
    if (!shaped(m) || m.to !== auth.pub || m.from === auth.pub || !Number.isSafeInteger(m.at) || Math.abs(Date.now() - m.at) > FRESH_MS) return null;
    if (!auth.counts(m.from) || !auth.verify(m.from, offerText(auth.space, m), m.sig)) return null;
    return (await auth.once(m.nonce, m.at + FRESH_MS)) ? m : null;
  }
  async function answer(offer) {
    const pc = new RTCPeerConnection({ iceServers: typeof ice === 'function' ? ice() : ice }); peers.add(pc);
    pc.onconnectionstatechange = () => { if (['failed', 'closed', 'disconnected'].includes(pc.connectionState)) { peers.delete(pc); pc.close(); } tell(); };
    pc.ondatachannel = ({ channel }) => {
      channel.binaryType = 'arraybuffer'; channel.bufferedAmountLowThreshold = HIGH / 2;
      const drain = () => new Promise((r) => { if (channel.bufferedAmount < HIGH) return r(); channel.addEventListener('bufferedamountlow', r, { once: true }); });
      channel.onmessage = async ({ data }) => {
        let q; try { q = JSON.parse(data); } catch { return; }
        const say = (o) => { if (channel.readyState === 'open') channel.send(JSON.stringify({ rid: q.rid, ...o })); };
        try {
          // asked at every piece, not once: a device removed while it is watching is given nothing more
          if (!auth.counts(offer.from)) { say({ error: 'this device is not sharing videos with that one any more' }); return void setTimeout(() => drop(pc), 100); }
          const file = await open(String(q.id)); if (!file) return say({ error: 'that video is not shared by this device' });
          const start = Math.max(0, Number(q.start) || 0), end = Math.min(file.size, start + Math.min(PIECE, Math.max(1, (Number(q.end) || 0) - start)));
          if (start >= file.size) return say({ size: file.size, mime: file.type, len: 0 });
          const bytes = new Uint8Array(await file.slice(start, end).arrayBuffer());
          say({ size: file.size, mime: file.type, len: bytes.length });
          for (let o = 0; o < bytes.length; o += FRAME) {
            await drain(); if (channel.readyState !== 'open') return;
            const part = bytes.subarray(o, o + FRAME), frame = new Uint8Array(4 + part.length); new DataView(frame.buffer).setUint32(0, q.rid); frame.set(part, 4); channel.send(frame);
          }
        } catch (e) { say({ error: String(e && e.message || e) }); }
      };
    };
    try {
      await pc.setRemoteDescription({ type: 'offer', sdp: offer.sdp });
      await pc.setLocalDescription(await pc.createAnswer());
      const m = { from: auth.pub, to: offer.from, nonce: offer.nonce, sdp: await described(pc) };
      m.sig = auth.sign(answerText(auth.space, m, await digest(offerText(auth.space, offer))));
      const bytes = await pack(m), slot = signal(answerAt(offer.nonce));
      for (let i = 0; ; i++) { try { await slot.put(bytes); break; } catch (e) { if (i >= 6 || !on) throw e; await sleep(800); } }   // a false answer may be sitting there: the viewer takes it away
    } catch (e) { drop(pc); throw e; }
    setTimeout(() => { if (pc.connectionState !== 'connected') { peers.delete(pc); pc.close(); } }, ANSWER_MS * 2);
  }
  (async () => {
    while (on) {
      try {
        const o = await offers.take();
        if (o) { const m = await admitted(o); if (m && on) { await answer(m); continue; } }
      } catch (e) { /* the relay is away, or that introduction came to nothing: ask again */ }
      await sleep(pollMs);
    }
  })();
  return () => { on = false; for (const p of peers) p.close(); peers.clear(); };
}

// ---- the viewing side -------------------------------------------------------------------------------------------
/** connect to the serving device whose full key is `server` (keeperOf says which). -> { read(id, start, end) -> {bytes, size, mime}, path(), close(), alive() } */
export async function connect({ signal, server, auth, ice = [], policy = 'all', answerMs = ANSWER_MS, pollMs = 700 }) {
  if (!auth || !is(HEX64, server) || server === auth.pub || !auth.counts(server)) throw new Error('This device cannot tell that the device with this video is one of this Foldbase\u2019s. Open Foldbase on both and let them sync, then try again.');
  const pc = new RTCPeerConnection({ iceServers: ice, iceTransportPolicy: policy }), channel = pc.createDataChannel('media'); channel.binaryType = 'arraybuffer';
  const waiting = new Map(); let rid = 0;
  const failAll = (why) => { for (const w of waiting.values()) w.reject(new Error(why)); waiting.clear(); };
  channel.onclose = () => failAll('the other device went away');
  channel.onmessage = ({ data }) => {
    if (typeof data === 'string') {
      const m = JSON.parse(data), w = waiting.get(m.rid); if (!w) return;
      if (m.error) { waiting.delete(m.rid); return w.reject(new Error(m.error)); }
      w.head = m; w.out = new Uint8Array(m.len); w.got = 0; if (!m.len) { waiting.delete(m.rid); w.resolve({ bytes: w.out, size: m.size, mime: m.mime }); }
    } else {
      const id = new DataView(data).getUint32(0), w = waiting.get(id); if (!w || !w.out) return;
      const part = new Uint8Array(data, 4); w.out.set(part, w.got); w.got += part.length;
      if (w.got >= w.out.length) { waiting.delete(id); w.resolve({ bytes: w.out, size: w.head.size, mime: w.head.mime }); }
    }
  };
  try {
    const nonce = rand(16); await pc.setLocalDescription(await pc.createOffer());
    const m = { from: auth.pub, to: server, nonce, at: Date.now(), sdp: await described(pc) }, text = offerText(auth.space, m), mine = await digest(text);
    m.sig = auth.sign(text);
    const offer = await pack(m), slot = signal(offerAt(server));
    for (let i = 0; ; i++) { try { await slot.put(offer); break; } catch (e) { if (i >= 6) throw e; await sleep(1500); } }   // another viewer's introduction is still waiting
    const answers = signal(answerAt(nonce)); let a = null; const t0 = Date.now();
    while (!a && Date.now() - t0 < answerMs) {
      await sleep(pollMs);
      const x = await answers.take(); if (!x) continue;
      let r; try { r = await unpack(x); } catch { continue; }
      // only the device that was asked, answering this introduction. Anything else in the drop is taken out of the way and waited past: the real answer may still come.
      if (shaped(r) && r.from === server && r.to === auth.pub && r.nonce === nonce && auth.counts(server) && auth.verify(server, answerText(auth.space, r, mine), r.sig)) a = r;
    }
    if (!a) { await slot.take().catch(() => {}); throw new Error('The device with this video did not answer. Open Foldbase there and leave it open. If it is open already, reload it on both devices: both need the current version.'); }
    await pc.setRemoteDescription({ type: 'answer', sdp: a.sdp });
    await new Promise((res, rej) => { const t = setTimeout(() => rej(new Error('The two devices found each other but their networks will not connect directly. Put both on the same Wi-Fi, turn off the VPN, or set up a video relay in Settings.')), ANSWER_MS); const ok = () => { clearTimeout(t); res(); }; if (channel.readyState === 'open') ok(); else channel.onopen = ok; });
  } catch (e) { pc.close(); throw e; }
  return {
    alive: () => channel.readyState === 'open',
    path: () => pathOf(pc),
    read: (id, start, end) => new Promise((resolve, reject) => {
      if (channel.readyState !== 'open') return reject(new Error('the connection closed'));
      if (!auth.counts(server)) { pc.close(); return reject(new Error('the device with this video is not part of this Foldbase any more')); }
      const n = ++rid, t = setTimeout(() => { waiting.delete(n); reject(new Error('the other device stopped answering')); }, REQUEST_MS);
      waiting.set(n, { resolve: (v) => { clearTimeout(t); resolve(v); }, reject: (e) => { clearTimeout(t); reject(e); } });
      channel.send(JSON.stringify({ rid: n, id, start, end }));
    }),
    close: () => { failAll('closed'); pc.close(); },
  };
}

// ---- what this device keeps ---------------------------------------------------------------------------------------
const DB = 'foldbase-media';
const db = () => new Promise((res, rej) => { const r = indexedDB.open(DB, 1); r.onupgradeneeded = () => r.result.createObjectStore('files'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
async function tx(mode, fn) { const d = await db(); try { return await new Promise((res, rej) => { const t = d.transaction('files', mode), q = fn(t.objectStore('files')); t.oncomplete = () => res(q && q.result); t.onerror = t.onabort = () => rej(t.error); }); } finally { d.close(); } }
const vaulted = () => (inVault() ? mediaKept(inVault().ask) : null);
// WHERE THE KEYS ARE: with the secrets of the Foldbase that is open (engine.mjs mediaKeys): { get(id), put(id, key), drop(id) }. A video is offered only by the Foldbase it was added in, so that is the one that has its key
let keys = () => null; export const useKeys = (f) => { keys = f; };
const dropHere = (id) => tx('readwrite', (s) => { s.delete(IDBKeyRange.bound(`${id}#`, `${id}#\uffff`)); return s.delete(id); });
/** keep a file for serving: a copy, locked under a key of its own, or a handle to it where it is. `sealed`: it was sealed before it came here (podcast-ui.js) */
export async function keep(id, what, { sealed = false } = {}) {
  if (sealed || typeof what.getFile === 'function') { if (inVault()) return vaulted().keep(id, what); await dropHere(id); return tx('readwrite', (s) => s.put(what, id)); }
  if (inVault()) return vaulted().keep(id, what);   // the computer's locked store seals it
  const k = keys(); if (!k) throw new Error('Open a Foldbase first: the key to a video is kept in one.');
  await forget(id); const key = newKey(); await k.put(id, key);   // the key first: nothing is ever here that cannot be opened
  try { const head = await lockUp(id, what, key, (i, b) => tx('readwrite', (s) => s.put(b, pieceAt(id, i)))); await tx('readwrite', (s) => s.put(head, id)); }
  catch (e) { await dropHere(id).catch(() => {}); await k.drop(id).catch(() => {}); throw e; }   // the disk filled up part way: what was written is taken away again
}
export async function forget(id) { if (inVault()) await vaulted().forget(id); else await dropHere(id); const k = keys(); if (k) await k.drop(id); }
const opened = async (id, head, get) => { const k = keys(); return openLocked(id, head, k && await k.get(id), get); };
/** how a video is kept on this device: 'vault' (in the computer's locked store), 'folder' (the person's own file, where it was), 'locked' or 'copy' (in this browser), or null */
export async function keptHow(id) { if (inVault()) return 'vault'; const x = await tx('readonly', (s) => s.get(id)); return !x ? null : typeof x.getFile === 'function' ? 'folder' : isLocked(x) ? 'locked' : 'copy'; }
/** the last piece of a locked video (the smallest) as it is on the disk, and opened: { at, bytes, plain }, or null */
export async function look(id) { const x = await tx('readonly', (s) => s.get(id)); if (!isLocked(x) || !x.n) return null; const name = pieceAt(id, x.n - 1), bytes = await tx('readonly', (s) => s.get(name)), f = await fileFor(id); return bytes && { at: name, bytes, plain: new Uint8Array(await f.slice((x.n - 1) * PART).arrayBuffer()) }; }
/** the file for an id, or null. Throws NEEDS_PERMISSION for a folder file the browser wants to be asked about again. */
export async function fileFor(id) {
  if (inVault()) { const f = await vaulted().fileFor(id); return f && f.head ? opened(id, f.head, f.piece) : f; }
  const x = await tx('readonly', (s) => s.get(id)); if (!x) return null; if (isLocked(x)) return opened(id, x, (i) => tx('readonly', (s) => s.get(pieceAt(id, i))));
  if (typeof x.getFile !== 'function') return x;
  if (x.queryPermission && await x.queryPermission({ mode: 'read' }) !== 'granted') throw Object.assign(new Error('allow access to the video folder again on the device that has it'), { code: 'NEEDS_PERMISSION' });
  return x.getFile();
}
export async function allow(ids) { if (inVault()) return true; for (const id of ids) { const x = await tx('readonly', (s) => s.get(id)); if (x && x.requestPermission && await x.queryPermission({ mode: 'read' }) !== 'granted') { if (await x.requestPermission({ mode: 'read' }) !== 'granted') return false; } } return true; }
export const VIDEO = /\.(mp4|m4v|webm|mov|mkv|ogv)$/i;   // regex-ok: file extension

/** length, shape and a small still, read from the file by this browser. A file it cannot play is said to be so. */
export async function probe(file) {
  const url = URL.createObjectURL(file), v = document.createElement('video'); v.muted = true; v.preload = 'auto'; v.playsInline = true;
  const when = (ev) => new Promise((res, rej) => { const t = setTimeout(() => rej(new Error('timeout')), 8000); v.addEventListener(ev, () => { clearTimeout(t); res(); }, { once: true }); v.addEventListener('error', () => { clearTimeout(t); rej(new Error('unplayable')); }, { once: true }); });
  try {
    const meta = when('loadeddata'); v.src = url; await meta;
    const secs = Number.isFinite(v.duration) ? Math.round(v.duration) : null;
    if (secs) { const s = when('seeked'); v.currentTime = Math.min(10, v.duration * 0.15); await s.catch(() => {}); }
    let poster = '';
    if (v.videoWidth && globalThis.canReadCanvas?.() !== false) { const c = document.createElement('canvas'), k = 320 / v.videoWidth; c.width = 320; c.height = Math.max(1, Math.round(v.videoHeight * k)); c.getContext('2d').drawImage(v, 0, 0, c.width, c.height); poster = c.toDataURL('image/jpeg', 0.6); }
    return { secs, poster, playable: !!v.videoWidth };
  } catch (e) { return { secs: null, poster: '', playable: false }; }
  finally { v.removeAttribute('src'); v.load(); URL.revokeObjectURL(url); }
}
