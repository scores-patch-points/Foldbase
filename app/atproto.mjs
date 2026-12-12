// atproto.mjs: just enough AT Protocol to leave a sealed, short-lived INTRODUCTION where two devices can find each other.
// Not transit: a PDS keeps repo records under a long-lived DID by design, so it must never be where blind boxes live
// (§9 of the transport addendum). A person's OWN PDS is a fine personal shelf (a later piece; the record/blob mapping is
// sketched at the bottom) — one shelf among many, never the only one. Portable: the browser and Node (fetch only).
//
// The Foldbase ATProto drop profile (v1, proposed — no live-PDS spike yet, so the lexicon is ours, not the network's):
//   route:  atproto:https://pds-host   (the host holding the account the note is left in)
//   put:    POST /xrpc/org.foldbase.intro.put    { d, exp, ct }
//   take:   GET  /xrpc/org.foldbase.intro.query?d=<hash>&since=<sec>   the records under that name, newest first
// A record is `{ d, exp, ct }`: `d` the hash only the space's devices compute (engine.mjs, like nostrDrop), `exp` a
// unix time, `ct` the sealed introduction. Expiry and taken-once are enforced by the device: a PDS may keep a record
// past its expiry, so stale records are never used and taken ones are remembered (engine.mjs).
//
// Honest limits, stated not hidden. (1) LINKABLE: records live in an account's repo under its DID, so the PDS can tell
// two introductions came from one account — same caveat as ActivityPub, unlike a Nostr throwaway key. (2) Production
// needs the person's credentials, kept tab-only like the Gmail/JMAP tokens; quota and server rules unmeasured here.
// (3) PERSONAL SHELF (not built): the mapping would be `com.atproto.repo.putRecord/getRecord/listRecords` for segments
// and `com.atproto.blob.upload` for pieces, in an obscure collection only the space's devices compute — the account's
// own PDS as one `same-account` shelf among many. The firehose subscription on that collection is the first real
// relay-push wake (transport addendum §1, subscribe).
const json = async (r) => { try { return await r.json(); } catch { return null; } };

/** one account's drop box on a PDS over plain HTTPS. `put(record)` resolves when the PDS says it took it; `query(d, since)` resolves with what it holds under that name. */
export function atEndpoint(url, { fetch: f = globalThis.fetch, answerMs = 5000 } = {}) {
  if (typeof url !== 'string' || !url) throw new Error('an ATProto drop needs the PDS host URL');
  const base = url.replace(/\/+$/, '');
  const withTimeout = async (p) => {
    let t; const giveUp = new Promise((_, no) => { t = setTimeout(() => no(new Error('the PDS did not answer')), answerMs); t.unref?.(); });
    try { return await Promise.race([p, giveUp]); } finally { clearTimeout(t); }
  };
  return {
    url,
    async put(record) {
      const r = await withTimeout(f(base + '/xrpc/org.foldbase.intro.put', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(record) }));
      if (!r.ok) throw new Error(`the PDS would not take it (${r.status})`);
      return (await json(r)) || {};
    },
    async query(d, since = 0) {
      const r = await withTimeout(f(base + '/xrpc/org.foldbase.intro.query?d=' + encodeURIComponent(d) + '&since=' + encodeURIComponent(String(since)), { headers: { accept: 'application/json' } }));
      if (!r.ok) throw new Error(`the PDS would not answer (${r.status})`);
      const j = await json(r);
      return Array.isArray(j) ? j : (j && Array.isArray(j.records) ? j.records : []);
    },
  };
}
