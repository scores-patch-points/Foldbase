// commons-trace.mjs: what THIS device has seen of each of its own routes. Private, in memory, bounded, deletable. It is a trace, not a map.
//
// The rules it keeps (each is the suite's, not invented here):
//   - PRIVATE. It is never written to the log, never sent, never merged with another device's. "Only a reader's OWN marks count" (facade/marks.mjs); sharing a derived
//     answer across grounds was measured wrong 206 times of 400 (archive pharos-scale/LESSONS.md). Nothing here takes a trace from anyone else.
//   - NO VIEW FROM NOWHERE. It is keyed by this device's own routes and holds nothing about any other device: who it is, where it is, or what it holds.
//   - NOTHING IS KEPT PAST A RESTART (route-memory.mjs does the same): a device that has just opened knows nothing and tries every route once.
//   - IT NEVER ANSWERS. Nothing in the engine reads it to decide anything in this slice; it only records what happened, so a verdict can later be compared with what the
//     typed rules did. Removing it changes no answer (the PHAROS_NO_SIG law).
//   - TIME PASSES ONLY ON DIFFERENCES (commons-clock.mjs). A route that has been silent for three days has made no differences, so its history has not aged. But a long
//     outage must not push the history out by VOLUME either: a run of identical outcomes is stored at most `runCap` long, so ten thousand failed calls leave the
//     older evidence in place.
//
// WHAT IT RECORDS per route: whether each call was answered; how long answered listings took; and PUSH BATCHES: the names put in one pass, and how many answered
// listings it took before they showed in the route's own list (the route's put-to-list LAG, counted in answered listings and not in milliseconds, so a device that
// slept between two passes does not look like a slow route). A batch, not a name, is one observation: a big first sync is one data point, so a slow honest shelf cannot be
// judged stuck on its first day.
//
// TYPED GAPS (ours, not measured): the caps below bound memory on a phone and are not derived.
// What counts as "no answer" (a dropped connection, a timeout, a gateway error; "answered no" is up) is route-memory.mjs's own `unreachable`, imported now that it is on main.
// A route that route-memory is HOLDING (it failed at once with `backoff`) was not called at all, so it says nothing about the route: it is not recorded.
import { differenceClock } from './commons-clock.mjs';
import { unreachable } from './route-memory.mjs';

export const CAPS = Object.freeze({ answers: 128, ms: 128, batches: 128, namesPerBatch: 16, lags: 64, routes: 32, runCap: 64 });
/** did this error mean nothing answered (as against: it answered, and the answer was no)? route-memory.mjs's rule. */
export const noAnswer = unreachable;

/** a label that is safe to show: the scheme and the host, never a path, a fragment or a credential */
export function labelOf(uri) {
  const m = /^([a-z][a-z0-9+.-]*):(.*)$/si.exec(String(uri));   // regex-ok: the scheme of a route URI, not language
  if (!m) return 'route';
  try { const u = new URL(m[2].split('#')[0]); return `${m[1]}:${u.host}`; } catch { return m[1]; }
}

// a ring of plain values; a run of the same value is stored at most `runCap` long
function put(ring, v, cap, runCap) {
  if (ring.length >= runCap) { let same = true; for (let i = ring.length - runCap; i < ring.length; i++) if (ring[i] !== v) { same = false; break; } if (same) return false; }
  ring.push(v); if (ring.length > cap) ring.shift(); return true;
}

