// suspect.mjs: a PLACE that hands this device something invalid is SUSPECT; a place that merely lacks the newest pieces is LAGGING. ADVICE ONLY.
//
// THE RULE (foldbase-transport-addendum.md section 2, item 5: "today an entry that fails the admission check is quarantined and counted, but the place that served it is not marked").
//   suspect  a place served a verified-invalid object: bytes that do not match their own name, a piece whose records are damaged or whose ids do not match their content, an entry
//            whose signature is bad or whose signer is not authorized (commons-peer.mjs BAD_REASONS), or two signed statements by one writer at one address that cannot both be true
//            (commons-immune.mjs INNATE: `broken-record`, `unauthorized`, `forked-address`, `unmet-claim`). The place is asked less often for a wait that doubles each time it does it
//            again, and the person is told in plain words. It is about the PLACE and the OBJECT it served, never about a person or a device.
//   lagging  a place lists fewer pieces than this device KNOWS exist: pieces it read (the Witness's read numbers), or that a writer's signed head says are the newest (witness.mjs). It is
//            topped up (the engine's bridge does that) and it is NOT blamed: lagging is not malicious. Whether the top-up STAYS is the `sticks` conclusion of commons-standing.mjs (a lagging
//            place stays repaired; one that takes writes and never keeps them does not), carried as `repair: 'holds' | 'does not hold' | null`.
//   ok       neither.
// A missing piece is never evidence of anything but lag: nothing here is raised by an ABSENCE. Only an object that was served, and that fails a check anyone can repeat, raises a place.
//
// THE TWO CLOCKS (commons-immune.mjs, used as it stands: its receptors, its startle, its quorum; nothing is copied from it).
//   FAST: one observation, the object only, expires by itself. `served()` runs the startle on one object. If it fires, the place is suspect for a WAIT of 3, 6, 12... passes: the wait doubles each
//         time a NEW object is served (or the same one again after the wait has run out), up to `cap` doublings (commons-peer.mjs CAP). The first wait is the startle's own length in commons-immune.mjs
//         (STARTLE.ticks, 3 passes; STARTLE.escalate, 12, for a harm the slow clock has confirmed before). The wait ends by itself. A place that gives a valid answer
//         after its wait is one step down per answer ("recovers after valid answers"), as commons-peer.mjs reluctance does; an answer it gives while still waiting does not count (it cannot buy its
//         way out with good answers between bad ones). An object that is LATER shown fine (a grant that was in flight arrives; a partly written piece is read whole) is cleared, the startle for it is
//         habituated, and the strike it cost is given back: a startle with no habituation is a seizure.
//   SLOW: `judge()` hands every report about a place to `immune.immune()`: harm needs a QUORUM of INDEPENDENT witnesses (QUORUM: witnesses, and distinct addresses by `effectiveN`). Only then is the
//         place CONFIRMED, which holds it suspect past the startle's own wait until valid answers bring it back. One device's own incidents are ONE voice, whatever their number. Reports with no
//         harm in them come back 'repair' (commons-immune: "lagging is not malicious").
// Both are recommendations about an OBJECT (a place is the engine's `route` / `shelf` object, commons-security.mjs OBJECT_KINDS). The engine takes one of them: a pass it starts by itself leaves a waiting place out
// (`rest`), while another place that keeps things is there. Nothing here weaves, signs, deletes, drops a route, or changes what
// the log folds to: with it on and with it off every device ends in the same state (app/test/suspect.test.mjs; the gate pattern of commons-gate.test.mjs). A throw inside it is swallowed (`safe`).
// Private to this device, in memory only, bounded, forgotten at a restart (a device that has just opened asks every place once); it is never written to the log or sent anywhere.
//
// TYPED GAPS (ours, not measured on real traffic; none decides anything the person cannot see):
//   - THE UNIT. A tick is one pass of this device (`wrap()` counts them), not a time. The doubling is the rule's; the base (STARTLE.ticks) and the cap (commons-peer.mjs CAP, 8) are the hand-set numbers of
//     those two files, used as they are, so the longest wait is 3 x 128 passes. Whether a pass is the right unit, and these the right numbers, is not measured. A first incident therefore shows for about 3 passes
//     (7.5 s at the engine's 2.5 s timer) unless the slow clock confirms it: that is what "expires by itself" means. LIMITS bound memory and are not derived.
//   - THE QUORUM AND THE STARTLE are commons-immune.mjs's own hand-set placeholders (QUORUM, STARTLE), used unchanged.
//   - NOTHING TELLS A DEVICE WHAT ANOTHER SAW OF A PLACE. A signed head says where a writer's newest piece is; it does not say "this place served me something invalid". So in a pocket the harm
//     quorum is reachable only through `witnessed()`, which the engine does not call: today one device is one voice, the slow clock confirms nothing in a real space, and the startle acts alone and
//     expires. What other members' signed heads DO give is independent witnesses of LAG (`lagOf().by`: how many writers' own heads say this place is behind), which needs no quorum to act on
//     because being wrong costs one copy.
//   - ORIGIN IS NOT KNOWN. An invalid object a member wrote is copied between places (by this device's bridge, and by other members'); the place it is FOUND at is not necessarily the place it came
//     from. Two things are done: a piece this device put there itself is never held against the place, and a place is charged when it served the object to THIS device (the first place the union
//     reads). The rest, an honest place that stores a forged piece another member copied to it, is startled for that object and the startle expires. Telling the two apart needs the writer's signed
//     head or where the piece first appeared; not built.
//   - BYTES THAT WILL NOT OPEN under the space key are dropped inside the sealed carrier, below the tap: they read as an answer with nothing in it, and are not seen here.
//   - `unmet-claim` (a place lists a piece it then cannot give) is accepted by `served()` and no tap produces it: that is the normal state of a mailbox that lists before it can read
//     (witness.mjs), so one observation of it is not evidence.
//   - FORKS come from the fold's conflicts, and only a conflict whose two sides are by ONE writer counts (two members editing one cell is a conflict, not a contradiction). The engine does not
//     compute conflicts each pass (the cost is the length of the log); `close()` takes them when the caller has them.
//   - AN ENTRY THAT BECAME INVALID AFTER IT WAS SERVED (a grant revoked later) is not held against the place that served it: only what was invalid when it arrived (quarantined, with a reason in
//     BAD_REASONS) or was served this very pass is.
import { makeImmune, QUORUM, STARTLE, effectiveN } from './commons-immune.mjs';
import { INNATE } from './commons-security.mjs';
import { BAD_REASONS, CAP } from './commons-peer.mjs';
import { highest, isHeadLane } from './witness.mjs';
import { parseName, hash8, segmentEntries } from './vendor/pharos/carrier.mjs';
import { invalidEntry } from './vendor/pharos/core.mjs';
import * as A from './vendor/pharos/access.mjs';
import { quarantined as quarantinedOf } from './vendor/pharos/intake.mjs';

