// work-net.mjs: the queue of work (hyphae/queue.mjs) between the devices of one person, over the relays their Foldbase already uses.
//   const w = await joinWork(space, { kinds, room })      w.put(kind, inputs, { once }) -> one { state, out, error } a part      w.close()
//
// WHERE MESSAGES GO. To a box of their own on the relay (engine.workLane), never into the log: sealed, signed by the device that sent them, removed by the one that reads them, and by anybody here once they are STALE. What is said
// to one device within a moment goes as one object. While there is work this looks every `busy` ms; with none, every `calm` ms.
// WHO. Only devices on the person's own list, and only while nobody else is in the Foldbase: a worker runs what its own person put on it, but on words it is handed, and a keeper sees every part and answer. Asked again at every
// look and every send; when somebody else comes in, nothing more is said or taken.
// WHAT A RELAY SEES: that such a box is there, sizes and pace, and that messages carry one of a few labels, not whose they are.
//
// Typed gaps, hand-set: NET's numbers. Clocks more than STALE apart do not hear each other (it is the age on a message that keeps an old one from being said again). Devices linked directly still go by the relay. Relays only: a
// mailbox of one's own, or Tor only, is not used, and then all work is done here.
import { makeQueue, QUEUE } from './hyphae/queue.mjs';
import { importKey, sealBytes, openBytes } from './net.mjs';
import { sha256 } from './vendor/pharos/core.mjs';

export const NET = Object.freeze({ busy: 1000, calm: 15_000, stale: 120_000, together: 40, most: 200_000 });
const AAD = 'eodb-work/1', te = new TextEncoder(), td = new TextDecoder(), hex = (u) => Array.from(u, (b) => b.toString(16).padStart(2, '0')).join('');
const random = () => hex(globalThis.crypto.getRandomValues(new Uint8Array(8)));

/** may this device pass work now: its own person's, with nobody else here */
export const mayWork = (space) => { const d = space.ownDevices(); return !space.mirror && !d.others.length && space.audience() !== 'others' && space.onOwnList(); };

export async function joinWork(space, { kinds = [], room = () => 1, note = () => {}, onError = () => {}, times = {}, net = {} } = {}) {
  const T = { ...NET, ...net }, me = space.devicePub, out = new Map(), seen = new Map();
  let lane = null, laneAt = 0, key = null, shut = false, timer = null, sending = null, queue = null;
  const own = () => (mayWork(space) ? space.ownDevices().own.filter((p) => p !== me) : []), labelOf = (pub) => hex(sha256(te.encode(`${lane.key}|${pub}`))).slice(0, 16);
  const open = async () => { if (!lane || Date.now() - laneAt > 60_000) { const l = await space.workLane(); if (l && l.key !== (lane && lane.key)) key = await importKey(l.key); lane = l; laneAt = Date.now(); } return lane && lane.carriers.length ? lane : null; };
  async function flush() {
    const l = await open(); if (!l) { out.clear(); return; }
    const all = [...out]; out.clear(); await Promise.all(all.map(async ([to, list]) => {
      if (!own().includes(to)) return;
      for (let from = 0; from < list.length;) {
        let size = 0, n = from; while (n < list.length && (n === from || size + list[n].length < T.most)) size += list[n++].length;
        const text = `{"from":"${me}","to":"${to}","at":${Date.now()},"list":[${list.slice(from, n).join(',')}]}`, name = `key/w-${labelOf(to)}-${Date.now().toString(36)}-${random()}`; from = n;
        const blob = await sealBytes(key, AAD, name, te.encode(JSON.stringify({ text, sig: l.sign(`${name}|${text}`) }))); let gone = false, why = null;
        for (const c of l.carriers) try { await c.putNew(name, blob); gone = true; break; } catch (e) { why = e; } if (!gone) onError(why);   // lost: the next beat says it again
      }
    }));
  }
  const send = (to, m) => { if (shut) return; (out.get(to) || out.set(to, []).get(to)).push(JSON.stringify(m)); sending ||= setTimeout(() => { sending = null; flush().catch(onError); }, T.together); };
  async function look() {
    const l = await open(); if (!l || !mayWork(space)) return; const mine = `key/w-${labelOf(me)}-`;
    await Promise.all(l.carriers.map(async (c) => {
      const names = (await c.list()).filter((n) => typeof n === 'string' && n.startsWith('key/w-'));
      await Promise.all(names.map(async (n) => {
        const at = parseInt(n.split('-')[2], 36), old = !(Math.abs(Date.now() - at) < T.stale); if (!n.startsWith(mine)) { if (old) await c.del(n); return; }
        const blob = old || seen.has(n) ? null : await c.get(n); seen.set(n, Date.now()); await c.del(n).catch(() => {}); if (!blob) return;
        let m = null; try { const { text, sig } = JSON.parse(td.decode(await openBytes(key, AAD, n, blob))); m = JSON.parse(text); if (!own().includes(m.from) || m.to !== me || !l.verify(m.from, `${n}|${text}`, sig) || !Array.isArray(m.list)) return; } catch { return; }   // not whole, or not from one of the person's own
        for (const x of m.list) queue.hear(m.from, x);
      }));
    }));
    for (const [n, at] of seen) if (Date.now() - at > 2 * T.stale) seen.delete(n);
  }
  queue = makeQueue({ me, peers: own, send, kinds, room, note, onError, times });
  const active = () => { const s = queue.state(); return s.keeping.length + s.under.length + s.doing.length + waiting > 0; };
  let waiting = 0, beatAt = 0, looking = null;
  const round = () => (looking ||= (async () => {
    clearTimeout(timer); try { await look(); if (Date.now() - beatAt >= (times.beat || QUEUE.beat)) { beatAt = Date.now(); queue.tick(); } } catch (e) { onError(e); }
    looking = null; if (!shut) { timer = setTimeout(round, active() || queue.offered() ? T.busy : T.calm); timer.unref?.(); }
  })());
  await round(); queue.ask();
  return {
    put(kind, inputs, how) { waiting++; const p = queue.put(kind, inputs, how); round(); return p.finally(() => { waiting--; }); },
    state: () => queue.state(), look: round, close() { shut = true; clearTimeout(timer); clearTimeout(sending); queue.stop(); },
  };
}
