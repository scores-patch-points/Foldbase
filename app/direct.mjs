// direct.mjs: a peer-to-peer carrier — list / get / putNew over a direct, bidirectional channel between two nodes, so they can
// sync without a relay. Portable (no node built-ins). The channel is just { send(text), onMessage(cb), close() }; concrete
// transports provide it: webrtcChannel below (browser), or a TCP/WebSocket socket in a Node host. Sealing is layered on top by
// the caller (sealedCarrier), so a direct link is as secure as any relay link — the bytes are AES-GCM ciphertext either way.
//
//   const c = directCarrier(channel);                       // one side
//   directServer(otherChannel, store);                      // the other side (store = Map of name -> Uint8Array)
//   c.list() / c.get(name) / c.putNew(name, bytes)          // the usual carrier contract, over JSON-RPC messages
import { described } from './media.mjs';
import { passesAlong } from './turn.mjs';

const b64e = (u8) => { let s = ''; for (const b of u8) s += String.fromCharCode(b); return btoa(s); };
const b64d = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

/** the carrier side: turns a channel into list/get/putNew. */
export function directCarrier(channel) {
  let next = 0; const pending = new Map();
  channel.onMessage((text) => { let m; try { m = JSON.parse(text); } catch { return; } const p = m && pending.get(m.i); if (p) { pending.delete(m.i); p(m); } });
  let closed = false;
  // a channel that can report its end (tcp.mjs) fails every pending call at once, instead of leaving it to hang
  if (typeof channel.onClose === 'function') channel.onClose(() => { closed = true; for (const [, p] of pending) p({ t: 'err', m: 'direct channel closed' }); pending.clear(); });
  const rpc = (req) => new Promise((res, rej) => { if (closed) return rej(new Error('direct channel closed')); const i = ++next; pending.set(i, (m) => m.t === 'err' ? rej(Object.assign(new Error(m.m), { code: m.c })) : res(m)); channel.send(JSON.stringify({ i, ...req })); });
  return {
    channel,
    async list() { const m = await rpc({ t: 'list' }); return m.v; },
    /** who holds which entries, as the other end can prove it (peers-first.mjs): only ask an end that says it answers this */
    async held(ids) { return (await rpc({ t: 'held', ids })).v; },
    async get(name) { const m = await rpc({ t: 'get', n: name }); return m.t === 'none' ? null : b64d(m.b); },
    async putNew(name, bytes) {
      const m = await rpc({ t: 'put', n: name, b: b64e(bytes) });
      if (m.t === 'exists') throw Object.assign(new Error(`${name} exists; carriers never overwrite`), { code: 'EXISTS' });
      if (m.t !== 'ok') throw new Error(m.m || 'put failed');
    },
    close: () => channel.close(),
  };
}

/** the serving side: answers list/get/putNew from a local store with keys / get / set, as a Map has (they may be async) (create-only put). */
export function directServer(channel, store = new Map()) {
  channel.onMessage(async (text) => {
    let m; try { m = JSON.parse(text); } catch { return; }
    if (!m) return;
    const reply = (resp) => channel.send(JSON.stringify({ i: m.i, ...resp }));
    try {
      if (m.t === 'list') reply({ t: 'names', v: [...await store.keys()].sort() });
      else if (m.t === 'held' && store.held) reply({ t: 'holders', v: await store.held(Array.isArray(m.ids) ? m.ids : []) });   // an answer's `t` is never a request's: bothWays tells the two apart by it
      else if (m.t === 'get') { const b = await store.get(m.n); reply(b === undefined ? { t: 'none' } : { t: 'bytes', b: b64e(b) }); }
      else if (m.t === 'put') {
        const bytes = b64d(m.b), had = await store.get(m.n);
        if (had !== undefined) reply(same(had, bytes) ? { t: 'ok' } : { t: 'exists' });
        else { await store.set(m.n, bytes); reply({ t: 'ok' }); }
      }
    } catch (e) { reply({ t: 'err', m: String(e && e.message || e) }); }   // a store that fails (full, say) is said, never left to hang
  });
  return { store, close: () => channel.close() };
}

/** two ends of an in-process channel, wired back to back (for tests and single-process use). */
export function memoryChannelPair() {
  let aHandler = null, bHandler = null;
  const a = { send: (m) => bHandler && bHandler(m), onMessage: (cb) => { aHandler = cb; }, close() {} };
  const b = { send: (m) => aHandler && aHandler(m), onMessage: (cb) => { bHandler = cb; }, close() {} };
  return [a, b];
}

