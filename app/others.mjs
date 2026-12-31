// others.mjs: what the page does about other people's devices (others-hold.mjs, others-place.mjs, others-meet.mjs), the same in a tab, on a phone and in the desktop app.
//   HOLDING FOR OTHERS is on by itself: it is what using Foldbase means (the owner, 30 Dec 2026). It begins only when the person has been told, once, and stops when they say so; then what was held is let go.
//   KEEPING WITH OTHERS is a place like any other (`others:devices`), added by the person.
// Never with "Use no outside services", never when the browser is asked to save data, and on a phone only on Wi-Fi and while charging; where a phone cannot say so, only if the person asked for it by name.
// One tab does it for the device. It holds only while Foldbase is open.
import { makeMeet, hex } from './others-meet.mjs';
import { makeShelf, serveStranger } from './others-hold.mjs';
import { othersPlace } from './others-place.mjs';
import { newKey } from './nostr.mjs';
import { sha256 } from './vendor/noble-secp256k1/hashes/sha2.js';

export const ROUTE = 'others:devices', GB = 1024 ** 3;
export const SIZES_GB = [0.5, 1, 5, 20], USUAL = { phone: 0.5, other: 1 };   // typed gaps: hand-set
const SPARE = 0.1, ROUND_MS = 10 * 60_000, LOOK_MS = 60_000;   // SPARE: of what the browser says is free, how much may be others'

/** may this device hold now? '' or why not. `nav`: the browser's navigator */
export async function whyNot({ nav = globalThis.navigator, outside = true, rtc = typeof globalThis.RTCPeerConnection === 'function', asked = false } = {}) {
  if (!outside) return '\u201cUse no outside services\u201d is on.'; if (!rtc) return 'This browser cannot connect to other devices.'; if (nav.onLine === false) return 'Offline.';
  const net = nav.connection; if (net && net.saveData) return 'Paused: your browser is saving data.'; if (!isPhone(nav)) return net && net.type === 'cellular' ? 'Paused: on mobile data.' : '';
  if (net && net.type && net.type !== 'wifi' && net.type !== 'ethernet') return 'Paused: not on Wi-Fi.';
  const b = nav.getBattery ? await nav.getBattery().catch(() => null) : null; if (b && !b.charging) return 'Paused: not charging.';
  return (net && net.type && b) || asked ? '' : 'Off: this phone cannot tell Foldbase when it is on Wi-Fi and charging.';
}
export const isPhone = (nav = globalThis.navigator) => !!(nav.userAgentData ? nav.userAgentData.mobile : /Android|iPhone|iPad|Mobile/.test(nav.userAgent || '') || (/Mac/.test(nav.userAgent || '') && nav.maxTouchPoints > 1));   // regex-ok: a browser's own name for itself

