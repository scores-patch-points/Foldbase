// lane.mjs: the quick lane. Each place is spoken to on its own, at the same time as the others and beside the full pass, so what one place takes or brings never waits for another.
//
// WHY. A full pass (engine.mjs `pass`) goes through every place several times and ends when the slowest has answered, and a change written meanwhile waits for the next one. Measured 26 Dec 2026 over the real
// default places: 7 to 20 s for one short note, about 270 requests for it, and about 190 requests in 30 idle seconds on one device.
//
// WHAT IT DOES. After a write, every place is given what it lacks (`all`). On the device's own beat, TWO places are asked for their list (`look`): the one that last brought something new, or else the fastest, and
// one of the others in turn. So a place that keeps things back delays them by one round of the others at most, and loses the first seat as soon as another brings what it did not.
// A place already being spoken to is spoken to once more when it is done, never twice at once.
//
// WHAT IT DOES NOT DO. It decides when to ask and whom, never what to believe: the work done at a place is the pass's own steps, given as `work(route)`. Repair between places, keys, heads and large files stay the
// pass's, which runs whenever a list or the log has changed (engine.mjs `calm`) and once in a while regardless.

/**
 * @param routes  async () -> the places, each { uri }, best first
 * @param work    async (route) -> { news: true if it brought something not held here }. A throw is that place's own trouble
 * @param rests   (uri) -> true for a place not worth asking now (it is waiting out a failure, it tells us itself, it was asked just now)
 */
export function makeLane({ routes, work, rests = () => false }) {
  const busy = new Map(), again = new Set();
  let lead = null, turn = 0, shut = false;
  const start = (r) => {
    if (shut) return Promise.resolve();
    if (busy.has(r.uri)) { again.add(r.uri); return busy.get(r.uri); }
    const p = (async () => { try { const x = await work(r); if (x && x.news) lead = r.uri; } catch (e) { /* that place is away: the pass tells of it */ } })().finally(() => {
      busy.delete(r.uri);
      if (again.delete(r.uri) && !shut) ask([r.uri]).catch(() => {});
    });
    busy.set(r.uri, p); return p;
  };
  /** speak to these places now, or to every one. Resolves when each has been spoken to */
  async function ask(uris = null) {
    const rs = await routes();
    await Promise.all(rs.filter((r) => !uris || uris.includes(r.uri)).map(start));
  }
  return {
    ask, all: () => ask(),
    /** one beat: who is asked for their list now */
    async look() {
      const rs = (await routes()).filter((r) => !busy.has(r.uri) && !rests(r.uri)); if (!rs.length) return [];
      const first = rs.find((r) => r.uri === lead) || rs[0], others = rs.filter((r) => r !== first).sort((a, b) => (a.uri < b.uri ? -1 : 1)), next = others.length ? others[turn++ % others.length] : null, picked = next ? [first, next] : [first];
      for (const r of picked) start(r);
      return picked.map((r) => r.uri);
    },
    /** nothing under way */
    async done() { while (busy.size) await Promise.all([...busy.values()]); },
    get lead() { return lead; },
    close() { shut = true; again.clear(); },
  };
}

/** a list of names as one short word: the same names in any order give the same word */
export function wordOf(names) {
  let a = 0, b = 0;
  for (const n of names) { let x = 0x811c9dc5; for (let i = 0; i < n.length; i++) x = Math.imul(x ^ n.charCodeAt(i), 0x01000193); x ^= x >>> 15; a = (a + x) | 0; b ^= Math.imul(x, 0x9e3779b1); }
  return `${names.length}.${a >>> 0}.${b >>> 0}`;
}

/** a carrier whose `names` are read a few at a time instead of one after another. Each is read once and handed over once */
export function readAhead(names, carrier, width = 6) {   // typed gap: hand-set; what a browser opens to one host
  const got = new Map(), todo = [...names]; let i = 0, began = false;
  const waits = new Map(todo.map((n) => { let ok, no; const p = new Promise((a, b) => { ok = a; no = b; }); p.catch(() => {}); return [n, { p, ok, no }]; }));
  const run = async () => { while (i < todo.length) { const n = todo[i++], w = waits.get(n); try { w.ok(await carrier.get(n)); } catch (e) { w.no(e); } } };
  return { ...carrier, get: (n) => { const w = waits.get(n); if (!w || got.has(n)) return carrier.get(n); if (!began) { began = true; for (let k = 0; k < width; k++) run(); } got.set(n, true); waits.delete(n); return w.p; } };
}

/** work on one thing at a time for each name; what waits goes in order */
export function turns() {
  const last = new Map();
  return (name, work) => { const p = (last.get(name) || Promise.resolve()).then(work, work), tail = p.then(() => {}, () => {}); last.set(name, tail); tail.then(() => { if (last.get(name) === tail) last.delete(name); }); return p; };
}
