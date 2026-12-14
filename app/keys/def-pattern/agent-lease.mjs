// agent-lease.mjs: what an OUTSIDE agent (a model provider, an assistant over MCP or the HTTP API, anything that is not one of the person's own devices) is allowed to see, for what, and until when.
// DEF·Pattern: a delegation the owner makes and can end (owner-authority.md designs leases; this is the part the apps can use today).
//
// THE RULE THE OWNER SET: an outside agent gets either SEALED content (counts, nothing named) or GATED content (what is typed as a person's or a thing's identity is replaced by a stand-in; free text stays home).
// A lease says which of the two, which tools, and its end. agent-gate.mjs does the releasing; connect/leased.mjs and agent.mjs are the doors that ask it.
//
// WHAT IT REFUSES, so nothing is guessed:
//   - a lease with no end. There is no default expiry: how long an outside agent may look is the owner's to say (no hand-set line).
//   - a tool the gate does not know how to release. A lease can name only space_overview and query today (READ_TOOLS); search, documents and files hold free text, and only the reader can say where a name is in a sentence (see agent-gate.mjs).
//   - a revoked or expired lease, at every call.
// A lease is a record, not a secret: the owner keeps it where the door can read it (a JSON-lines file; connect/leased.mjs). A revision is a NEW line that supersedes the old one (revoke, below), never an edit: what was granted and when stays.
// The command that writes and ends a lease is connect/lease.mjs (Node only: this file is also loaded by the page, through agent.mjs).
// Not built (typed gap): the lease is not a signed entry in the log, so the owner's OTHER devices do not see it and it is enforced only at the door that reads it.
import { want as asWant, LeaseError, MODES } from '../sig-ground/agent-want.mjs';

export { LeaseError, MODES };
export const READ_TOOLS = ['space_overview', 'query'];
const strings = (xs, what) => { if (!Array.isArray(xs) || xs.some((x) => typeof x !== 'string' || !x)) throw new LeaseError('SHAPE', `${what} must be a list of names`); return [...xs]; };
const randomHex = (n) => [...globalThis.crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, '0')).join('');

/** the owner answers a want: `expires` is required and in milliseconds since the epoch; `open` is what the OWNER declares holds no name (`fields`: "Table.Field"; `files`: workspace paths) */
export function grant(wanted, { expires, now = Date.now(), open = {}, tools } = {}) {
  const w = asWant(wanted);
  if (!Number.isFinite(expires) || expires <= now) throw new LeaseError('NO_EXPIRY', 'a lease needs an end the owner chose: there is no default, and it cannot already be over');
  const named = tools === undefined ? READ_TOOLS : strings(tools, 'tools');
  const unknown = named.filter((t) => !READ_TOOLS.includes(t));
  if (unknown.length) throw new LeaseError('TOOL', `a lease can name only ${READ_TOOLS.join(' and ')} for now; ${unknown.join(', ')} hold free text, and only the reader can say where a name is in a sentence`);
  const allowed = named.filter((t) => !w.tools.length || w.tools.includes(t));
  if (!allowed.length) throw new LeaseError('NO_TOOL', `the agent wants ${w.tools.join(', ')} and the owner allowed ${named.join(', ')}: nothing is left to lease`);
  return Object.freeze({ v: 1, id: randomHex(16), agent: w.agent, purpose: w.purpose, mode: w.mode, tools: Object.freeze(allowed),
    open: Object.freeze({ fields: Object.freeze(strings(open.fields || [], 'open.fields')), files: Object.freeze(strings(open.files || [], 'open.files')) }), grantedAt: now, expires });
}

/** the one line that ends a lease. Append it to the lease file; the lease line stays, so the record of what was granted is kept */
export const revoke = (lease, { now = Date.now(), why = '' } = {}) => ({ revoke: lease.id, at: now, why: String(why) });

/** a lease file is lines of JSON: the lease first, then any revocations. A line that is not JSON, or a file with no lease, is refused: the door fails closed. */
export function fromLines(text) {
  let lease = null; const revoked = [];
  for (const line of String(text).split('\n')) {
    if (!line.trim()) continue;
    let j; try { j = JSON.parse(line); } catch { throw new LeaseError('SHAPE', 'the lease file has a line that is not JSON'); }
    if (j && j.revoke) revoked.push(j); else if (j && j.v === 1 && !lease) lease = j;
  }
  if (!lease) throw new LeaseError('NO_LEASE', 'the lease file holds no lease');
  return { lease, revoked };
}

/** is this lease alive now (known, not ended by the owner, not past its end)? Throws a LeaseError whose words are for the agent's owner. */
export function live(lease, { now = Date.now(), revoked = [] } = {}) {
  if (!lease || lease.v !== 1 || !MODES.includes(lease.mode) || !Number.isFinite(lease.expires)) throw new LeaseError('SHAPE', 'that is not a lease this door knows');
  if (revoked.some((r) => r.revoke === lease.id)) throw new LeaseError('REVOKED', 'this lease was ended by the owner');
  if (now >= lease.expires) throw new LeaseError('EXPIRED', 'this lease has ended; the owner can grant another');
  return true;
}

/** may this lease be used for this tool now? */
export function check(lease, tool, opts = {}) {
  live(lease, opts);
  if (!lease.tools.includes(tool)) throw new LeaseError('TOOL', `this lease allows ${lease.tools.join(' and ')}, not ${tool}`);
  return true;
}