/** `relays()`, `ice()`, `outside()`: as the page has them. `backendFor(name)`: a store of the browser's. `keep`: localStorage or the like */
export function makeOthers({ relays, ice, outside = () => true, backendFor, keep = globalThis.localStorage, nav = globalThis.navigator, meet = null, changed = () => {}, log = (m) => console.warn('others:', m) }) {
  const M = meet || makeMeet({ relays, ice }), said = () => keep.getItem('eodb-hold') || '', gb = () => { const n = Number(keep.getItem('eodb-hold-gb')); return SIZES_GB.includes(n) ? n : USUAL[isPhone(nav) ? 'phone' : 'other']; };
  let shelf = null, holding = null, why = '', mine = false, busy = null, rounds = null; const lines = new Set(), places = new Map(), held = new Map();
  const told = () => keep.getItem('eodb-hold-told') === '1', wanted = () => told() && said() !== 'off';
  const room = async () => { const e = nav.storage && nav.storage.estimate ? await nav.storage.estimate().catch(() => null) : null, spare = e && e.quota ? Math.max(0, e.quota - (e.usage || 0)) * SPARE : 0; return Math.min(gb() * GB, (shelf ? shelf.held() : 0) + spare); };
  const backKey = (box) => sha256(new TextEncoder().encode(`foldbase-others-back/1|${keep.getItem('eodb-hold-key')}|${box}`));   // one for each box this device has elsewhere
  /** one tab for the device; another takes over when it closes */
  const alone = (name) => { if (!nav.locks) return Promise.resolve(true); let st = held.get(name); if (!st) { st = { got: false }; held.set(name, st); nav.locks.request(name, () => { st.got = true; return new Promise((r) => { st.end = r; }); }).catch(() => {}); st.first = new Promise((r) => setTimeout(r, 200)); } return st.first.then(() => st.got); };
  const open = async () => (shelf ||= await makeShelf({ backend: await backendFor('eodb-holding'), room }));
  async function stop(clear) {
    const h = holding; holding = null; clearInterval(rounds); if (h) h.stop(); for (const c of [...lines]) c.close(); lines.clear();
    if (clear && await alone('eodb-others-hold')) { const s = await open(); if (s.held()) await s.clear(); }
  }
  async function step() {
    const was = `${!!holding}${why}`; mine = await alone('eodb-others-hold');
    if (!wanted()) { why = ''; await stop(told()); } else {
      why = mine ? await whyNot({ nav, outside: outside(), asked: said() === 'on' }) : 'Another Foldbase tab is doing it.';
      if (why) await stop(false);
      else { const s = await open(); await s.sweep(); if (!holding) {
        let sk = keep.getItem('eodb-hold-key'); if (!/^[0-9a-f]{64}$/.test(sk || '')) keep.setItem('eodb-hold-key', sk = hex(newKey()));   // regex-ok: a key's hex format
        const key = Uint8Array.from(sk.match(/../g), (x) => parseInt(x, 16));   // regex-ok: hex pairs
        holding = M.hold({ sk: key, room: () => s.free(), took: (c) => { if (lines.size >= s.limits.lines) return c.close(); lines.add(c); c.onClose(() => lines.delete(c)); serveStranger(c, s); } });
        for (const b of s.vouchedFor().slice(-90)) holding.also(backKey(b));
        rounds = setInterval(() => s.tryBacks(M.call, holding && holding.id).catch((e) => log(e.message)), ROUND_MS);
      } }
    }
    if (was !== `${!!holding}${why}`) changed();
  }
  const tick = () => (busy ||= step().catch((e) => { log(e.message); }).finally(() => { busy = null; }));
  return {
    /** is there something to tell: it may hold, now or when it is charging */
    async tells() { return !told() && !(await whyNot({ nav, outside: outside() })).startsWith('Off'); },
    tick, told, start() { tick(); setInterval(tick, LOOK_MS); },
    /** the person has read what holding means. `yes`: they left it on */
    async tell(yes) { keep.setItem('eodb-hold-told', '1'); if (!yes) keep.setItem('eodb-hold', 'off'); await busy; await tick(); },
    async set(on) { keep.setItem('eodb-hold-told', '1'); keep.setItem('eodb-hold', on ? 'on' : 'off'); await busy; await tick(); }, async size(n) { if (SIZES_GB.includes(n)) keep.setItem('eodb-hold-gb', String(n)); await busy; await tick(); if (holding) holding.tell().catch(() => {}); },
    state: () => ({ on: wanted(), holding: !!holding, why, gb: gb(), held: shelf ? shelf.held() : 0, boxes: shelf ? shelf.boxes() : 0 }),
    /** the place for one space, for the engine's `adapters`. `secret()`: the space's own for this, or null */
    async place(space, secret) {
      let p = places.get(space); if (p) return p; const name = `eodb-others-${space}`, first = () => alone(name).then((ok) => { if (!ok) throw Object.assign(new Error('another Foldbase tab looks after this'), { status: 503 }); });
      if (!outside()) throw new Error('\u201cUse no outside services\u201d is on');
      p = othersPlace({ secret: async () => { await first(); return outside() ? secret() : null; }, meet: M, backend: await backendFor(name), own: () => (holding && shelf ? { id: holding.id, back: async (box) => { await shelf.vouch(box); return holding.also(backKey(box)); } } : null), log: () => {} });
      places.set(space, p); return p;
    },
    placeOf: (space) => places.get(space) || null, forget(space) { const p = places.get(space); places.delete(space); p?.close(); },
    close() { stop(false); for (const p of places.values()) p.close(); for (const h of held.values()) h.end?.(); M.close(); },
  };
}
