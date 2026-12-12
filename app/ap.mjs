// ap.mjs: just enough ActivityPub to leave a sealed, short-lived INTRODUCTION where two devices can find each other.
// Not a shelf: an ActivityPub server holds account records by design (actor, followers, inbox), so it must never be where
// transit lives (§9 of the transport addendum). Portable: the browser and Node (fetch only).
//
// The Foldbase AP drop profile (v1, proposed — no live-server spike yet, so the exact C2S shape is ours, not a server's):
//   route:  ap:https://server/users/name   (the actor whose box the note is left in)
//   put:    POST {actor}/fdrops   { d, exp, ct }      a sealed note under a hash name, with an expiry
//   take:   GET  {actor}/fdrops?d=<hash>&since=<sec>  the notes under that name, newest first
// A note is `{ d, exp, ct }`: `d` the hash only the space's devices compute (engine.mjs, like nostrDrop), `exp` a unix
// time, `ct` the sealed introduction (space key; the server sees a random-looking blob, a hash, a time, an address).
// Expiry and taken-once are enforced by the device, never the server: a relay may keep a note past its expiry or ignore
// a deletion, so stale notes are never used and taken ones are remembered (engine.mjs).
//
// Honest limits, stated not hidden. (1) SHELF NOT BUILT: ActivityPub has no create-only immutable object store —
// federation trims, deletions don't propagate, size limits are small and server-set, and a listing is social, not a
// box. An `ap:` route is an introducer and a handle, never a dead drop. (2) LINKABLE: a production server authenticates
// the poster as the actor (HTTP signature with the actor's long-lived key), so unlike a Nostr throwaway key the server
// can tell two introductions came from one account. Reach through a public server costs that link. Where unlinkability
// matters, meet by QR/beside/Nostr instead (PAIRING.md). (3) Production needs the person's token, kept tab-only like
// the Gmail/JMAP tokens, and the server's own rules and quotas still apply — none measured here.
const te = new TextEncoder();
const json = async (r) => { try { return await r.json(); } catch { return null; } };

/** one actor's drop box over plain HTTPS. `put(note)` resolves when the server says it took it; `notes(d, since)` resolves with what it holds under that name. */
export function apEndpoint(url, { fetch: f = globalThis.fetch, answerMs = 5000 } = {}) {
  if (typeof url !== 'string' || !url) throw new Error('an ActivityPub drop needs the actor URL');
  const base = url.replace(/\/+$/, '');
  const withTimeout = async (p) => {
    let t; const giveUp = new Promise((_, no) => { t = setTimeout(() => no(new Error('the server did not answer')), answerMs); t.unref?.(); });
    try { return await Promise.race([p, giveUp]); } finally { clearTimeout(t); }
  };
  return {
    url,
    async put(note) {
      const r = await withTimeout(f(base + '/fdrops', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(note) }));
      if (!r.ok) throw new Error(`the server would not take it (${r.status})`);
      return (await json(r)) || {};
    },
    async notes(d, since = 0) {
      const r = await withTimeout(f(base + '/fdrops?d=' + encodeURIComponent(d) + '&since=' + encodeURIComponent(String(since)), { headers: { accept: 'application/json' } }));
      if (!r.ok) throw new Error(`the server would not answer (${r.status})`);
      const j = await json(r);
      return Array.isArray(j) ? j : (j && Array.isArray(j.notes) ? j.notes : []);
    },
  };
}
