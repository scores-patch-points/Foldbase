// ipfs-circle.mjs: who this computer's IPFS program knows. Only devices of the spaces it shares: the person's own, and those of people they chose to connect with (the owner, 31 Dec 2026). What is shared with them goes over it by
// itself. There is no public directory to find anybody in, so the devices tell each other where they are, and everybody else is turned away (kubo.mjs).
//
// HOW THEY LEARN IT. Over the live line between two devices that are connected already (engine.mjs `live`: sealed, and the other end is the device that signed the introduction). Never in the log: a log is not forgotten, and the
// addresses a person had are where they have been. Each computer keeps the newest it heard, sealed with the system's key (desktop/reach.cjs), so the two find each other again when the relay that introduced them is down.
// Whoever is no longer in the space is no longer given to the program, which drops them.
//
// Typed gap: two devices that never had a live line do not meet over IPFS; their pieces go by the other places. Typed gaps, hand-set: MOST_PEOPLE, MOST_AT.
const PEER = /^[1-9A-HJ-NP-Za-km-z]{40,80}$/;   // regex-ok: an IPFS identity
const PUB = /^[0-9a-f]{64}$/;   // regex-ok: a key's hex format
const AT = /^\/(?:ip4\/\d{1,3}(?:\.\d{1,3}){3}|ip6\/[0-9a-f:]{2,39})\/(?:tcp\/\d{1,5}|udp\/\d{1,5}\/quic-v1)$/;   // regex-ok: an address of IPFS's own form, by number only: a name would be looked up
const HERE = /^\/(?:ip4\/(?:127|0|22[4-9]|23\d|24\d|25[0-5])\.|ip6\/(?:::1?\/|fe80|ff))/;   // regex-ok: addresses that lead to this computer itself, to nothing, or to everyone
const MOST_PEOPLE = 64, MOST_AT = 8;

/** what one device says of itself, or null. It came from outside: nothing but a plain identity and plain addresses is taken */
export function cleanSelf(x) {
  if (!x || typeof x !== 'object' || typeof x.peer !== 'string' || !PEER.test(x.peer)) return null;
  const at = (Array.isArray(x.at) ? x.at : []).map((a) => String(a).split('/p2p/')[0]).filter((a) => AT.test(a) && !HERE.test(a));
  return { peer: x.peer, at: [...new Set(at)].slice(0, MOST_AT) };
}
export const cleanPeople = (l) => { const out = new Map(); for (const x of Array.isArray(l) ? l : []) { const s = cleanSelf(x); if (s && PUB.test(x.dev || '') && out.size < MOST_PEOPLE) out.set(x.dev, { dev: x.dev, ...s }); } return [...out.values()].sort((a, b) => (a.dev < b.dev ? -1 : 1)); };

/**
 * the page's part, one for each space. `ask(people | null)`: the program's end -> { peer, at, people } (this computer, and who is kept) or { error }. -> { tick(), stop() }
 */
export function circle(space, ask) {
  const known = new Map(); let begun = false, mine = null, turn = Promise.resolve();
  const here = () => new Map(space.members().filter((m) => !m.self && !m.changed).flatMap((m) => [[m.pub, m.pub], [m.id, m.pub]]));
  const say = (again = false) => { if (mine) space.live.send({ k: 'ipfs', again, ...mine }); };
  const round = async () => {
    if (!begun) { const r = await ask(null); if (!r || r.error) throw new Error((r && r.error) || 'no answer'); for (const p of cleanPeople(r.people)) if (!known.has(p.dev)) known.set(p.dev, p); begun = true; }
    const now = new Set(here().values()); for (const d of [...known.keys()]) if (!now.has(d)) known.delete(d);
    const r = await ask(cleanPeople([...known.values()])); if (!r || r.error) throw new Error((r && r.error) || 'no answer');
    mine = cleanSelf(r); return r;
  };
  const tick = () => { const p = turn.then(async () => { const r = await round(); say(); return r; }); turn = p.catch(() => {}); return p; };
  const off = space.live.on(({ peer, note }) => {
    if (!note || note.k !== 'ipfs') return; const dev = here().get(peer), s = cleanSelf(note); if (!dev || !s) return;
    if (note.again !== true) say(true);   // both know each other after one note, and an answer is not answered
    const had = known.get(dev); if (had && had.peer === s.peer && JSON.stringify(had.at) === JSON.stringify(s.at)) return;
    known.set(dev, { dev, ...s }); if (begun) tick().catch(() => {});
  });
  return { tick, stop: off };
}
