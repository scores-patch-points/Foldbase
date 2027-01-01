// ipfs-circle.mjs: who this computer's IPFS program knows. Only devices of the spaces it shares: the person's own, and those of people they chose to connect with (the owner, 31 Dec 2026). What is shared with them goes over it by
// itself. There is no public directory to find anybody in, so the devices tell each other where they are, and everybody else is turned away (kubo.mjs).
//
// HOW THEY LEARN IT. Over the live line between two devices that are connected already (engine.mjs `live`: sealed, and the other end is the device that signed the introduction). Where there is none, as between people, whose
// devices have no live line unless they turn it on: by a drop on the relay (engine.mjs `signal`: sealed, collected once, gone within ten minutes), signed by the device it is from and for one other only. Never in the log: a log is not forgotten, and the
// addresses a person had are where they have been. Each computer keeps the newest it heard, sealed with the system's key (desktop/reach.cjs), so the two find each other again when the relay that introduced them is down.
// Whoever is no longer in the space is no longer given to the program, which drops them.
//
// What it tells them: this computer's addresses, as any straight connection does.
// Typed gap: two devices with neither a live line nor a relay do not meet over IPFS; their pieces go by the other places. Typed gaps, hand-set: MOST_PEOPLE, MOST_AT and the times below.
const PEER = /^[1-9A-HJ-NP-Za-km-z]{40,80}$/;   // regex-ok: an IPFS identity
const PUB = /^[0-9a-f]{64}$/;   // regex-ok: a key's hex format
const AT = /^\/(?:ip4\/\d{1,3}(?:\.\d{1,3}){3}|ip6\/[0-9a-f:]{2,39})\/(?:tcp\/\d{1,5}|udp\/\d{1,5}\/quic-v1)$/;   // regex-ok: an address of IPFS's own form, by number only: a name would be looked up
const HERE = /^\/(?:ip4\/(?:127|0|22[4-9]|23\d|24\d|25[0-5])\.|ip6\/(?:::1?\/|fe80|ff))/;   // regex-ok: addresses that lead to this computer itself, to nothing, or to everyone
const MOST_PEOPLE = 64, MOST_AT = 8, MOST_VIA = 4;
const DROP_MS = 4 * 60_000, KNOWN_MS = 30 * 60_000, FRESH_MS = 15 * 60_000, PER_ROUND = 6;   // how often a drop is left for and looked for from a device not heard, and from one that was; how old one may be; how many devices in a round
const te = new TextEncoder(), td = new TextDecoder();

/** what one device says of itself, or null: where its IPFS program is, if it has one, and the key it holds locked pieces under for people it knows (others.mjs), if it does. It came from outside: nothing but a plain identity and plain addresses is taken */
export function cleanSelf(x) {
  if (!x || typeof x !== 'object') return null; const key = (k) => typeof k === 'string' && PUB.test(k), hold = key(x.hold) ? { hold: x.hold, ...(key(x.next) ? { next: x.next } : {}), ...(Array.isArray(x.via) && x.via.some(key) ? { via: [...new Set(x.via.filter(key))].slice(0, MOST_VIA) } : {}) } : {};
  if (typeof x.peer !== 'string' || !PEER.test(x.peer)) return hold.hold ? { peer: '', at: [], ...hold } : null;
  const at = (Array.isArray(x.at) ? x.at : []).map((a) => String(a).split('/p2p/')[0]).filter((a) => AT.test(a) && !HERE.test(a));
  return { peer: x.peer, at: [...new Set(at)].slice(0, MOST_AT), ...hold };
}
export const cleanPeople = (l) => { const out = new Map(); for (const x of Array.isArray(l) ? l : []) { const s = cleanSelf(x); if (s && s.peer && PUB.test(x.dev || '') && out.size < MOST_PEOPLE) out.set(x.dev, { dev: x.dev, peer: s.peer, at: s.at }); } return [...out.values()].sort((a, b) => (a.dev < b.dev ? -1 : 1)); };

const statement = async (body, pub) => `foldbase-ipfs/1\n${[...new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', te.encode(body)))].map((b) => b.toString(16).padStart(2, '0')).join('')}\n${pub}`;
/** what one device leaves for another, and what the other makes of it: null unless that device signed it, for this one, in this space, just now */
export async function sealSelf(space, to, self, now = Date.now()) { const A = space.videoAuth(), body = JSON.stringify({ in: A.space, from: A.pub, to, ts: now, peer: self.peer, at: self.at, ...(self.hold ? { hold: self.hold, next: self.next, via: self.via } : {}) }); return te.encode(JSON.stringify({ body, sig: space.signStatement(await statement(body, A.pub)) })); }
export async function openSelf(space, from, bytes, now = Date.now()) {
  try { const A = space.videoAuth(), { body, sig } = JSON.parse(td.decode(bytes)); if (!A.counts(from) || !A.verify(from, await statement(body, from), sig)) return null; const b = JSON.parse(body); return b.in === A.space && b.from === from && b.to === A.pub && Math.abs(now - b.ts) < FRESH_MS ? cleanSelf(b) : null; } catch { return null; }
}

