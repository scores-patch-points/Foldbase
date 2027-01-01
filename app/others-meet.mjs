// others-meet.mjs: how two devices that do not know each other meet, so that one may hold sealed pieces for the other (others-hold.mjs, others-place.mjs). The same in a browser tab, on a phone and in the desktop app.
//
//   a device that holds for others leaves a note on public Nostr relays: "I hold", its key for this, and how much room it has. The note lapses in two hours unless it is left again.
//   another device finds such notes, and sends one of them its half of a WebRTC introduction, sealed to that key. The answer comes back sealed. After that the two speak straight to each other.
// No server of ours is in it, and no relay carries a piece.
//
// WHO SEES WHAT. Anyone can read who holds: the key, the room, and that it is a Foldbase device. The key is made for this alone and says nothing of the person or their spaces. Anyone may call a device that holds, and so
// learn its network address; it learns theirs; and the address server (STUN) and the relays see both. A relay's keeper can see that a call and a note came from one address.
// A call costs its caller some computing, so that nobody keeps every place of a holder taken for nothing. One who spends enough on it still can: that holder is not reached then, and another is.
// An introduction is sealed to the holder's lasting key: whoever records it and one day has that key (or a quantum computer) can read the two addresses in it. Not what is held: that has seals of its own.
// Typed gaps, all hand-set: the times and the numbers below. No pass-through server (TURN) is used, so two devices behind strict routers do not meet; others are tried.
import * as Nostr from './nostr.mjs';
import { webrtcChannel } from './direct.mjs';
import { fewer } from './peers.mjs';
import { internalHost } from './route-policy.mjs';
import { solve, paysFor, hourOf } from './relay-work.mjs';
import { secp256k1 } from './vendor/noble-secp256k1/curves/secp256k1.js';
import { sha256 } from './vendor/noble-secp256k1/hashes/sha2.js';

export const TAG = 'foldbase-holds', CALL_KIND = 24077;   // the second: an ephemeral kind (NIP-01), passed on and not kept
const NOTE_S = 7200, AGAIN_MS = 45 * 60_000, CALL_S = 120, ANSWER_MS = 25_000, CANDIDATES = 16, ANSWERING = 24, CALL_BITS = 17, AHEAD_S = 300, HEAR_MS = 12_000, SEALED_MOST = 48 * 1024;
export const MESSAGE_MOST = 2 * 1024 * 1024;   // the longest message taken from a stranger: a piece of 1 MB, in base64, and its envelope

const te = new TextEncoder(), td = new TextDecoder();
export const hex = (u) => [...u].map((b) => b.toString(16).padStart(2, '0')).join('');
export const b64 = (u) => { let s = ''; for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192)); return btoa(s); };
export const unb64 = (t) => Uint8Array.from(atob(t), (c) => c.charCodeAt(0));
const isKey = (s) => typeof s === 'string' && /^[0-9a-f]{64}$/.test(s);   // regex-ok: a key's hex format

/** what both ends of a call can work out and nobody else: from one's secret key and the other's public one */
async function between(sk, pub) {
  const x = secp256k1.getSharedSecret(sk, Uint8Array.from(`02${pub}`.match(/../g), (h) => parseInt(h, 16))).subarray(1, 33);   // regex-ok: hex pairs. The x alone: a Nostr key leaves out the sign, so the two ends may differ in it
  const head = te.encode('foldbase-others-call/1|'), m = new Uint8Array(head.length + x.length); m.set(head); m.set(x, head.length);
  const key = await crypto.subtle.importKey('raw', sha256(m), 'AES-GCM', false, ['encrypt', 'decrypt']), aad = (from, to) => te.encode(`${from}|${to}`);
  return {
    async seal(from, to, o) { const iv = crypto.getRandomValues(new Uint8Array(12)), c = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad(from, to) }, key, te.encode(JSON.stringify(o)))), out = new Uint8Array(12 + c.length); out.set(iv); out.set(c, 12); return b64(out); },
    async open(from, to, t) { try { const u = unb64(t); return JSON.parse(td.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: u.subarray(0, 12), additionalData: aad(from, to) }, key, u.subarray(12)))); } catch { return null; } },
  };
}

/** a stranger's introduction without the addresses that only mean something on one's own network: this device is not to be made to knock there */
const abroad = (sdp) => String(sdp).split(/\r\n|\r|\n/).filter((l) => { if (!l.startsWith('a=candidate:')) return true; const at = l.split(' ')[4] || ''; return !at.endsWith('.local') && !internalHost(at.includes(':') ? `[${at}]` : at); }).join('\r\n');
/** the network an address is in: a person has one, or a few */
export const netOf = (at) => (at.includes(':') ? at.split(':').slice(0, 3).join(':') : at.split('.').slice(0, 3).join('.'));