// ---- one channel, both directions --------------------------------------------------------------------------------------
const REQUESTS = new Set(['list', 'get', 'put', 'held']);
/** LIVE: a small note to the device at the other end that is heard if it is listening now and is never kept, answered or queued for later (who has this document open, say). It rides the channel
 *  beside the requests and is told from them by `t: 'live'`, so a device that does not know it ignores it. A note longer than this is refused when sent and dropped when received. */
export const LIVE_MAX = 2048;   // typed gap: a hand-set size, small enough that a live note never waits behind more than a frame
/** this end serves the other and calls it over the same channel: -> { serving (give to directServer), calling (give to directCarrier), live ({ send(obj), onMessage(cb(obj)) }) } */
export const LIVE_WIRE_MAX = Math.ceil(LIVE_MAX * 4 / 3) + 320;   // typed gap (rule 13): base64 of a LIVE_MAX note plus 320 for the envelope and the session fields. Measured once (2026-12-21, exploratory): the largest accepted ASCII note is 2919 on the wire, so about 130 spare after this change; the counter grows a digit at a time
/** `sealer` ({ seal(bytes) -> Promise<bytes>, open(bytes) -> Promise<bytes|null> }, e.g. net.liveSealer(key)) puts every live note under the space key before it reaches the channel, so a recorded
 *  session is ciphertext and not plain JSON under the transport's own encryption alone. With a sealer, a plain live note is refused (no downgrade). Without one, notes travel as before. */
export function bothWays(channel, { sealer = null } = {}) {
  let server = null, caller = null, heard = null;
  // SEALED ENDS ONLY. Each end picks a random nonce for this link and tells the other (a sealed `hello`); every note carries the nonce of the end it is FOR and a number that only goes up, so a recorded
  // frame cannot be delivered again in this session (its number is used), nor in another session of the same two devices (the nonce it is for is not this one's), nor reflected back to its sender (it is for the other end).
  // The first hello heard wins and is not changed after: a replayed old hello can at most make notes stop (they are sealed for a nonce nobody holds), never make an old note count.
  const te = new TextEncoder();
  const mine = sealer ? b64e(crypto.getRandomValues(new Uint8Array(16))).replace(/=+$/, '') : null;   // regex-ok: base64 padding, not language
  let theirs = null, sent = 0, recvd = 0, met = () => {}; const knew = new Promise((r) => { met = r; });
  let parted = () => {}; const apart = new Promise((r) => { parted = r; });
  let inQ = Promise.resolve(), outQ = Promise.resolve(), waiting = 0; const PENDING_MAX = 8;   // typed gap (rule 13): notes held while the other end has not yet said hello; a hand-set bound
  const wire = async (body) => channel.send(JSON.stringify({ t: 'live', s: b64e(await sealer.seal(te.encode(JSON.stringify(body)))) }));
  const hello = () => { wire({ h: mine }).catch(() => { /* the channel is not open yet or sealing failed: the other end's hello, or a stale note, asks again */ }); };
  const takeSealed = async (m) => {
    let body; try { const plain = await sealer.open(b64d(m.s)); if (!plain) return; body = JSON.parse(new TextDecoder().decode(plain)); } catch { return; }
    if (!body || typeof body !== 'object') return;
    if (typeof body.h === 'string') { if (theirs === null) { theirs = body.h; hello(); met(); } return; }   // the first hello is answered with ours (theirs may have been lost); a second is not
    if (body.f !== mine) { hello(); return; }                                                          // for another session or another end: say who we are, deliver nothing
    if (!Number.isInteger(body.c) || body.c <= recvd || !body.d || typeof body.d !== 'object') return;   // used already, or not a note
    recvd = body.c; if (heard) heard({ ...body.d, t: 'live' });
  };
  channel.onMessage((text) => {
    let m; try { m = JSON.parse(text); } catch { return; } if (!m) return;
    if (m.t === 'live') {
      if (typeof text !== 'string') return;
      if (!sealer) { if (heard && text.length <= LIVE_MAX) heard(m); return; }   // a sealed end reads on without a listener: hellos are for the link, not for the page
      if (typeof m.s !== 'string' || text.length > LIVE_WIRE_MAX) return;   // sealed only: a plain note, or an oversize one, is dropped
      inQ = inQ.then(() => takeSealed(m)).catch(() => {});                  // one at a time, in the order they came: opening is async and a note must not pass the one before it
      return;
    }
    // LETTING GO of a link (peers.mjs): `bye` is the last thing sent on it, and `byed` says that what came before it was taken and what was on its way back has gone out
    if (m.t === 'bye') { inQ.then(() => outQ).then(() => channel.send(JSON.stringify({ t: 'byed' }))).catch(() => {}); return; }
    if (m.t === 'byed') { inQ.then(parted); return; }
    const f = REQUESTS.has(m.t) ? server : caller; if (f) f(text);
  });
  if (sealer) hello();
  const end = (listen) => ({ send: (t) => channel.send(t), onMessage: listen, onClose: channel.onClose && ((f) => channel.onClose(f)), close: () => channel.close() });
  const live = {
    send(obj) {
      const text = JSON.stringify({ ...obj, t: 'live' }); if (text.length > LIVE_MAX) throw new Error('a live note is too long to send');
      if (!sealer) { channel.send(text); return; }
      if (new TextEncoder().encode(text).length > LIVE_MAX) throw new Error('a live note is too long to send');   // sealing works on bytes, so the limit is counted in bytes here: a note of 4-byte characters could pass the character count and be dropped by the receiver
      if (theirs === null && waiting >= PENDING_MAX) return;                 // the other end has not said hello and eight are waiting: this one is lost, as a live note may be (once it has, nothing is held back by this)
      const c = ++sent; waiting++;
      outQ = outQ.then(async () => { await knew; await wire({ f: theirs, c, d: obj }); }).catch(() => { /* a note that cannot be sealed is not sent in the clear */ }).then(() => { waiting--; });
    },
    onMessage(cb) { heard = (m) => { const { t, ...body } = m; cb(body); }; },
  };
  /** let go of this link: what is under way goes out first. Settles when the other end has taken it; an older build never says so, so the caller sets a limit. */
  const finish = () => { outQ.then(() => channel.send(JSON.stringify({ t: 'bye' }))).catch(() => {}); return apart; };
  return { serving: end((f) => { server = f; }), calling: end((f) => { caller = f; }), live, finish };
}

