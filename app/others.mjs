// others.mjs: what the page does about other people's devices (others-hold.mjs, others-place.mjs, others-meet.mjs), the same in a tab, on a phone and in the desktop app.
//   HOLDING FOR OTHERS is on by itself: it is what using Foldbase means (the owner, 30 Dec 2026). It begins only when the person has been told, once, and stops when they say so; then what was held is let go.
//   PEOPLE THE PERSON KNOWS hold for each other in the same way, by the same switch, room and rules (`others:people`; the owner, 31 Dec 2026). Who they are: the devices of other people in a space that is shared with them. Each
//   device has a key for this that no public note names, and tells it to them only (ipfs-circle.mjs). It is an opt-in, asked once for each Foldbase;
//   who of them holds what is not the person's to choose (the owner, 1 Jan 2027). Each of their devices gets one shard of a piece, never the
//   whole (others-place.mjs, SHARDS). Only they are called; one who is in no shared space any more is not used, and what they hold ends within 30 days.
//   KEEPING WITH OTHERS is a place like any other (`others:devices`), added by the person, and used by each device only once its person has said yes on it: those devices see its network address.
// Neither with "Use no outside services", nor when the browser is asked to save data, nor on mobile data. A phone holds only on Wi-Fi and while charging; where a phone cannot say so, only if the person asked for it by name.
// One tab does it for the device. It holds only while Foldbase is open.
import { makeMeet, hex } from './others-meet.mjs';
import { makeShelf, serveStranger } from './others-hold.mjs';
import { othersPlace } from './others-place.mjs';
import { newKey } from './nostr.mjs';
import { sha256 } from './vendor/noble-secp256k1/hashes/sha2.js';

export const ROUTE = 'others:devices', PEOPLE = 'others:people', GB = 1024 ** 3;
export const SIZES_GB = [0.5, 1, 5, 20], USUAL = { phone: 0.5, other: 1 };   // typed gaps: hand-set
const SPARE = 0.1, LOW = 0.5 * GB, ROUND_MS = 10 * 60_000, LOOK_MS = 60_000;   // SPARE: of what the browser says is free, how much may be others'. LOW: with less than this free, others' pieces make way

/** may this device hold now? '' or why not. `nav`: the browser's navigator */
export async function whyNot({ nav = globalThis.navigator, outside = true, rtc = typeof globalThis.RTCPeerConnection === 'function', asked = false, holding = true } = {}) {
  if (!outside) return '\u201cUse no outside services\u201d is on.'; if (!rtc) return 'This browser cannot connect to other devices.'; if (nav.onLine === false) return 'Offline.';
  const net = nav.connection; if (net && net.saveData) return 'Paused: your browser is saving data.'; if (!isPhone(nav)) return net && net.type === 'cellular' ? 'Paused: on mobile data.' : ''; if (!holding) return net && net.type === 'cellular' ? 'Paused: on mobile data.' : '';
  if (net && net.type && net.type !== 'wifi' && net.type !== 'ethernet') return 'Paused: not on Wi-Fi.';
  const b = nav.getBattery ? await nav.getBattery().catch(() => null) : null; if (b && !b.charging) return 'Paused: not charging.';
  return (net && net.type && b) || asked ? '' : 'Off: this phone cannot tell Foldbase when it is on Wi-Fi and charging.';
}
export const isPhone = (nav = globalThis.navigator) => !!(nav.userAgentData ? nav.userAgentData.mobile : /Android|iPhone|iPad|Mobile/.test(nav.userAgent || '') || (/Mac/.test(nav.userAgent || '') && nav.maxTouchPoints > 1));   // regex-ok: a browser's own name for itself

