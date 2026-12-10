// nearby.mjs: sync with a phone beside this one, with no internet. The Android shell (android/) finds other phones over Bluetooth and hands the page one
// two-way TEXT channel to each; nothing here knows which radio that is. Above it everything is as for any other route: list / get / create-only put
// (direct.mjs), and every object sealed by the engine before it leaves (net.mjs). Portable: the browser and Node.
//
// What this adds, and why:
//   a MEMBERSHIP CHECK before anything is exchanged. Anyone within range can open a connection, so each side shows that it holds the space key (an HMAC
//     over both sides' fresh random numbers). It encrypts nothing: it is what a relay's pass is (box.mjs), without sending the pass.
//     After a device is removed the founder holds the earlier key too, so a phone that has not heard can still be met: such a link is marked `old`, and
//     the engine gives it the news of the change and nothing else (as it leaves that news on a relay for those still looking in the old box).
//   a BOX: what each other phone has sent this one, kept sealed as it arrived, so it is not sent twice. Each phone is the other's relay.
//   both directions over one channel: what the other asks goes to the box, what it answers goes to the carrier.
//
// What someone listening in can see: object names (they carry device ids), sizes and timing, as a relay does. Never contents.
//
// To and from the shell, one string per message, the first line saying what it is:
//   from the shell   open <link> | data <link>\n<text> | gone <link> | busy <link> (bytes are moving) | radio <on|off|denied|location|unsupported|failed|stopped>
//   to the shell     start | stop | send <link>\n<text> | drop <link> | refuse <link> (a phone without this space: leave it be a while) | ask
import { directCarrier, directServer } from './direct.mjs';
import { parseName } from './vendor/pharos/carrier.mjs';

const te = new TextEncoder();
const hex = (u) => [...u].map((b) => b.toString(16).padStart(2, '0')).join('');
const unhex = (h) => Uint8Array.from(String(h).match(/../g) || [], (x) => parseInt(x, 16));   // regex-ok: hex format
const random = (n) => hex(globalThis.crypto.getRandomValues(new Uint8Array(n)));
const HEX64 = /^[0-9a-f]{64}$/, HEX32 = /^[0-9a-f]{32}$/;   // regex-ok: key and id format

const TIMES = {
  helloMs: 20_000,   // typed gap: how long the other side has to show it holds the key
  stallMs: 30_000,   // typed gap: how long nothing may move on a link while an answer is waited for
  quietMs: 3_000,    // typed gap: when joining, how long nothing moves before what has arrived is taken as the first load
};

