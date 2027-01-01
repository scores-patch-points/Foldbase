// route-memory.mjs: what this device has learned about each route it syncs through, from what actually happened. Three things:
//   1. Whether it answers. A route that did not answer twice in a row is not tried again at once: the wait doubles with each further miss, and when it is up ONE call is let through to find
//      out. So a route that is down stops costing a wait on every pass, and one that is back is found again within one wait. A single miss costs nothing: it may be noise, and is tried again.
//   2. How fast it answers: the smoothed time of its list calls and how much that varies, by the estimator TCP uses for its retransmit timer (RFC 6298, Jacobson and Karels: alpha 1/8, beta 1/4,
//      timeout = smoothed + 4 x variation). The routes that answer well go first in a pass, so a slow one never holds up the rest. Only list calls are timed: they are the same size every time.
//   3. That the network came back (forget): nothing waits out a backoff that an outage caused.
// Only an unanswered call is a miss (a dropped connection, a timeout, a gateway error). A route that answered "no" (a key is needed, it is full, a piece is too large, one object failed) is up,
// and is told about elsewhere: one bad file must not stop a route.
// Calls are never cut short here (each carrier has its own timeout), and no miss is kept past a restart: a device that has just opened tries every route once.
//
// HOW LONG TO WAIT is worked out from this device's own record of the route, once there is enough of one (`waits`):
//   whether to wait at all   only if its misses come closer together than chance: more misses following a miss than the most any shuffle of the same record gives, as many as make a difference (commons-dmd.mjs). Misses that
//                            do not clump are noise, and the route is asked again at the pass interval however many there have been.
//   the first wait           the median of how long its outages have lasted (first miss to last failed call, so a wait already served is not counted as outage).
//   the longest wait         the 95th percentile of the same.
// Both only while the outages are of one kind: if the newer half of them differs from the older half by more than the most any shuffle of them gives, the route has changed and nothing is concluded.
// Until the record can support that (fewer outages than commons-dmd's ladder needs, or a change), the declared fallback below is used, and `waits` says so. Given `keep`, the record survives a restart, under a hash of the address.
//
// TYPED GAPS (ours, not measured): two misses in a row start the wait. THE FALLBACK: the first wait is the longer of the pass interval and the route's own timeout, and the wait doubles at most 6 times
// (about 2.7 minutes at a 2.5 s pass). CAPS bound memory. Routes with no timing yet are placed at the middle of those that have one. Each carrier's own request timeout is not set here.
import { depthsFor, beatsShuffleNull, p95 } from './commons-dmd.mjs';
import { sha256 } from './vendor/pharos/core.mjs';
const ALPHA = 1 / 8, BETA = 1 / 4, K = 4;   // RFC 6298 section 2
export const STREAK = 2, MAX_DOUBLINGS = 6;
export const CAPS = Object.freeze({ outcomes: 256, outages: 128, routes: 64 });
const te = new TextEncoder();
const keyOf = (uri) => [...sha256(te.encode(`eodb-route-waits/1|${uri}`))].slice(0, 8).map((b) => b.toString(16).padStart(2, '0')).join('');
const middle = (xs) => { const s = [...xs].sort((a, b) => a - b); return s[s.length >> 1]; };
const missAfterMiss = (xs) => { let n = 0; for (let i = 1; i < xs.length; i++) if (xs[i] === 0 && xs[i - 1] === 0) n++; return n; };
const halvesApart = (xs) => { const cut = xs.length >> 1; return Math.abs(middle(xs.slice(cut)) - middle(xs.slice(0, cut))); };

