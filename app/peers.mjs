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
import { isFileName } from './keys/def-ground/box.mjs';
import { parseName } from './vendor/pharos/carrier.mjs';

const MiB = 1024 * 1024;
/** listed by a device that answers `held` (peers-first.mjs). An older one does not list it and is never asked: it would not answer, and a call that is not answered ends the connection. */
const ANSWERS_HELD = 'eodb-cap/held1';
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
  parting: 16,           // links being let go at once; one more is closed on the spot
  partMs: 3000,          // a link let go for another to the same device is closed after this, whatever the other end says
  pendingMs: 300_000,    // a device met beside this one (beside.mjs) is kept this long before its grant arrives, then let go
};
const isKeyName = (n) => /^key\/[0-9a-f]{64}$/.test(n);   // regex-ok: object name format
const wanted = (n) => typeof n === 'string' && n.length <= 200 && (isFileName(n) || isKeyName(n) || !!parseName(n));   // a file piece, a content key or a log segment, nothing else
/** another device's introduction names the addresses this one will try: only so many are tried */
export const fewer = (sdp, most) => { let n = 0; return sdp.split('\n').filter((l) => !l.startsWith('a=candidate:') || ++n <= most).join('\n'); };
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
// FIRST MEETING, BESIDE EACH OTHER: what is signed, and the one-time secret that stands in for a grant the other side cannot have yet (beside.mjs)
const besideSaid = (kind, m) => `eodb-beside/1|${kind}|${m.from}|${m.to}|${m.nonce}|${m.tab}|${m.mac || ''}|${m.sdp}`;
const HEX16 = /^[0-9a-f]{32}$/, HEX64 = /^[0-9a-f]{64}$/, HEX8 = /^[0-9a-f]{8}$/, HEX16B = /^[0-9a-f]{16}$/;   // regex-ok: id and key formats
const unhex = (h) => Uint8Array.from(h.match(/../g), (x) => parseInt(x, 16));   // regex-ok: hex format
const hmacHex = async (secret, text) => {
  const k = await globalThis.crypto.subtle.importKey('raw', unhex(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return [...new Uint8Array(await globalThis.crypto.subtle.sign('HMAC', k, new TextEncoder().encode(text)))].slice(0, 16).map((x) => x.toString(16).padStart(2, '0')).join('');
};
const sameText = (a, b) => { if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };
const shapeOk = (m) => !!m && typeof m.nonce === 'string' && HEX16B.test(m.nonce) && typeof m.sdp === 'string' && m.sdp.length <= 65536 && typeof m.tab === 'string' && /^[0-9a-z]{1,32}$/.test(m.tab) && typeof m.from === 'string' && HEX64.test(m.from) && typeof m.sig === 'string';   // regex-ok: id format

/**
 * @param self     { pub, tab, sign(text) -> hex }           this device
 * @param members  () -> [{ id, pub }]                       the other devices that hold a grant
 * @param verify   (pub, text, sig) -> boolean
 * @param intro    { put(label, bytes) -> via, take(label, via?) -> { bytes, via } | null }   sealed one-time drops
 * @param holds    async () -> names of the objects this device already has (so that they are not sent again)
 * @param ice      () -> ICE servers
 * @param gone     (link) -> void                            a connection ended
 * @param arrived  (peer, name) -> void                      something was sent here over a connection: the owner may look at once, not at its next turn
 * Timings are hand-set (typed gap): how often an answer is looked for, how often this device looks for an offer to itself (each look is a
 * request to the relay), how long an answer is waited for, how long a call may take, and how long to leave a device that did not answer.
 */
/**
 * How long to leave a device before calling it again, after `fails` failed calls in a row. Two kinds of failure, told apart because they mean different things:
 *  - 'open':  the device ANSWERED and the connection still did not open. It is there and awake; the network between got in the way, usually for a moment. Call again soon, then double.
 *  - 'quiet': no answer. It may be asleep, off, or not looking for notes. Calling again at once only repeats a long wait, and a device that comes back calls this one itself. Double from a longer start.
 * Both double each time up to a ceiling. `waits`, when given, is one fixed list used for both (tests use it). Typed gaps, hand-set and not measured: the two starting waits and the ceiling. The
 * old schedule was 5 s, 15 s, 60 s, then 300 s for every kind of failure.
 */
/**
 * How long until this device next looks for a note left for it, after `step` looks since something changed: `firstMs`, then double, up to `capMs` (the old fixed interval). Each look is a request to
 * every introducer, so looking often all the time would cost every relay; looking soon after something is likely to have changed (this device just started, or a new device of the space appeared) and
 * then less and less often finds a waiting note in under a second and costs about two more looks than before in the first six seconds. Typed gap, hand-set: the first wait.
 */
export const listenWait = (step, firstMs = 400, capMs = 5000) => Math.min(capMs, firstMs * 2 ** step);
export const retryWait = ({ kind, fails, waits = null, openMs = 1000, quietMs = 5000, capMs = 300000 }) =>
  waits ? waits[Math.min(fails, waits.length - 1)] : Math.min(capMs, (kind === 'open' ? openMs : quietMs) * 2 ** Math.max(0, fails - 1));

export function peerLinks({ self, members, verify, intro, holds, held: heldFor = null, ice = () => [], gone = () => {}, arrived = () => {}, live: onLive = () => {}, liveSealer = null, linked: opened = () => {}, pollMs = 700, listenMs = 5000, listenFirstMs = 400, answerMs = 20000, callMs = 10000, waits = null, retryOpenMs = 1000, retryQuietMs = 5000, retryCapMs = 300000, limits = {} }) {
  const most = { ...LIMITS, ...limits };
  const me = self.pub.slice(0, 8);
  // What each attempt did and why it failed, for the person to read ("Why isn't it connecting?"). The code below swallows errors on purpose (a device that does not answer is normal), so without this a failed
  // meeting says nothing. Kept in memory only, the last 60 lines, never in the log or a link. Names are the device ids already shown elsewhere.
  const events = []; const note = (text) => { events.push({ at: Date.now(), text: String(text).slice(0, 200) }); if (events.length > 60) events.shift(); };
  const links = new Map();    // `<device>.<tab>` -> link
  const leaving = new Set();  // links let go for another to the same device, still finishing what was on its way: nothing new is put on them
  const pending = new Map();  // device id -> { pub, at }: met beside this one, its grant not here yet (beside.mjs); its connection is not closed for want of one, for `pendingMs`
  const boxes = new Map();    // device -> what it has sent here
  const trying = new Set(), tried = new Map();   // device -> { fails, next }
  let answering = false, answered = 0, listened = 0, era = 0, over = false, stop = new AbortController();
  // LISTENING on its own clock. While a device of the space is not connected, this device looks for notes left for it by a timer of its own (not only when a sync pass happens to call tick), starting soon
  // after something changed and slowing to `listenMs`. The timer runs only while there is someone to meet, and stops when all are here or there is no introducer.
  let listenTimer = null, listenStep = 0, apartNow = '', meeting = false;
  const stopListening = () => { clearTimeout(listenTimer); listenTimer = null; };
  function armListen(fresh) {
    if (over || !meeting || listenFirstMs >= listenMs) return;   // a first wait no shorter than the interval is the old behaviour: tick alone listens
    if (fresh) { listenStep = 0; stopListening(); }
    if (listenTimer) return;
    listenTimer = setTimeout(() => {
      listenTimer = null; if (over || !meeting) return;
      if (!members().some((m) => !linked(m.id))) { meeting = false; apartNow = ''; return; }   // everyone is here: stop now, without waiting for the next pass to notice
      listened = Date.now(); listenStep++; answer(); armListen(false);
    }, listenWait(listenStep, listenFirstMs, listenMs));
    listenTimer.unref?.();
  }
  /** two devices that called each other at once have two links, and one is let go. Closed on the spot, it took what was crossing it with it (a live note is sent once): so it finishes first, and is closed when the other end has it all */
  function letGo(link) { if (leaving.size >= most.parting) return link.close(); leaving.add(link); const t = setTimeout(link.close, most.partMs); t.unref?.(); link.finish().then(link.close); }
  const linked = (id) => [...links.values()].some((l) => l.peer === id);
  const held = () => [...boxes.values()].reduce((n, box) => n + box.bytes(), 0);

  const signed = (kind, to, nonce, sdp) => { const m = { from: self.pub, to, nonce, tab: self.tab, sdp }; m.sig = self.sign(said(kind, m)); return m; };
  const trusted = (kind, m, nonce, who) => !!m && m.from === who.pub && m.to === me && m.nonce === nonce && typeof m.nonce === 'string' && /^[0-9a-f]{16}$/.test(m.nonce) && typeof m.sdp === 'string' && m.sdp.length <= 65536 && typeof m.tab === 'string' && /^[0-9a-z]{1,32}$/.test(m.tab) && verify(who.pub, said(kind, m), m.sig);   // regex-ok: id format

  function attach(peer, tab, channel, dialer, born) {
    if (born !== era || over) return channel.close();
    note(`link open with ${peer}`);
    const key = `${peer}.${tab}`, had = links.get(key);
    // both called at once: keep the one the lower id made, which both ends can tell
    const extra = !!had && had.dialer <= dialer;   // the one to let go is this new one
    if (had) { if (!extra) { links.delete(key); letGo(had); } }
    else {
      const windows = [...links.values()].filter((l) => l.peer === peer);
      if (windows.length >= most.perDevice) windows[0].close();   // one long gone makes way for the newest
      else if (links.size >= most.links) return channel.close();
    }
    const box = boxes.get(peer) || boxes.set(peer, makeBox()).get(peer);
    const { serving, calling, live, finish } = bothWays(channel, { sealer: typeof liveSealer === 'function' ? liveSealer() : liveSealer });   // a function, so a key change is followed: it is asked for at each link
    live.onMessage((note) => { try { onLive(peer, tab, note); } catch (e) { /* a listener must not break the link */ } });   // `peer` is the device the introduction was signed by, never something the note says
    directServer(serving, {
      keys: async () => new Set([...box.keys(), ...await holds(), ...(heldFor ? [ANSWERS_HELD] : [])]), get: (n) => box.get(n),
      held: heldFor,
      set: (n, b) => {
        if (!wanted(n)) throw new Error('only sealed parts of the space are taken this way');
        if (box.count() >= most.objects || box.bytes() + b.length > most.box || held() + b.length > most.boxes) throw new Error('no room for more over this connection');
        box.set(n, b); try { arrived(peer, n); } catch (e) { /* a listener must not break the link */ }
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
    let answersHeld = false;
    const link = { peer, dialer, path: () => (channel.path ? channel.path() : null), uri: `webrtc:${key}`, node: `d:${peer}`, close: () => channel.close(), live: (note) => live.send(note), finish };
    /** what the other device says about who holds `ids` (peers-first.mjs), or null when it is a build that cannot say */
    link.held = async (ids) => (answersHeld ? call(remote.held(ids)) : null);
    link.raw = {
      list: async () => { const theirs = await call(remote.list()), names = Array.isArray(theirs) ? theirs.filter((n) => typeof n === 'string') : []; answersHeld = names.includes(ANSWERS_HELD); return [...new Set([...names.filter((n) => n !== ANSWERS_HELD), ...box.keys()])]; },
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
    channel.onClose(() => leaving.delete(link));
    if (extra) return letGo(link);
    links.set(key, link); try { opened(peer); } catch (e) { /* a listener must not break the link */ }
    channel.onClose(() => { note(`link with ${peer} closed`); if (links.get(key) === link) links.delete(key); if (!linked(peer)) boxes.delete(peer); gone(link); });
  }

  /**
   * Call a device. `io` is where the introduction goes: a relay's drop (the default, and what the timed meeting uses) or a person carrying it by hand (pairByHand). `wait` is how long an
   * answer is waited for, `ctl.cancelled` ends the wait. By hand, a failure is thrown so the person is told why; the timed meeting keeps its own count of misses and tries again later.
   */
  async function dial(who, io = intro, wait = answerMs, ctl = {}) {
    trying.add(who.id); const born = era, nonce = rand(), timed = io === intro;
    let gotAnswer = false;   // outside the try, so the catch can tell a device that answered from one that did not (`answered`, in this scope, counts calls being answered: another thing)
    try {
      let hear, theirTab = null;
      const signaler = {
        onMessage: (f) => { hear = f; },
        async send({ offer }) {
          if (born !== era) throw new Error('stopped');
          note(`calling ${who.id}${timed ? '' : ' by code'}`);
          const via = await io.put(`offer|${who.id}`, await pack(signed('offer', who.id, nonce, offer.sdp)));
          note(timed ? `left a note for ${who.id} (${via === 'nostr' ? 'on a Nostr relay' : via === 'ap' ? 'on an ActivityPub drop' : via === 'atproto' ? 'on an ATProto drop' : 'on a relay of the space'})` : `made a code for ${who.id}`);
          for (const t0 = Date.now(); Date.now() - t0 < wait && born === era && !ctl.cancelled;) {
            await sleep(pollMs);
            const got = await io.take(`answer|${nonce}`, via); if (!got) continue;
            const a = await unpack(got.bytes); if (!trusted('answer', a, nonce, who)) { if (!timed) throw new Error('that reply is not from the device that was asked, or not for this code'); continue; }
            note(`${who.id} answered`); gotAnswer = true; theirTab = a.tab; return hear({ answer: { type: 'answer', sdp: fewer(a.sdp, most.candidates) } });
          }
          await io.take(`offer|${who.id}`, via);   // not collected: take it back, so the drop is free
          throw new Error(ctl.cancelled ? 'cancelled' : 'no answer');
        },
      };
      const channel = await webrtcChannel({ signaler, initiator: true, config: { iceServers: ice() }, openMs: wait * 2, signal: stop.signal });
      if (timed) tried.set(who.id, { fails: 0, next: 0 });
      attach(who.id, theirTab, channel, me, born);
      return true;
    } catch (e) {
      note(`the call to ${who.id} ended: ${e && e.message ? e.message : e}`);
      if (!timed) throw e;
      if (born === era) {
        const fails = (tried.get(who.id)?.fails || 0) + 1, kind = gotAnswer ? 'open' : 'quiet', delay = retryWait({ kind, fails, waits, openMs: retryOpenMs, quietMs: retryQuietMs, capMs: retryCapMs });
        tried.set(who.id, { fails, kind, next: Date.now() + delay });
        note(`will call ${who.id} again in ${delay < 1000 ? delay + ' ms' : Math.round(delay / 100) / 10 + ' s'} (${kind === 'open' ? 'it answered, so the network is the likely trouble' : 'it did not answer'})`);
      }
      return false;
    } finally { trying.delete(who.id); }
  }

  /** read an introduction and check who it is from. Timed, anything wrong is just not answered; by hand (`say`), the person is told what is wrong with the code. */
  async function receive(got, say = false) {
    const born = era; let o;
    try { o = await unpack(got.bytes); } catch (e) { if (say) throw new Error('that is not a code made by a device of this space'); return null; }
    if (born !== era) return null;
    const who = o && members().find((m) => m.pub === o.from);
    if (o && !who) note('a note came from a device that holds no grant here: ignored');
    if (say && o && o.to !== me) throw new Error('that code is for another device');
    if (say && !who) throw new Error('that device does not hold a grant in this space on this device yet: let the two sync once first');
    if (!who || !trusted('offer', o, o.nonce, who)) { if (who) note(`a note from ${who.id} did not check out (not signed for this device): ignored`); if (say) throw new Error('that code does not check out: it is not signed by that device for this one'); return null; }
    note(`took a call from ${who.id}`);
    return { o, who, got, born };
  }
  /** make the connection an introduction asks for, answering through `io`; resolves when the channel is open and attached */
  function respond({ o, who, got, born }, io, wait) {
    const signaler = {
      onMessage: (f) => { queueMicrotask(() => f({ offer: { type: 'offer', sdp: fewer(o.sdp, most.candidates) } })); },
      send: async ({ answer: a }) => { if (born === era) await io.put(`answer|${o.nonce}`, await pack(signed('answer', who.id, o.nonce, a.sdp)), got.via); },
    };
    answered++;
    return webrtcChannel({ signaler, initiator: false, config: { iceServers: ice() }, openMs: wait, signal: stop.signal }).then((ch) => { attach(who.id, o.tab, ch, who.id, born); return true; }, (e) => { note(`answering ${who.id} failed: ${e && e.message ? e.message : e}`); throw e; }).finally(() => { answered--; });
  }
  async function answer() {
    if (answering || answered >= most.calls) return; answering = true; const born = era;
    try {
      const got = await intro.take(`offer|${me}`); if (!got || born !== era) return;
      const read = await receive(got); if (!read) return;
      respond(read, intro, answerMs).catch(() => {});
    } catch (e) { /* no relay to hear from, or not an introduction: asked again next time */ }
    finally { answering = false; }
  }

  function drop() { era++; stop.abort(); stop = new AbortController(); listened = 0; stopListening(); listenStep = 0; apartNow = ''; meeting = false; for (const l of [...links.values(), ...leaving]) l.close(); leaving.clear(); links.clear(); boxes.clear(); tried.clear(); pending.clear(); }
  return {
    links: () => [...links.values()],
    /** how many links are being let go and not closed yet */
    leaving: () => leaving.size,
    /** one live note to every device connected now: heard if it is listening, kept nowhere. Returns how many links it was put on. */
    live(note) { let n = 0; for (const l of links.values()) { try { l.live(note); n++; } catch (e) { /* a link that cannot send is on its way out */ } } return n; },
    /** who is being called now, and who is waiting to be called again: `calls` says this device is the one that will (else the other calls) */
    state: () => ({ trying: [...trying], waiting: [...tried].filter(([id, t]) => t.fails && !linked(id) && !trying.has(id)).map(([id, t]) => ({ id, fails: t.fails, kind: t.kind, next: t.next, calls: me < id })) }),
    /** what recent attempts did and why they failed: [{ at, text }], oldest first */
    log: () => events.map((e) => ({ ...e })),
    /** bytes from connected devices still held in memory */
    held,
    /** look for devices not yet connected; never waits for them. `canMeet`: is there a relay to be introduced through? */
    tick(canMeet = true) {
      if (over) return;
      const all = members(), ids = new Set(all.map((m) => m.id));
      for (const [id, p] of pending) if (ids.has(id) || Date.now() - p.at > most.pendingMs) pending.delete(id);   // its grant came, or it did not
      for (const l of [...links.values(), ...leaving]) if (!ids.has(l.peer) && !pending.has(l.peer)) l.close();   // its grant is gone
      if (!canMeet) { meeting = false; apartNow = ''; stopListening(); return; }
      const apart = all.filter((m) => !linked(m.id));
      meeting = all.length > 0 && apart.length > 0; const apartKey = apart.map((m) => m.id).sort().join(',');
      if (!meeting) { apartNow = ''; stopListening(); } else if (apartKey !== apartNow) { apartNow = apartKey; armListen(true); } else armListen(false);   // someone new to meet: look soon
      // a device just opened calls everyone once; after that the one with the lower id calls again. Only a few at a time, the least failed first:
      // every grant looks like a device to call, and anyone holding the share link can make grants.
      const due = apart.filter((m) => { const t = tried.get(m.id); return !trying.has(m.id) && (!t || (me < m.id && Date.now() >= t.next)); }).sort((a, b) => (tried.get(a.id)?.fails || 0) - (tried.get(b.id)?.fails || 0));
      for (const m of due) { if (trying.size >= most.calls || links.size >= most.links) break; dial(m); }
      // listen for calls: often while someone is missing, and now and then once all are here, for a second window or a reload of one of them
      if (all.length && Date.now() - listened >= (apart.length ? listenMs : Math.max(listenMs, answerMs / 2))) { listened = Date.now(); answer(); }
    },
    /**
     * PAIR BY HAND, with no relay. Two devices that already hold each other's grants make a direct link by carrying two introductions between them (as text: a message, AirDrop, a note).
     * The same signed offer and answer as the timed meeting, so a device with no grant here is refused; only who carries it is different. `offer` resolves to the bytes to carry over (the
     * caller seals them: a code shows the sender's network addresses), `reply(bytes)` takes what comes back, and `done` settles when the link is open or says why not. Takes minutes, not seconds.
     */
    pairByHand(who, { waitMs = 600_000 } = {}) {
      if (over) throw new Error('closed');
      const member = typeof who === 'string' ? members().find((m) => m.id === who) : who;
      if (!member) throw new Error('that device does not hold a grant in this space on this device yet: let the two sync once first');
      if (linked(member.id)) throw new Error('already connected to that device');
      if (trying.has(member.id)) throw new Error('a pairing with that device is already waiting');
      let gotOffer, pending = null; const ctl = { cancelled: false }, offer = new Promise((r) => { gotOffer = r; });
      const io = { put: async (label, bytes) => { gotOffer(bytes); return 'hand'; }, take: async (label) => { if (label.startsWith('answer|') && pending) { const bytes = pending; pending = null; return { bytes, via: 'hand' }; } return null; } };
      const done = dial(member, io, waitMs, ctl); done.catch(() => {});
      return { offer, reply: (bytes) => { pending = bytes; }, done, cancel: () => { ctl.cancelled = true; } };
    },
    /** the other end of pairByHand: take the introduction that was brought, and `answer` resolves to the bytes to carry back; `done` settles when the link is open */
    async answerByHand(offerBytes, { waitMs = 600_000 } = {}) {
      if (over) throw new Error('closed');
      const read = await receive({ bytes: offerBytes, via: 'hand' }, true);
      if (!read) throw new Error('that code could not be read');
      if (linked(read.who.id)) throw new Error('already connected to that device');
      let gotAnswer; const answer = new Promise((r) => { gotAnswer = r; });
      const done = respond(read, { put: async (label, bytes) => { gotAnswer(bytes); return 'hand'; }, take: async () => null }, waitMs); done.catch(() => {});
      return { answer, done, from: read.who.id };
    },
    /**
     * FIRST MEETING, BESIDE EACH OTHER: a new device and one of the space, with no relay and nothing synced before. The pairing by hand above needs both to hold each other's grants, and a new device
     * holds none. Here the person in front of both is the proof: this device shows an introduction and a one-time `secret` on its screen (a QR code, beside.mjs), and the new device can answer only
     * if it has seen them, because its reply carries a MAC made with the secret over what it says (its device key, the network addresses it offers, the offer it answers). That stands where the grant
     * would. It is single use and it ends after `waitMs`. What is not checked: that the screen was not photographed (the link beside it already holds the space key). The new device is let stay
     * connected while its grant is not here (`pending`), so that its first writes can arrive over the link; what it writes is checked like anything else, by its signature and by the space's own rules.
     * `offer` resolves to the bytes to show, `reply(bytes)` takes what the other device shows back (and says at once why it will not), `done` settles with the other device's id when the link is open.
     */
    inviteBeside(secret, { waitMs = 600_000, gatherMs } = {}) {
      if (over) throw new Error('closed');
      if (typeof secret !== 'string' || !HEX16.test(secret)) throw new Error('a one-time secret is 32 hex characters');
      const born = era, nonce = rand(), ctl = { cancelled: false };
      let gotOffer, hear, answerIn = null, who = null, theirTab = null, used = false;
      const offer = new Promise((r) => { gotOffer = r; });
      const signaler = {
        onMessage: (f) => { hear = f; },
        async send({ offer: o }) {
          const m = { from: self.pub, to: '*', nonce, tab: self.tab, sdp: o.sdp }; m.sig = self.sign(besideSaid('offer', m));
          note('showing a code for a new device beside this one'); gotOffer(await pack(m));
          for (const t0 = Date.now(); Date.now() - t0 < waitMs && born === era && !ctl.cancelled;) {
            await sleep(pollMs);
            if (!answerIn) continue;
            const a = answerIn; answerIn = null; who = { id: a.from.slice(0, 8), pub: a.from }; theirTab = a.tab;
            note(`${who.id} answered the code`); return hear({ answer: { type: 'answer', sdp: fewer(a.sdp, most.candidates) } });
          }
          throw new Error(ctl.cancelled ? 'cancelled' : 'no reply');
        },
      };
      const done = webrtcChannel({ signaler, initiator: true, config: { iceServers: ice() }, openMs: waitMs * 2, signal: stop.signal, gatherMs })
        .then((ch) => { pending.set(who.id, { pub: who.pub, at: Date.now() }); attach(who.id, theirTab, ch, me, born); return who.id; }, (e) => { note(`the code for a new device ended: ${e && e.message ? e.message : e}`); throw e; });
      done.catch(() => {});
      return {
        offer, done, cancel: () => { ctl.cancelled = true; },
        async reply(bytes) {
          if (used) throw new Error('this code has already been answered');
          let a; try { a = await unpack(bytes); } catch (e) { throw new Error('that is not a reply to a code made here'); }
          if (!shapeOk(a) || typeof a.mac !== 'string' || a.to !== me || a.nonce !== nonce) throw new Error('that is not the reply to this code');
          if (a.from === self.pub) throw new Error('that reply was made on this device');
          if (!sameText(a.mac, await hmacHex(secret, besideSaid('answer', { ...a, mac: '' })))) throw new Error('that reply was not made from the code on this screen');
          if (!verify(a.from, besideSaid('answer', a), a.sig)) throw new Error('that reply is not signed by the device it names');
          used = true; answerIn = a;
        },
      };
    },
    /** the new device's end: take the introduction that was shown and the secret beside it; `answer` resolves to the bytes to show back, and `done` settles with the other device's id when the link is open */
    async joinBeside(offerBytes, secret, { waitMs = 600_000 } = {}) {
      if (over) throw new Error('closed');
      if (typeof secret !== 'string' || !HEX16.test(secret)) throw new Error('that code has no one-time secret in it');
      let o; try { o = await unpack(offerBytes); } catch (e) { throw new Error('that is not a code made for adding a device'); }
      if (!shapeOk(o) || o.to !== '*') throw new Error('that is not a code made for adding a device');
      if (o.from === self.pub) throw new Error('that code was made on this device');
      if (!verify(o.from, besideSaid('offer', o), o.sig)) throw new Error('that code is not signed by the device it names');
      const who = { id: o.from.slice(0, 8), pub: o.from }, born = era; let gotAnswer; const answer = new Promise((r) => { gotAnswer = r; });
      const signaler = {
        onMessage: (f) => { queueMicrotask(() => f({ offer: { type: 'offer', sdp: fewer(o.sdp, most.candidates) } })); },
        send: async ({ answer: a }) => {
          const m = { from: self.pub, to: who.id, nonce: o.nonce, tab: self.tab, sdp: a.sdp, mac: '' };
          m.mac = await hmacHex(secret, besideSaid('answer', m)); m.sig = self.sign(besideSaid('answer', m));
          if (born === era) gotAnswer(await pack(m));
        },
      };
      note(`took a code from ${who.id}, a device beside this one`);
      const done = webrtcChannel({ signaler, initiator: false, config: { iceServers: ice() }, openMs: waitMs, signal: stop.signal })
        .then((ch) => { pending.set(who.id, { pub: who.pub, at: Date.now() }); attach(who.id, o.tab, ch, who.id, born); return who.id; }, (e) => { note(`joining beside ${who.id} failed: ${e && e.message ? e.message : e}`); throw e; });
      done.catch(() => {});
      return { answer, done, from: who.id };
    },
    /** forget every connection (the space key changed): they are made again under the new one */
    reset: drop,
    close() { over = true; drop(); },
  };
}
