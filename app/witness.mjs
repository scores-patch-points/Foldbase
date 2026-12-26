// witness.mjs: what this device has already READ of each writer's log, kept across restarts, so that a piece it read and that has since gone from every place it can reach is said out loud
// ("I read piece N of this writer, and no place I can reach holds it"), instead of the history simply looking shorter. Also: which place was behind and was topped up, and by how many pieces.
// And, the second step: each writer's signed HEAD, so that a device that NEVER read the newest piece can say it too.
//
// THE GAP AND WHAT CLOSES IT. A log travels as numbered pieces, `<writer>/<seq>-<count>-<hash>.seg` (vendor/pharos/carrier.mjs; `gaps()` there finds a number missing in the MIDDLE and nothing else).
// Nothing in the log names a writer's NEWEST piece until a later entry cites it, so a device that never read it cannot tell that it is gone. Two things close it, each for the device it can:
//   1. A device that READ piece N keeps, per writer, the highest number it VERIFIED (the bytes match the name, every record in the piece is whole, every entry's id checks: what `known` in carrier.fetch already
//      means), and when a pass has asked every place and none lists that writer at N or at any later number, that writer's newest piece is gone: `lost: [{ writer, seq, listed, from: 'read' }]`, `listed` being
//      the highest number still listed (0: none).
//   2. THE HEAD (pharos-prepublic docs/SYNC.md section 4: "each writer publishes a signed head"). At the end of a pass that put a new piece at a place, the writer weaves one entry, `head=`, `{ writer, seq, epoch }`:
//      "my newest piece is number `seq`, under this key". It is signed as every entry is, and put, with its signature, as a piece of a lane of its own beside the data, `<writer>.head/`, at each place that
//      took the data piece. A head that rode in the next DATA piece would name piece N from inside piece N+1, so the newest piece would be the one nothing names; in a lane of its own it is another object, and
//      a device that never saw piece N still finds it. The head goes through the same door as every entry from outside (the gate: signed by a key granted for that very writer, or it waits), so a head forged by
//      someone who holds the space key and no grant is refused, and `by` must be the writer the head speaks for, so a member cannot speak for another member's lane. A head is read backward from the end of
//      the log; the greatest number of each writer is its newest (the kind declares `latest: 'at'`, newest by the writer's own number: hyphae/kinds.mjs), so what a reader keeps is one number for each writer. The
//      number joins what the device read, and the same rule judges both: `lost: [{ ..., from: 'head' }]` for a piece the device never read.
//   Not the `ack` of pharos-prepublic lib/status.mjs as it stands (`ack(h)`: the heads of EVERYTHING the replica holds, which grows with the frontier, and read by `status()` to say who is behind): that is a
//   different statement, and the Witness's later step. The kind, cell and address are the same, so one can grow into the other; the body here is only what a writer says of its own lane.
//
// WHERE WHAT THE DEVICE READ IS KEPT: with this device's other small state, `store.putSecret('witness', ...)` (as `segments` and `checked` are: sealed under the device's own key, on this device only, never in the log or in a place), so
// that nobody who reaches a place can clear what this device has read, and so that a restart does not forget it. It is written when a number goes up, and read again when the space is opened. Heads are not kept
// there: they are entries, in the log, and are read from it each pass.
//
// WHAT IT DOES NOT CLAIM (typed gaps; each is a limit of the evidence, none is tuned):
//   - DETECTION, NOT A GUARANTEE. A name can be forged: whoever holds the space key can put a piece under any number (which raises what a device remembers), and a place can show an old listing (which reads as a loss, or
//     hides one). Whoever holds the space key can also delete a head piece together with the data piece it names, and a device that read neither has nothing to go by (witness-head.test.mjs 11). This says what the
//     device saw and what it sees now; it does not prove who deleted anything, or that anyone did.
//   - IT JUDGES ONLY A PASS THAT ASKED EVERY PLACE AND WAS ANSWERED BY EACH. A place that is down, refused, or not visited this pass makes every name on it look gone: that is `judged: false`, with the reason, and nothing is claimed.
//   - A PIECE, NOT ITS ENTRIES. A writer that reopens writes under a new lane (engine.mjs, DELIVERY): if its newest piece was deleted and it then sent the same entries under the new lane, the old lane's piece still reads as
//     gone. To say whether the entries survive elsewhere needs the ids each piece held, which this does not keep. The device that read the piece still holds what it said.
//   - A NEW KEY STARTS A NEW RECORD. What an earlier key sealed is in another box, and its writers are not in the new one; the record is dropped, so detection restarts, rather than every old writer reading as lost. A head
//     names the key it was written under (`epoch`) and only the heads of the key in use are read.
//   - A WRITER JUDGES NOTHING ABOUT ITS OWN LANE: it mends it (the engine sends again what a place no longer lists). Its heads are for the others.
//   - IT GROWS by one number for each writer lane ever read (a lane is one open of one device), rewritten only when a number goes up. The heads grow the log by two entries (the head and its signature) for each pass that
//     put a new piece, and the places by one small piece: a device that is present for every pass keeps every head, because each was the newest when it came. What does not grow is what a write costs, and what a
//     reader keeps. Typed gap: a fresh device reads every head piece, not only the newest of each writer: reading newest first and stopping on a head that counts (askHeads/latestOf) lives in the Pharos repos,
//     not in the core this app vendors, and a second reader is not built here. Hiding the older head pieces from the fetch would be that reader, and it would let anyone with the space key hide the genuine head by
//     planting a junk piece under a higher number.
//   - A HEAD THAT CANNOT BE READ (a damaged piece, one the place has not finished taking) says nothing until it can; the writer's next head replaces it.
//   - A PLACE THAT SHOWS A NEW LISTING LATE (a mailbox that lists what it was given a moment ago) may show the head before the data it names: a loss that is gone at the next pass. The data is put first.
//   - THE PAGE READS IT (index.html `witnessCard`, in the network window and on the Devices screen): `space.witness()` is the whole of it, witness-ui.mjs builds the words. It names only a device this window lists (the list of devices, which only a founder has, and the members); the log spells a joined device's writer "guest.<code>.<tab>", the lists say "<code>".
// Ids of other people's devices appear in `lost` (a lane name begins with a device id): a screen must filter them as syncmap.mjs's `only` does.
import { parseName, hash8, segmentEntries } from './vendor/pharos/carrier.mjs';
import { recordBytes } from './vendor/pharos/core.mjs';
import { HEAD_OP } from './hyphae/kinds.mjs';