/** `relays()`, `ice()`, `outside()`: as the page has them. `backendFor(name)`: a store of the browser's. `keep`: localStorage or the like */
export function makeOthers({ relays, ice, outside = () => true, backendFor, keep = globalThis.localStorage, nav = globalThis.navigator, meet = null, near = false, changed = () => {}, log = (m) => console.warn('others:', m) }) {
  const stun = () => ice().map((s) => ({ urls: [].concat(s.urls || []).filter((u) => String(u).startsWith('stun:')) })).filter((s) => s.urls.length);   // no server that passes traffic along: strangers are not given its address, nor its password's use
  const M = meet || makeMeet({ relays, ice: stun, near, allowed: outside, ...(near ? { bits: 8 } : {}) }), said = () => keep.getItem('eodb-hold') || '', gb = () => { const n = Number(keep.getItem('eodb-hold-gb')); return SIZES_GB.includes(n) ? n : USUAL[isPhone(nav) ? 'phone' : 'other']; };
  let shelf = null, holding = null, why = '', mine = false, busy = null, rounds = null; const lines = new Map(), places = new Map(), making = new Map(), held = new Map();
  const told = () => keep.getItem('eodb-hold-told') === '1', wanted = () => told() && said() !== 'off';
  const room = async () => { const e = nav.storage && nav.storage.estimate ? await nav.storage.estimate().catch(() => null) : null, free = e && e.quota ? Math.max(0, e.quota - (e.usage || 0)) : 0, has = shelf ? shelf.held() : 0; return Math.max(0, Math.min(gb() * GB, free < LOW ? has - (LOW - free) : has + (free - LOW) * SPARE)); };
  const backKey = (box) => sha256(new TextEncoder().encode(`foldbase-others-back/1|${keep.getItem('eodb-hold-key')}|${box}`));   // one for each box this device has elsewhere
  const YES = 3;   // 1 is from 31 Dec 2026, when it began without being asked; 2 is a yes to the people one shares with and nobody further. Neither is a yes to this, and the person is asked
  const PREFIX = `${PEOPLE}|`, spaceOf = (k) => (k.startsWith(PREFIX) ? k.slice(PREFIX.length) : k), isPeople = (k) => k.startsWith(PREFIX);   // what is kept with people the person knows is looked after under a name of its own
  const read = (k) => { try { return JSON.parse(keep.getItem(k) || '{}') || {}; } catch { return {}; } };
  /** the keys of devices of people the person knows, told in the spaces they share */
  const gone = () => { const l = read('eodb-drop'); return new Set(Array.isArray(l) ? l : []); };   // spaces being given up
  // THE NETWORK (the owner, 1 Jan 2027): the people one shares with, and the people THEY share with. A friend passes on nothing but a key (`next`) that the other device made for being passed on, never whose it is, how they know each other, or in
  // what. Who is already in the space it is told in is not passed on there, and neither is one without a name, of whom that cannot be told. Kept for each shared space: device -> { t: marks of whose it is, next, via }.
  // ONE PERSON, SEVERAL DEVICES: two holders are one person when they have one mark (the same name, or the same contact proved in a talk), or answer from one network (others-place.mjs). Marks are hashes under this device's own key: no name is
  // written down. Two people of one name count as one; that costs a place, and protects. Typed gap: somebody who goes by two names, in two networks, is two.
  const marked = () => read('eodb-hold-near'), markFor = (t) => hex(sha256(new TextEncoder().encode(`foldbase-others-whose/1|${keep.getItem('eodb-hold-mark') || (keep.setItem('eodb-hold-mark', hex(newKey())), keep.getItem('eodb-hold-mark'))}|${t}`))).slice(0, 32), isKey = (x) => /^[0-9a-f]{64}$/.test(x || '');   // regex-ok: a key's hex format
  /** everybody who may be used: key -> { t: marks, by: [keys of the friends it came through] }; `by` is null for those one shares with */
  const network = () => {
    const out = new Map(), no = gone(), N = marked(), bare = [], own = new Set(told2.values());
    for (const [k, l] of Object.entries(read('eodb-hold-people'))) if (!no.has(k)) for (const [d, key] of Object.entries(l || {})) if (isKey(key)) { const t = N[k]?.[d]?.t || []; out.set(key, { t: [...t], by: null }); if (!t.length) bare.push([k, key]); }
    if (new Set(bare.map(([k]) => k)).size > 1) for (const [, key] of bare) out.get(key).t.push('no name');   // without names in two places: they may be one
    for (const [k, l] of Object.entries(read('eodb-hold-people'))) if (!no.has(k)) for (const [d, key] of Object.entries(l || {})) for (const v of N[k]?.[d]?.via || []) if (isKey(v) && isKey(key) && !own.has(v)) { const x = out.get(v); if (!x) out.set(v, { t: [], by: [key] }); else if (x.by && !x.by.includes(key)) x.by.push(key); }
    return out;
  };
  const people = () => new Set(Object.entries(read('eodb-hold-people')).filter(([k]) => !gone().has(k)).flatMap(([, x]) => Object.values(x || {})).filter((x) => /^[0-9a-f]{64}$/.test(x)));   // regex-ok: a key's hex format
  // A KEY OF ITS OWN FOR EACH SHARED SPACE, made from this device's and the space's (`salt`, which is a new one when somebody is taken out). So one who was taken out can call no longer and is told no address, and people of two
  // spaces cannot see that it is one device. Kept: space -> salt, so that it is answered also before that space has been opened again
  const SPACES = 16, salts = () => Object.entries(read('eodb-hold-salts')).filter(([k, x]) => !gone().has(k) && typeof x === 'string').slice(-SPACES), told2 = new Map();   // SPACES: how many at most; typed gap, hand-set
  const peopleKey = (space, salt) => sha256(new TextEncoder().encode(`foldbase-others-people/2|${keep.getItem('eodb-hold-key')}|${space}|${salt}`));
  /** what is answered under now is what `salts` says, no more and no less */
  const NEXT = '|next', answer = () => { if (!holding) return; const now = new Map(salts().flatMap(([k, x]) => [[k, peopleKey(k, x)], [k + NEXT, peopleKey(k + NEXT, x)]])); const ids = new Map([...now].map(([k, key]) => [k, holding.also(key, true)])); for (const [k, id] of told2) if (ids.get(k) !== id) { holding.not(id); for (const [c, x] of lines) if (x.at === id) c.close(); } told2.clear(); for (const [k, id] of ids) told2.set(k, id); };
  const chosen = { find: async () => [...network().keys()].map((id) => ({ id, room: 1 })), may: (id) => network().has(id), who: (id) => network().get(id) || null, call: (id) => (network().has(id) ? M.call(id) : Promise.reject(new Error('not one of the people chosen'))) };
  const PASS = 4;   // how many one friend passes on in one space; typed gap, hand-set. How many of them are used is less (others-place.mjs)
  const setNear = (space, there, more) => { const all = marked(), was = JSON.stringify(all), had = all[space] || {}, l = {}; for (const d of [...there].sort()) { const m = more.get(d), h = had[d]; if (!m && !h) continue; l[d] = { t: m?.tags ? [...new Set(m.tags.filter(Boolean).map(markFor))].sort() : h?.t || [], ...(isKey(m?.next) ? { next: m.next } : h?.next && !m?.heard ? { next: h.next } : {}), via: m?.heard ? (m.via || []).filter(isKey) : h?.via || [] }; } if (Object.keys(l).length) all[space] = l; else delete all[space]; if (was !== JSON.stringify(all)) keep.setItem('eodb-hold-near', JSON.stringify(all)); };
  const keeping = () => { try { return JSON.parse(keep.getItem('eodb-others-on') || '{}') || {}; } catch { return {}; } }, on = (k) => (isPeople(k) ? read('eodb-people-on')[spaceOf(k)] === YES : keeping()[k] === 1), refused = new Set(), leaving = new Map();   // leaving: space -> what it left is being asked back
  const may = (space) => outside() && (on(space) || leaving.has(space));
  /** one tab for the device; another takes over when it closes */
  const alone = (name) => { if (!nav.locks) return Promise.resolve(true); let st = held.get(name); if (!st) { st = { got: false }; held.set(name, st); nav.locks.request(name, () => { st.got = true; return new Promise((r) => { st.end = r; }); }).catch(() => {}); st.first = new Promise((r) => setTimeout(r, 200)); } return st.first.then(() => st.got); };
  const kinKeys = () => [...told2].filter(([k]) => !k.endsWith(NEXT)).map(([, id]) => id);   // friends of friends have a stranger's limits, and make way as they do
  const open = async () => (shelf ||= await makeShelf({ backend: await backendFor('eodb-holding'), room, kin: kinKeys }));
  async function stop(clear) {
    const h = holding; holding = null; told2.clear(); clearInterval(rounds); if (h) h.stop(!outside()); for (const c of [...lines.keys()]) c.close(); lines.clear();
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
        holding = M.hold({ sk: key, room: () => s.free(), took: (c, at) => {
          // when all lines are taken, the one that has been quiet longest makes way, one with nothing here first
          if (lines.size >= s.limits.lines) { const [old] = [...lines].sort((a, b) => a[1].holds() - b[1].holds() || a[1].last() - b[1].last())[0]; lines.delete(old); old.close(); }
          lines.set(c, { at, ...serveStranger(c, s, { at, known: kinKeys().includes(at) }) }); c.onClose(() => lines.delete(c));
        } });
        answer();
        for (const b of s.vouchedFor().slice(-12)) holding.also(backKey(b));
        rounds = setInterval(() => holding && s.tryBacks(M.call, holding.id, 8, () => !!holding && outside()).catch((e) => log(e.message)), ROUND_MS);
      } }
    }
    if (was !== `${!!holding}${why}`) changed();
  }
  /** what may not go on is ended now, not when its line happens to be quiet */
  async function rest() { if (await whyNot({ nav, outside: outside(), holding: false })) for (const p of places.values()) p.rest(); if (!outside()) M.close(); }
  /** the switch "Use no outside services" does not wait for its turn */
  function endNow() { const h = holding; holding = null; told2.clear(); clearInterval(rounds); if (h) h.stop(true); for (const c of [...lines.keys()]) c.close(); lines.clear(); for (const p of places.values()) p.rest(); for (const x of leaving.values()) x.p.rest(); M.close(); }
  const tick = () => { if (!outside()) endNow(); return turn(); }, turn = () => (busy ||= step().then(rest).catch((e) => { log(e.message); }).finally(() => { busy = null; }));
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
      const name = isPeople(space) ? `eodb-people-${spaceOf(space)}` : `eodb-others-${space}`, first = () => alone(name).then((ok) => { if (!ok) throw Object.assign(new Error('another Foldbase tab looks after this'), { status: 503 }); });
      refused.delete(space); if (!on(space)) { refused.add(space); throw new Error('refused: not turned on on this device'); }
      const no = await whyNot({ nav, outside: outside(), holding: false }); if (no) throw new Error(`refused: ${no}`);
      await leaving.get(space)?.done; if (places.has(space)) return places.get(space); if (making.has(space)) return making.get(space);   // one for a space, however many ask at once
      const m = (async () => { const p = othersPlace({ allowed: () => may(space), secret: async () => { await first(); return may(space) && !(await whyNot({ nav, outside: true, holding: false })) ? secret()  : null; }, ...(isPeople(space) ? { meet: chosen, shards: true } : { meet: M }), backend: await backendFor(name), own: () => (holding && shelf ? { id: holding.id, back: async (box) => { const at = holding.also(backKey(box)); await shelf.vouch(at, box); return at; } } : null), log: () => {} });
      places.set(space, p); return p; })().finally(() => making.delete(space)); making.set(space, m); return m;
    },
    /** does this device keep the space's copies with others: its person's own yes, on this device */
    keeps: (space) => on(space), wanted: (space) => refused.has(space),
    keepWith(space, yes) { if (isPeople(space)) { const k = read('eodb-people-on'); k[spaceOf(space)] = yes ? YES : 0; keep.setItem('eodb-people-on', JSON.stringify(k)); return; } const k = keeping(); if (yes) k[space] = 1; else delete k[space]; keep.setItem('eodb-others-on', JSON.stringify(k)); },
    /** the name under which a space's copies with people the person knows are looked after, for the calls above and below */
    withPeople: (space) => `${PREFIX}${space}`,
    /** has the person said yes (true) or no (false) to it for this space? undefined while they have not */
    saidPeople: (space) => ({ [YES]: true, 0: false })[read('eodb-people-on')[space]],
    /** this device's key for the people of one shared space, while it holds; '' while it does not. `secret`: one of the space's that changes when somebody is taken out */
    peopleId(space, secret) {
      if (!secret) return ''; const all = read('eodb-hold-salts'), salt = hex(sha256(new TextEncoder().encode(`foldbase-others-salt/1|${secret}`))); if (all[space] !== salt) { delete all[space]; all[space] = salt; keep.setItem('eodb-hold-salts', JSON.stringify(all)); }
      if (!holding || !keep.getItem('eodb-hold-key')) return ''; answer(); return told2.get(space) || '';
    },
    /** a space that is shared with nobody any more, or that this device was taken out of: nobody of it is answered */
    notPeople(space) { const all = read('eodb-hold-salts'); if (!(space in all)) return; delete all[space]; keep.setItem('eodb-hold-salts', JSON.stringify(all)); answer(); },
    /** in one shared space: `heard` (Map device -> its key for holding), and `there`, the devices of other people in it now. One that was heard before and is still there stays; one that is not there any more is not used from now on.
     *  What was heard in a space this device is giving up is forgotten (index.html, and `gone` above) */
    setPeople(space, heard, there, more = new Map()) {
      setNear(space, there, more);
      const all = read('eodb-hold-people'), was = JSON.stringify(all), had = all[space] || {}, l = Object.fromEntries([...there].sort().filter((d) => heard.get(d) || had[d]).map((d) => [d, heard.get(d) || had[d]]));
      if (Object.keys(l).length) all[space] = l; else delete all[space];
      if (was === JSON.stringify(all)) return false; keep.setItem('eodb-hold-people', JSON.stringify(all)); return true;
    },
    people: () => people().size,
    /** how many different people one shares with and who hold, as far as can be told */
    persons() { const l = [...network().values()].filter((x) => !x.by).map((x) => new Set(x.t)); let n = 0; while (l.length) { const a = l.pop(); n++; for (let i = 0; i < l.length; i++) if ([...l[i]].some((t) => a.has(t))) { for (const t of l[i]) a.add(t); l.splice(i, 1); i = -1; } } return n; },
    /** what this device says in a shared space beside its key: the key it may be passed on by, and those it passes on there */
    passOn(space) {
      if (!holding || !told2.has(space)) return {}; const N = marked(), no = gone(), here = new Set(Object.values(N[space] || {}).flatMap((x) => x.t || [])), l = [];
      for (const [k, x] of Object.entries(N)) if (k !== space && !no.has(k)) for (const d of Object.values(x || {})) if (isKey(d.next) && d.t?.length && !d.t.some((t) => here.has(t)) && !l.some((o) => o.t.some((t) => d.t.includes(t)))) l.push(d);
      return { next: told2.get(space + NEXT), via: l.map((d) => [hex(sha256(new TextEncoder().encode(`${space}|${d.next}`))), d.next]).sort((a, b) => (a[0] < b[0] ? -1 : 1)).slice(0, PASS).map(([, n]) => n) };
    },
    /** no longer, from this moment: nothing more is left with anyone, and what was left is asked back meanwhile */
    leave(space) {
      const p = places.get(space), k = keeping(); places.delete(space); if (p) { const x = { p }; leaving.set(space, x); x.done = p.wipe().catch(() => {}).finally(() => { p.close(); leaving.delete(space); }); }
      if (isPeople(space)) this.keepWith(space, false); else { delete k[space]; keep.setItem('eodb-others-on', JSON.stringify(k)); } return leaving.get(space)?.done;
    },
    placeOf: (space) => places.get(space) || null, forget(space) { const p = places.get(space); places.delete(space); p?.close(); },
    close() { stop(false); for (const p of places.values()) p.close(); for (const h of held.values()) h.end?.(); M.close(); },
  };
}