/**
 * the page's part, one for each space. `ask(people | null)`: the program's end -> { peer, at, people } (this computer, and who is kept) or { error }; {} where there is no such program.
 * `hold()`: this device's key for holding, or '', or { hold, next, via } (others.mjs: `next` is the key it may be passed on by, `via` the keys it passes on, which nobody is named for). `heard(Map device -> key, Map device -> { next, via })`: theirs, at every round. -> { tick(), stop() }
 */
export function circle(space, ask, { now = Date.now, hold = () => '', heard: holds = () => {} } = {}) {
  const known = new Map(), heard = new Map(), dropped = new Map(); let begun = false, mine = null, news = '', newsAt = -Infinity, turn = Promise.resolve();
  const here = () => new Map(space.members().filter((m) => !m.self && !m.changed).flatMap((m) => [[m.pub, m.pub], [m.id, m.pub]]));
  const say = (again = false) => { if (mine) space.live.send({ k: 'ipfs', again, ...mine }); };
  const round = async () => {
    if (!begun) { const r = await ask(null); if (!r || r.error) throw new Error((r && r.error) || 'no answer'); for (const p of cleanPeople(r.people)) if (!known.has(p.dev)) known.set(p.dev, p); begun = true; }
    const there = new Set(here().values()); for (const d of [...known.keys()]) if (!there.has(d)) known.delete(d);
    const r = await ask(cleanPeople([...known.values()])); if (!r || r.error) throw new Error((r && r.error) || 'no answer');
    const h = hold(); mine = cleanSelf({ ...r, ...(typeof h === 'string' ? { hold: h } : h) }); { const t = JSON.stringify(mine && [mine.peer, mine.hold, mine.next, mine.via]); if (t !== news) { if (news) newsAt = now(); news = t; } }   // something new to say, after the first time: a drop is gone in ten minutes and those known look every KNOWN_MS, so for that long it is left again and again
    const l = [...known].filter(([, x]) => x.hold); holds(new Map(l.map(([d, x]) => [d, x.hold])), new Map(l.map(([d, x]) => [d, { next: x.next, via: x.via }]))); return r;
  };
  const learn = (dev, s) => {
    const had = known.get(dev); heard.set(dev, now()); s = { ...s, ...(!s.peer && had ? { peer: had.peer, at: had.at } : {}), ...(!s.hold && had && had.hold ? { hold: had.hold, next: had.next, via: had.via } : {}) };   // another window of the same device may know less than this one's did
    if (had && had.peer === s.peer && had.hold === s.hold && had.next === s.next && JSON.stringify([had.at, had.via]) === JSON.stringify([s.at, s.via])) return false;
    known.set(dev, { dev, ...s }); return true;
  };
  /** for those with no live line: leave word of this computer, and look for theirs */
  const drops = async () => {
    if (!mine || !space.signal || !space.videoAuth) return false; let any = false; const me = space.videoAuth().pub, t = now();
    const due = [...new Set(here().values())].filter((d) => t - (dropped.get(d) ?? -Infinity) >= (t - (heard.get(d) ?? -Infinity) < KNOWN_MS && t - newsAt > KNOWN_MS + DROP_MS ? KNOWN_MS : DROP_MS)).sort((a, b) => (dropped.get(a) || 0) - (dropped.get(b) || 0)).slice(0, PER_ROUND);
    await Promise.all(due.map(async (d) => {
      dropped.set(d, t);
      try { await space.signal(`ipfs|${me}|${d}`).put(await sealSelf(space, d, mine, t)); } catch { /* the last one is still there, or the relay is away */ }
      try { const b = await space.signal(`ipfs|${d}|${me}`).take(), s = b && await openSelf(space, d, b, now()); if (s && learn(d, s)) any = true; } catch { /* the relay is away */ }
    })); return any;
  };
  const tick = () => { const p = turn.then(async () => { let r = await round(); say(); if (await drops()) r = await round(); return r; }); turn = p.catch(() => {}); return p; };
  const off = space.live.on(({ peer, note }) => {
    if (!note || note.k !== 'ipfs') return; const dev = here().get(peer), s = cleanSelf(note); if (!dev || !s) return;
    if (note.again !== true) say(true);   // both know each other after one note, and an answer is not answered
    if (learn(dev, s) && begun) tick().catch(() => {});
  });
  return { tick, stop: off };
}