export { HEAD_OP };
const te = new TextEncoder(), td = new TextDecoder();
/** a head lives in a lane of its own: the writer's name and this */
export const HEAD_LANE = '.head';
export const isHeadLane = (writer) => String(writer).endsWith(HEAD_LANE);
const MAX_SEQ = 999_999;   // a piece's name holds six digits
const HEAD_KIND = 'ack';   // the kind HEAD_OP writes (hyphae/kinds.mjs)

/**
 * the newest head of each writer: Map writer -> seq, the greatest number a writer has said, under the key in use. The kind declares `latest: 'at'` (hyphae/kinds.mjs): newest by the writer's own number, which is its
 * own clock. NOT by causal descent, although each head of a writer is written after the one before it: found by test (witness-head.test.mjs 4), the log's order puts a head whose frontier names an entry that is GONE
 * (the very piece this exists to find) before the heads that went before it, so "the first met reading backward" read the older one and said nothing. The greatest number cannot be placed wrongly, and it is also
 * what the loss rule needs: a number is claimed, and either some place lists the writer at that number or later, or none does. The cost is one pass over the log's entries for a pass of the places (O(entries), as the
 * engine's own view is); a head of an older number can never turn a claim into a bigger one.
 * A head counts only if its entry is by the very writer it speaks for (a member cannot speak for another's lane), is written under the key in use (`epoch`), has a piece number that can be a piece's number,
 * and is not this device's own (a writer mends its own lane and does not judge it). The entries are those the log holds: each came through the gate, so it was signed by a key granted for its writer or it is
 * still waiting outside.
 */
