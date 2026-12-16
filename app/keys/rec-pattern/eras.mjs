// eras.mjs: the epoch key changes on a schedule, and not only when a device is removed (REC·Pattern).
//
// TWO KEYS WHERE THERE WAS ONE. The space key (share.key) goes on doing what it did: it names things, opens a relay's box, and changes when a device is removed. An ERA KEY is what new pieces of the log are wrapped
// under. When an era ends the founder makes the next one and nothing else changes: no object is sealed again, renamed or sent again. What was written before stays wrapped as it was and is read with the keys a
// device keeps. So what the space key alone opens (a link made last year, say) ends at the first change of era after it.
//
// HOW A DEVICE GETS IT. One small record for each admitted device, at each place, under a name only holders of the space key can work out: the era keys, wrapped to that device's own published key and signed by
// the account key. A device looks for its record when it opens, and when a place holds a piece it cannot open. A link made after a change carries the keys, as it carries the earlier space keys; whoever joins on an
// older link reads on once the founder's device has seen them and left them a record.
//
// The era key is made from the account's secret, the space key and the era's number: two tabs of the founder that both find an era over make the same key, and neither the space key alone nor the account's secret alone gives it.
//
// WHAT IT DOES NOT DO, said so it is not assumed. It takes nothing back: whoever held an era key and copied an object wrapped under it still opens that object. It is not forward secrecy: a device keeps its era
// keys, or it could not read its own history. A device that is taken over holds them all. It does not rotate the names a place sees, or a relay's box. Files are wrapped as they were (net.mjs).
// Typed gaps: ERA_MS is hand-set, not measured; a device with no published key to wrap to holds a change back until it has one, and a founder that is never opened makes no change at all.
import { sha256 } from '../../vendor/pharos/core.mjs';

export const ERA_MS = 30 * 86400e3;   // typed gap: how long an era lasts, hand-set
const AHEAD = 64;   // typed gap: how many eras a device that was away looks ahead for its record
const AAD = 'eodb-era/1';
const te = new TextEncoder(), td = new TextDecoder();
const hex = (u) => Array.from(u, (b) => b.toString(16).padStart(2, '0')).join('');
const unhex = (h) => Uint8Array.from({ length: h.length >> 1 }, (_, i) => parseInt(h.slice(2 * i, 2 * i + 2), 16));
const isHex = (v, n) => typeof v === 'string' && v.length === n && Array.from(v).every((c) => '0123456789abcdef'.includes(c));

/** which space key an era belongs to: the id the engine names that key by */
export const spaceIdOf = (keyHex) => hex(sha256(te.encode(`eodb-keyid/1|${keyHex}`))).slice(0, 32);
/** the name of the record that gives device `pub` its keys as of era `n`. In the form of a content key's name, which is the one kind of object a relay will also remove. */
export const recordName = (keyHex, pub, n) => `key/${hex(sha256(te.encode(`eodb-era-name/1|${keyHex}|${pub}|${n}`)))}`;
const statement = (log, space, to, n, wrapped) => te.encode(`${AAD}|${log}|${space}|${to}|${n}|${JSON.stringify(wrapped)}`);

/** eras as they are kept and carried: [space id, number, key, when]. Anything else is dropped. */
export const readEras = (list) => (Array.isArray(list) ? list : []).filter((e) => Array.isArray(e) && isHex(e[0], 32) && Number.isSafeInteger(e[1]) && e[1] >= 1 && isHex(e[2], 64) && Number.isFinite(e[3])).map((e) => [e[0], e[1], e[2], e[3]]);
const join = (a, b) => { const out = new Map(); for (const e of [...readEras(a), ...readEras(b)]) out.set(`${e[0]}|${e[1]}`, e); return [...out.values()].sort((x, y) => x[3] - y[3] || x[1] - y[1]); };

/**
 * The eras of one open space.
 *  share()            the space's share record now; `eras` and `eraFrom` are kept in it, through keep(fields)
 *  founder            { secret(), sign(bytes), devices() } on the device that made the space, else null. devices(): [{ pub, box, ready }]
 *  verify(bytes, sig)   is this the account key's signature
 *  me, openWrap(w, aad), wrapTo(box, hex, aad), wrapFields(w)   this device's key, and the engine's own wrapping to a device's published key
 *  importKey(hex), sealed(raw, key, opts)   net.mjs's
 */
