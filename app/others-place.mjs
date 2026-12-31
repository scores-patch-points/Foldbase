// others-place.mjs: other people's devices as a place for a space's sealed pieces (`others:devices`): list / get / putNew / del, as any place. Each piece is kept by WANT of them, and put with another when one is gone.
//
// WHAT A HOLDER SEES: that some box holds so many pieces, each one of four sizes, and when they came. The box, every name and every seal are made for that holder alone, so two holders who compare what they have find
// nothing alike, and one who has all the bytes of all of them cannot sort them. (One holder can tell the pieces of its own box are one sender's; and it sees that sender's network address.)
// FINDING THEM AGAIN needs the space's secret and nothing else: it gives the box and the names at each holder. Which holders there are is told in a sealed piece at every one of them (BOOK), and any device of the space
// that finds one finds all. A holder chosen by one device is likely chosen by the next, too: they are ranked by the secret.
// WHAT IT CANNOT PROMISE: holders are strangers' devices and go. A piece is only as safe as the others of its copies, and the devices of the space keep theirs. A piece taken back is let go by a holder that is honest.
// The engine never waits for a stranger: what is put is kept here until it is placed, and what is listed is what was last seen.
// Typed gaps, hand-set: the numbers below.
import { holderClient, sha, boxOf } from './others-hold.mjs';
import { sha256 } from './vendor/noble-secp256k1/hashes/sha2.js';
import { nameSealer } from './net.mjs';

const KB = 1024, DAY = 86_400_000, te = new TextEncoder(), td = new TextDecoder();
export const SIZES = [16 * KB, 64 * KB, 256 * KB, 1024 * KB], OVER = 32, MOST = SIZES.at(-1) - OVER;   // OVER: iv 12, tag 16, length 4
const WANT = 3, HOLDERS = 6, LOOK_MS = 60_000, REST_MS = 10 * 60_000, SOON_MS = 1500, GONE_MS = 3 * DAY, RENEW_DAYS = 10, OUTBOX = 64 * KB * KB, GET_MS = 15_000, FIRST_MS = 40_000, AT_ONCE = 4, A_LOOK = 200;
const BOOK = '~holders-', PAD = 128;
const err = (status, message) => Object.assign(new Error(message), { status });
const isId = (s) => typeof s === 'string' && /^[0-9a-f]{64}$/.test(s);   // regex-ok: a key's hex format

/** what goes to one holder: seals and names of its own */
export function sealsFor(secret, id) {
  const names = nameSealer(sha(`foldbase-others/1|names|${secret}`)); let key = null;
  const aes = () => (key ||= crypto.subtle.importKey('raw', sha256(te.encode(`foldbase-others/1|seal|${secret}|${id}`)), 'AES-GCM', false, ['encrypt', 'decrypt']));
  return {
    pass: sha(`foldbase-others/1|pass|${secret}|${id}`),
    name: async (n) => (await names.seal('seg', id, n.padEnd(PAD))).slice(3),
    plain: async (w) => { const n = await names.open('seg', id, `s1/${w}`); return n === null ? null : n.trimEnd(); },
    async seal(w, bytes) {
      const size = SIZES.find((s) => s - OVER >= bytes.length); if (!size) throw err(413, 'too large for one piece');
      const p = new Uint8Array(size - 28), iv = crypto.getRandomValues(new Uint8Array(12)), out = new Uint8Array(size); new DataView(p.buffer).setUint32(0, bytes.length); p.set(bytes, 4);
      out.set(iv); out.set(new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: te.encode(w) }, await aes(), p)), 12); return out;
    },
    async open(w, u) { try { const p = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: u.subarray(0, 12), additionalData: te.encode(w) }, await aes(), u.subarray(12))), n = new DataView(p.buffer).getUint32(0); return n <= p.length - 4 ? p.slice(4, 4 + n) : null; } catch { return null; } },
  };
}

