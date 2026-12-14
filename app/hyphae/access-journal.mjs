// access-journal.mjs: who was given what, when — recorded on the account, never in the pocket.
//
// A capability must be verifiable by every member, so it names a key, a scope and epochs, and nothing else. The mapping
// from that key to a person, and the record of when access was given or taken back, is the grantor's own business: it
// lives in the ACCOUNT SPACE (a space only the person's own devices are in, app/keys/ins-pattern/account-store.mjs) and it cites the
// capability by id only. Neither log alone puts a name beside a scope; together, on the owner's devices, they answer
// "who has access, since when".
//
// PURE. No storage, no crypto, no engine: rows in, rows out. The engine weaves `op(row)` with its own append and reads
// rows back from its own fold. What it deliberately does not hold: the negotiation that produced the grant, the content,
// or any field beyond the list in ALLOWED.
export const JOURNAL = 'eodb-access-journal/1';

const ALLOWED = ['v', 'kind', 'capId', 'space', 'name', 'scope', 'purpose', 'via', 'at', 'revokes'];
const LINE = (v) => typeof v === 'string' && v.length > 0 && v.length <= 200 && !v.includes('\n') && !v.includes('\r');
const WHEN = (v) => v === null || typeof v === 'number' || LINE(v);
const fail = (why) => { throw new Error('not a journal row: ' + why.join('; ')); };

/** a grant: the capability it records (id only), by what name, on what, why, and roughly when (a day, or an epoch number) */
export function granted({ capId, space, name, scope = [], purpose = '', via = 'link', at = null } = {}) {
  const why = [];
  if (!LINE(capId)) why.push('capId must be one line');
  if (!LINE(space)) why.push('space must be one line');
  if (!LINE(name)) why.push('name must be one line');
  if (!Array.isArray(scope) || !scope.every(LINE)) why.push('scope must be lines');
  if (purpose !== '' && !LINE(purpose)) why.push('purpose must be one line or empty');
  if (!['link', 'device', 'pair'].includes(via)) why.push('via must be link, device or pair');
  if (!WHEN(at)) why.push('at must be an epoch number, a line, or null');
  if (why.length) fail(why);
  return { v: 1, kind: JOURNAL, capId, space, name, scope: scope.slice(), purpose, via, at, revokes: null };
}

/** taking it back: cites the same capId; the original row is never rewritten */
export function revokedOf({ capId, at = null } = {}) {
  const why = [];
  if (!LINE(capId)) why.push('capId must be one line');
  if (!WHEN(at)) why.push('at must be an epoch number, a line, or null');
  if (why.length) fail(why);
  return { v: 1, kind: JOURNAL, capId: null, space: null, name: null, scope: [], purpose: '', via: null, at, revokes: capId };
}

/** what the engine weaves: an op and its body, in the page's own shape */
export const op = (row) => ({ op: 'acct-journal+', body: row });

/** the journal rows among a fold's entries, in the order they were folded */
export function rows(entries) {
  const out = [];
  for (const e of entries || []) { const b = e && (e.body || e); if (b && b.kind === JOURNAL) out.push(b); }
  return out;
}

const order = (v) => (typeof v === 'number' ? v : String(v || ''));
const cmp = (x, y) => { const a = order(x), b = order(y); return a < b ? -1 : a > b ? 1 : 0; };

/** who has access now, and who used to: [{ capId, space, name, scope, purpose, via, since, until }], oldest first */
export function current(entries) {
  const list = rows(entries), until = new Map();
  for (const b of list) if (b.revokes) until.set(b.revokes, b.at);
  const out = [];
  for (const b of list) {
    if (b.revokes || !b.capId) continue;
    out.push({ capId: b.capId, space: b.space, name: b.name, scope: b.scope.slice(), purpose: b.purpose, via: b.via, since: b.at, until: until.has(b.capId) ? until.get(b.capId) : null });
  }
  return out.sort((x, y) => cmp(x.since, y.since));
}

/** only those still holding access */
export const open = (entries) => current(entries).filter((x) => x.until === null);

/** the journal for one capability, as it happened */
export const forCap = (entries, capId) => rows(entries).filter((b) => b.capId === capId || b.revokes === capId);

/** the fields a row may ever hold: the guard against a later change quietly adding a secret */
export const FIELDS = Object.freeze(ALLOWED.slice());
