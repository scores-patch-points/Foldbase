// witness.mjs: what this device has already READ of each writer's log, kept across restarts, so that a piece it read and that has since gone from every place it can reach is said out loud
// ("I read piece N of this writer, and no place I can reach holds it"), instead of the history simply looking shorter. Also: which place was behind and was topped up, and by how many pieces.
//
// THE GAP AND WHAT CLOSES IT. A log travels as numbered pieces, `<writer>/<seq>-<count>-<hash>.seg` (vendor/pharos/carrier.mjs; `gaps()` there finds a number missing in the MIDDLE and nothing else).
// Nothing in the log names a writer's NEWEST piece until a later entry cites it, so a device that never read it cannot tell that it is gone: that stays a typed gap (test/gmail-falsify.test.mjs, the
// todo "the NEWEST piece being gone can be told from there being nothing newer"; test/witness.test.mjs pins that a fresh device says nothing). A device that READ piece N can tell. It keeps, per writer, the highest
// number it VERIFIED (the bytes match the name, every record in the piece is whole, every entry's id checks: what `known` in carrier.fetch already means), and when a pass has asked every place and none lists that
// writer at N or at any later number, that writer's newest piece is gone: `lost: [{ writer, seq, listed }]`, `listed` being the highest number still listed (0: none).
//
// WHERE IT IS KEPT: with this device's other small state, `store.putSecret('witness', ...)` (as `segments` and `checked` are: sealed under the device's own key, on this device only, never in the log or in a place), so
// that nobody who reaches a place can clear what this device has read, and so that a restart does not forget it. It is written when a number goes up, and read again when the space is opened.
//
// WHAT IT DOES NOT CLAIM (typed gaps; each is a limit of the evidence, none is tuned):
//   - DETECTION, NOT A GUARANTEE. A name can be forged: whoever holds the space key can put a piece under any number (which raises what a device remembers), and a place can show an old listing (which reads as a loss, or
//     hides one). This says what the device saw and what it sees now; it does not prove who deleted anything, or that anyone did.
//   - IT JUDGES ONLY A PASS THAT ASKED EVERY PLACE AND WAS ANSWERED BY EACH. A place that is down, refused, or not visited this pass makes every name on it look gone: that is `judged: false`, with the reason, and nothing is claimed.
//   - A PIECE, NOT ITS ENTRIES. A writer that reopens writes under a new lane (engine.mjs, DELIVERY): if its newest piece was deleted and it then sent the same entries under the new lane, the old lane's piece still reads as
//     gone. To say whether the entries survive elsewhere needs the ids each piece held, which this does not keep. The device that read the piece still holds what it said.
//   - A NEW KEY STARTS A NEW RECORD. What an earlier key sealed is in another box, and its writers are not in the new one; the record is dropped, so detection restarts, rather than every old writer reading as lost.
//   - IT GROWS by one number for each writer lane ever read (a lane is one open of one device), rewritten only when a number goes up.
//   - NO SCREEN READS IT YET: `space.witness()` is the whole of it.
// Ids of other people's devices appear in `lost` (a lane name begins with a device id): a screen must filter them as syncmap.mjs's `only` does.
import { parseName } from './vendor/pharos/carrier.mjs';

const te = new TextEncoder(), td = new TextDecoder();

/** the highest piece number listed for each writer: Map writer -> seq (what is not a piece's name is ignored) */
export function highest(names) {
  const out = new Map();
  for (const n of names) { const p = parseName(n); if (p && p.seq > (out.get(p.writer) || 0)) out.set(p.writer, p.seq); }
  return out;
}

/** the writers whose remembered piece is no longer listed, nor any piece after it: [{ writer, seq, listed }]. A later piece (the writer carried on, or put the piece back) means nothing is gone from the end. */
export function gone(read, listing) {
  const now = highest(listing), out = [];
  for (const [writer, seq] of read) { const listed = now.get(writer) || 0; if (listed < seq) out.push({ writer, seq, listed }); }
  return out;
}

/**
 * `get()` / `put(bytes)`: the device's small sealed store (null when nothing is kept yet). `label(uri)`: what a person calls a place.
 * Per pass the engine calls, in this order: `watch` (wraps what carrier.fetch reads), `after` (once the fetch is done), `bridged` (once for each place the pass topped up). `state()` is what was found.
 */
export async function openWitness({ get, put, label = (uri) => uri }) {
  let rec = { epoch: '', read: new Map() };   // epoch: the key the record was made under; read: writer -> highest verified piece number (a Map: a writer's name is data from a place, and may be `__proto__`)
  try {
    const v = await get();
    if (v) { const o = JSON.parse(td.decode(v)); if (o && o.v === 1 && typeof o.epoch === 'string' && Array.isArray(o.read)) rec = { epoch: o.epoch, read: new Map(o.read.filter((x) => Array.isArray(x) && typeof x[0] === 'string' && Number.isInteger(x[1]) && x[1] > 0)) }; }
  } catch (e) { /* unreadable: start again. That costs detection until the pieces are read once more; it never makes up a loss */ }
  let dirty = false, listing = null, verified = [];
  let verdict = { judged: false, why: 'no pass has asked the places yet', at: null, lost: [], healed: [] };
  const save = async () => {
    if (!dirty) return;
    try { await put(te.encode(JSON.stringify({ v: 1, epoch: rec.epoch, read: [...rec.read] }))); dirty = false; } catch (e) { /* kept in memory; written again at the next pass */ }
  };
  return {
    /** wrap what a fetch reads: the listing it asks for is kept (so the places are not asked again), and the names it verifies are noted. `known` is carrier.fetch's own set of names read whole (it uses only `has` and `add` of it). */
    watch(carrier, known) {
      verified = []; listing = null;
      return {
        carrier: { ...carrier, list: async () => (listing = await carrier.list()) },
        known: { has: (n) => known.has(n), add: (n) => { verified.push(n); return known.add(n); } },
      };
    },
    /**
     * the fetch is done: raise what was read, then say what is gone.
     * @param epoch    which key this pass read under
     * @param full     this pass visited every place there is
     * @param asked    how many places there are (not counting devices met directly, or places policy refused)
     * @param answered how many of them answered their listing
     */
    async after({ epoch, full, asked, answered }) {
      if (rec.epoch !== epoch) { rec = { epoch, read: new Map() }; dirty = true; }
      for (const n of verified) { const p = parseName(n); if (p && p.seq > (rec.read.get(p.writer) || 0)) { rec.read.set(p.writer, p.seq); dirty = true; } }
      const why = listing === null ? 'this pass listed nothing' : !full ? 'this pass did not visit every place' : !asked ? 'there is no place to ask' : answered < asked ? 'a place did not answer' : null;
      verdict = { judged: why === null, why, at: Date.now(), lost: why === null ? gone(rec.read, listing) : [], healed: [] };
      verified = []; listing = null;
      await save();
      return verdict;
    },
    /** the pass copied what a place lacked: `result` is transport.bridge's `{ copied, bad }`. A place that is only a device beside this one or a connected browser (`keeps` false) holds what it was sent in memory, and is behind by design. */
    bridged(uri, result, keeps = true) {
      if (!keeps || !result) return;
      const copied = result.copied || 0, refused = (result.bad || []).filter((b) => String(b.why).startsWith('destination refused')).length;
      if (copied || refused) verdict.healed.push({ uri, place: label(uri), copied, refused });
    },
    state: () => ({ judged: verdict.judged, why: verdict.why, at: verdict.at, lost: verdict.lost.map((x) => ({ ...x })), healed: verdict.healed.map((x) => ({ ...x })), read: Object.fromEntries(rec.read) }),
  };
}
