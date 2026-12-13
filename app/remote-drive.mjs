// remote-drive.mjs: drive a paired node in the background over the log. A viewer appends remote-ask+ (to one node, one background op);
// that node answers remote-tell+. Nothing is dialled (both travel the log the way inference does, so they work wherever sync works),
// nothing touches the host's screen (there is no foreground op to misuse), and nothing here holds a credential: the host runs the op
// on its own computer with its own logins, and only nodes paired with it in either direction are answered (pair.mjs paired).
// Ops (v1): `where` — what the host is looking at ({sel, view}), so the viewer opens the same thing natively from its own synced
// copy. Doing things on the other device without occupying its screen is the whole point, not a limit to lift later quietly.
export const OPS = Object.freeze(['where']);

const HEX64 = /^[0-9a-f]{64}$/;
const isKey = (s) => typeof s === 'string' && HEX64.test(s);

/** an ask to one node: {id (16 hex), from, to (device pubs), op, params}. Plain JSON; nothing here can carry a credential. */
export function askBody({ id, from, to, op, params = {} } = {}) { return { id, from, to, op, params }; }
/** the answer: {req (the ask id), from (the host), to (the viewer), result}. */
export function tellBody({ req, from, to, result = {} } = {}) { return { req, from, to, result }; }

export function isAsk(b) {
  return !!b && typeof b === 'object' && !Array.isArray(b)
    && typeof b.id === 'string' && /^[0-9a-f]{16}$/.test(b.id)
    && isKey(b.from) && isKey(b.to) && b.from !== b.to
    && OPS.includes(b.op) && !!b.params && typeof b.params === 'object' && !Array.isArray(b.params);
}
export function isTell(b) {
  return !!b && typeof b === 'object' && !Array.isArray(b)
    && typeof b.req === 'string' && b.req !== ''
    && isKey(b.from) && isKey(b.to) && b.from !== b.to
    && !!b.result && typeof b.result === 'object' && !Array.isArray(b.result);
}

import { paired as realPaired } from './hyphae/pair.mjs';

/** the tells this device should write now: one per unanswered ask to me from a node I may hear. `state` is what a `where` answer carries ({sel, view}). Pure: the page and the tests call the same function. Unknown ops are ignored (a newer viewer may ask for ops this host does not know); the pairing rule defaults to the account merge and is injectable for the space's own marks. */
export function answerAsks({ asks = [], tells = [], pairs = [], me, state = {}, paired: isPaired } = {}) {
  const f = isPaired || realPaired;
  return asksToAnswer(asks, tells, me, pairs, { paired: f })
    .filter((a) => a.op === 'where')
    .map((a) => tellBody({ req: a.id, from: me, to: a.from, result: { sel: state.sel ?? null, view: state.view ?? null } }));
}

/** the asks to `me` that count: well-formed, addressed here, unanswered, and from a node paired with me. Log order is kept (oldest first). */
export function asksToAnswer(askBodies, tellBodies, me, pairBodies, { paired } = {}) {
  const isPaired = paired || ((bodies, a, b) => false);
  const answered = new Set((tellBodies || []).filter(isTell).map((t) => t.req));
  return (askBodies || []).filter((b) => isAsk(b) && b.to === me && !answered.has(b.id) && b.from !== me && isPaired(pairBodies, b.from, me));
}

/** the host's answer to one ask, or null: newest tell whose req cites the ask and whose from is the host. */
export function tellFor(tellBodies, askId, host) {
  const found = (tellBodies || []).filter((b) => isTell(b) && b.req === askId && b.from === host);
  return found.length ? found[found.length - 1] : null;
}