/** memory bounds only (hand-set, typed gap): objects remembered per place, pieces whose ids are kept per place, places */
export const LIMITS = Object.freeze({ incidents: 32, pieces: 4096, places: 64 });
/** the reasons an object can be invalid for, and what each looks like to commons-immune's receptors. Lag reasons (unsigned, expired, not yet valid, scope) are not here: they are not evidence. */
const SEEN = Object.freeze({
  'bad signature': { kind: 'entry', facts: { authorized: false, why: 'bad signature' } },
  'signer not authorized': { kind: 'entry', facts: { authorized: false, why: 'signer not authorized' } },
  'forked-address': { kind: 'addr', facts: { heads: 2, differ: true } },
  'broken-record': { kind: 'shelf', facts: { corrupt: 1 } },
  'unmet-claim': { kind: 'shelf', facts: { unmet: 1 } },
});
export const EVIDENCE = Object.freeze(Object.keys(SEEN));
const ME = 'this device';   // the address of this device's own voice; it is not in `self` (commons-immune skips what is in `self` as tolerance)
/** how many passes a place waits after `strikes` strikes: base, 2 x base, 4 x base... (doubling), never more than `cap` strikes' worth. The base is the startle's own length in commons-immune.mjs (STARTLE.ticks, 3; 12 once the slow clock has confirmed that kind of harm before). */
export const waitFor = (strikes, cap = CAP, base = STARTLE.ticks) => (strikes < 1 ? 0 : base * 2 ** (Math.min(strikes, cap) - 1));

/**
 * the writers this place lists fewer pieces of than this device knows exist: [{ writer, listed, known, from }]. `witness` is witness.state(): `read` (the highest piece number this device
 * verified, by writer) and `heads` (the newest piece each OTHER writer's signed head says it has put), `lost` (pieces no place lists: gone from every place, which is not any one place's
 * doing and so is left out here). The place's own listing is `names`. PURE.
 */
