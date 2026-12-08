// cache.mjs: sealed pieces kept on this device, and which to drop when there is no room. It holds exactly the bytes a route holds, so nothing in it can
// be read without the space key. Objects are never rewritten on a route, so a kept one never goes stale: it is dropped for room, or purged because its
// file was deleted.
//
// The ACTIVATION INDEX beside it records only which object was read and how long ago. An object's activation is the number of times it was read, each
// read counting less the longer ago it was: it halves every `halfLife`. TIME PASSES ONLY WHEN SOMETHING IS READ AGAIN (the difference clock of
// facade/SIG.md): a first read of something new ages nothing, so one pass over a long film does not push out what is returned to. The half life comes
// from the reads: the gap that most of the recent gaps between two reads of the same object are under (`quantile`); with fewer than 5 gaps nothing
// fades. Lose the index and the pieces are still good. It says what was read, so it stays on this device.
//
//   const cache = sealedCache({ store: memoryStore(), budget: 64e6 });
//   const space = await openSpace({ ..., cache });          // space.openRemoteFile() now reads through it
//   cache.pin(hash); cache.unpin(hash); await cache.purge(hash); cache.report()

const GAPS = 512, REMEMBERED = 4;   // typed gaps: how many recent gaps the quantile is taken over, and how many dropped objects are remembered per kept one

export function activationIndex({ halfLife, quantile = 0.99 } = {}) {   // typed gap: the 0.99, chosen on one simulated record of reads and checked on one other
  let now = 0, half = halfLife || Infinity;
  const items = new Map(), gaps = [];   // name -> { score, at }
  const value = (name) => { const x = items.get(name); return x ? x.score * 2 ** (-(now - x.at) / half) : 0; };
  return {
    value,
    halfLife: () => half,
    /** one read of `name`. Time moves on by one only if it was read before */
    read(name) {
      const x = items.get(name);
      if (!x) { items.set(name, { score: 1, at: now }); return; }
      now++;
      gaps.push(now - x.at); if (gaps.length > GAPS) gaps.shift();
      if (!halfLife && gaps.length >= 5 && now % 16 === 0) half = [...gaps].sort((a, b) => a - b)[Math.min(gaps.length - 1, Math.floor(gaps.length * quantile))];   // typed gaps: the 5 gaps before anything fades, and recomputing every 16 reads
      x.score = x.score * 2 ** (-(now - x.at) / half) + 1; x.at = now;
    },
    forget(name) { items.delete(name); },
    /** keep the memory of dropped objects bounded: the faintest go first */
    trim(kept) {
      const most = Math.max(256, kept * (REMEMBERED + 1));   // typed gaps: the 256 floor, and the quarter of slack before trimming
      if (items.size <= most * 1.25) return;
      for (const [n] of [...items.keys()].map((n) => [n, value(n)]).sort((a, b) => a[1] - b[1]).slice(0, items.size - most)) items.delete(n);
    },
    toJSON: () => ({ now, half: Number.isFinite(half) ? half : null, gaps, items: [...items] }),
    load(saved) { if (!saved) return; now = saved.now; half = halfLife || saved.half || Infinity; gaps.splice(0, gaps.length, ...saved.gaps); items.clear(); for (const [n, x] of saved.items) items.set(n, { ...x }); },
  };
}

/** a place for the kept objects: get / put / delete. This one is memory; a folder or a browser database has the same three. */
export function memoryStore() {
  const held = new Map();
  return { get: async (n) => held.get(n) || null, put: async (n, b) => { held.set(n, b); }, delete: async (n) => { held.delete(n); }, held };
}

export function sealedCache({ store = memoryStore(), budget = Infinity, index = activationIndex() } = {}) {
  const kept = new Map(), pinned = new Set();   // name -> { size, file }
  let used = 0, hits = 0, misses = 0, fetched = 0, dropped = 0, changed = () => {};
  const drop = async (name) => { const k = kept.get(name); if (!k) return; kept.delete(name); used -= k.size; await store.delete(name); };
  async function makeRoom() {
    if (used <= budget) return;
    const order = [...kept].filter(([, k]) => !pinned.has(k.file)).map(([n]) => [n, index.value(n)]).sort((a, b) => a[1] - b[1]);
    for (const [n] of order) { if (used <= budget) break; await drop(n); dropped++; }
    index.trim(kept.size);
  }
  const keep = async (name, bytes, file) => {
    if (kept.has(name)) return;
    kept.set(name, { size: bytes.length, file }); used += bytes.length; await store.put(name, bytes); await makeRoom();
  };
  return {
    index,
    /** a carrier that answers from what is kept, and keeps what it fetches. `file` says which file the objects belong to */
    carrier(inner, file) {
      return {
        list: () => inner.list(),
        putNew: (n, b) => inner.putNew(n, b),
        async get(name) {
          index.read(name); changed();
          const here = kept.has(name) && await store.get(name);
          if (here) { hits++; return here; }
          if (kept.has(name)) await drop(name);   // the store lost it
          const bytes = await inner.get(name);
          if (!bytes) return bytes;
          misses++; fetched += bytes.length; await keep(name, bytes, file);
          return bytes;
        },
        forget: async (n) => { await drop(n); await inner.forget?.(n); },   // for a reader that found the object damaged
      };
    },
    /** never drop this file's objects for room (they are still purged if it is deleted) */
    pin(file) { pinned.add(file); changed(); },
    async unpin(file) { pinned.delete(file); await makeRoom(); changed(); },
    /** the file was deleted: remove every object of it, and the memory of having read them */
    async purge(file) { pinned.delete(file); let n = 0; for (const [name, k] of [...kept]) if (k.file === file) { await drop(name); index.forget(name); n++; } changed(); return n; },
    /** the reading history and what is kept, to be put back after a restart; `onChange` is told when there is something new to save */
    snapshot: () => ({ index: index.toJSON(), kept: [...kept], pinned: [...pinned] }),
    restore(saved) { if (!saved) return; index.load(saved.index); for (const [n, k] of saved.kept) if (!kept.has(n)) { kept.set(n, k); used += k.size; } for (const f of saved.pinned) pinned.add(f); },
    onChange(f) { changed = f; },
    report: () => ({ objects: kept.size, bytes: used, budget, hits, misses, fetched, dropped, halfLife: index.halfLife() }),
  };
}

const SAVE_MS = 2000;   // typed gap: how long after a read the history is written down
/** the same, kept in this browser's own database: the sealed pieces and, beside them, the reading history, so both outlive a reload */
export async function browserCache({ name, budget = 256e6 } = {}) {   // typed gap: the room taken on this device
  const db = await new Promise((res, rej) => { const q = indexedDB.open(name, 1); q.onupgradeneeded = () => q.result.createObjectStore('o'); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
  const run = (mode, f) => new Promise((res, rej) => { const tx = db.transaction('o', mode), q = f(tx.objectStore('o')); tx.oncomplete = () => res(q.result); tx.onerror = tx.onabort = () => rej(tx.error); });
  const store = { get: async (n) => (await run('readonly', (o) => o.get(n))) || null, put: (n, b) => run('readwrite', (o) => o.put(b, n)), delete: (n) => run('readwrite', (o) => o.delete(n)) };
  const cache = sealedCache({ store, budget });
  cache.restore(await store.get('#history'));
  let waiting = 0;
  cache.onChange(() => { waiting = waiting || setTimeout(() => { waiting = 0; store.put('#history', cache.snapshot()).catch(() => {}); }, SAVE_MS); });
  return cache;
}
