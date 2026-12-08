// peers.mjs: the direct route (`webrtc:peers`). Devices of one space find each other and send to each other, browser to browser.
// The engine makes none of this until the person turned direct connections on, on this device: connected devices see each other's network address.
//
// How two devices meet: one leaves an offer in a one-time drop on one of the space's relays, sealed under the space key (the same drop the video
// library uses), and the other answers in kind. Each introduction is also SIGNED by the device making it, and accepted only from a device that
// holds a grant here: knowing the space key is not enough, and a device that has been removed is not let back in.
//
// Once connected, each device sends to the other with the same three calls as any route (list, get, create-only put), on bytes the engine has
// already sealed, into a box the receiver holds in memory. The receiver takes from that box through the same checks as from a relay.
//
// Whoever holds a grant can send anything over its connection, and whoever holds the share link can make grants without limit. So there are
// ceilings (LIMITS) on what another device can make this one hold or do, whatever it sends.
import { directCarrier, directServer, bothWays, webrtcChannel } from './direct.mjs';
import { pack, unpack } from './media.mjs';
import { WHOLE_MAX } from './net.mjs';
import { isFileName } from './box.mjs';
import { parseName } from './vendor/pharos/carrier.mjs';

const MiB = 1024 * 1024;
/** typed gap: hand-set ceilings, none of them measured */
export const LIMITS = {
  file: 64 * MiB,        // a larger file is not sent this way: it goes by the other routes
  box: 128 * MiB,        // what one device may have waiting here
  boxes: 256 * MiB,      // and all of them together
  objects: 20000,        // pieces one device may have waiting here
  staleMs: 600_000,      // what has waited this long unread is let go
  links: 16,             // connections at once
  perDevice: 4,          // windows of one device at once
  calls: 4,              // introductions being made at once, each way
  candidates: 32,        // network addresses taken from another device's introduction
};
const isKeyName = (n) => /^key\/[0-9a-f]{64}$/.test(n);   // regex-ok: object name format
const wanted = (n) => typeof n === 'string' && n.length <= 200 && (isFileName(n) || isKeyName(n) || !!parseName(n));   // a file piece, a content key or a log segment, nothing else
/** another device's introduction names the addresses this one will try: only so many are tried */
const fewer = (sdp, most) => { let n = 0; return sdp.split('\n').filter((l) => !l.startsWith('a=candidate:') || ++n <= most).join('\n'); };
function makeBox() {
  const held = new Map(); let bytes = 0;
  return {
    bytes: () => bytes, count: () => held.size, keys: () => [...held.keys()], entries: () => [...held],
    get: (n) => held.get(n)?.b,
    set(n, b) { held.set(n, { b, at: Date.now() }); bytes += b.length; },
    delete(n) { const x = held.get(n); if (x) { bytes -= x.b.length; held.delete(n); } },
  };
}

const SILENT = 'the other device stopped answering';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rand = () => [...globalThis.crypto.getRandomValues(new Uint8Array(8))].map((x) => x.toString(16).padStart(2, '0')).join('');
const said = (kind, m) => `eodb-direct/1|${kind}|${m.from}|${m.to}|${m.nonce}|${m.tab}|${m.sdp}`;

/**
 * @param self     { pub, tab, sign(text) -> hex }           this device
 * @param members  () -> [{ id, pub }]                       the other devices that hold a grant
 * @param verify   (pub, text, sig) -> boolean
 * @param intro    { put(label, bytes) -> via, take(label, via?) -> { bytes, via } | null }   sealed one-time drops
 * @param holds    async () -> names of the objects this device already has (so that they are not sent again)
 * @param ice      () -> ICE servers
 * @param gone     (link) -> void                            a connection ended
 * Timings are hand-set (typed gap): how often an answer is looked for, how often this device looks for an offer to itself (each look is a
 * request to the relay), how long an answer is waited for, how long a call may take, and how long to leave a device that did not answer.
 */