export function makeTrace({ caps = CAPS } = {}) {
  const clock = differenceClock(), routes = new Map();
  let events = 0;
  const of = (uri) => {
    let r = routes.get(uri);
    if (!r) {
      if (routes.size >= caps.routes) routes.delete(routes.keys().next().value);
      r = { answers: [], ms: [], lists: 0, lastLen: null, lastOk: null, refusals: 0, batches: new Map(), byName: new Map(), lags: [] };
      routes.set(uri, r);
    }
    return r;
  };
  const answer = (uri, ok, refusal = false) => {
    const r = of(uri); events++;
    put(r.answers, ok ? 1 : 0, caps.answers, caps.runCap);
    if (refusal) r.refusals++;
    if (r.lastOk !== null && r.lastOk !== ok) clock.tick([uri]);   // a route that changed its mind is a difference
    r.lastOk = ok; return r;
  };
  const alive = (rec) => clock.alive(rec);
  return {
    /** the route answered (a get, or a put, or a list: `ms` only for a list, which is the same size every time) */
    answered(uri, ms) { const r = answer(uri, true); if (typeof ms === 'number' && ms >= 0) put(r.ms, ms, caps.ms, caps.runCap); },
    /** a call threw. Only "no answer" is a miss; any other error is the route saying no, and the route is up */
    failed(uri, err) { if (err && err.backoff) return 'held'; const dead = noAnswer(err); answer(uri, !dead, !dead); return dead ? 'no-answer' : 'answered-no'; },
    /** an answered listing: names it showed */
    listed(uri, names, ms) {
      const r = answer(uri, true); if (typeof ms === 'number' && ms >= 0) put(r.ms, ms, caps.ms, caps.runCap);
      r.lists++;
      const news = r.lastLen !== null && names.length > r.lastLen; r.lastLen = names.length;
      let set = null, first = false;
      for (const [name, b] of r.byName) {
        if (b.seen.has(name)) continue;
        set ||= new Set(names);
        if (set.has(name)) { b.seen.add(name); if (b.seenAt === null) { b.seenAt = r.lists; first = true; r.lags.push({ lag: b.seenAt - b.at, tick: clock.ticks }); if (r.lags.length > caps.lags) r.lags.shift(); } }
      }
      if (news || first) clock.tick([uri]);
    },
    /** this device put `name` on the route. The names put between two answered listings are one batch */
    pushed(uri, name) {
      const r = of(uri); let b = r.batches.get(r.lists);
      if (!b) { b = { at: r.lists, names: new Set(), seen: new Set(), seenAt: null, tick: clock.ticks }; r.batches.set(r.lists, b); if (r.batches.size > caps.batches) { const [k, old] = r.batches.entries().next().value; for (const n of old.names) r.byName.delete(n); r.batches.delete(k); } }
      if (b.names.size < caps.namesPerBatch && !b.names.has(name) && !r.byName.has(name)) { b.names.add(name); r.byName.set(name, b); }
    },
    routes: () => [...routes.keys()],
    answersOf: (uri) => (routes.get(uri) ? [...routes.get(uri).answers] : []),
    msOf: (uri) => (routes.get(uri) ? [...routes.get(uri).ms] : []),
    refusalsOf: (uri) => (routes.get(uri) ? routes.get(uri).refusals : 0),
    /** the longest put-to-list lag, in answered listings, seen on ANY of this device's own routes and still in the air on the difference clock; null if none yet */
    lagBound() {
      let m = null;
      for (const r of routes.values()) for (const x of r.lags) if (alive({ tick: x.tick }) && (m === null || x.lag > m)) m = x.lag;
      return m;
    },
    /** one 0/1 per push batch whose fate is known: 1 if at least half its names showed; 0 if none showed and it is overdue (older than `bound` answered listings); an in-flight batch is not an observation */
    stickObservations(uri, bound) {
      const r = routes.get(uri); if (!r || bound === null || bound === undefined) return [];
      const out = [];
      for (const b of r.batches.values()) {
        if (b.names.size && b.seen.size / b.names.size >= 0.5) out.push(1);
        else if (b.seen.size === 0 && (r.lists - b.at) > bound) out.push(0);
      }
      return out;
    },
    get ticks() { return clock.ticks; },
    get events() { return events; },
    forget() { routes.clear(); events = 0; },
    /** how much is held, so a test can prove it is bounded */
    size() { let n = 0; for (const r of routes.values()) n += r.answers.length + r.ms.length + r.lags.length + r.batches.size + r.byName.size; return n; },
  };
}