async function memberKey(keyHex) {
  const base = await globalThis.crypto.subtle.importKey('raw', unhex(keyHex), 'HKDF', false, ['deriveKey']);
  return globalThis.crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: te.encode('eodb-nearby/1'), info: te.encode('member') },
    base, { name: 'HMAC', hash: 'SHA-256', length: 256 }, false, ['sign', 'verify']);
}
const boxTag = async (keyHex) => hex(new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', te.encode(`eodb-nearby-box/1|${keyHex}`)))).slice(0, 16);
const said = (first, second) => te.encode(`eodb-nearby/1|${first}|${second}`);
const NOT_A_MEMBER = 'that phone does not hold this space';

// ---- the box --------------------------------------------------------------------------------------------------------------------
// A box belongs to one space on one device. id() is what this device is called to the other phones of that space (made up once, kept with the box, so it
// says nothing about the device elsewhere); from(part) is a store as directServer wants one: keys / get / set.
export function memoryBox(parts = new Map()) {
  const of = (p) => parts.get(p) || parts.set(p, new Map()).get(p);
  const me = random(16);
  return { parts, id: async () => me, from: (p) => ({ keys: () => [...of(p).keys()], get: (n) => of(p).get(n), set: (n, b) => { of(p).set(n, b); } }) };
}
export function idbBox(dbName) {
  let opening = null;
  const db = () => (opening ||= new Promise((res, rej) => { const r = indexedDB.open(dbName, 1); r.onupgradeneeded = () => r.result.createObjectStore('o'); r.onsuccess = () => res(r.result); r.onerror = () => { opening = null; rej(r.error); }; }));
  const run = async (mode, act) => { const d = await db(); return new Promise((res, rej) => { const t = d.transaction('o', mode), r = act(t.objectStore('o')); t.oncomplete = () => res(r.result); t.onerror = t.onabort = () => rej(t.error || new Error('the box could not be written')); }); };
  return {
    async id() {
      const made = random(16);
      // read and write in one transaction, so two askers get the same answer
      const r = await run('readwrite', (s) => { const got = s.get(['', 'id']); got.onsuccess = () => { if (!got.result) s.put(made, ['', 'id']); }; return got; });
      return r || made;
    },
    from: (p) => ({
    keys: async () => (await run('readonly', (s) => s.getAllKeys(IDBKeyRange.bound([p], [p, []])))).map((k) => k[1]),
    get: (n) => run('readonly', (s) => s.get([p, n])),
    set: (n, b) => run('readwrite', (s) => s.put(b, [p, n])),
  }) };
}

// ---- one link -------------------------------------------------------------------------------------------------------------------
function makeLink(id, post) {
  const greetings = [], closers = [], early = [];
  let take = null, requests = null, answers = null;
  const link = {
    id, closed: false, moved: Date.now(), peer: null, carrier: null, old: null,
    send(text) { if (!link.closed) post(`send ${id}\n${text}`); },
    receive(text) {
      link.moved = Date.now();
      let t; try { t = JSON.parse(text).t; } catch (e) { return; }
      if (t === 'hi' || t === 'proof' || t === 'me') { greetings.push(JSON.parse(text)); if (take) take(); return; }
      if (t === 'list' || t === 'get' || t === 'put') { if (requests) requests(text); else if (early.length < 64) early.push(text); return; }
      if (answers) answers(text);
    },
    /** the next greeting message, in the order sent */
    next() {
      return new Promise((res, rej) => {
        const go = () => { if (link.closed) { take = null; rej(new Error('the link closed')); } else if (greetings.length) { take = null; res(greetings.shift()); } };
        take = go; go();
      });
    },
    end() { if (link.closed) return; link.closed = true; if (take) take(); for (const f of closers.splice(0)) f(); },
    /** the two halves of the channel: what the other side asks, and what it answers */
    channels() {
      const half = (set) => ({ send: link.send, onMessage: set, onClose: (f) => { if (link.closed) f(); else closers.push(f); }, close() {} });
      return { asked: half((f) => { requests = f; for (const m of early.splice(0)) f(m); }), answered: half((f) => { answers = f; }) };
    },
  };
  return link;
}

const MOST_KEYS = 16;   // typed gap: the most keys (the current one and earlier ones) one side may offer

/** keys: [{ key, ... }], the current one first. Returns the other phone's name and the newest of these keys that it holds too. */
async function meet(link, keys, mine, myId) {
  const n = random(32); mine.add(n);
  link.send(JSON.stringify({ t: 'hi', n }));
  const hi = await link.next();
  // a number this device made, coming back, is someone using one of its connections to answer another
  if (hi.t !== 'hi' || !HEX64.test(hi.n) || mine.has(hi.n)) throw Object.assign(new Error(NOT_A_MEMBER), { refused: true });
  link.send(JSON.stringify({ t: 'proof', p: await Promise.all(keys.map(async (k) => hex(new Uint8Array(await globalThis.crypto.subtle.sign('HMAC', k.key, said(n, hi.n)))))) }));
  const proof = await link.next();
  let shared = null;
  if (proof.t === 'proof' && Array.isArray(proof.p) && proof.p.length <= MOST_KEYS && proof.p.every((x) => HEX64.test(x))) {
    for (const k of keys) {
      for (const x of proof.p) if (!shared && await globalThis.crypto.subtle.verify('HMAC', k.key, unhex(x), said(hi.n, n))) shared = k;
    }
  }
  if (!shared) throw Object.assign(new Error(NOT_A_MEMBER), { refused: true });
  // only a phone that has shown it holds the key is told anything that stays the same from one day to the next
  link.send(JSON.stringify({ t: 'me', id: myId }));
  const me = await link.next();
  if (me.t !== 'me' || !HEX32.test(me.id) || me.id === myId) throw new Error('that phone gave no usable name');
  return { peer: me.id, shared };
}

// The route to one phone. Reads: what it sent here. Writes: to it. What it holds of ours changes only when this device writes, so it is asked once and then
// kept: a pass with nothing new costs nothing on the radio. What it holds of ours is not read back (it would cross the radio again at every opening of the
// app): a segment there reads as "not readable here", which the engine already allows for. A file is asked for, since one is only asked for when missing.
function peerCarrier(link, answered, mine, stallMs, drop) {
  const remote = directCarrier(answered);
  let theirs = null;
  const here = () => { if (link.closed) throw new Error('that phone is no longer in range'); };
  const waited = (call) => new Promise((res, rej) => {
    here(); link.moved = Date.now();
    const t = setInterval(() => { if (Date.now() - link.moved > stallMs) { clearInterval(t); rej(new Error('that phone stopped answering')); drop(); } }, Math.min(1000, stallMs));
    call().then((v) => { clearInterval(t); res(v); }, (e) => { clearInterval(t); rej(e); });
  });
  const names = async () => theirs || (theirs = new Set(await waited(() => remote.list())));
  return {
    async list() { here(); return [...new Set([...await names(), ...await mine.keys()])]; },
    async get(name) { here(); const b = await mine.get(name); return b !== undefined ? b : name.startsWith('blob/') || name.startsWith('key/') ? waited(() => remote.get(name)) : null; },
    async putNew(name, bytes) {
      const held = await names();
      try { await waited(() => remote.putNew(name, bytes)); }
      catch (e) { if (e.code === 'EXISTS') { held.add(name); e.status = 409; } throw e; }   // the engine knows a taken name as 409
      held.add(name);
    },
  };
}

// ---- the hub: every link, for the one space this page has open ---------------------------------------------------------------
export function nearbyHub({ boxFor = () => memoryBox(), times = {} } = {}) {
  const T = { ...TIMES, ...times };
  const links = new Map(), mine = new Set(), peerWatch = new Set(), statusWatch = new Set();
  let post = null, at = null, radio = 'stopped';   // at: { space, held (the keys), box, ready: { id, keys: [{ hex, key, tag }] } }
  const tell = () => { for (const f of statusWatch) try { f(); } catch (e) { /* a watcher must not break the link */ } };
  const toShell = (m) => { if (post) post(m); };
  const forget = (n) => { const l = links.get(n); if (!l) return; links.delete(n); l.end(); tell(); };
  const drop = (l, why = 'drop') => { if (links.get(l.id) !== l) return; toShell(`${why} ${l.id}`); forget(l.id); };
  const dropAll = () => { for (const l of [...links.values()]) drop(l); };

  async function admit(link) {
    const space = at;
    const timer = setTimeout(() => drop(link), T.helloMs);
    let ready, met;
    try {
      ready = await space.ready;
      met = await meet(link, ready.keys, mine, ready.id);
    } catch (e) { drop(link, e.refused ? 'refuse' : 'drop'); return; }
    finally { clearTimeout(timer); }
    if (at !== space || link.closed) return;
    link.peer = met.peer;
    link.old = met.shared === ready.keys[0] ? null : met.shared.hex;
    const part = space.box.from(`${met.shared.tag}:${link.peer}`);
    const { asked, answered } = link.channels();
    link.box = part;
    link.carrier = peerCarrier(link, answered, part, T.stallMs, () => drop(link));
    directServer(asked, part);
    link.moved = Date.now();
    tell();
    for (const f of peerWatch) try { f(link.peer); } catch (e) { /* ditto */ }
  }

  const hub = {
    /** the shell's way in. A new one (the page was loaded again, or the shell started over) ends whatever the old one carried. */
    attach(send) { for (const l of [...links.values()]) forget(l.id); post = send; if (at) toShell('start'); },
    heard(message) {
      const m = String(message), nl = m.indexOf('\n'), [verb, n] = (nl < 0 ? m : m.slice(0, nl)).split(' ');
      if (verb === 'open') { if (!at) { toShell(`drop ${n}`); return; } const link = makeLink(n, toShell); links.set(n, link); admit(link); }
      else if (verb === 'data') links.get(n)?.receive(m.slice(nl + 1));
      else if (verb === 'busy') { const l = links.get(n); if (l) l.moved = Date.now(); }
      else if (verb === 'gone') forget(n);
      else if (verb === 'radio') { radio = n; tell(); }
    },
    /**
     * for openSpace({ live }): the routes to the phones here now. Asking is also what starts the radio, so it runs only for a shared space.
     * `earlier` are keys the space had before: a phone met on one of those comes back marked `old`.
     */
    async live(space, keyHex, earlier = []) {
      const hexes = [keyHex, ...earlier.slice(-(MOST_KEYS - 1)).reverse()], held = hexes.join();
      if (!at || at.space !== space || at.held !== held) {
        // other keys, so who was refused may be welcome now: the radio starts over, which also forgets whom it was leaving alone
        if (at) { dropAll(); toShell('stop'); }
        const box = boxFor(space), next = { space, held, box };
        next.ready = Promise.all([box.id(), Promise.all(hexes.map(async (h) => ({ hex: h, key: await memberKey(h), tag: await boxTag(h) })))]).then(([id, keys]) => ({ id, keys }));
        at = next;
        // a failure here must not stop the space syncing by its other routes: it is shown as the radio's state, and tried again on the next pass
        try { await next.ready; } catch (e) { if (at === next) { at = null; radio = 'failed'; tell(); } return []; }
        if (at === next) toShell('start');
      }
      const out = new Map();
      for (const l of links.values()) if (l.carrier && !l.closed) out.set(l.peer, { uri: `nearby:${l.peer}`, carrier: l.carrier, ...(l.old ? { old: l.old } : {}) });
      return [...out.values()];
    },
    /**
     * Joining with no internet: wait until the phone that made the space is here and what it sends has arrived. Opening the space before that would
     * find nothing and say the link is bad.
     */
    async whenReady(space, keyHex, { timeoutMs = 180_000, cancelled = () => false } = {}) {
      const until = Date.now() + timeoutMs;
      while (Date.now() < until && !cancelled()) {
        await hub.live(space, keyHex);
        for (const l of links.values()) {
          if (!l.carrier || l.old || Date.now() - l.moved < T.quietMs) continue;
          if ((await l.box.keys()).some((n) => { const p = parseName(n); return p && !p.writer.startsWith('guest.'); })) return true;
        }
        await new Promise((r) => setTimeout(r, Math.min(300, T.quietMs)));
      }
      return false;
    },
    status: () => ({ wanted: !!at, radio, phones: new Set([...links.values()].filter((l) => l.carrier && !l.old).map((l) => l.peer)).size }),
    /** ask the person for what the radio lacks (permission, Bluetooth, location) */
    ask: () => toShell('ask'),
    stop() { dropAll(); at = null; toShell('stop'); tell(); },
    onPeer(f) { peerWatch.add(f); return () => peerWatch.delete(f); },
    onStatus(f) { statusWatch.add(f); return () => statusWatch.delete(f); },
  };
  return hub;
}

/** the page's hub inside the Android app: the shell's radio arrives as a message port (android/web/config.js), and the box is kept on the device */
export function fromShell(win = globalThis) {
  const hub = nearbyHub({ boxFor: (space) => idbBox(`eodb-nearby-${space}`) });
  win.EODB_SHELL.onRadio((port) => { port.onmessage = (e) => hub.heard(e.data); hub.attach((m) => port.postMessage(m)); });
  return hub;
}
