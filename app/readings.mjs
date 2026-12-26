// readings.mjs: what Elinor's readings are kept in: this Foldbase's own device store, sealed under the device's key (vendor/pharos/browser-store.mjs), never a plain file and never in the log, so no other device has them.
//
// A store of secrets has no way to list or delete, so there is a fixed number of places (`reading-0` ...) and one list of what is in them (`readings`). The reading asked for longest ago gives its place up, and one let go is
// written over with nothing. The names of the places say nothing of what is in them.
//
// `secrets`: { get(name), put(name, bytes) }.
const SLOTS = 24;            // typed gap: a hand-set number of readings kept
const LARGEST = 2_000_000;   // typed gap: a hand-set size over which a reading is not kept and is made again when asked for
const td = new TextDecoder(), te = new TextEncoder();

export function makeReadings(secrets, { slots = SLOTS, largest = LARGEST } = {}) {
  let list = null, turn = Promise.resolve();
  const json = async (name) => { try { const v = await secrets.get(name); return v && v.length ? JSON.parse(td.decode(v)) : null; } catch { return null; } };   // unreadable: as if it were not there, and read again
  const open = async () => (list ||= { kept: [], notes: {}, ...(await json('readings')) });
  const save = () => secrets.put('readings', te.encode(JSON.stringify(list)));
  const inTurn = (f) => { const p = turn.then(f, f); turn = p.catch(() => {}); return p; };
  const drop = async (which) => { const gone = list.kept.filter(which); if (!gone.length) return 0; list.kept = list.kept.filter((k) => !gone.includes(k)); for (const k of gone) await secrets.put(`reading-${k.slot}`, new Uint8Array(0)); await save(); return gone.length; };
  return {
    /** a kept reading, by the hash of the text it is of */
    get: (key) => inTurn(async () => { await open(); const k = list.kept.find((x) => x.key === key); if (!k) return null; const v = await json(`reading-${k.slot}`); if (v) { list.kept = [...list.kept.filter((x) => x !== k), k]; } return v; }),
    /** keep one. `of`: whose it is ("doc:…", "file:…", "web"), so it can be let go with the thing it was read from */
    put: (key, of, value) => inTurn(async () => {
      await open(); const bytes = te.encode(JSON.stringify(value)); if (bytes.length > largest) return false;
      const old = list.kept.find((x) => x.key === key), used = new Set(list.kept.map((x) => x.slot)); let slot = old ? old.slot : 0; if (!old) { while (used.has(slot)) slot++; if (slot >= slots) slot = list.kept.shift().slot; }
      await secrets.put(`reading-${slot}`, bytes); list.kept = [...list.kept.filter((x) => x.key !== key && x.slot !== slot), { key, of, slot }]; await save(); return true;
    }),
    /** let go of those `which` says yes to, by whose they are */
    forget: (which) => inTurn(async () => { await open(); return drop((k) => which(k.of)); }),
    /** which readings are kept of a thing: their keys, the latest last */
    of: (id) => inTurn(async () => (await open()).kept.filter((k) => k.of === id).map((k) => k.key)),
    /** a small list beside the readings (the pages remembered, the names confirmed) */
    note: (name) => inTurn(async () => (await open()).notes[name] ?? null),
    keepNote: (name, value) => inTurn(async () => { await open(); list.notes[name] = value; await save(); }),
  };
}
