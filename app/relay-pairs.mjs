// relay-pairs.mjs: the one-time pairing drops a relay holds, and what keeps one stranger from taking them all. Used by relay.mjs (and serve.mjs); the Cloudflare Worker uses the price and `sourceOf`.
//
// A drop needs no pass (the device collecting it holds nothing yet), so a count alone is not a limit: whoever gets there first takes every place. Three things instead, and a real pairing is never
// answered "full":
//   - ONE SOURCE keeps only a few drops at a time: its own oldest go first. An address is held in memory beside its drop and nowhere else; it is not written or logged. Behind a proxy that does not
//     say who is asking (or an onion service) there is no source, and this rule is not applied.
//   - A CROWDED relay asks for work (relay-work.mjs): free while little is waiting, then more the fuller it is. An app from before this cannot pay, and so cannot leave a drop while the relay is crowded.
//   - A FULL relay makes room: the oldest drop of whoever holds most, else the oldest of those least was paid for.
//
// typed gaps: every number here is hand-set and none is measured against real traffic.
import { clientAddress, parseAddress } from './gate.mjs';

export const PER_SOURCE = 20;          // drops one source keeps at a time
export const FREE_SHARE = 0.1;         // the share of the places that costs nothing
export const BITS = 12, MORE_BITS = 6; // the price past that share, and what is added in proportion to how full it is (at most 2^18 hashes on average)

/** what a drop costs when `waiting` of `limit` places are taken: 0 is free */
export function pairPrice({ waiting, limit }) {
  if (!limit || waiting < Math.floor(limit * FREE_SHARE)) return 0;
  return BITS + Math.floor(MORE_BITS * Math.min(1, waiting / limit));
}

// loopback and private ranges: only from these is an address added by a proxy in front read without the operator saying there is one
const near = (a) => !!a && (a.v === 4 ? (a.n >> 24n) === 127n || (a.n >> 24n) === 10n || (a.n >> 20n) === 0xac1n || (a.n >> 16n) === 0xc0a8n : a.n === 1n || (a.n >> 121n) === 0x7en);
/** who sent this, as far as one source can be told from another: an IPv4 address, the /64 of an IPv6 one, or '' when it cannot be told */
export function sourceOf(req, { trustProxy = false, header = null } = {}) {
  let from = clientAddress(req, { trustProxy, header });
  if (!trustProxy && !header && near(parseAddress(from))) {
    const said = clientAddress(req, { trustProxy: true });
    if (said !== from) from = said; else if (/^(127\.|::1$|::ffff:127\.)/.test(from)) return '';   // regex-ok: a loopback address
  }
  const a = parseAddress(from); if (!a) return '';
  return a.v === 6 ? `6:${(a.n >> 64n).toString(16)}` : `4:${a.n}`;
}

export function pairShelf({ limit, perSource, work = true, now = Date.now } = {}) {
  const each = perSource === undefined || perSource === null || perSource === '' || !(Number(perSource) >= 0) ? PER_SOURCE : Number(perSource);
  const held = new Map();   // id -> { body, until, source, bits }, oldest first
  const from = new Map();   // source -> Set of its ids, oldest first
  const drop = (id) => { const v = held.get(id); if (!v) return null; held.delete(id); const s = from.get(v.source); if (s) { s.delete(id); if (!s.size) from.delete(v.source); } return v; };
  const victim = () => {
    let most = null; for (const s of from.values()) if (!most || s.size > most.size) most = s;
    if (most && most.size > 1) return most.values().next().value;
    let id = null, least = Infinity; for (const [k, v] of held) if (v.bits < least) { id = k; least = v.bits; if (!least) break; }
    return id;
  };
  return {
    get size() { return held.size; },
    has: (id) => held.has(id),
    all: () => new Map(held),
    price: () => (work ? pairPrice({ waiting: held.size, limit }) : 0),
    sweep() { const t = now(); for (const [id, v] of held) if (v.until < t) drop(id); },
    take(id) { return drop(id); },
    put(id, body, { source = '', bits = 0, until }) {
      const mine = source ? from.get(source) : null;
      if (mine && each) while (mine.size >= each) drop(mine.values().next().value);
      if (limit) while (held.size >= limit) drop(victim());
      held.set(id, { body, until, source, bits });
      if (source) (from.get(source) || from.set(source, new Set()).get(source)).add(id);
    },
  };
}
