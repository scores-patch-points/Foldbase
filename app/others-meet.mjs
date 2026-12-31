// others-meet.mjs: how two devices that do not know each other meet, so that one may hold sealed pieces for the other (others-hold.mjs, others-place.mjs). The same in a browser tab, on a phone and in the desktop app.
//
//   a device that holds for others leaves a note on public Nostr relays: "I hold", its key for this, and how much room it has. The note lapses in two hours unless it is left again.
//   another device finds such notes, and sends one of them its half of a WebRTC introduction, sealed to that key. The answer comes back sealed. After that the two speak straight to each other.
// No server of ours is in it, and no relay carries a piece.
//
// WHO SEES WHAT. Anyone can read who holds: the key, the room, and that it is a Foldbase device. The key is made for this alone and says nothing of the person or their spaces. The two devices see each other's network
// address, and so does the address server (STUN) they ask. The relays see the addresses of both and that a call was made to that key.
// Typed gaps, all hand-set: the times and the numbers below. There is no pass-through server (TURN), so two devices behind strict routers do not meet; others are tried.
import * as Nostr from './nostr.mjs';
import { webrtcChannel } from './direct.mjs';
import { fewer } from './peers.mjs';
import { secp256k1 } from './vendor/noble-secp256k1/curves/secp256k1.js';
import { sha256 } from './vendor/noble-secp256k1/hashes/sha2.js';

export const TAG = 'foldbase-holds', CALL_KIND = 24077;   // the second: an ephemeral kind (NIP-01), passed on and not kept
const NOTE_S = 7200, AGAIN_MS = 45 * 60_000, CALL_S = 120, ANSWER_MS = 25_000, CANDIDATES = 16, ANSWERING = 4, SEALED_MOST = 48 * 1024;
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