export function behindOf(names, witness) {
  const w = witness || {}, now = highest(names || []), gone = new Set((w.lost || []).map((x) => x.writer)), out = [];
  const writers = new Set([...Object.keys(w.read || {}), ...Object.keys(w.heads || {})]);
  for (const writer of writers) {
    if (isHeadLane(writer) || gone.has(writer)) continue;
    const read = (w.read || {})[writer] || 0, head = (w.heads || {})[writer] || 0, known = Math.max(read, head), listed = now.get(writer) || 0;
    if (listed < known) out.push({ writer, listed, known, from: head > read ? 'head' : 'read' });
  }
  return out;
}

export function makeSuspect({ self = new Set(), witness = () => null, sticks = () => null, label = (uri) => uri, quorum = QUORUM, cap = CAP, limits = LIMITS } = {}) {
  const immune = makeImmune({ receptors: INNATE.map((r) => ({ ...r })), self });
  const places = new Map();   // uri -> record
  let tick = 0, dirty = false;
  const of = (uri) => {
    let p = places.get(uri);
    if (!p) {
      if (places.size >= limits.places) places.delete(places.keys().next().value);
      p = { strikes: 0, until: 0, last: -1, answered: -1, confirmed: false, incidents: new Map(), pieces: new Map(), put: new Set(), charged: new Set(), listing: null, reports: [], valid: 0 };
      places.set(uri, p);
    }
    return p;
  };
  const bound = (m, n) => { while (m.size > n) m.delete(m.keys().next().value); };

  /** FAST CLOCK. One object a place served that failed a check anyone can repeat. Returns what the startle did; never throws. */
  function served(uri, { object, reason, by = null } = {}, at = tick) {
    const seen = SEEN[reason];
    if (!seen || object === undefined || object === null) return { fire: false, why: 'not evidence', place: uri };   // an absence, or a lag reason, is not an object served
    const p = of(uri), s = immune.startle({ ...seen, subject: `${uri} ${object}`, address: by || uri }, at);
    if (!s.fire) return { fire: false, why: s.reason, place: uri };
    const fresh = !p.incidents.has(object);
    p.incidents.set(object, { receptor: s.receptor, reason, at }); bound(p.incidents, limits.incidents);
    if (p.last !== at && (fresh || at >= p.until)) p.strikes = Math.min(cap, p.strikes + 1);   // once a pass; a new object, or the same one after its wait ran out, doubles the wait
    p.last = at; p.until = Math.max(p.until, at + waitFor(p.strikes, cap, Math.max(1, s.until - at)));   // the startle's own length is the base: STARTLE.ticks, or STARTLE.escalate for a harm the slow clock confirmed before
    return { fire: true, receptor: s.receptor, place: uri, object, strikes: p.strikes, until: p.until };
  }

  /** an object that was served and is now shown fine: its startle is habituated and the strike it cost is given back */
  function cleared(uri, object, at = tick) {
    const p = places.get(uri), inc = p && p.incidents.get(object); if (!inc) return false;
    p.incidents.delete(object); p.charged.delete(object);
    immune.learn(inc.receptor, `${uri} ${object}`, 'benign');
    if (!p.incidents.size && !p.confirmed) { p.strikes = Math.max(0, p.strikes - 1); p.until = Math.min(p.until, at); }
    return true;
  }

  /** the carrier of one place, as the pass reads it: what it lists is kept, what it serves is checked against its own name and its own ids. Same bytes in, same bytes out; a throw in the check is swallowed. */
  function tap(uri, carrier) {
    const p = of(uri);
    return {
      ...carrier,
      list: async () => { const r = await carrier.list(); try { p.listing = Array.isArray(r) ? r : null; p.answered = tick; } catch (e) { /* only a note */ } return r; },
      get: async (name) => { const b = await carrier.get(name); if (b) { try { check(uri, p, name, b); } catch (e) { /* only a note */ } } return b; },
      putNew: async (name, bytes) => { const r = await carrier.putNew(name, bytes); try { p.put.add(name); bound(p.put, limits.pieces); } catch (e) { /* only a note */ } return r; },
    };
  }
  function check(uri, p, name, bytes) {
    const n = parseName(name); if (!n) return;
    if (p.put.has(name)) return;   // this device put it there: it is not the place's doing
    if (hash8(bytes) !== n.hash8) { served(uri, { object: name, reason: 'broken-record' }); return; }
    if (p.incidents.has(name)) cleared(uri, name);   // the same piece, read whole this time: it was not complete before
    if (p.pieces.has(name)) return;
    const { ents, damaged } = segmentEntries(name, bytes);
    if (damaged || ents.some((e) => invalidEntry(e))) { served(uri, { object: name, reason: 'broken-record' }); return; }
    p.pieces.set(name, { ids: ents.map((e) => e.id), tick }); bound(p.pieces, limits.pieces); dirty = true;
  }

  /**
   * what the log now says of what the places served. `quarantined`: entries that did not count when they ARRIVED, { id, by, why }. `uncounted`: verifyAccess's, held against a place only for a piece it served
   * THIS pass. `conflicts`: the fold's, { a, b, by: [writer, writer] }. `counted`: ids that count. An object held against a place that no longer fails is cleared.
   */
  function settle({ quarantined = [], uncounted = [], conflicts = [], counted = null } = {}, at = tick) {
    const bad = new Map(), byOf = new Map();
    for (const q of quarantined) if (q && BAD_REASONS.has(q.why)) { bad.set(q.id, q.why); byOf.set(q.id, q.by); }
    const fork = new Set(); for (const c of conflicts) if (c && Array.isArray(c.by) && c.by[0] === c.by[1]) { fork.add(c.a); fork.add(c.b); byOf.set(c.a, c.by[0]); byOf.set(c.b, c.by[1]); }
    const now = new Map(); for (const u of uncounted) if (u && BAD_REASONS.has(u.why)) now.set(u.id, u.why);
    for (const [uri, p] of places) {
      for (const [name, piece] of p.pieces) for (const id of piece.ids) {
        if (p.put.has(name)) continue;
        const why = bad.get(id) || (piece.tick === at ? now.get(id) : undefined), forked = fork.has(id);
        if (why || forked) { if (!p.charged.has(id)) { p.charged.add(id); bound(p.charged, limits.pieces); served(uri, { object: id, reason: why || 'forked-address', by: byOf.get(id) }, at); } }
        else if (p.incidents.has(id) && (counted ? counted.has(id) : true)) cleared(uri, id, at);
      }
    }
  }

  /** SLOW CLOCK. One report from another witness about a place: { receptor, witness, address, claim: 'harm' | 'lag' }. In a pocket a witness is another member; its address is its key. Bounded. */
  function witnessed(uri, r) {
    if (!r || typeof r.witness !== 'string' || typeof r.receptor !== 'string') return false;
    const p = of(uri); p.reports.push({ receptor: r.receptor, kind: 'shelf', subject: uri, witness: r.witness, address: r.address || r.witness, claim: r.claim === 'lag' ? 'lag' : 'harm' });
    if (p.reports.length > limits.incidents) p.reports.shift();
    return true;
  }
  /** every report about a place: its own incidents as ONE voice (this device), and what other witnesses said. immune.immune() decides: confirmed only on a quorum of independent addresses. */
  function judge(uri) {
    const p = places.get(uri); if (!p) return [];
    const own = [...p.incidents.values()].map((i) => ({ receptor: i.receptor, kind: 'shelf', subject: uri, witness: ME, address: ME, claim: 'harm' }));   // one voice, however many incidents
    const verdicts = immune.immune([...own, ...p.reports], quorum);
    if (verdicts.some((v) => v.verdict === 'confirmed')) p.confirmed = true;
    return verdicts;
  }

  /** a pass begins: it is one tick. The routes this pass reads are wrapped (a connected browser or a nearby device is not a place and is left as it is). */
  function wrap(routes) { tick++; return routes.map((r) => (r.direct || r.live || !r.carrier ? r : { ...r, carrier: tap(r.uri, r.carrier) })); }

  /**
   * a pass ends. `log` is { h, roots } (the replica and its roots) or a function giving { quarantined, uncounted, conflicts, counted }; it is read only when this pass served a new piece, or an entry is held against a place. Then every place that answered
   * and served nothing invalid is credited a valid answer: after its wait, each one is a step back toward ok. Returns the tick.
   */
  function close(log, extra = {}) {
    const at = tick, open = [...places.values()].some((p) => [...p.incidents.keys()].some((id) => p.charged.has(id)));   // an entry held against a place may be shown fine by what arrives next, so it is looked at again
    if ((dirty || open) && log) {
      dirty = false;
      const read = typeof log === 'function' ? log() : (() => { const v = A.verifyAccess(log.h, { roots: log.roots }); return { quarantined: quarantinedOf(log.h), uncounted: v.uncounted, counted: v.counted }; })();
      settle({ ...read, ...extra }, at);
    }
    for (const [uri, p] of places) {
      if (p.answered !== at || p.last === at) { judge(uri); continue; }
      p.valid++;
      if (at >= p.until && p.strikes > 0) { p.strikes--; if (!p.strikes) { p.confirmed = false; p.incidents.clear(); p.reports = p.reports.filter((r) => r.claim === 'lag'); } }
      judge(uri);
    }
    return at;
  }

  /** where this place stands right now: { state: 'suspect' | 'lagging' | 'ok', words, ... }. `at` is a tick. Never blames a place for an absence. */
  function standing(uri, at = tick) {
    const p = places.get(uri), name = label(uri);
    if (p && (at < p.until || (p.confirmed && p.strikes > 0))) {
      const wait = Math.max(0, p.until - at), inc = [...p.incidents.values()].map((i) => i.reason);
      return { state: 'suspect', confirmed: p.confirmed, wait, strikes: p.strikes, because: [...new Set(inc)],
        words: `${name} handed over something that did not check out. It is asked less often for now${wait ? ` (about ${wait} more ${wait === 1 ? 'pass' : 'passes'})` : ''}, and everything it sends is still checked the same way. This is about the place, not about anyone.` };
    }
    const lag = lagOf(uri);
    if (lag) {
      if (p && p.stickAt !== tick) { p.stickAt = tick; p.stick = lag.behind.length ? sticks(uri) : null; }   // the trace's standing is costly: asked once a pass
      const s = p ? p.stick : null, repair = s === 'sticks' ? 'holds' : s === 'refuses' ? 'does not hold' : null;
      return { state: 'lagging', behind: lag.behind, healed: lag.healed, by: lag.by, repair,
        words: `${name} is behind: it does not hold the newest pieces yet. They are being copied to it${repair === 'does not hold' ? ', but what is copied to it does not stay there' : ''}. That is not a fault.` };
    }
    return { state: 'ok', words: '' };
  }
  /** is this place behind what this device knows exists, or was it topped up in the pass just done? `by`: how many writers' own signed heads say so (independent witnesses of lag) */
  function lagOf(uri) {
    const p = places.get(uri), w = witness(); if (!p || !w || p.answered !== tick) return null;   // only a place that answered the last pass: a listing from an earlier one is stale, not behind
    const behind = p.listing ? behindOf(p.listing, w) : [], healed = (w.healed || []).find((x) => x.uri === uri && x.copied > 0);
    if (!behind.length && !healed) return null;
    const reports = behind.filter((b) => b.from === 'head').map((b) => ({ receptor: 'behind', kind: 'shelf', subject: uri, witness: b.writer, address: b.writer, claim: 'lag' }));
    return { behind, healed: healed ? healed.copied : 0, by: effectiveN(reports).addresses };
  }

  const waitLeft = (uri, at = tick) => { const p = places.get(uri); return p ? Math.max(0, p.until - at) : 0; };
  /** the order to dial places in, advice: those waiting go last, never dropped. Ties keep their order. */
  const order = (uris, at = tick) => { const list = [...(uris || [])], rank = new Map(list.map((u, i) => [u, i])); return list.sort((a, b) => ((waitLeft(a, at) > 0) - (waitLeft(b, at) > 0)) || (rank.get(a) - rank.get(b))); };

  /** the routes a pass the engine started by itself goes to: a place still waiting is left out until its wait is over, unless no place that keeps things would be left. A pass someone asked for is not put through this. */
  const rest = (routes) => { const list = [...(routes || [])], out = list.filter((r) => r.direct || r.live || waitLeft(r.uri, tick + 1) <= 0); return out.some((r) => !r.direct && !r.live) ? out : list; };

  const api = {
    wrap, rest, tap, served, cleared, settle, witnessed, judge, close, standing, lagOf, order, waitFor: waitLeft,
    get tick() { return tick; },
    /** one row for a place, for what the person sees: nothing when it is fine */
    row(uri) { const s = standing(uri); return s.state === 'ok' ? {} : { standing: s }; },
    /** every place this device has asked, with where it stands */
    view() { return [...places].map(([uri, p]) => ({ uri, label: label(uri), strikes: p.strikes, until: p.until, ...standing(uri) })); },
    forget() { places.clear(); immune.forget(); dirty = false; },
  };
  // nothing in here may reach the engine: every method is wrapped, and a failure gives the answer that changes nothing (`wrap` hands the routes back as they came)
  const safe = {}; for (const k of Object.keys(api)) { const f = Object.getOwnPropertyDescriptor(api, k); if (typeof f.value === 'function') safe[k] = (...a) => { try { return f.value(...a); } catch (e) { safe.errors++; return k === 'wrap' || k === 'rest' ? a[0] : k === 'row' ? {} : k === 'view' ? [] : k === 'order' ? [...(a[0] || [])] : undefined; } }; else Object.defineProperty(safe, k, f); }
  safe.errors = 0;
  return safe;
}
