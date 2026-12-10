// route-memory.mjs: what this device has learned about each route it syncs through, from what actually happened. Three things:
//   1. Whether it answers. A route that did not answer twice in a row is not tried again at once: the wait doubles with each further miss, and when it is up ONE call is let through to find
//      out. So a route that is down stops costing a wait on every pass, and one that is back is found again within one wait. A single miss costs nothing: it may be noise, and is tried again.
//   2. How fast it answers: the smoothed time of its list calls and how much that varies, by the estimator TCP uses for its retransmit timer (RFC 6298, Jacobson and Karels: alpha 1/8, beta 1/4,
//      timeout = smoothed + 4 x variation). The routes that answer well go first in a pass, so a slow one never holds up the rest. Only list calls are timed: they are the same size every time.
//   3. That the network came back (forget): nothing waits out a backoff that an outage caused.
// Only an unanswered call is a miss (a dropped connection, a timeout, a gateway error). A route that answered "no" (a key is needed, it is full, a piece is too large, one object failed) is up,
// and is told about elsewhere: one bad file must not stop a route.
// Calls are never cut short here (each carrier has its own timeout), and nothing is kept past a restart: a device that has just opened knows nothing, so tries every route once.
//
// TYPED GAPS (ours, not measured): two misses in a row start the wait; the first wait is the longer of the pass interval and the route's own timeout; the wait doubles at most 6 times
// (about 2.7 minutes at a 2.5 s pass). Routes with no timing yet are placed at the middle of those that have one.
const ALPHA = 1 / 8, BETA = 1 / 4, K = 4;   // RFC 6298 section 2
export const STREAK = 2, MAX_DOUBLINGS = 6;
const NO_ANSWER = new Set(['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'ENOTFOUND', 'EAI_AGAIN', 'ENETUNREACH', 'EHOSTUNREACH', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT']);
/** did this error mean nothing answered (as against: it answered, and the answer was no)? */
export const unreachable = (e) => !!e && (e.name === 'AbortError' || e instanceof TypeError || [408, 429, 502, 503, 504].includes(e.status) || NO_ANSWER.has(e.code) || NO_ANSWER.has(e.cause && e.cause.code));

export function routeMemory({ now = Date.now, base = 2500 } = {}) {
  const m = new Map();   // uri -> { srtt, rttvar, fails, next, error }
  const of = (uri) => m.get(uri) || m.set(uri, { srtt: null, rttvar: 0, fails: 0, next: 0, error: null }).get(uri);
  const rto = (s) => (s.srtt === null ? 0 : s.srtt + K * s.rttvar);
  const waitFor = (s, fails) => Math.max(base, rto(s)) * 2 ** Math.min(Math.max(fails - STREAK, 0), MAX_DOUBLINGS);
  const median = () => { const v = [...m.values()].map((s) => s.srtt).filter((x) => x !== null).sort((a, b) => a - b); return v.length ? v[Math.floor(v.length / 2)] : 0; };
  return {
    /** may a call to this route go now? When it is waiting and the wait is over, one call goes and the next wait is set at once, so calls made at the same time do not all go. */
    allow(uri) {
      const s = m.get(uri); if (!s || s.fails < STREAK) return true;
      if (now() < s.next) return false;
      s.next = now() + waitFor(s, s.fails + 1); return true;
    },
    /** the route answered, and `ms` is how long a list call took (leave it out for any other call) */
    answered(uri, ms) {
      const s = of(uri); s.fails = 0; s.next = 0; s.error = null;
      if (typeof ms === 'number' && ms >= 0) {
        if (s.srtt === null) { s.srtt = ms; s.rttvar = ms / 2; }
        else { s.rttvar = (1 - BETA) * s.rttvar + BETA * Math.abs(s.srtt - ms); s.srtt = (1 - ALPHA) * s.srtt + ALPHA * ms; }
      }
    },
    /** the route did not answer */
    missed(uri, error) { const s = of(uri); s.fails++; s.error = error ? String(error.message || error) : null; if (s.fails >= STREAK) s.next = now() + waitFor(s, s.fails); },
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
