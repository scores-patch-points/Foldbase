// place-care.mjs: WHEN the sweep runs in the app. sweep.mjs does the round trip and says what a place is; this decides when it is asked, and keeps what it found.
//
//   first start   every place this device can reach and has never swept is swept once, after the first pass that got an answer (so the device is online). What was found is kept, so a restart sweeps nothing.
//   a new place   one that appears later with no reading (added on another device and learned from the log, or a phone nearby met for the first time) is swept once, the same way.
//   added         a place the person adds here is swept at once, whatever was known of it before (`added`).
//   signed in     a place the person has just signed in to is swept again (`signedIn`), and so are the places a sign-in reaches that are not routes of the space (handed in as { name, carrier }).
// WHAT THE PERSON IS TOLD. After a sweep they asked for by adding or signing in, `onChecked` hears one line per place, in plain words (`wordsFor`), empty when the place held what it was given. A place whose last
// reading says it does not hold things keeps that line beside it (`row`), until a later round trip comes back right. "Did not answer" is told once and not kept: whether a place answers is already shown, live.
// One sweep at a time, in the order asked. Nothing here writes to the log or sends anything but the canary; the readings are this device's own (sweepMemory, in the store's secret `sweep`).
//
// A phone nearby is asked under a name of the `blob/` form: that is the only form its link fetches back from the other phone (nearby.mjs peerCarrier). It has no delete, so what is put there stays, the smallest size only.
import { sweep, sweepMemory, placesFrom, asPlace } from './sweep.mjs';
import { sha256 } from './vendor/pharos/core.mjs';

const te = new TextEncoder();
/** what a reading means to a person, or '' when there is nothing to say. `name` is what the place is called on screen. */
export function wordsFor(reading, name) {
  const at = name || 'That place', no = 'Don\u2019t count on it to keep anything.';
  switch (reading && reading.class) {
    case 'lying': return reading.why === 'absent-after-write' ? `${at} took a copy and then did not have it. ${no}` : reading.why === 'name-taken' ? `${at} gave an answer that cannot be true. ${no}` : `${at} gave back something different from what it was given. ${no}`;
    case 'full': return `${at} is full, so it can\u2019t keep a copy.`;
    case 'refused': return reading.why === 'owner-key' ? `${at} only takes copies from its owner.` : reading.why === 'no-pass' ? `${at} would not let this device in.` : `${at} would not take a copy.`;
    case 'unreachable': return `${at} did not answer, so it could not be checked.`;
    default: return '';
  }
}
const hex = (u) => [...u].map((b) => b.toString(16).padStart(2, '0')).join('');
const NEARBY = 'nearby:';
const nearbyShelf = (raw) => {
  const at = (n) => `blob/${hex(sha256(te.encode(`eodb-canary-name/1|${n}`)))}`;
  return { putNew: (n, b) => raw.putNew(at(n), b), get: (n) => raw.get(at(n)) };
};
/** the places to sweep out of the routes as the engine builds them ([{ uri, raw, direct, live }]): what sweep.mjs takes, and a phone nearby through nearbyShelf */
export function placesOf(routes) {
  const list = routes || [], out = placesFrom(list.filter((r) => r && !r.live && !r.direct)).places;
  for (const r of list) if (r && r.live && !r.direct && r.raw && String(r.uri).startsWith(NEARBY)) out.push({ uri: r.uri, shelf: nearbyShelf(r.raw) });
  return out;
}

/**
 * `routes()` -> the engine's routes, made fresh; `passMs` -> the engine's pass length; `keep` -> { load, save } for this device's secret; `stopped()` -> the space is closing.
 * `sweepWith` is handed to sweep() as it is (a clock, a source of chance, a sleep): for tests.
 */
export function makePlaceCare({ routes, passMs, keep = null, stopped = () => false, label = (uri) => uri, sweepWith = {} }) {
  const memory = sweepMemory({ keep });
  memory.hydrate();
  const listeners = new Set();
  const claimed = new Set();   // place ids this run of the app has already taken on: a place is not queued twice by two passes
  let queue = Promise.resolve(), looking = false;
  const idOf = (uri) => asPlace({ uri }).id;
  const after = (job) => (queue = queue.then(job).catch(() => { /* a sweep that could not run says nothing about any place: nothing is kept and nothing is told */ }));
  const run = async (places, asked) => {
    if (stopped() || !places.length) return null;
    const out = await sweep({ passMs, stop: stopped, memory, ...sweepWith, places });
    if (asked && !stopped()) for (const p of places) {
      const { id, label: given } = asPlace(p);
      // a place with no reading from this sweep was being waited out: it had not answered
      const r = out.readings.find((x) => x.id === id) || { class: 'unreachable', why: 'no answer' }, name = p.uri ? (p.uri.startsWith(NEARBY) ? 'The phone nearby' : label(p.uri)) : given;
      const said = { uri: p.uri || null, name, class: r.class, why: r.why, words: wordsFor(r, name) };
      for (const f of [...listeners]) { try { f(said); } catch (e) { /* a listener must not stop the others */ } }
    }
    return out;
  };
  const ofUri = (uri) => async () => {
    await memory.hydrate();
    await run(placesOf(await routes()).filter((p) => p.uri === uri), true);
  };
  return {
    memory,
    /** hear what a sweep the person asked for found, one call per place: { uri, name, class, why, words }. Returns how to stop. */
    onChecked(f) { listeners.add(f); return () => listeners.delete(f); },
    /** for a row of places: nothing, or { check: { class, words } } when the last round trip at this address says the place does not hold what it is given */
    row(uri) {
      const r = memory.last(idOf(uri));
      return r && (r.class === 'lying' || r.class === 'full' || r.class === 'refused') ? { check: { class: r.class, words: wordsFor(r, label(uri)) } } : {};
    },
    /** a pass that got an answer has finished, over these routes: sweep the places among them that have no reading yet */
    look(passRoutes) {
      if (looking || stopped()) return queue;
      const maybe = placesOf(passRoutes).filter((p) => !claimed.has(idOf(p.uri)));
      if (!maybe.length) return queue;
      looking = true;
      return after(async () => {
        try {
          await memory.hydrate();
          const fresh = [];
          for (const p of maybe) { const id = idOf(p.uri); if (claimed.has(id)) continue; claimed.add(id); if (!memory.last(id)) fresh.push(p); }
          await run(fresh, false);
        } finally { looking = false; }
      });
    },
    /** the person added this place, here */
    added(uri) { claimed.add(idOf(uri)); return after(ofUri(uri)); },
    /** the person signed in: to a place of the space (its address), or to an account whose places are handed in ({ places: [{ name, carrier }] }) */
    signedIn(what) {
      if (typeof what === 'string') { claimed.add(idOf(what)); return after(ofUri(what)); }
      const handed = what && Array.isArray(what.places) ? what.places : [];
      return after(async () => { await memory.hydrate(); await run(handed, true); });
    },
    /** resolves when nothing is waiting to be swept */
    async settled() { for (let was = null; was !== queue;) { was = queue; await was; } },
  };
}