/** `relays()`: addresses of public Nostr relays. `ice()`: address servers, as a peer connection takes them */
export function makeMeet({ relays, ice = () => [], connect = Nostr.relay, channel = webrtcChannel, now = Date.now, answerMs = ANSWER_MS, againMs = AGAIN_MS, near = false, bits = CALL_BITS, allowed = () => true } = {}) {   // `near`: devices on this same network too (tests). `bits`: what a call costs its caller, checked before anything is done for it. `allowed()`: may anything be said to anyone now
  const theirs = (sdp) => fewer(near ? sdp : abroad(sdp), CANDIDATES);
  // a line to a relay of its own for each part of what is done, so that a relay is not told by its line that they are one device's
  const live = new Set(), stopped = () => new Error('stopped'), pool = new Map(), at = (u, as = '') => { if (!allowed()) throw stopped(); const k = `${as}|${u}`; return pool.get(k) || pool.set(k, connect(u)).get(k); }, leave = (as) => { for (const [k, r] of [...pool]) if (k.startsWith(`${as}|`)) { r.close(); pool.delete(k); } }, secs = () => Math.floor(now() / 1000);
  const everywhere = async (f, as = '') => { const r = await Promise.allSettled(relays().map(async (u) => f(at(u, as), u))); return r.filter((x) => x.status === 'fulfilled').map((x) => x.value); };
  const config = () => ({ iceServers: ice() });

  /** who says they hold for others now: [{ id, room }], each once */
  async function find() {
    const by = new Map();
    // asked for at a few moments of the last while, not only the newest: a crowd of new notes does not hide all the others. None from the future
    const T = secs(), to = [T + AHEAD_S, ...[1, 2, 3].map((i) => T - Math.floor((i - Math.random()) * AGAIN_MS / 3000))];
    for (const l of await everywhere(async (r) => (await Promise.all(to.map((until) => r.query({ kinds: [Nostr.INTRO_KIND], '#t': [TAG], since: T - NOTE_S, until, limit: 200 }).catch(() => [])))).flat(), 'find')) for (const e of l) {
      if (!Nostr.fresh(e, T, NOTE_S) || e.created_at > T + AHEAD_S || (Nostr.expiresAt(e) || 0) > e.created_at + NOTE_S + AHEAD_S || (by.get(e.pubkey)?.at ?? 0) > e.created_at) continue;
      let o; try { o = JSON.parse(e.content); } catch { continue; }
      if (o && o.v === 1 && Number.isFinite(o.room)) by.set(e.pubkey, { id: e.pubkey, room: o.room, at: e.created_at });
    }
    return [...by.values()].filter((x) => x.room > 0).sort((a, b) => (a.id < b.id ? -1 : 1));
  }

  /** a straight line to the device that holds under `id`. The key it is called from is new each time, so the calls of one device are not joined by it */
  async function call(id) {
    if (!isKey(id)) throw new Error('that is not a device that holds');
    const sk = Nostr.newKey(), me = Nostr.publicKey(sk), box = await between(sk, id), ends = [], as = `call ${me}`; let hear = () => {}, answered = false;
    const w = await solve({ box: id, name: me, size: 0, hour: hourOf(now()), bits });
    try {
      for (const u of relays()) ends.push(at(u, as).watch({ kinds: [CALL_KIND], authors: [id], '#p': [me] }, async (e) => {
        if (answered || e.content.length > SEALED_MOST) return; const o = await box.open(id, me, e.content);
        if (!o || typeof o.sdp !== 'string' || answered) return; answered = true; hear({ answer: { type: 'answer', sdp: theirs(o.sdp) } });
      }));
      const c = await channel({ initiator: true, config: config(), openMs: answerMs, messageMax: MESSAGE_MOST, signaler: {
        onMessage: (f) => { hear = f; },
        async send({ offer }) {
          const e = Nostr.makeEvent({ sk, kind: CALL_KIND, created_at: secs(), tags: [['p', id], ['w', String(w)], ['expiration', String(secs() + CALL_S)]], content: await box.seal(me, id, { sdp: offer.sdp }) });
          if (!(await everywhere((r) => r.publish(e), as)).length) throw new Error('no relay took the call');
        },
      } });
      if (!allowed()) { c.close(); throw stopped(); } live.add(c); c.onClose?.(() => live.delete(c));
      c.calledAt = id; c.net = async () => (near ? '' : netOf(c.far ? await c.far() : '')); return c;   // `near`, in tests: all are in one network, which says nothing
    } finally { for (const end of ends) end(); leave(as); }
  }

  /** hold for others under the key `sk`: leave the note, and answer who calls. `room()`: bytes free for others now. `took(channel, id)`: a stranger's line, and the key it called. -> { id, tell(), also(sk), stop(quiet) }; it ends with a word that there is no room, unless `quiet`.
   *  `also`: answer under another key as well, which no note names: the one a device tells a holder of its own, so that two holders told of it cannot see that it is the same device. `lasts`: it does not make way for newer ones (the one that people the person knows are told) */
  function hold({ sk, room, took }) {
    const own = Nostr.publicKey(sk), keys = new Map([[own, sk]]), lasting = new Set([own]), seen = new Set(); let answering = 0, over = false, ends = [];
    const note = async () => { const free = over ? 0 : Math.max(0, await room()); await everywhere((r) => r.publish(Nostr.makeEvent({ sk, kind: Nostr.INTRO_KIND, created_at: secs(), tags: [['d', TAG], ['t', TAG], ['expiration', String(secs() + (over ? 600 : NOTE_S))]], content: JSON.stringify({ v: 1, room: 2 ** Math.floor(Math.log2(free || 1)) - (free ? 0 : 1) }) }))); };   // the room to the nearest power of two: enough to choose by
    const heard = async (e) => {
      if (over || seen.has(e.pubkey) || !Nostr.fresh(e, secs(), CALL_S) || e.content.length > SEALED_MOST) return;
      const id = Nostr.tagValue(e, 'p'), sk = keys.get(id); if (!sk || answering >= ANSWERING || !paysFor(Nostr.tagValue(e, 'w'), { box: id, name: e.pubkey, size: 0, bits, now: now() })) return;
      seen.add(e.pubkey); if (seen.size > 20_000) seen.delete(seen.values().next().value); answering++;   // one call for one key, and for one piece of work
      try {
        const box = await between(sk, e.pubkey), o = await box.open(e.pubkey, id, e.content); if (!o || typeof o.sdp !== 'string') return;
        const c = await channel({ initiator: false, config: config(), openMs: Math.min(answerMs, HEAR_MS), messageMax: MESSAGE_MOST, signaler: {
          onMessage: (f) => queueMicrotask(() => f({ offer: { type: 'offer', sdp: theirs(o.sdp) } })),
          async send({ answer }) { const a = Nostr.makeEvent({ sk, kind: CALL_KIND, created_at: secs(), tags: [['p', e.pubkey], ['expiration', String(secs() + CALL_S)]], content: await box.seal(id, e.pubkey, { sdp: answer.sdp }) }); await everywhere((r) => r.publish(a), id === own ? '' : `back ${id}`); },
        } });
        if (over) c.close(); else took(c, id);
      } catch { /* they did not get through: they try again, or another */ } finally { answering--; }
    };
    const listen = (id) => { const l = relays(), some = id === own ? l : l.map((_, i) => l[(parseInt(id.slice(0, 4), 16) + i) % l.length]).slice(0, 2); for (const u of some) ends.push(at(u, id === own ? '' : `back ${id}`).watch({ kinds: [CALL_KIND], '#p': [id], since: secs() - 5 }, heard)); }; listen(own); const timer = setInterval(() => note().catch(() => {}), againMs); timer.unref?.();
    note().catch(() => {});
    return { id: own, tell: note, also(k, lasts = false) { const id = Nostr.publicKey(k); if (lasts) lasting.add(id); if (!keys.has(id) && !over) { if (keys.size > 12 + lasting.size - 1) { const old = [...keys.keys()].find((x) => !lasting.has(x)); keys.delete(old); leave(`back ${old}`); } keys.set(id, k); listen(id); } return id; },
      /** answer under that one no more */
      not(id) { if (id === own || !keys.delete(id)) return; lasting.delete(id); leave(`back ${id}`); }, stop(quiet = false) { over = true; clearInterval(timer); for (const end of ends) end(); for (const id of keys.keys()) if (id !== own) leave(`back ${id}`); return quiet ? Promise.resolve() : note().catch(() => {}).finally(() => leave('')); } };
  }
  /** close(): every line to every relay, and to every holder called; the next that is asked for opens its own */
  return { find, call, hold, close() { for (const c of [...live]) c.close(); live.clear(); for (const r of pool.values()) r.close(); pool.clear(); } };
}