/** `secret()`: the space's, 64 hex characters, or null while there is none. `meet`: others-meet.mjs. `backend`: a store of this place's own. `own()`: this device's own holding, { id, back(box) }, or null; `back` gives the key it answers under for that box alone */
export function othersPlace({ secret, meet, backend, own = () => null, want = WANT, most = HOLDERS, lookMs = LOOK_MS, restMs = REST_MS, soonMs = SOON_MS, goneMs = GONE_MS, now = Date.now, log = () => {} } = {}) {
  let S = null, loading = null, saving = Promise.resolve(), looking = null, timer = null, over = false, foundAt = -Infinity, boxed = 0, said = '';
  const calling = new Map(), lines = new Map();   // holder -> { line, seals } being held open
  const hash = (n) => sha(`foldbase-others-outbox/1|${n}`).slice(0, 40);
  const save = () => { const v = { mark: S.mark, read: S.read, holders: Object.fromEntries([...S.holders].map(([id, h]) => [id, { ...h, has: Object.fromEntries(h.has) }])) }; return (saving = saving.catch(() => {}).then(() => backend.putMeta('state', v))); };
  /** the state under the secret there is now. A new secret (a device was removed) begins again: what is under the old one ends by itself */
  async function ready() {
    const s = await secret(); if (!isId(s)) throw err(503, 'not ready yet'); if (S && S.secret === s) return S;
    return (loading ||= (async () => {
      const mark = sha(`foldbase-others-mark/1|${s}`), had = await backend.getMeta('state'), same = had && had.mark === mark;
      const keys = await backend.metaKeys(), out = new Map(), gone = new Map();
      for (const k of keys) if (k.startsWith('out|') || k.startsWith('gone|')) { if (!same) await backend.deleteMeta(k); else if (k[0] === 'o') out.set(k.slice(4), await backend.getMeta(k)); else gone.set(k.slice(5), await backend.getMeta(k)); }
      if (had && !same) for (const x of await backend.streams()) await backend.deleteStream(x);
      for (const l of lines.values()) l.line.close(); lines.clear();
      S = { secret: s, mark, holders: new Map(same ? Object.entries(had.holders).map(([id, h]) => [id, { ...h, has: new Map(Object.entries(h.has)) }]) : []), out, gone, read: same ? had.read || [] : [] };
      boxed = [...S.out.values()].reduce((a, b) => a + b, 0); if (!same) await save(); return S;
    })().finally(() => { loading = null; }));
  }
  const alive = () => [...S.holders].filter(([, h]) => !h.dropped), having = (n) => alive().filter(([, h]) => h.has.has(n)).map(([id]) => id);
  const outGet = async (n) => { if (!S.out.has(n)) return null; const [c] = await backend.chunks(hash(n)); if (!c) return null; return new Uint8Array(c.record.ct); };
  const outDrop = async (n) => { if (!S.out.has(n)) return; boxed -= S.out.get(n); S.out.delete(n); await backend.deleteMeta(`out|${n}`); await backend.deleteStream(hash(n)); };
  const outPut = async (n, bytes) => { const u = new Uint8Array(12 + bytes.length); u.set(bytes, 12); await backend.putChunk(hash(n), 1, { iv: u.slice(0, 12), ct: u.slice(12) }, { replace: true }); await backend.putMeta(`out|${n}`, bytes.length); S.out.set(n, bytes.length); boxed += bytes.length; };
  const goneSet = (n, g) => { S.gone.set(n, g); return backend.putMeta(`gone|${n}`, g); }, goneDrop = (n) => { S.gone.delete(n); return backend.deleteMeta(`gone|${n}`); }, waiting = () => S.out.size + [...S.gone.values()].filter((g) => g.ids.length).length;   // { ids: who may still have it, at }   // a record there has an iv; these are sealed already, so it is zeros

  const lineTo = (id) => { const had = lines.get(id); if (had && had.line.open) return Promise.resolve(had); lines.delete(id); if (!calling.has(id)) calling.set(id, reach(id).finally(() => calling.delete(id))); return calling.get(id); };   // one line to one holder
  async function reach(id) {
    const seals = sealsFor(S.secret, id), mine = own(), back = mine ? await mine.back(boxOf(seals.pass)) : undefined;
    const line = holderClient(await meet.call(id)); try { await line.hi(seals.pass, back); } catch (e) { line.close(); throw e; }
    if (over) { line.close(); throw err(503, 'closed'); } const x = { line, seals }; lines.set(id, x); return x;
  }
  /** what one holder has now, in the space's own names */
  async function ask(id) {
    const h = S.holders.get(id), { line, seals } = await lineTo(id), has = new Map();
    for (const [w, days] of await line.list()) { const n = await seals.plain(w); if (n) has.set(n, days); }
    h.has = has; h.seen = now(); h.tries = 0;
    // it says it has them: one, drawn at random, is read. A holder that has lost it, or never had it, is not believed about it, and twice is enough
    const names = [...has.keys()], n = names[Math.floor(Math.random() * names.length)];
    if (n) { const w = await seals.name(n), u = await line.get(w); if (!u || !await seals.open(w, u)) { h.bad = (h.bad || 0) + 1; h.has.delete(n); await line.del(w).catch(() => {}); if (h.bad >= 2) h.dropped = now(); } }
  }
  async function putAt(id, n, bytes) {
    const { line, seals } = await lineTo(id), w = await seals.name(n), h = S.holders.get(id);
    try { await line.put(w, await seals.seal(w, bytes)); } catch (e) { if (e.code === 'EXISTS') { h.has.set(n, h.has.get(n) ?? RENEW_DAYS); return; } if (['FULL', 'LATER', 'WORK'].includes(e.code)) h.full = now(); throw e; }
    h.has.set(n, 99);
  }
  const readAt = async (id, n) => { const { line, seals } = await lineTo(id), w = await seals.name(n), u = await line.get(w); return u && seals.open(w, u); };
  const bytesOf = async (n) => { const here = await outGet(n); if (here) return here; for (const id of having(n)) { try { const b = await readAt(id, n); if (b) return b; } catch (e) { log(e.message); } } return null; };
  const add = (id) => { const h = S.holders.get(id); if (h && h.dropped && h.seen && !(h.bad >= 2)) { h.dropped = 0; h.lost = 0; return; }   // one that was away and is back
    if (isId(id) && id !== own()?.id && !S.holders.has(id)) S.holders.set(id, { has: new Map(), seen: 0, tries: 0, since: now() }); };
  const each = async (list, f) => { const q = [...list]; await Promise.all(Array.from({ length: AT_ONCE }, async () => { while (q.length && !over) await f(q.shift()); })); };
  const quiet = (p) => p.catch((e) => { said = e.message; log(e.message); });

  async function look() {
    await ready(); const T = now();
    let heard = false; for (const [id, h] of S.holders) if (h.dropped && T - h.dropped > 30 * DAY) S.holders.delete(id);
    if (alive().length < most && T - foundAt >= Math.min(restMs, lookMs * 5)) {
      foundAt = T; const got = await meet.find().catch((e) => { said = e.message; return []; }); heard = got.length > 0;
      for (const x of got.map((o) => ({ id: o.id, r: sha(`${S.secret}|${o.id}`) })).sort((a, b) => (a.r < b.r ? -1 : 1))) { if (alive().length >= most) break; add(x.id); }
    }
    await each(alive().map(([id]) => id), (id) => quiet(ask(id).catch((e) => { const h = S.holders.get(id); h.tries++; throw e; })));
    // one that does not answer while others do is counted from then; after days of it, it is gone. Never when nobody answers: then it is this device that is cut off, or was off itself
    if (heard || alive().some(([, h]) => h.seen >= T)) for (const [, h] of alive()) if (h.seen >= T) h.lost = 0; else { h.lost ||= T; if (T - h.lost > goneMs || (!h.seen && h.tries >= 3)) { h.dropped = T; h.has.clear(); } }
    // the books of the space's other devices: holders this one did not know
    for (const [id, h] of alive()) if (h.seen >= T) for (const n of h.has.keys()) if (n.startsWith(BOOK) && !S.read.includes(n)) { try { const l = JSON.parse(td.decode(await readAt(id, n) || te.encode('[]'))); for (const x of Array.isArray(l) ? l.slice(0, 2 * most) : []) if (S.holders.size < 4 * most) add(x); S.read = [...S.read, n].slice(-50); } catch (e) { log(e.message); } }
    await each(alive().filter(([, h]) => !h.seen).map(([id]) => id), (id) => quiet(ask(id).catch((e) => { S.holders.get(id).tries++; throw e; })));
    // taken back. It is remembered for longer than any holder keeps a piece: one that was off, and comes back with it, is asked then, and it is not placed again from there
    for (const [n, g] of [...S.gone]) { const left = [], ids = [...new Set([...g.ids, ...having(n)])]; if (!ids.length) { if (now() - g.at > 35 * DAY) await goneDrop(n); continue; } await each(ids, async (id) => { try { const { line, seals } = await lineTo(id); await line.del(await seals.name(n)); S.holders.get(id)?.has.delete(n); } catch { if (S.holders.get(id) && !S.holders.get(id).dropped) left.push(id); } }); await goneSet(n, { ids: left, at: g.at }); }
    // placed, and placed again where a copy has gone
    const up = () => alive().filter(([, h]) => h.seen >= T && !(h.full && now() - h.full < 3600_000)).map(([id]) => id);
    const names = new Set([...S.out.keys(), ...alive().flatMap(([, h]) => [...h.has.keys()])]); let left = A_LOOK, more = false, placed = 0;
    await each([...names].filter((n) => !n.startsWith(BOOK) && !S.gone.has(n)), async (n) => {
      let has = having(n); if (has.length < want) {
        const to = up().filter((id) => !has.includes(id)).map((id) => ({ id, r: sha(`${id}|${n}`) })).sort((a, b) => (a.r < b.r ? -1 : 1));
        if (to.length) { if (left-- <= 0) { more = true; return; } const b = await bytesOf(n); if (b) for (const { id } of to) { if (S.gone.has(n)) return; await quiet(putAt(id, n, b).then(() => { placed++; })); if (having(n).length >= want) break; } }
        has = having(n);
      }
      if (has.length >= want) await outDrop(n);
      // near its end somewhere: left there again, one place at a time, so that the others stand meanwhile
      const old = has.find((id) => S.holders.get(id).has.get(n) <= RENEW_DAYS && up().includes(id)); if (old && has.length > 1 && left-- > 0) await quiet((async () => { const b = await bytesOf(n); if (!b) return; const { line, seals } = await lineTo(old); await line.del(await seals.name(n)); S.holders.get(old).has.delete(n); await putAt(old, n, b); })());
    });
    // this device's book, where it is not yet
    const ids = alive().filter(([, h]) => h.seen).map(([id]) => id).sort(), book = `${BOOK}${sha(ids.join()).slice(0, 16)}`;
    if (ids.length) for (const id of up()) { const h = S.holders.get(id); if (!h.has.has(book)) await quiet(putAt(id, book, te.encode(JSON.stringify(ids)))); for (const n of [...h.has.keys()]) if (n.startsWith(BOOK) && n !== book && S.read.includes(n) && h.has.get(n) < 25) await quiet(lineTo(id).then(async ({ line, seals }) => { await line.del(await seals.name(n)); h.has.delete(n); })); }
    await save(); if (!waiting()) said = ''; return more && placed > 0;
  }
  const run = () => (looking ||= look().catch((e) => { said = e.message; log(e.message); }).then((more) => { looking = null; next(more ? 0 : S && waiting() ? lookMs : restMs); }));
  function next(ms) { if (over) return; clearTimeout(timer); timer = setTimeout(run, ms); timer.unref?.(); }
  const soon = () => { if (!looking) next(soonMs); else looking.then(() => next(soonMs)); };
  next(soonMs);
  return {
    maxFile: 4 * KB * KB,   // a larger file does not go to strangers: it goes by the other places
    async list() {
      await ready();
      // a device that has the key and nothing else yet (a new one, or one after a loss) waits for the first look: to say "nothing is there" before anyone was asked would be untrue
      if (!S.out.size && !alive().some(([, h]) => h.seen)) { let t; await Promise.race([run(), new Promise((r) => { t = setTimeout(r, FIRST_MS); })]); clearTimeout(t); if (!S.out.size && !alive().some(([, h]) => h.seen)) throw err(503, 'no device that holds has answered yet'); }
      return [...new Set([...S.out.keys(), ...alive().flatMap(([, h]) => [...h.has.keys()])])].filter((n) => !n.startsWith(BOOK) && !S.gone.has(n));
    },
    async get(name) {
      await ready(); const here = await outGet(name); if (here || S.gone.has(name)) return here; const ids = having(name); if (!ids.length) return null;
      let t; const late = new Promise((_, no) => { t = setTimeout(() => no(err(503, 'the devices that hold it do not answer')), GET_MS); });
      try { return await Promise.race([Promise.any(ids.map(async (id) => { const b = await readAt(id, name); if (!b) throw new Error('not there'); return b; })), late]); } catch (e) { throw err(503, e.errors ? 'the devices that hold it do not answer' : e.message); } finally { clearTimeout(t); }
    },
    async putNew(name, bytes) {
      await ready(); if (bytes.length > MOST) throw err(413, 'too large for one piece'); if (name.length > PAD) throw err(400, 'that name is too long');
      const had = await outGet(name); if (had) { if (had.length === bytes.length && had.every((x, i) => x === bytes[i])) return; throw err(409, 'exists'); } if (having(name).length) throw err(409, 'exists');
      if (boxed + bytes.length > OUTBOX) throw err(507, 'what waits to be placed with others is as much as this device keeps'); if (S.gone.has(name)) await goneDrop(name); await outPut(name, bytes); soon();
    },
    async del(name) { await ready(); const ids = having(name), was = S.out.has(name); await outDrop(name); if (ids.length || was) { await goneSet(name, { ids, at: now() }); soon(); } },
    /** for the person to see: holders found and answering, pieces with all their copies, pieces still waiting */
    async state() { await ready(); const names = [...new Set([...S.out.keys(), ...alive().flatMap(([, h]) => [...h.has.keys()])])].filter((n) => !n.startsWith(BOOK)); return { holders: alive().filter(([, h]) => h.seen).length, pieces: names.length, safe: names.filter((n) => having(n).length >= want).length, want, said }; },
    /** look now, and wait for it (tests) */
    look: async () => { if (looking) await looking; return run(); },
    /** everything of the space is asked back from every holder */
    async wipe() { await ready(); for (const [n] of S.out) await outDrop(n); await each(alive().map(([id]) => id), (id) => quiet((async () => { const { line } = await lineTo(id); for (const w of (await line.list()).keys()) await line.del(w); S.holders.get(id).has.clear(); })())); await save(); },
    close() { over = true; clearTimeout(timer); for (const l of lines.values()) l.line.close(); lines.clear(); },
  };
}