export function peerLinks({ self, members, verify, intro, holds, ice = () => [], gone = () => {}, pollMs = 700, listenMs = 5000, answerMs = 20000, callMs = 10000, waits = [0, 5000, 15000, 60000, 300000], limits = {} }) {
  const most = { ...LIMITS, ...limits };
  const me = self.pub.slice(0, 8);
  const links = new Map();    // `<device>.<tab>` -> link
  const boxes = new Map();    // device -> what it has sent here
  const trying = new Set(), tried = new Map();   // device -> { fails, next }
  let answering = false, answered = 0, listened = 0, era = 0, over = false, stop = new AbortController();
  const linked = (id) => [...links.values()].some((l) => l.peer === id);
  const held = () => [...boxes.values()].reduce((n, box) => n + box.bytes(), 0);

  const signed = (kind, to, nonce, sdp) => { const m = { from: self.pub, to, nonce, tab: self.tab, sdp }; m.sig = self.sign(said(kind, m)); return m; };
  const trusted = (kind, m, nonce, who) => !!m && m.from === who.pub && m.to === me && m.nonce === nonce && typeof m.nonce === 'string' && /^[0-9a-f]{16}$/.test(m.nonce) && typeof m.sdp === 'string' && m.sdp.length <= 65536 && typeof m.tab === 'string' && /^[0-9a-z]{1,32}$/.test(m.tab) && verify(who.pub, said(kind, m), m.sig);   // regex-ok: id format

  function attach(peer, tab, channel, dialer, born) {
    if (born !== era || over) return channel.close();
    const key = `${peer}.${tab}`, had = links.get(key);
    // both called at once: keep the one the lower id made, which both ends can tell
    if (had) { if (had.dialer <= dialer) return channel.close(); links.delete(key); had.close(); }
    else {
      const windows = [...links.values()].filter((l) => l.peer === peer);
      if (windows.length >= most.perDevice) windows[0].close();   // one long gone makes way for the newest
      else if (links.size >= most.links) return channel.close();
    }
    const box = boxes.get(peer) || boxes.set(peer, makeBox()).get(peer);
    const { serving, calling } = bothWays(channel);
    directServer(serving, {
      keys: async () => new Set([...box.keys(), ...await holds()]), get: (n) => box.get(n),
      set: (n, b) => {
        if (!wanted(n)) throw new Error('only sealed parts of the space are taken this way');
        if (box.count() >= most.objects || box.bytes() + b.length > most.box || held() + b.length > most.boxes) throw new Error('no room for more over this connection');
        box.set(n, b);
      },
    });
    const remote = directCarrier(calling);
    // a device that has gone quiet (asleep, out of range) must not hold up the other routes: it is dropped, and met again later. Quiet means
    // nothing at all has come from it: an answer waiting its turn behind a large send is not quiet. No call waits more than ten times over.
    const call = async (work, bytes = 0) => {
      const t0 = Date.now(), patience = callMs + Math.ceil(bytes / 32);
      let t;
      const quiet = new Promise((_, no) => {
        const look = () => { const now = Date.now(), idle = now - Math.max(t0, channel.heardAt()); if (idle >= patience || now - t0 >= patience * 10) return no(new Error(SILENT)); t = setTimeout(look, patience - idle); };
        t = setTimeout(look, patience);
      });
      try { return await Promise.race([work, quiet]); }
      catch (e) { if (e.message === SILENT) channel.close(); throw e; }
      finally { clearTimeout(t); }
    };
    const read = new Set();   // taken from the box since it was last cleared
    const link = { peer, dialer, uri: `webrtc:${key}`, node: `d:${peer}`, close: () => channel.close() };
    link.raw = {
      list: async () => { const theirs = await call(remote.list()); return [...new Set([...(Array.isArray(theirs) ? theirs.filter((n) => typeof n === 'string') : []), ...box.keys()])]; },
      fetchable: async () => box.keys(),   // what can be taken is what has been sent here
      get: async (n) => { const here = box.get(n); if (here) read.add(n); return here || null; },   // the other end is never asked: it has only what this one sent
      maxFile: most.file,
      /** the box is only a way in: what has been taken from it, or is already here by any route (`known`), is let go once the engine has saved it */
      letGo(known) { for (const [n, x] of box.entries()) if (read.has(n) || known.has(n) || Date.now() - x.at > most.staleMs) box.delete(n); read.clear(); },
      async putNew(n, bytes) {
        if (bytes.length > WHOLE_MAX) throw Object.assign(new Error('too large for one message'), { status: 413 });   // so it goes in pieces
        try { await call(remote.putNew(n, bytes), bytes.length); } catch (e) { if (e.code === 'EXISTS') e.status = 409; throw e; }
      },
    };
    links.set(key, link);
    channel.onClose(() => { if (links.get(key) === link) links.delete(key); if (!linked(peer)) boxes.delete(peer); gone(link); });
  }

  async function dial(who) {
    trying.add(who.id); const born = era, nonce = rand();
    try {
      let hear, theirTab = null;
      const signaler = {
        onMessage: (f) => { hear = f; },
        async send({ offer }) {
          if (born !== era) throw new Error('stopped');
          const via = await intro.put(`offer|${who.id}`, await pack(signed('offer', who.id, nonce, offer.sdp)));
          for (const t0 = Date.now(); Date.now() - t0 < answerMs && born === era;) {
            await sleep(pollMs);
            const got = await intro.take(`answer|${nonce}`, via); if (!got) continue;
            const a = await unpack(got.bytes); if (!trusted('answer', a, nonce, who)) continue;
            theirTab = a.tab; return hear({ answer: { type: 'answer', sdp: fewer(a.sdp, most.candidates) } });
          }
          await intro.take(`offer|${who.id}`, via);   // not collected: take it back, so the drop is free
          throw new Error('no answer');
        },
      };
      const channel = await webrtcChannel({ signaler, initiator: true, config: { iceServers: ice() }, openMs: answerMs * 2, signal: stop.signal });
      tried.set(who.id, { fails: 0, next: 0 });
      attach(who.id, theirTab, channel, me, born);
    } catch (e) {
      if (born === era) { const fails = (tried.get(who.id)?.fails || 0) + 1; tried.set(who.id, { fails, next: Date.now() + waits[Math.min(fails, waits.length - 1)] }); }
    } finally { trying.delete(who.id); }
  }

  async function answer() {
    if (answering || answered >= most.calls) return; answering = true; const born = era;
    try {
      const got = await intro.take(`offer|${me}`); if (!got || born !== era) return;
      const o = await unpack(got.bytes), who = members().find((m) => m.pub === o.from);
      if (born !== era || !who || !trusted('offer', o, o.nonce, who)) return;
      const signaler = {
        onMessage: (f) => { queueMicrotask(() => f({ offer: { type: 'offer', sdp: fewer(o.sdp, most.candidates) } })); },
        send: async ({ answer: a }) => { if (born === era) await intro.put(`answer|${o.nonce}`, await pack(signed('answer', who.id, o.nonce, a.sdp)), got.via); },
      };
      answered++;
      webrtcChannel({ signaler, initiator: false, config: { iceServers: ice() }, openMs: answerMs, signal: stop.signal }).then((ch) => attach(who.id, o.tab, ch, who.id, born), () => {}).finally(() => { answered--; });
    } catch (e) { /* no relay to hear from, or not an introduction: asked again next time */ }
    finally { answering = false; }
  }

  function drop() { era++; stop.abort(); stop = new AbortController(); listened = 0; for (const l of [...links.values()]) l.close(); links.clear(); boxes.clear(); tried.clear(); }
  return {
    links: () => [...links.values()],
    /** bytes from connected devices still held in memory */
    held,
    /** look for devices not yet connected; never waits for them. `canMeet`: is there a relay to be introduced through? */
    tick(canMeet = true) {
      if (over) return;
      const all = members(), ids = new Set(all.map((m) => m.id));
      for (const l of [...links.values()]) if (!ids.has(l.peer)) l.close();   // its grant is gone
      if (!canMeet) return;
      const apart = all.filter((m) => !linked(m.id));
      // a device just opened calls everyone once; after that the one with the lower id calls again. Only a few at a time, the least failed first:
      // every grant looks like a device to call, and anyone holding the share link can make grants.
      const due = apart.filter((m) => { const t = tried.get(m.id); return !trying.has(m.id) && (!t || (me < m.id && Date.now() >= t.next)); }).sort((a, b) => (tried.get(a.id)?.fails || 0) - (tried.get(b.id)?.fails || 0));
      for (const m of due) { if (trying.size >= most.calls || links.size >= most.links) break; dial(m); }
      // listen for calls: often while someone is missing, and now and then once all are here, for a second window or a reload of one of them
      if (all.length && Date.now() - listened >= (apart.length ? listenMs : Math.max(listenMs, answerMs / 2))) { listened = Date.now(); answer(); }
    },
    /** forget every connection (the space key changed): they are made again under the new one */
    reset: drop,
    close() { over = true; drop(); },
  };
}
