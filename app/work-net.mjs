// work-net.mjs: the queue of work (hyphae/queue.mjs) between the devices of one person, over the relays their Foldbase already uses.
//   const w = await joinWork(space, { kinds, room, show })      w.put(kind, inputs, { once }) -> one { state, out, files, error } a part      w.close()
//
// WHERE MESSAGES GO. To a box of their own on the relay (engine.workLane), never into the log: sealed, signed by the device that sent them, removed by the one that reads them, and by anybody here once they are STALE. What is said
// to one device within a moment goes as one object. While there is work this looks every `busy` ms; with none, every `calm` ms, or `bell` where a relay says when there is something.
// WHAT IT COSTS. A relay may ask for work (relay-work.mjs) to start a box, and an emptied one counts as new: so one MARK of a byte stays in it, put there with the first message, and everything after that is free. A relay that says
// "something new" (push-watch.mjs) is asked only once a minute besides. One that will not take a message is left for `rest` ms and the next is used.
// WHO. Only devices on the person's own list, and only while nobody else is in the Foldbase: a worker runs what its own person put on it, but on words it is handed, and a keeper sees every part and answer. Asked again at every
// look and every send; when somebody else comes in, nothing more is said or taken.
// WHAT A RELAY SEES: that such a box is there, sizes and pace, and that messages carry one of a few labels, not whose they are.
//
// Typed gaps, hand-set: NET's numbers. Clocks more than STALE apart do not hear each other (it is the age on a message that keeps an old one from being said again). Devices linked directly still go by the relay. Relays only: a
// mailbox of one's own, or Tor only, is not used, and then all work is done here.
import { makeQueue, QUEUE } from './hyphae/queue.mjs';
import { importKey, sealBytes, openBytes } from './net.mjs';
import { sha256 } from './vendor/pharos/core.mjs';

export const NET = Object.freeze({ busy: 1000, calm: 5000, bell: 15_000, stale: 120_000, together: 40, most: 200_000, told: 60_000, rest: 600_000 }), MARK = 'key/w-mark';
const AAD = 'eodb-work/1', te = new TextEncoder(), td = new TextDecoder(), hex = (u) => Array.from(u, (b) => b.toString(16).padStart(2, '0')).join('');
const random = () => hex(globalThis.crypto.getRandomValues(new Uint8Array(8)));

/** may this device pass work now: its own person's, with nobody else here */
export const mayWork = (space) => { const d = space.ownDevices(); return !space.mirror && !d.others.length && space.audience() !== 'others' && space.onOwnList(); };

