// peers-first.mjs: a change goes to the pocket's own devices first, then through other members who pass it on, and only then to TRANSIT (a relay, a mailbox, any place that holds sealed bytes for later).
//
// What the engine does with this, in each pass:
//   1. the devices connected here are sent to before any place is.
//   2. each connected device is asked who holds what. It answers with RECEIPTS, each signed by the device that holds the entries (its own, and any it has been given by devices connected to it), and with
//      the devices it is connected to now.
//   3. an entry that EVERY other device of the pocket has signed for does not go to transit. One that some device has not signed for yet waits, but only while that device is connected here or a connected
//      member says it is connected to it, and only for `graceMs`. Anything else goes to transit in the same pass. With nobody connected nothing waits and the pass is what it always was.
//
// WHY RECEIPTS AND NOT A LISTING. What a connected device lists is what was put in its memory, which it may never save, and what a member says of a third device is that member's word. Either would let an entry
// be kept out of transit for a device that never got it. So only the device's own signature covers that device, and it is given only for entries in its saved log. A member that lies about whom it is connected
// to can make an entry wait `graceMs`, and no longer. A device that signs for what it does not hold harms itself.
//
// WHAT NEVER WAITS is decided by the caller (`holdable`): everything that says who is in, which key is in use, how the pocket is reached or what was taken back. File bytes never wait either: a member takes a
// file when it opens it, so that it holds the entry says nothing about the bytes.
//
// WHAT THIS GIVES UP, plainly: while every device of the pocket has a change, no place has it. A device added later is sent it by the first member online that sees it has joined (and making a link sends
// everything held so far), so a newcomer who arrives while every member is offline waits for one of them.
import { sha256 } from './vendor/pharos/core.mjs';

/** typed gap: hand-set, not measured. How long a change waits for a device that is connected (or that a member says it is connected to) to sign for it, before it goes to transit anyway. */
export const GRACE_MS = 4000;
/** typed gap: hand-set. How often a pass is asked for while something is waiting, so that a receipt is picked up before the grace runs out. */
export const ASK_MS = 500;
/** typed gaps: hand-set ceilings on what one answer may carry and on how many receipts are kept to pass on */
export const IDS_MAX = 2000, RECEIPTS_KEPT = 512;

const te = new TextEncoder();
const hex = (u) => [...u].map((b) => b.toString(16).padStart(2, '0')).join('');
const isId = (x) => typeof x === 'string' && x.length > 0 && x.length <= 128;
/** what a device signs to say it holds these entries: the log, the device, and the ids in order */
export const receiptText = (log, by, ids) => `eodb-held/1\n${log}\n${by}\n${hex(sha256(te.encode([...ids].sort().join('\n'))))}`;

/**
 * @param log      () -> the log's name (a receipt for one pocket says nothing about another)
 * @param self     { pub, sign(text) -> hex }              this device
 * @param verify   (pub, text, sig) -> boolean
 * @param members  () -> [pub]                             the other devices that hold a grant now
 * @param has      (id) -> boolean                         is this entry in this device's saved log
 * @param keep     { get() -> Uint8Array|null, put(Uint8Array) }   this device's small sealed store, so a restart does not send everything to transit
 */