// ---- a WebRTC DataChannel, made to look like a channel (browser only; RTCPeerConnection is native there) -----------------
// `signaler` is any two-way pipe to the other peer: signaler.send(obj) / signaler.onMessage(cb). It carries one {offer} and one {answer}, each
// with its network addresses already inside, so one drop each way is enough (the video library introduces devices the same way, media.mjs).
// One side passes initiator:true. A data channel refuses a large message (Chrome: 256 KB), so a message is cut into frames, '+' when more
// follows and '.' on the last, and put back together on the other side.
const FRAME = 60 * 1024, WAITING_MAX = 1024 * 1024, MESSAGE_MAX = 32 * 1024 * 1024;   // typed gap: hand-set sizes, kept under data-channel limits
/** what an open connection goes over, from getStats(): 'turn' (through a pass-through server), 'local' (both ends on their own network addresses), 'direct' (straight, across networks), or null when it does not say */
/** the address at the other end of the line in use */
export const farOf = (stats) => { const p = usedPair(stats), b = p && p.all.get(p.pair.remoteCandidateId); return (b && (b.address || b.ip)) || ''; };
function usedPair(stats) {
  const all = new Map(); if (stats && stats.forEach) stats.forEach((v, k) => all.set(v.id || k, v));
  let pair = null; for (const v of all.values()) if (v.type === 'transport' && v.selectedCandidatePairId) pair = all.get(v.selectedCandidatePairId);
  if (!pair) for (const v of all.values()) if (v.type === 'candidate-pair' && v.state === 'succeeded' && (v.nominated || v.selected)) pair = v;
  return pair ? { all, pair } : null;
}
export function pathOf(stats) {
  const u = usedPair(stats), all = u && u.all, pair = u && u.pair;
  const a = pair && all.get(pair.localCandidateId), b = pair && all.get(pair.remoteCandidateId);
  if (!a || !b) return null;
  if (a.candidateType === 'relay' || b.candidateType === 'relay') return 'turn';
  return a.candidateType === 'host' && b.candidateType === 'host' ? 'local' : 'direct';
}
export function webrtcChannel({ signaler, initiator = true, config = {}, openMs = 30000, signal, gatherMs = 0, messageMax = MESSAGE_MAX }) {
  if (typeof globalThis.RTCPeerConnection !== 'function') throw new Error('webrtc: RTCPeerConnection is not available here (browser only)');
  if (signal && signal.aborted) return Promise.reject(new Error('webrtc: stopped'));
  const gathered = { relay: passesAlong(config.iceServers), ...(gatherMs ? { ms: gatherMs } : {}) };   // with a TURN server, an introduction waits for that server's address
  return new Promise((resolve, reject) => {
    const pc = new RTCPeerConnection(config);
    let dc = null, opened = false, closed = false, listener = null, parts = [], size = 0, queue = Promise.resolve(), heard = 0;
    const early = [], closers = [];
    let path = null, askedAt = 0;
    const look = () => { if (closed || !pc.getStats || Date.now() - askedAt < 5000) return; askedAt = Date.now(); pc.getStats().then((s) => { path = pathOf(s) || path; }, () => {}); };
    const end = (why) => {
      if (closed) return; closed = true; clearTimeout(timer); if (signal) signal.removeEventListener('abort', stopped);
      try { pc.close(); } catch { /* already gone */ }
      if (!opened) reject(why instanceof Error ? why : new Error(`webrtc: ${why}`));
      for (const f of closers.splice(0)) f();
    };
    const timer = setTimeout(() => end('negotiation timed out'), openMs);
    const stopped = () => end('stopped');   // the person turned direct connections off while this one was being made
    if (signal) signal.addEventListener('abort', stopped);
    const take = (data) => {
      heard = Date.now();
      const s = String(data); parts.push(s.slice(1)); size += s.length + 64;   // each frame costs something to hold, so empty ones cannot pile up
      if (size > messageMax) return end('a message too large to hold');
      if (s[0] !== '.') return;
      const m = parts.join(''); parts = []; size = 0;
      if (listener) listener(m); else early.push(m);
    };
    const channel = {
      send(text) {
        if (closed) return Promise.resolve();   // whoever is waiting for an answer is told by onClose
        return (queue = queue.then(async () => {
          for (let at = 0; ; at += FRAME) {
            while (!closed && dc.bufferedAmount > WAITING_MAX) await new Promise((r) => setTimeout(r, 20));
            if (closed) return;
            const last = at + FRAME >= text.length;
            dc.send((last ? '.' : '+') + text.slice(at, at + FRAME));
            if (last) return;
          }
        }).catch(end));   // settled when it has gone out as far as the browser says
      },
      onMessage(cb) { listener = cb; for (const m of early.splice(0)) cb(m); },
      onClose(cb) { if (closed) cb(); else closers.push(cb); },
      /** the other side's address, when the browser tells it; '' when not */
      far: async () => { try { return farOf(await pc.getStats()); } catch { return ''; } },
      heardAt: () => heard,   // when the other side was last heard from, so that a slow wire is not taken for a silent one
      close: () => end('closed'),
      path: () => { look(); return path; },   // the path can change while a connection is open, so it is read again when asked, at most every 5 s
    };
    const use = (c) => {
      dc = c; dc.onmessage = (e) => take(e.data); dc.onclose = () => end('the other side closed');
      const ready = () => { if (opened || closed) return; opened = true; clearTimeout(timer); resolve(channel); };
      if (dc.readyState === 'open') ready(); else dc.onopen = ready;
    };
    pc.onconnectionstatechange = () => { if (pc.connectionState === 'failed' || pc.connectionState === 'closed') end(`connection ${pc.connectionState}`); };
    signaler.onMessage(async (m) => {
      try {
        if (m.offer && !initiator) { await pc.setRemoteDescription(m.offer); await pc.setLocalDescription(await pc.createAnswer()); await signaler.send({ answer: { type: 'answer', sdp: await described(pc, gathered) } }); }
        else if (m.answer && initiator) await pc.setRemoteDescription(m.answer);
      } catch (e) { end(e); }
    });
    pc.ondatachannel = (e) => use(e.channel);
    if (initiator) {
      use(pc.createDataChannel('eodb'));
      (async () => { await pc.setLocalDescription(await pc.createOffer()); await signaler.send({ offer: { type: 'offer', sdp: await described(pc, gathered) } }); })().catch(end);
    }
  });
}