export function keepEras({ log, me, share, keep, founder = null, verify, openWrap, wrapTo, wrapFields, importKey, sealed, everyMs = ERA_MS, now = () => Date.now() }) {
  const made = new Map(), placed = new Set();
  let look = true;
  const all = () => readEras(share() && share().eras);
  const imported = async (k) => { if (!made.has(k)) made.set(k, await importKey(k)); return made.get(k); };
  const current = () => { const s = spaceIdOf(share().key), own = all().filter((e) => e[0] === s).sort((x, y) => x[1] - y[1]); return own.length ? own[own.length - 1] : null; };
  const boxOf = async (raw) => sealed(raw, await importKey(share().key), { aad: AAD });
  const readOf = (r) => r.records || r.raw;   // where a place's records are read: a place on the common pulse (pulse.mjs) reads them on its beat

  async function turn() {
    const sh = share(), s = spaceIdOf(sh.key), t = now();
    if (!sh.eraFrom || sh.eraFrom[0] !== s) { await keep({ eraFrom: [s, t] }); return; }   // the clock for a space key starts when it is first seen here
    const last = current(), since = last ? last[3] : sh.eraFrom[1];
    if (t - since < everyMs || !founder.devices().every((d) => d.ready)) return;
    const n = (last ? last[1] : 0) + 1, k = hex(sha256(te.encode(`eodb-era-key/1|${founder.secret()}|${sh.key}|${log}|${n}`)));
    await keep({ eras: join(sh.eras, [[s, n, k, t]]) });
  }
  async function leave(routes) {
    const last = current(); if (!last) return;
    const key = share().key, s = last[0], n = last[1], body = hex(te.encode(JSON.stringify(all())));
    for (const d of founder.devices()) {
      if (!d.ready || d.pub === me) continue;
      const name = recordName(key, d.pub, n); let bytes = null;
      for (const r of routes) {
        const at = `${r.uri}|${name}`; if (placed.has(at) || !r.raw) continue;
        try {
          if ((await r.raw.list()).includes(name)) { placed.add(at); continue; }
          if (!bytes) { const wrap = await wrapTo(d.box, body, `${AAD}|${log}|${s}|${n}`); bytes = te.encode(JSON.stringify({ v: 1, wrap, sig: founder.sign(statement(log, s, d.pub, n, wrapFields(wrap))) })); }
          await (await boxOf(r.raw)).putNew(name, bytes); placed.add(at);
        } catch (e) { if (e && e.status === 409) placed.add(at); /* else: a place that is down is tried at the next pass */ }
      }
    }
  }
  /** this device's record at one place, if `names` (what the place listed) holds a newer one than the eras held. True if keys were taken from it. */
  async function take(r, names) {
    const key = share().key, s = spaceIdOf(key), have = current(), from = have ? have[1] : 0;
    for (let n = from + AHEAD; n > from; n--) {
      const name = recordName(key, me, n); if (!names.has(name)) continue;
      try {
        const bytes = await (await boxOf(readOf(r))).get(name); if (!bytes) continue;
        const rec = JSON.parse(td.decode(bytes));
        if (!rec || rec.v !== 1 || !rec.wrap || !verify(statement(log, s, me, n, wrapFields(rec.wrap)), rec.sig)) continue;
        const got = readEras(JSON.parse(td.decode(unhex(await openWrap(rec.wrap, `${AAD}|${log}|${s}|${n}`)))));
        if (!got.some((e) => e[0] === s && e[1] === n)) continue;
        await keep({ eras: join(share().eras, got) }); return true;
      } catch (e) { /* not ours to open, or damaged: the next one */ }
    }
    return false;
  }
  async function find(routes) {
    let learned = false;
    for (const r of routes) {
      if (!r.raw) continue;
      let names; try { names = new Set(await readOf(r).list()); } catch (e) { continue; }
      if (await take(r, names)) learned = true;
    }
    return learned;
  }

  const readers = async () => Promise.all(all().reverse().map((e) => imported(e[2])));
  return {
    /** for a carrier of the space as it is now: seal under the newest era of the space key in use (or that key), read with every era */
    keys: { seal: async () => { const e = current(); return e ? imported(e[2]) : null; }, ring: readers },
    /** for a carrier under another key (an earlier space key): read with every era, seal with its own */
    past: { ring: readers },
    /** what a link made now carries */
    forLink: () => all(),
    /** before a pass sends anything. On the founder: end the era if it is over, and leave each device its record. */
    async before(routes) {
      if (!founder || !share() || share().removed) return;
      await turn();
      await leave(routes);
    },
    /** a listing the pass made anyway, of one place: a device that joined sees its record there the pass it appears, at no request of its own. True if it learned a key. */
    async listed(r, names) { return founder || !share() || share().removed ? false : take(r, new Set(names)); },
    /** after a pass has read the places (`got`: what carrier.fetch said). On a device that joined: look for its record when it opens, and when something would not open. True if it learned a key, so another pass is worth making. */
    async after(routes, got) {
      if (founder || !share() || share().removed) return false;
      if (!look && !(got && got.bad && got.bad.some((b) => b.why === 'listed but not readable yet'))) return false;
      look = false;
      return find(routes);
    },
  };
}