export async function joinWork(space, { kinds = [], room = () => 1, note = () => {}, onError = () => {}, times = {}, net = {}, past = undefined, disk = null, show = null } = {}) {
  const T = { ...NET, ...net }, me = space.devicePub, out = new Map(), seen = new Map();
  let lane = null, laneAt = 0, key = null, shut = false, timer = null, sending = null, queue = null;
  const own = () => (mayWork(space) ? space.ownDevices().own.filter((p) => p !== me) : []), labelOf = (pub) => hex(sha256(te.encode(`${lane.key}|${pub}`))).slice(0, 16);
  const open = async () => { if (!lane || Date.now() - laneAt > 60_000) { const l = await space.workLane(); if (l && l.key !== (lane && lane.key)) key = await importKey(l.key); lane = l; laneAt = Date.now(); follow(); } return lane && lane.carriers.length ? lane : null; };
  // each relay, by its address: { mark: it holds one, rest: left alone until then, bell: its socket }
  const at = new Map(), place = (i) => { const b = lane.bases[i]; return at.get(b) || at.set(b, { mark: false, rest: 0, bell: null }).get(b); };
  const follow = () => { if (!lane || shut) return; lane.bases.forEach((b, i) => { place(i).bell ||= lane.watch(b, () => { lookAt = 0; round(); }); }); for (const [b, p] of at) if (!lane.bases.includes(b)) { p.bell?.close(); at.delete(b); } };
  async function carry(l, name, blob) {
    let why = null; const last = (p) => (p.rest > Date.now() ? 2 : p.bell?.live() ? 0 : 1), order = l.carriers.map((c, i) => [c, place(i)]).sort((x, y) => last(x[1]) - last(y[1]));   // one that says 'something new' first: the other device hears of it at once
    for (const [c, p] of order) try { if (!p.mark) { await c.putNew(MARK, new Uint8Array(1)); p.mark = true; } await c.putNew(name, blob); return; } catch (e) { why = e; p.rest = Date.now() + T.rest; p.mark = false; } onError(why);   // lost: the next beat says it again
  }
  async function flush() {
    const l = await open(); if (!l) { out.clear(); return; }
    const all = [...out]; out.clear(); await Promise.all(all.map(async ([to, list]) => {
      if (!own().includes(to)) return;
      for (let from = 0; from < list.length;) {
        let size = 0, n = from; while (n < list.length && (n === from || size + list[n].length < T.most)) size += list[n++].length;
        const text = `{"from":"${me}","to":"${to}","at":${Date.now()},"list":[${list.slice(from, n).join(',')}]}`, name = `key/w-${labelOf(to)}-${Date.now().toString(36)}-${random()}`; from = n;
        const blob = await sealBytes(key, AAD, name, te.encode(JSON.stringify({ text, sig: l.sign(`${name}|${text}`) }))); await carry(l, name, blob);
      }
    }));
  }
  const send = (to, m) => { if (shut) return; (out.get(to) || out.set(to, []).get(to)).push(JSON.stringify(m)); sending ||= setTimeout(() => { sending = null; flush().catch(onError); }, T.together); };
  async function look() {
    const l = await open(); if (!l || !mayWork(space)) return; const mine = `key/w-${labelOf(me)}-`;
    await Promise.all(l.carriers.map(async (c, i) => {
      const p = place(i), all = await c.list(); p.mark = all.includes(MARK);
      const names = all.filter((n) => typeof n === 'string' && n.startsWith('key/w-') && n !== MARK);
      await Promise.all(names.map(async (n) => {
        const at = parseInt(n.split('-')[2], 36), old = !(Math.abs(Date.now() - at) < T.stale); if (!n.startsWith(mine)) { if (old) await c.del(n); return; }
        const blob = old || seen.has(n) ? null : await c.get(n); seen.set(n, Date.now()); await c.del(n).catch(() => {}); if (!blob) return;
        let m = null; try { const { text, sig } = JSON.parse(td.decode(await openBytes(key, AAD, n, blob))); m = JSON.parse(text); if (!own().includes(m.from) || m.to !== me || !l.verify(m.from, `${n}|${text}`, sig) || !Array.isArray(m.list)) return; } catch { return; }   // not whole, or not from one of the person's own
        for (const x of m.list) queue.hear(m.from, x);
      }));
    }));
    for (const [n, at] of seen) if (Date.now() - at > 2 * T.stale) seen.delete(n);
  }
  queue = makeQueue({ me, peers: own, send, kinds, room, note, onError, times, past, disk });
  const active = () => { const s = queue.state(); return s.keeping.length + s.under.length + s.doing.length > 0 || queue.jobs().some((j) => !j.over); };
  let shown = '[]', beatAt = 0, lookAt = 0, looking = null, again = false;
  const live = (how) => !!lane && lane.bases.length > 0 && lane.bases[how]((_, i) => place(i).bell?.live()), pace = () => (live('every') ? T.told : active() || queue.offered() ? T.busy : live('some') ? T.bell : T.calm);
  const round = () => { if (looking) { again = true; return looking; } return (looking = (async () => {
    await null; clearTimeout(timer); again = false; try {   // await: `looking` is set before this is over, even with nothing to look at
      if (Date.now() - lookAt >= pace() - 20) { lookAt = Date.now(); await look(); } if (Date.now() - beatAt >= (times.beat || QUEUE.beat)) { beatAt = Date.now(); queue.tick(); } } catch (e) { onError(e); }
    if (show) try { const s = queue.shows(), t = JSON.stringify(s); if (t !== shown) { show(s); shown = t; } } catch (e) { onError(e); }
    looking = null; if (!shut) { timer = setTimeout(round, again ? 0 : active() || queue.offered() ? T.busy : Math.min(T.bell, pace())); timer.unref?.(); }
  })()); };
  await round(); queue.ask();
  return {
    /** the job is written down (`disk`) when this returns; it throws when it could not be */
    put(kind, inputs, how) { const p = queue.put(kind, inputs, how); lookAt = 0; round(); return p; }, answer: (id) => queue.answer(id), release: (id) => queue.release(id), jobs: () => queue.jobs(),
    state: () => queue.state(), look: () => { lookAt = 0; return round(); }, close() { shut = true; clearTimeout(timer); clearTimeout(sending); for (const p of at.values()) p.bell?.close(); queue.stop(); },
  };
}