export function headsOf(entries, { epoch, self = null }) {
  const out = new Map();
  for (const e of entries) {
    if (!e || e.kind !== HEAD_KIND) continue;
    const b = e.body;
    if (!b || typeof b !== 'object' || typeof b.writer !== 'string' || e.by !== b.writer || b.writer === self || b.epoch !== epoch || !Number.isInteger(b.seq) || b.seq < 1 || b.seq > MAX_SEQ) continue;
    if (b.seq > (out.get(b.writer) || 0)) out.set(b.writer, b.seq);
  }
  return out;
}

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
 * To read heads: `writer` (this device's own lane) and `entries()` (every entry the log holds). To write them, all four: `weave(op, body)` (the entry, woven, not yet signed), `sign()` (sign what is unsigned),
 * `remember(name, ids, route)` (tell the engine which entries a piece it was just given holds, and where, so that it does not read it back). A witness opened without them reads and judges as before and writes no head.
 * Per pass the engine calls, in this order: `tap` (wraps each place that keeps, for the delivery), `head` (once the delivery is done), `watch` (wraps what carrier.fetch reads), `after` (once the fetch is done),
 * `bridged` (once for each place the pass topped up). `state()` is what was found.
 */
export async function openWitness({ get, put, label = (uri) => uri, writer = null, entries = null, weave = null, sign = null, remember = null }) {
  let rec = { epoch: '', read: new Map() };   // epoch: the key the record was made under; read: writer -> highest verified piece number (a Map: a writer's name is data from a place, and may be `__proto__`)
  try {
    const v = await get();
    if (v) { const o = JSON.parse(td.decode(v)); if (o && o.v === 1 && typeof o.epoch === 'string' && Array.isArray(o.read)) rec = { epoch: o.epoch, read: new Map(o.read.filter((x) => Array.isArray(x) && typeof x[0] === 'string' && !isHeadLane(x[0]) && Number.isInteger(x[1]) && x[1] > 0)) }; }
  } catch (e) { /* unreadable: start again. That costs detection until the pieces are read once more; it never makes up a loss */ }
  let dirty = false, listing = null, verified = [], claimed = new Map();
  let verdict = { judged: false, why: 'no pass has asked the places yet', at: null, lost: [], healed: [] };
  const save = async () => {
    if (!dirty) return;
    try { await put(te.encode(JSON.stringify({ v: 1, epoch: rec.epoch, read: [...rec.read] }))); dirty = false; } catch (e) { /* kept in memory; written again at the next pass */ }
  };
  // what this pass put at each place that keeps, which is what a head says: the highest number of this writer's own data pieces that went in, and where
  let putTop = 0; const placed = new Map(), sent = new Set(), pending = new Set(); let sentEpoch = null, headFloor = 0;   // headFloor: the highest number this lane's head pieces have had, at any place or under any key: a number is not used again (engine.mjs: a name used again would be taken for the old one)   // sent: the ids of the entries this lane has put in a data piece in an earlier pass (a lane is one open: a new open starts again); pending: those of this pass
  const canHead = !!(writer && entries && weave && sign);
  return {
    /** wrap what carrier.fetch reads: the listing it asks for is kept (so the places are not asked again), and the names it verifies are noted. `known` is carrier.fetch's own set of names read whole (it uses only `has` and `add` of it). */
    watch(carrier, known) {
      verified = []; listing = null;
      return {
        carrier: { ...carrier, list: async () => (listing = await carrier.list()) },
        known: { has: (n) => known.has(n), add: (n) => { verified.push(n); return known.add(n); } },
      };
    },
    /**
     * a place that keeps, as the delivery will use it: what it takes of this writer's data pieces is noted (the number, and that this place has it) when the piece holds NEWS: an entry this lane has not put in a
     * data piece before, and that is not a head or a signature. A piece that only sends again what was sent (a place that lost it, a place added later, a place that lists nothing it is given) holds the same
     * entries as one that was announced, and a head for it would be a head for the sending again: at a place that never shows what it holds, one at every pass, and one for the head that was sent again, and so on.
     * `r` is the engine's route; the copy answers to everything the route does. A route that cannot be read back (`verify` false: a mail drop) is left as it is. `epoch` is the key the delivery writes under.
     */
    tap(r, epoch) {
      if (!canHead || r.carrier.verify === false) return r;   // a drop that only sends to others (a mail drop) cannot be listed or read back, so there is nothing to judge there and a head would be one more message sent to each person
      if (epoch !== sentEpoch) { sent.clear(); pending.clear(); placed.clear(); putTop = 0; sentEpoch = epoch; }   // a new key is a new box: everything is news there again
      return { ...r, carrier: { ...r.carrier, async putNew(name, bytes) {
        await r.carrier.putNew(name, bytes);
        const p = parseName(name); if (!p || p.writer !== writer) return;
        let news = true; try { const ents = segmentEntries(name, bytes).ents; news = !ents.length || ents.some((e) => e.kind !== HEAD_KIND && e.kind !== 'signature' && !sent.has(e.id)); for (const e of ents) pending.add(e.id); } catch (e) { /* a piece that does not open is a piece */ }
        if (news) { if (p.seq > putTop) putTop = p.seq; placed.set(r.uri, r); }
      } } };
    },
    /**
     * the delivery is done: if it put a new data piece at a place, say so: one head for the number of the newest, signed, and put, with its signature, in the head lane at each place that took a data piece.
     * Never throws: a head that cannot be made or put is reported in what it returns, and the pass goes on. Nothing is written for a number already said under this key.
     * @param epoch which key the delivery wrote under
     * @returns { wrote: places it was put at, failed: [{ uri, why }], why? }
     */
    async head({ epoch }) {
      const out = { wrote: 0, failed: [] }, seq = putTop, at = [...placed]; putTop = 0; placed.clear();
      for (const id of pending) sent.add(id); pending.clear();   // what this pass put counts as put only once the pass is done: the same news goes to every place
      if (!canHead) return { ...out, why: 'this device cannot make a head' };
      if (!seq || !at.length) return out;
      let e, sig;
      try {
        if ((headsOf(entries(), { epoch, self: null }).get(writer) || 0) >= seq) return out;   // already said (by this lane, under this key, in the log): not said again
        e = weave(HEAD_OP, { writer, seq, epoch }); sign();
        const log = entries(); for (let i = log.length - 1; i >= 0 && !sig; i--) { const x = log[i]; if (x.kind === 'signature' && x.by === writer && x.body && Array.isArray(x.body.ids) && x.body.ids.includes(e.id)) sig = x; }
      } catch (err) { return { ...out, why: String((err && err.message) || err).slice(0, 120) }; }
      if (!sig) return { ...out, why: 'not signed: it would not count anywhere' };
      const bytes = recordBytes([e, sig]), lane = `${writer}${HEAD_LANE}`; let same = null;   // the same piece has one name at every place, or each place's copy would be carried to all the others
      for (const [uri, r] of at) {
        try { const name = await putHead(r.carrier, lane, bytes, headFloor, same); same = name; headFloor = Math.max(headFloor, parseName(name).seq); out.wrote++; if (remember) { try { await remember(name, [e.id, sig.id], r); } catch (err) { /* only a note */ } } }
        catch (err) { out.failed.push({ uri, why: String((err && err.message) || err).slice(0, 120) }); }
      }
      return out;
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
      for (const n of verified) { const p = parseName(n); if (p && !isHeadLane(p.writer) && p.seq > (rec.read.get(p.writer) || 0)) { rec.read.set(p.writer, p.seq); dirty = true; } }
      claimed = entries ? headsOf(entries(), { epoch, self: writer }) : new Map();
      const marks = new Map(rec.read); for (const [w, n] of claimed) if (n > (marks.get(w) || 0)) marks.set(w, n);
      const why = listing === null ? 'this pass listed nothing' : !full ? 'this pass did not visit every place' : !asked ? 'there is no place to ask' : answered < asked ? 'a place did not answer' : null;
      const lost = why === null ? gone(marks, listing).map((x) => ({ ...x, from: (rec.read.get(x.writer) || 0) >= x.seq ? 'read' : 'head' })) : [];
      verdict = { judged: why === null, why, at: Date.now(), lost, healed: [] };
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
    state: () => ({ judged: verdict.judged, why: verdict.why, at: verdict.at, lost: verdict.lost.map((x) => ({ ...x })), healed: verdict.healed.map((x) => ({ ...x })), read: Object.fromEntries(rec.read), heads: Object.fromEntries(claimed) }),
  };
}

/** put a head piece in `lane` at a place, under the next number past what is listed there and past `floor`: the same way the engine puts a data piece (a name already taken is stepped past). Returns the name. */
async function putHead(carrier, lane, bytes, floor = 0, same = null) {
  let listed = 0; for (const n of await carrier.list()) { const p = parseName(n); if (p && p.writer === lane && p.seq > listed) listed = p.seq; }
  let top = Math.max(floor, listed);
  if (same && parseName(same).seq > listed) { try { await carrier.putNew(same, bytes); return same; } catch (e) { if (!(e && e.status === 409)) throw e; } }
  for (let tries = 0; ; tries++) {
    if (top >= MAX_SEQ) top = 0;
    const name = `${lane}/${String(++top).padStart(6, '0')}-2-${hash8(bytes)}.seg`;
    try { await carrier.putNew(name, bytes); return name; } catch (e) { if (!(e && e.status === 409) || tries >= 16) throw e; }
  }
}
