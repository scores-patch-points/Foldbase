// remote-drive.mjs: drive a paired node in the background over the log. A viewer appends remote-ask+ (to one node, one background op);
// that node answers remote-tell+. Nothing is dialled (both travel the log the way inference does, so they work wherever sync works),
// nothing touches the host's screen (there is no foreground op to misuse), and nothing here holds a credential: the host runs the op
// on its own computer with its own logins, and only nodes paired with it in either direction are answered (pair.mjs paired).
// Ops: `where` — what the host is looking at ({sel, view}), so the viewer opens the same thing natively from its own synced
// copy; `caps` — what the host can do for you (the shared pool, per node); `run` — do one named capability with params
// and bring back the value. Doing things on the other device without occupying its screen is the whole point, not a limit
// to lift later quietly.
export const OPS = Object.freeze(['where', 'caps', 'run']);
// where: what the host is looking at. caps: what the host can do for you (the pool directory). run: do one named
// capability with params and bring back the value. run never touches the host's screen: handlers are background
// functions the host defines (a sensor read, a credential-backed fetch); the module only carries data, never credentials.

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
    && OPS.includes(b.op) && !!b.params && typeof b.params === 'object' && !Array.isArray(b.params) && opParamsOk(b.op, b.params);
}
export function isTell(b) {
  return !!b && typeof b === 'object' && !Array.isArray(b)
    && typeof b.req === 'string' && b.req !== ''
    && isKey(b.from) && isKey(b.to) && b.from !== b.to
    && !!b.result && typeof b.result === 'object' && !Array.isArray(b.result);
}

import { paired as realPaired } from './hyphae/pair.mjs';

/** a tell answers no more than 64K of JSON: a capability that returns more says too-big instead of bloating the log every member keeps. */
export const MAX_TELL = 65536;

/** per-op shape beyond the envelope: run names a capability and carries its params. */
export function opParamsOk(op, params) {
  if (op === 'run') return !!params && typeof params === 'object' && !Array.isArray(params) && typeof params.cap === 'string' && params.cap.length > 0 && params.cap.length <= 64;
  return true;
}

/** the tells this device should write now: one per unanswered ask to me from a node I may hear. `state` is what a `where` answer carries ({sel, view}); `caps` names the background handlers this host offers ({name: async (params) => value}). Pure apart from the handlers it is given: the page and the tests call the same function. Unknown ops are ignored (a newer viewer may ask for ops this host does not know); the pairing rule defaults to the account merge and is injectable for the space's own marks. */
export async function answerAsks({ asks = [], tells = [], pairs = [], me, state = {}, caps = {}, paired: isPaired } = {}) {
  const f = isPaired || realPaired;
  const out = [];
  for (const a of asksToAnswer(asks, tells, me, pairs, { paired: f })) {
    if (!opParamsOk(a.op, a.params)) continue;
    if (a.op === 'where') out.push(tellBody({ req: a.id, from: me, to: a.from, result: { sel: state.sel ?? null, view: state.view ?? null } }));
    else if (a.op === 'caps') out.push(tellBody({ req: a.id, from: me, to: a.from, result: { ops: [...OPS], caps: Object.keys(caps) } }));
    else if (a.op === 'run') {
      const h = caps[a.params.cap];
      let result;
      if (typeof h !== 'function') result = { ok: false, error: 'unknown-cap' };
      else { try { result = { ok: true, value: await h(a.params.params ?? {}) }; } catch (e) { result = { ok: false, error: String((e && e.message) || e).slice(0, 120) }; } }
      if (JSON.stringify(result).length > MAX_TELL) result = { ok: false, error: 'too-big' };
      out.push(tellBody({ req: a.id, from: me, to: a.from, result }));
    }
  }
  return out;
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
