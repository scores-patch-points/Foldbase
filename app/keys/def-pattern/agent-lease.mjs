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
// A lease can be NARROWED (narrow, below) and never widened by anything but a new grant: what is learned about what an agent used (sig-pattern/lease-ablate.mjs) can only close what was open.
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

const within_ = (a, b) => a.every((x) => b.includes(x));
/** is `next` no wider than `prev`: the same agent and mode, no later end, and no tool, field or file that `prev` did not have */
export const within = (next, prev) => !!next && !!prev && next.agent === prev.agent && next.mode === prev.mode && next.expires <= prev.expires
  && within_(next.tools, prev.tools) && within_(next.open.fields, prev.open.fields) && within_(next.open.files, prev.open.files);

/**
 * a NARROWER lease that supersedes this one: only the fields and files named stay open. It can only tighten: a field or file the lease does not already open, a later end, another mode or another tool is refused (WIDEN).
 * Returns the new lease and the line that ends the old one; the caller appends both to the lease file, so what was granted and what replaced it both stay (a revision is a new entry, never an edit).
 * Widening is the owner's alone and is a fresh `grant`: nothing that is learned can widen a lease.
 */
export function narrow(lease, { fields = lease.open.fields, files = lease.open.files, now = Date.now(), why = 'narrowed' } = {}) {
  const f = strings(fields, 'fields'), g = strings(files, 'files');
  const extra = [...f.filter((x) => !lease.open.fields.includes(x)), ...g.filter((x) => !lease.open.files.includes(x))];
  if (extra.length) throw new LeaseError('WIDEN', `a narrower lease cannot open ${extra.join(', ')}: only a new grant by the owner can`);
  const next = Object.freeze({ ...lease, id: randomHex(16), supersedes: lease.id, grantedAt: now, open: Object.freeze({ fields: Object.freeze([...new Set(f)]), files: Object.freeze([...new Set(g)]) }) });
  return { lease: next, ends: revoke(lease, { now, why }) };
}

/**
 * a lease file is lines of JSON: leases and revocations. The lease in force is the LAST one the owner has not ended; if every lease was ended, the last one is returned so the door says REVOKED. A line that says it supersedes
 * another is refused if it is wider than the one it names (WIDEN): a revision can only tighten. A line that is not JSON, or a file with no lease, is refused: the door fails closed.
 */
export function fromLines(text) {
  const leases = [], revoked = [];
  for (const line of String(text).split('\n')) {
    if (!line.trim()) continue;
    let j; try { j = JSON.parse(line); } catch { throw new LeaseError('SHAPE', 'the lease file has a line that is not JSON'); }
    if (j && j.revoke) revoked.push(j); else if (j && j.v === 1) leases.push(j);
  }
  if (!leases.length) throw new LeaseError('NO_LEASE', 'the lease file holds no lease');
  for (const l of leases) if (l.supersedes) {
    const prev = leases.find((x) => x.id === l.supersedes);
    if (!prev || !l.open || !prev.open || !Array.isArray(l.tools) || !Array.isArray(prev.tools) || !within(l, prev)) throw new LeaseError('WIDEN', 'a lease that says it replaces another is wider than it, or replaces one this file does not hold');
  }
  const ended = (l) => revoked.some((r) => r.revoke === l.id);
  const lease = [...leases].reverse().find((l) => !ended(l)) || leases[leases.length - 1];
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