/** how long to wait on a route with this record: { from: 'measured', first, most } in ms, or { from: 'fallback', why }. `outcomes`: 1 answered, 0 missed, in order. `outages`: how long each lasted, ms. Pure. */
export function waitsFrom({ outcomes = [], outages = [] } = {}, base = 2500) {
  const misses = outcomes.reduce((n, x) => n + (x === 0 ? 1 : 0), 0);
  if (misses < 2) return { from: 'fallback', why: 'too few misses to say anything' };
  // could this record show clumping at all? the same misses, all in one run
  const packed = outcomes.map((_, i) => (i < misses ? 0 : 1));
  if (!beatsShuffleNull(packed, missAfterMiss).beats) return { from: 'fallback', why: 'too short a record to tell an outage from noise' };
  if (!beatsShuffleNull(outcomes, missAfterMiss).beats) return { from: 'measured', first: base, most: base, why: 'its misses come no closer together than chance' };
  if (depthsFor(outages.length).length < 2) return { from: 'fallback', why: 'too few outages to measure one' };
  if (beatsShuffleNull(outages, halvesApart).beats) return { from: 'fallback', why: 'how long its outages last has changed' };
  const first = Math.max(base, middle(outages));
  return { from: 'measured', first, most: Math.max(first, p95(outages)), why: 'from how long its outages have lasted' };
}
const NO_ANSWER = new Set(['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'ENOTFOUND', 'EAI_AGAIN', 'ENETUNREACH', 'EHOSTUNREACH', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT']);
// 520 to 530 are Cloudflare's: it answers for an origin that does not, a tunnel that has ended among them (530)
/** did this error mean nothing answered (as against: it answered, and the answer was no)? */
export const unreachable = (e) => !!e && (e.name === 'AbortError' || e instanceof TypeError || [408, 429, 502, 503, 504, 520, 521, 522, 523, 524, 525, 526, 527, 530].includes(e.status) || NO_ANSWER.has(e.code) || NO_ANSWER.has(e.cause && e.cause.code));