export async function makePeersFirst({ log, self, verify, members, has, keep = null, graceMs = GRACE_MS, now = Date.now }) {
  const signedFor = new Map();   // entry id -> Set of device keys that have signed that they hold it
  const receipts = [];           // receipts from other devices, as given, to pass on
  const since = new Map();       // entry id -> when it was first seen waiting
  const forced = new Set();      // entries that go to transit whatever is known (a link was made for somebody new)
  let releaseNext = false, dirty = false, keyNow = null;
  if (keep) {
    try {
      const v = await keep.get(), o = v && JSON.parse(new TextDecoder().decode(v));
      if (o && typeof o === 'object' && Array.isArray(o.held)) {
        if (typeof o.key === 'string') keyNow = o.key;
        for (const [id, pubs] of o.held) if (isId(id) && Array.isArray(pubs)) signedFor.set(id, new Set(pubs.filter(isId)));
      }
    } catch (e) { /* unreadable: nothing is known, so things go to transit again, which is safe */ }
  }
  const note = (id, pub) => { const s = signedFor.get(id) || signedFor.set(id, new Set()).get(id); if (s.has(pub)) return false; s.add(pub); dirty = true; return true; };

  return {
    /** take receipts a connected device gave. Each counts only if it is signed by the device it names, for this log, and that device holds a grant now. Returns how many were new. */
    take(list) {
      if (!Array.isArray(list)) return 0;
      const who = new Set(members());
      let n = 0;
      for (const r of list.slice(0, RECEIPTS_KEPT)) {
        if (!r || !who.has(r.by) || !Array.isArray(r.ids) || !r.ids.length || r.ids.length > IDS_MAX || !r.ids.every(isId) || typeof r.sig !== 'string') continue;
        if (r.ids.every((id) => signedFor.get(id)?.has(r.by))) continue;   // nothing new in it: not worth checking
        let ok = false; try { ok = verify(r.by, receiptText(log(), r.by, r.ids), r.sig); } catch (e) { /* not a signature */ }
        if (!ok) continue;
        for (const id of r.ids) if (note(id, r.by)) n++;
        receipts.push({ by: r.by, ids: [...r.ids], sig: r.sig }); if (receipts.length > RECEIPTS_KEPT) receipts.shift();
      }
      return n;
    },
    /** what this device tells a connected device that asks about `ids`: its own receipt for those it holds, and the receipts it has been given that speak of any of them */
    answer(ids) {
      if (!Array.isArray(ids)) return [];
      const asked = new Set(ids.filter(isId).slice(0, IDS_MAX)), out = [], mine = [...asked].filter((id) => has(id));
      if (mine.length) out.push({ by: self.pub, ids: mine, sig: self.sign(receiptText(log(), self.pub, mine)) });
      for (const r of receipts) if (r.ids.some((id) => asked.has(id))) out.push(r);
      return out;
    },
    /** of `ids`, those some device of the pocket has not signed for: what is worth asking about */
    unknown(ids) {
      const who = members();
      return ids.filter((id) => !forced.has(id) && who.some((p) => !signedFor.get(id)?.has(p))).slice(0, IDS_MAX);
    },
    /**
     * of `ids`, which wait and which go. `near`: the device keys connected here now, together with those a connected member says it is connected to.
     * -> { hold: Set of ids that do not go to transit now, again: ms until a pass should look again, or null }
     */
    plan(ids, near) {
      const who = members(), hold = new Set(), t = now();
      if (releaseNext) { for (const id of ids) forced.add(id); releaseNext = false; }
      let again = null;
      for (const id of ids) {
        if (forced.has(id) || !who.length) { since.delete(id); continue; }
        const got = signedFor.get(id), lacking = who.filter((p) => !got?.has(p));
        if (!lacking.length) { hold.add(id); since.delete(id); continue; }
        if (!lacking.every((p) => near.has(p))) { since.delete(id); continue; }   // somebody who lacks it is out of reach: it goes now
        const from = since.get(id) ?? since.set(id, t).get(id), left = from + graceMs - t;
        if (left <= 0) continue;                                                  // waited long enough
        hold.add(id); again = Math.min(again ?? left, left, ASK_MS);
      }
      return { hold, again };
    },
    /** everything that is waiting or signed for goes to transit at the next pass: a link was made, and whoever opens it may arrive while every member is away */
    release() { releaseNext = true; },
    /** the key the places are sealed under (its id). A new key is a new box, which starts empty: what was held back from the old one goes into it. */
    key(id) { if (keyNow !== null && keyNow !== id) releaseNext = true; if (keyNow !== id) { keyNow = id; dirty = true; } },
    /** forget what was known of entries that no longer matter (a place holds them) */
    settled(ids) { for (const id of ids) { since.delete(id); forced.delete(id); if (signedFor.delete(id)) dirty = true; } },
    async save() {
      if (!keep || !dirty) return;
      dirty = false;
      try { await keep.put(te.encode(JSON.stringify({ key: keyNow, held: [...signedFor].map(([id, s]) => [id, [...s]]) }))); } catch (e) { dirty = true; /* kept in memory; written again at the next pass */ }
    },
  };
}
