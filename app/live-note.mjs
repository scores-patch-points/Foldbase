// live-note.mjs: a live note (who is here, what they have in hand: presence.js) carried by a relay's open socket (relay-push.mjs) when two devices are not connected straight.
// Sealed under the space key, so the relay reads nothing; signed by the device that says it, so nobody in the space can speak as another; always one size, so its length says nothing.
// It is never stored anywhere. The relay does see that a note went by, and when. A note that is lost is lost: the next beat says it again.
const te = new TextEncoder(), td = new TextDecoder(), ROOM = 640, MOST = 1000, FAR_MS = 10 * 60 * 1000, KNOWN = 512;   // typed gaps: hand-set. MOST: an older relay hangs up on more than 1024
const b64 = (u) => btoa(String.fromCharCode(...u)), un64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const said = (p, t, a, d) => te.encode(`eodb-live-relay/1|${p}|${t}|${a}|${d}`);

/** sealer: net.mjs liveSealer; sign(bytes) and verify(pub, bytes, sig) work on hex; member(pub) -> the device's id, or null when it has no place in this space */
export function liveNotes({ pub, tab, sealer, sign, verify, member, now = Date.now }) {
  let last = 0; const heard = new Map();   // device and window -> the time its last note was written: an old note played again is not taken
  return {
    /** the note as text for the socket, or null when it is too long */
    async pack(note) {
      const a = last = Math.max(now(), last + 1), d = JSON.stringify(note), body = te.encode(JSON.stringify([pub, tab, a, d, await sign(said(pub, tab, a, d))])); if (body.length > ROOM) return null;
      const full = new Uint8Array(ROOM).fill(32); full.set(body); const s = b64(await sealer.seal(full)); return s.length > MOST ? null : s;
    },
    /** { peer, tab, note } or null */
    async open(text) {
      try {
        if (typeof text !== 'string' || text.length > MOST) return null; const plain = await sealer.open(un64(text)); if (!plain) return null;
        const [p, t, a, d, sig] = JSON.parse(td.decode(plain)); if (typeof t !== 'string' || t.length > 32 || !Number.isFinite(a) || Math.abs(now() - a) > FAR_MS || p === pub && t === tab) return null;
        const peer = member(p), key = `${p}.${t}`; if (!peer || a <= (heard.get(key) || 0) || !await verify(p, said(p, t, a, d), sig)) return null;
        if (a <= (heard.get(key) || 0)) return null; heard.delete(key); heard.set(key, a); if (heard.size > KNOWN) heard.delete(heard.keys().next().value); return { peer, tab: t, note: JSON.parse(d) };
      } catch { return null; }
    },
  };
}
