// media.mjs: a home video library, the way a media server works. One device keeps the video files and SERVES them; any other device of the
// space browses the catalog (it travels in the log: title, length, a small poster) and plays on demand. Only the bytes being watched cross,
// directly between the two browsers (WebRTC data channel), and the viewer keeps none of them. The relay carries only the sealed introduction.
//
// The server is this app, open in a browser: files are kept in this browser (or, for a chosen folder, read where they are). Nothing is
// converted, so a file plays where the viewing browser can play it (MP4/H.264 and WebM nearly everywhere).
// Two networks that cannot reach each other directly need a TURN server, and none is configured: that is reported, never hidden.

const te = new TextEncoder(), td = new TextDecoder();
const pipe = async (bytes, s) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(s)).arrayBuffer());
// an introduction is squeezed to fit a relay's one-time drop (also used by the direct sync route, direct.mjs and peers.mjs)
export const pack = async (o) => pipe(te.encode(JSON.stringify(o)), new CompressionStream('deflate-raw'));
export const unpack = async (b) => JSON.parse(td.decode(await pipe(b, new DecompressionStream('deflate-raw'))));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const PIECE = 1024 * 1024;                          // the most one request may ask for
const FRAME = 60 * 1024, HIGH = 4 * 1024 * 1024;           // typed gap: hand-set sizes, kept under data-channel limits
const POLL_MS = 1200, ANSWER_MS = 20000, REQUEST_MS = 20000;
const rand = (n) => [...crypto.getRandomValues(new Uint8Array(n))].map((x) => x.toString(16).padStart(2, '0')).join('');

const GATHER_MS = 4000, QUIET_MS = 250;   // typed gap: hand-set waits
/** `relay`: a TURN server is in use, so it is its address that is waited for. An outside address alone often comes first, and an introduction that left on it would not work where the server is needed. */
export async function described(pc, { relay = false } = {}) {
  if (pc.iceGatheringState !== 'complete') await new Promise((r) => {
    let quiet = null; const end = () => { clearTimeout(quiet); r(); };
    const enough = (c) => c.includes(' typ relay') || (!relay && c.includes(' typ srflx'));
    pc.addEventListener('icegatheringstatechange', () => { if (pc.iceGatheringState === 'complete') end(); });
    pc.addEventListener('icecandidate', (e) => { if (e.candidate && enough(e.candidate.candidate)) { clearTimeout(quiet); quiet = setTimeout(end, QUIET_MS); } });
    setTimeout(end, GATHER_MS);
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
/** answer viewers for as long as it runs. `open(id)` -> a Blob of the whole file, or null if this device does not share that id. */
export function serve({ signal, serverId, ice = () => [], open, onViewers = () => {} }) {
  let on = true; const peers = new Set(); const offers = signal(`media-offer|${serverId}`);
  const tell = () => onViewers([...peers].filter((p) => p.connectionState === 'connected').length);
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
    await pc.setRemoteDescription({ type: 'offer', sdp: offer.sdp });
    await pc.setLocalDescription(await pc.createAnswer());
    await signal(`media-answer|${offer.nonce}`).put(await pack({ sdp: await described(pc) }));
    setTimeout(() => { if (pc.connectionState !== 'connected') { peers.delete(pc); pc.close(); } }, ANSWER_MS * 2);
  }
  (async () => {
    while (on) {
      try { const o = await offers.take(); if (o) { await answer(await unpack(o)); continue; } } catch (e) { /* the relay is away: ask again */ }
      await sleep(POLL_MS);
    }
  })();
  return () => { on = false; for (const p of peers) p.close(); peers.clear(); };
}

// ---- the viewing side -------------------------------------------------------------------------------------------
/** connect to a serving device. -> { read(id, start, end) -> {bytes, size, mime}, path(), close(), alive() } */
export async function connect({ signal, serverId, ice = [], policy = 'all' }) {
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
    const nonce = rand(8); await pc.setLocalDescription(await pc.createOffer());
    const offer = await pack({ nonce, sdp: await described(pc) });
    const slot = signal(`media-offer|${serverId}`);
    for (let i = 0; ; i++) { try { await slot.put(offer); break; } catch (e) { if (i >= 6) throw e; await sleep(1500); } }   // another viewer's introduction is still waiting
    const answers = signal(`media-answer|${nonce}`); let a = null; const t0 = Date.now();
    while (!a && Date.now() - t0 < ANSWER_MS) { await sleep(700); const x = await answers.take(); if (x) a = await unpack(x); }
    if (!a) { await slot.take().catch(() => {}); throw new Error('The device with this video did not answer. Open Foldbase there and leave it open.'); }
    await pc.setRemoteDescription({ type: 'answer', sdp: a.sdp });
    await new Promise((res, rej) => { const t = setTimeout(() => rej(new Error('The two devices found each other but their networks will not connect directly. Put both on the same Wi-Fi, turn off the VPN, or set up a video relay in Settings.')), ANSWER_MS); const ok = () => { clearTimeout(t); res(); }; if (channel.readyState === 'open') ok(); else channel.onopen = ok; });
  } catch (e) { pc.close(); throw e; }
  return {
    alive: () => channel.readyState === 'open',
    path: () => pathOf(pc),
    read: (id, start, end) => new Promise((resolve, reject) => {
      if (channel.readyState !== 'open') return reject(new Error('the connection closed'));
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
/** keep a file for serving: a copy (a File/Blob), or a handle to it where it is */
export const keep = (id, what) => tx('readwrite', (s) => s.put(what, id));
export const forget = (id) => tx('readwrite', (s) => s.delete(id));
/** the file for an id, or null. Throws NEEDS_PERMISSION for a folder file the browser wants to be asked about again. */
export async function fileFor(id) {
  const x = await tx('readonly', (s) => s.get(id)); if (!x) return null;
  if (typeof x.getFile !== 'function') return x;
  if (x.queryPermission && await x.queryPermission({ mode: 'read' }) !== 'granted') throw Object.assign(new Error('allow access to the video folder again on the device that has it'), { code: 'NEEDS_PERMISSION' });
  return x.getFile();
}
export async function allow(ids) { for (const id of ids) { const x = await tx('readonly', (s) => s.get(id)); if (x && x.requestPermission && await x.queryPermission({ mode: 'read' }) !== 'granted') { if (await x.requestPermission({ mode: 'read' }) !== 'granted') return false; } } return true; }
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
