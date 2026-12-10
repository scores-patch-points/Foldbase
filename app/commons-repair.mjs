// commons-repair.mjs: a ladder for repair. A name this device has put on a route and that never shows in the route's own list is re-sent less and less often.
// ADVICE ONLY: it decides WHEN to send again, never WHETHER something is true, and it never touches a write of this device's own (engine.mjs gives it only the repair path).
//
// WHY. Two paths re-send. `bridge()` (vendor/pharos/transport.mjs) lists the destination and re-copies every NAME the union has and the destination does not list, on every pass, from every
// device, reading it from another route first. And `deliver()` (engine.mjs) lists the route, finds none of this device's own entries held there, and PUBLISHES THEM AGAIN AS A NEW SEGMENT
// UNDER A NEW NAME, every pass (found 2026-12-10 when a per-name ladder did nothing: the names are never the same twice). A route that takes a write and never shows it (a relay that drops
// one household's names, a shelf that is refusing, a box nobody can list) is fed all of it, again and again, and its storage grows with copies. So the ladder keeps two ledgers: NAMES
// put on a route (for `bridge()`), and ENTRIES sent to a route (for `deliver()`). Modelled in commons-sim.mjs (24 seeds, exploratory): about 8,000 re-sends per entry, with a ladder about 170.
//
// THE LADDER (graduated sanctions, Ostrom's fifth principle; each rung local, none global):
//   1. a name, or an entry, is sent to a route at once the FIRST time, as today.  (nothing changes for a route that works, and a write is never delayed: only a RE-send waits)
//   2. it did not show: the next send waits 2 passes, then 4, 8, 16, never past the ceiling.   (slow)
//   3. it has been sent `suspectAfter` times and still does not show: the route is NOTED as suspect for this device. (a flag to look at, nothing is withheld by it)
//   4. it shows (the route took it after all, or caught up): its record is gone. Forgiveness is by the facts: no timer, no vote.
// A lagging shelf shows each name some passes late, so its records clear on their own and it is never held back for long; a shelf that really lost a piece is sent it again at once, because
// a name that once showed has no record. Nothing here ever STOPS a send: the longest wait is `ceiling` passes, so a repair is never more than that late.
//
// ONLY A TIMER-DRIVEN PASS is engaged (engine.mjs calls `begin(true)`). A pass someone asked for is `begin(false)`: the ladder lets everything through, as it always did.
//
// WHAT IT DOES NOT DO (named, not hidden): it does not limit a suspect route to one send per visit (the model's "canary"). That would slow legitimate repairs on a route that refuses only some
// names, which is availability traded for the last ninefold saving; it waits for a measurement. It does not look at WHY a put failed: a put that throws is the route saying no, and is the
// engine's own business (507 never retried smaller). Nothing is kept past a restart, and nothing leaves this device.
//
// TYPED GAPS (ours, not measured on real traffic): `ceiling` is commons-pace.mjs's 16; `suspectAfter` 3 is route-memory.mjs's STREAK 2 plus the first send; the cap on records is a memory bound.
import { CEILING } from './commons-pace.mjs';
export const SUSPECT_AFTER = 3;
export const RECORDS = 256, ENTRIES = 4096;

export function makeLadder({ ceiling = CEILING, suspectAfter = SUSPECT_AFTER, records = RECORDS, entries = ENTRIES } = {}) {
  const routes = new Map(), sent = new Map();   // uri -> Map<name, { n, next }>;  uri -> Map<entry id, { n, next }>
  let now = 0, engaged = false;
  const of = (uri) => { let r = routes.get(uri); if (!r) routes.set(uri, r = new Map()); return r; };
  const ofSent = (uri) => { let r = sent.get(uri); if (!r) sent.set(uri, r = new Map()); return r; };
  const bump = (m, key, cap) => { let rec = m.get(key); if (!rec) { rec = { n: 0, next: 0 }; m.set(key, rec); if (m.size > cap) m.delete(m.keys().next().value); } rec.n++; rec.next = now + Math.min(ceiling, 2 ** rec.n); };
  const waiting = (rec) => rec.next > now;
  return {
    /** a pass begins. Only a timer-driven pass (`engage` true) is counted and may hold anything back; a pass someone asked for is let through whole. */
    begin(engage = true) { engaged = !!engage; if (engaged) now++; return now; },
    get engaged() { return engaged; },
    /** a put of `name` on this route went through: count it, and set how long until it may be sent again */
    pushed(uri, name) { bump(of(uri), name, records); },
    /** this device sent these entries to this route in a segment (deliver): the first time is free, a re-send of an entry that has not shown waits */
    sentEntries(uri, ids) { const r = ofSent(uri); for (const id of ids) bump(r, id, entries); },
    /** this route's own listing shows these entries (the ids of the segments of this device it lists): they are held, their records are gone */
    shown(uri, held) { const r = sent.get(uri); if (!r || !r.size) return; for (const id of [...r.keys()]) if (held.has(id)) r.delete(id); },
    /** is this entry waiting out a wait on this route right now? Always false for a pass someone asked for. */
    waitingEntry(uri, id) { if (!engaged) return false; const r = sent.get(uri), rec = r && r.get(id); return !!rec && rec.next > now; },
    /** this route listed `names`: every name with a record that is among them has shown, so its record is gone */
    listed(uri, names) {
      const r = routes.get(uri); if (!r || !r.size) return;
      const set = new Set(names); for (const name of [...r.keys()]) if (set.has(name)) r.delete(name);
    },
    /** is this route suspect for this device: some name has been sent `suspectAfter` times and still does not show? Derived, not stored, so it clears when the names show or the records go. */
    suspect(uri) { for (const m of [routes.get(uri), sent.get(uri)]) if (m) for (const rec of m.values()) if (rec.n >= suspectAfter) return true; return false; },
    /** the names on this route that are waiting out a wait right now */
    held(uri) { const r = routes.get(uri); if (!r) return []; return [...r].filter(([, rec]) => waiting(rec)).map(([name]) => name); },
    /**
     * the destination as the repair path should see it: a carrier whose `list()` also names the names that are waiting, as if the route held them, so `bridge()` neither reads them
     * from another route nor sends them. Everything else (get, putNew, and any other method of the carrier) is the carrier's own. A list that fails fails as before.
     */
    gate(uri, carrier) {
      const self = this; if (!engaged) return carrier;
      return Object.create(carrier, { list: { value: async () => { const real = await carrier.list(); const held = self.held(uri); if (!held.length) return real; const have = new Set(real); return [...real, ...held.filter((n) => !have.has(n))]; }, enumerable: true } });
    },
    drop(uri) { routes.delete(uri); sent.delete(uri); },
    get ceiling() { return ceiling; },
    get passes() { return now; },
    /** one row per route, for this device's own eyes: how many names are waiting, the most sends of one name, and whether it is noted as suspect */
    state() { const out = []; for (const uri of new Set([...routes.keys(), ...sent.keys()])) { const a = [...(routes.get(uri) || new Map()).values(), ...(sent.get(uri) || new Map()).values()]; out.push({ uri, waiting: a.filter(waiting).length, records: a.length, worst: Math.max(0, ...a.map((x) => x.n)), suspect: this.suspect(uri) }); } return out; },
    size() { let n = 0; for (const r of routes.values()) n += 1 + r.size; for (const r of sent.values()) n += 1 + r.size; return n; },
  };
}
