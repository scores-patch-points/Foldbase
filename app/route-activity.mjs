// route-activity.mjs: what each way of reaching the space is doing NOW, from the calls actually made on it: what is in flight, when one last succeeded or failed, and when bytes last moved.
// The Devices page's map (devmap.mjs) is drawn from this. In memory only, since this app was opened: never in the log, a link or a file.
// route-memory.mjs is the other record of a route (whether to wait before asking it again); this one holds nothing back and decides nothing.
const MAX = 128;   // typed gap: hand-set, only to bound memory
const MOVES = new Set(['get', 'putNew']);   // calls that carry the space's bytes; the rest only ask (a tidy-up check runs every pass and usually sends nothing)

export function routeActivity({ now = Date.now } = {}) {
  const m = new Map();
  const of = (uri) => { let x = m.get(uri); if (!x) { if (m.size >= MAX) m.delete(m.keys().next().value); m.set(uri, x = { flying: 0, moving: 0, since: null, okAt: null, keptAt: null, failAt: null, error: null, movedAt: null }); } return x; };
  const api = {
    /** a call is starting. Returns how to say what came of it: done(error | null, moved). `intro` marks a note left to introduce two devices: the route answering one is not the route keeping anything. */
    begin(uri, op, { intro = false } = {}) {
      const x = of(uri), moves = MOVES.has(op); x.flying++; if (moves) x.moving++; if (x.since === null) x.since = now();
      let over = false;
      return (error = null, moved = false) => {
        if (over) return; over = true;
        x.flying--; if (moves) x.moving--; if (!x.flying) x.since = null;
        if (error) { x.failAt = now(); x.error = String(error.message || error).slice(0, 200); return; }
        x.okAt = now(); if (!intro) x.keptAt = x.okAt; if (moved && moves) x.movedAt = x.okAt;
      };
    },
    /** run `call` as one attempt on `uri`. `fails(e)` says whether an error means the route failed (a route that answered "no" to one object is still up). */
    async run(uri, op, call, { intro = false, fails = () => true } = {}) {
      const done = api.begin(uri, op, { intro });
      try { const r = await call(); done(null, MOVES.has(op) && (op !== 'get' || !!r)); return r; }
      catch (e) { done(fails(e) ? e : null); throw e; }
    },
    of: (uri) => { const x = m.get(uri); return x ? { ...x } : null; },
    drop: (uri) => m.delete(uri),
  };
  return api;
}