export function routeMemory({ now = Date.now, base = 2500, keep = null } = {}) {
  const m = new Map();   // uri -> { srtt, rttvar, fails, next, error }
  const of = (uri) => m.get(uri) || m.set(uri, { srtt: null, rttvar: 0, fails: 0, next: 0, error: null }).get(uri);
  const rto = (s) => (s.srtt === null ? 0 : s.srtt + K * s.rttvar);
  const records = new Map();   // hashed address -> { outcomes, outages, at, run, waits }
  const recordOf = (uri) => {
    const id = keyOf(uri); let x = records.get(id);
    if (!x) { if (records.size >= CAPS.routes) records.delete(records.keys().next().value); records.set(id, x = { outcomes: [], outages: [], at: -Infinity, run: null, waits: null }); }
    return x;
  };
  const save = () => { if (!keep) return; try { Promise.resolve(keep.save({ v: 1, routes: [...records].map(([id, x]) => ({ id, o: x.outcomes, g: x.outages })) })).catch(() => {}); } catch (e) { /* only this device's measurements */ } };
  let loaded = null;
  const hydrate = () => (loaded ||= (async () => {
    if (!keep) return;
    try {
      const v = await keep.load(); if (!v || v.v !== 1 || !Array.isArray(v.routes)) return;
      for (const r of v.routes.slice(-CAPS.routes)) if (r && typeof r.id === 'string' && Array.isArray(r.o) && Array.isArray(r.g) && !records.has(r.id)) records.set(r.id, { outcomes: r.o.filter((x) => x === 0 || x === 1).slice(-CAPS.outcomes), outages: r.g.filter((x) => Number.isFinite(x) && x >= 0).slice(-CAPS.outages), at: -Infinity, run: null, waits: null });
    } catch (e) { /* unreadable: start again, on the fallback */ }
  })());
  hydrate();
  /** one call's outcome. Calls of one pass arrive together, so the same outcome again inside a pass interval is the same observation. */
  const observe = (uri, ok) => {
    const x = recordOf(uri), t = now(), bit = ok ? 1 : 0, last = x.outcomes[x.outcomes.length - 1];
    if (last !== bit || t - x.at >= base) { x.outcomes.push(bit); if (x.outcomes.length > CAPS.outcomes) x.outcomes.shift(); x.at = t; x.waits = null; }
    if (!ok) { if (x.run) x.run.last = t; else x.run = { from: t, last: t }; }
    else if (x.run) {
      const lasted = x.run.last - x.run.from; x.run = null;
      if (lasted >= base) { x.outages.push(lasted); if (x.outages.length > CAPS.outages) x.outages.shift(); x.waits = null; save(); }   // shorter than a pass is not an outage anyone waited for
    }
  };
  const waitsOf = (uri) => { const x = records.get(keyOf(uri)); if (!x) return { from: 'fallback', why: 'nothing measured yet' }; return (x.waits ||= waitsFrom(x, base)); };
  const waitFor = (uri, s, fails) => {
    const w = waitsOf(uri), more = Math.max(fails - STREAK, 0);
    if (w.from === 'measured') return Math.min(Math.max(w.most, rto(s)), Math.max(w.first, rto(s)) * 2 ** more);
    return Math.max(base, rto(s)) * 2 ** Math.min(more, MAX_DOUBLINGS);
  };
  const median = () => { const v = [...m.values()].map((s) => s.srtt).filter((x) => x !== null).sort((a, b) => a - b); return v.length ? v[Math.floor(v.length / 2)] : 0; };
  return {
    hydrate,
    /** how long this route would be waited for, and where that comes from: waitsFrom() over its record */
    waits: (uri) => ({ ...waitsOf(uri) }),
    /** may a call to this route go now? When it is waiting and the wait is over, one call goes and the next wait is set at once, so calls made at the same time do not all go. */
    allow(uri) {
      const s = m.get(uri); if (!s || s.fails < STREAK) return true;
      if (now() < s.next) return false;
      s.next = now() + waitFor(uri, s, s.fails + 1); return true;
    },
    /** the route answered, and `ms` is how long a list call took (leave it out for any other call) */
    answered(uri, ms) {
      const s = of(uri); s.fails = 0; s.next = 0; s.error = null;
      observe(uri, true);
      if (typeof ms === 'number' && ms >= 0) {
        if (s.srtt === null) { s.srtt = ms; s.rttvar = ms / 2; }
        else { s.rttvar = (1 - BETA) * s.rttvar + BETA * Math.abs(s.srtt - ms); s.srtt = (1 - ALPHA) * s.srtt + ALPHA * ms; }
      }
    },
    /** the route did not answer */
    missed(uri, error) { const s = of(uri); s.fails++; s.error = error ? String(error.message || error) : null; observe(uri, false); if (s.fails >= STREAK) s.next = now() + waitFor(uri, s, s.fails); },
    /** the network came back, or the person asked: forget the misses (the timings stay) */
    forget() { for (const s of m.values()) { s.fails = 0; s.next = 0; } },
    drop(uri) { m.delete(uri); },
    /** what is known of a route, or null */
    state(uri) {
      const s = m.get(uri); if (!s) return null;
      const waiting = s.fails >= STREAK && now() < s.next;
      return { misses: s.fails, ms: s.srtt === null ? null : Math.round(s.srtt), timeout: s.srtt === null ? null : Math.round(rto(s)), ...(waiting ? { retryIn: Math.ceil((s.next - now()) / 1000) } : {}) };
    },
    /** why a call was not made */
    why(uri) { const s = m.get(uri), secs = Math.max(1, Math.ceil((s.next - now()) / 1000)); return `not tried for now: no answer ${s.fails} times in a row${s.error ? ` (${s.error})` : ''}; next try in ${secs} s`; },
    /** the routes in the order to go through them: those that are not waiting first, the fastest first; `fixed` says which have nothing to learn (a device met just now) and go last, as they were */
    order(routes, fixed = () => false) {
      const mid = median(), key = (r) => { if (fixed(r)) return [2, 0]; const s = m.get(r.uri); return [s && s.fails >= STREAK && now() < s.next ? 1 : 0, s && s.srtt !== null ? s.srtt : mid]; };
      return routes.map((r, i) => ({ r, i, k: key(r) })).sort((a, b) => a.k[0] - b.k[0] || a.k[1] - b.k[1] || a.i - b.i).map((x) => x.r);
    },
  };
}