/** `relays()`: addresses of public Nostr relays. `ice()`: address servers, as a peer connection takes them */
export function makeMeet({ relays, ice = () => [], connect = Nostr.relay, channel = webrtcChannel, now = Date.now, answerMs = ANSWER_MS, againMs = AGAIN_MS } = {}) {
  const pool = new Map(), at = (u) => pool.get(u) || pool.set(u, connect(u)).get(u), secs = () => Math.floor(now() / 1000);
  const everywhere = async (f) => { const r = await Promise.allSettled(relays().map((u) => f(at(u), u))); return r.filter((x) => x.status === 'fulfilled').map((x) => x.value); };
  const config = () => ({ iceServers: ice() });

  /** who says they hold for others now: [{ id, room }], each once, newest word first */
  async function find() {
    const by = new Map();
    for (const l of await everywhere((r) => r.query({ kinds: [Nostr.INTRO_KIND], '#t': [TAG], since: secs() - NOTE_S, limit: 200 }))) for (const e of l) {
      if (!Nostr.fresh(e, secs(), NOTE_S) || (by.get(e.pubkey)?.at ?? 0) > e.created_at) continue;
      let o; try { o = JSON.parse(e.content); } catch { continue; }
      if (o && o.v === 1 && Number.isFinite(o.room)) by.set(e.pubkey, { id: e.pubkey, room: o.room, at: e.created_at });
    }
    return [...by.values()].filter((x) => x.room > 0).sort((a, b) => b.at - a.at);
  }

  /** a straight line to the device that holds under `id`. The key it is called from is new each time, so the calls of one device are not joined by it */
  async function call(id) {
    if (!isKey(id)) throw new Error('that is not a device that holds');
    const sk = Nostr.newKey(), me = Nostr.publicKey(sk), box = await between(sk, id), ends = []; let hear = () => {}, answered = false;
    try {
      for (const u of relays()) ends.push(at(u).watch({ kinds: [CALL_KIND], authors: [id], '#p': [me] }, async (e) => {
        if (answered || e.content.length > SEALED_MOST) return; const o = await box.open(id, me, e.content);
        if (!o || typeof o.sdp !== 'string' || answered) return; answered = true; hear({ answer: { type: 'answer', sdp: fewer(o.sdp, CANDIDATES) } });
      }));
      return await channel({ initiator: true, config: config(), openMs: answerMs, messageMax: MESSAGE_MOST, signaler: {
        onMessage: (f) => { hear = f; },
        async send({ offer }) {
          const e = Nostr.makeEvent({ sk, kind: CALL_KIND, created_at: secs(), tags: [['p', id], ['expiration', String(secs() + CALL_S)]], content: await box.seal(me, id, { sdp: offer.sdp }) });
          if (!(await everywhere((r) => r.publish(e))).length) throw new Error('no relay took the call');
        },
      } });
    } finally { for (const end of ends) end(); }
  }

  /** hold for others under the key `sk`: leave the note, and answer who calls. `room()`: bytes free for others now. `took(channel)`: a stranger's line. -> { id, tell(), also(sk), stop() }.
   *  `also`: answer under another key as well, which no note names: the one a device tells a holder of its own, so that two holders told of it cannot see that it is the same device */
  function hold({ sk, room, took }) {
    const own = Nostr.publicKey(sk), keys = new Map([[own, sk]]), seen = new Set(); let answering = 0, over = false, ends = [], again = null;
    const note = async () => { if (over) return; const free = Math.max(0, await room()); await everywhere((r) => r.publish(Nostr.makeEvent({ sk, kind: Nostr.INTRO_KIND, created_at: secs(), tags: [['d', TAG], ['t', TAG], ['expiration', String(secs() + NOTE_S)]], content: JSON.stringify({ v: 1, room: 2 ** Math.floor(Math.log2(free || 1)) - (free ? 0 : 1) }) }))); };   // the room to the nearest power of two: enough to choose by
    const heard = async (e) => {
      if (over || seen.has(e.id) || !Nostr.fresh(e, secs(), CALL_S) || e.content.length > SEALED_MOST) return; seen.add(e.id); if (seen.size > 2000) seen.delete(seen.values().next().value);
      const id = Nostr.tagValue(e, 'p'), sk = keys.get(id); if (!sk || answering >= ANSWERING) return; answering++;
      try {
        const box = await between(sk, e.pubkey), o = await box.open(e.pubkey, id, e.content); if (!o || typeof o.sdp !== 'string') return;
        const c = await channel({ initiator: false, config: config(), openMs: answerMs, messageMax: MESSAGE_MOST, signaler: {
          onMessage: (f) => queueMicrotask(() => f({ offer: { type: 'offer', sdp: fewer(o.sdp, CANDIDATES) } })),
          async send({ answer }) { const a = Nostr.makeEvent({ sk, kind: CALL_KIND, created_at: secs(), tags: [['p', e.pubkey], ['expiration', String(secs() + CALL_S)]], content: await box.seal(id, e.pubkey, { sdp: answer.sdp }) }); await everywhere((r) => r.publish(a)); },
        } });
        if (over) c.close(); else took(c);
      } catch { /* they did not get through: they try again, or another */ } finally { answering--; }
    };
    const listen = () => { const was = ends; ends = over ? [] : relays().map((u) => at(u).watch({ kinds: [CALL_KIND], '#p': [...keys.keys()], since: secs() - 5 }, heard)); for (const end of was) end(); }; listen(); const timer = setInterval(() => note().catch(() => {}), againMs); timer.unref?.();
    note().catch(() => {});
    return { id: own, tell: note, also(k) { const id = Nostr.publicKey(k); if (!keys.has(id) && keys.size < 100) { keys.set(id, k); clearTimeout(again); again = setTimeout(listen, 200); again.unref?.(); } return id; }, stop() { over = true; clearInterval(timer); clearTimeout(again); for (const end of ends) end(); } };
  }
  return { find, call, hold, close() { for (const r of pool.values()) r.close(); pool.clear(); } };
}
