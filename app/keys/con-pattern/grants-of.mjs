// grants-of.mjs: one reading of every grant in force in a space, in one shape (SHARING-MODEL-2026-12-22.md, S1). Read only: it changes nothing and holds no secret.
// A grant says who (a device key), which things (a scope), what they may do (rights), until when, and from whom. Pharos already has it: a capability. The engine and the page wrap it in many ways
// (a device link, an own link, a view-only link, a member's link, a scoped share) and a login offer is the same thing under another kind of entry. This lists them all alike, so that those wrappers can be seen
// to differ in scope, rights and grantee, and not in kind. It is not a decision about what to keep; that is the later stages.
//   via: 'maker'   the device that made the space (a capability from the account's key, for a writer name no guest can have)
//        'device'  a device that belongs (it has published a key to be written to)
//        'link'    a capability whose holder is not a device: an invite, standing until it is used or taken back; it carries the right to be passed on, which is what makes it a link
//   mine: whether the grantee is one of the maker's own devices. That is NOT read from the rights: it is the maker's own word, given after that device's code was compared (the engine's markMine, voided when its key changes),
//        shown beside the grant so that access and trust can be read together. A capability only says what a device may do; a device that merely joined holds one and is not "mine".
//        'login'   an offer of one saved login (login-grant.mjs): the scope is "login:<id>", the right is "use" (the owner's device makes the call), "use" and "write", or "secret" (the secret was given)
// What it lists: only grants IN FORCE. A capability nothing authorized, one taken back, or a login offer that was retracted is not here, and neither is history of what was granted once.
import { grants as loginOffers } from '../con-figure/login-grant.mjs';

const isExpired = (until, now) => until != null && !(Date.parse(until) > now);
/** every grant in force: [{ id, via, grantee, grantor, scope, rights, from, until, expired, mine }], the same order every time */
export function grantsOf(space, { now = Date.now() } = {}) {
  const people = space.members(), members = new Set(people.map((m) => m.pub)), mineOf = new Set(people.filter((m) => m.mine === true).map((m) => m.pub)), rows = [];
  for (const c of space.capabilities()) {
    const maker = c.grantedBy === space.rootPub && !String(c.writer).startsWith('guest.');
    rows.push({ id: `cap:${String(c.subject).slice(0, 16)}:${String(c.sig).slice(0, 12)}`, via: maker ? 'maker' : members.has(c.subject) ? 'device' : 'link', grantee: c.subject, grantor: c.grantedBy, scope: [...c.scope], rights: [...c.rights], from: c.from ?? null, until: c.until ?? null, expired: isExpired(c.until, now), mine: mineOf.has(c.subject) });
  }
  for (const g of loginOffers(space, { now })) if (g.live) rows.push({ id: `login:${g.id}`, via: 'login', grantee: g.to, grantor: g.owner, scope: [`login:${g.login}`], rights: g.mode === 'secret' ? ['secret'] : ['use', ...(g.rights.includes('write') ? ['write'] : [])], from: null, until: g.until ?? null, expired: false, mine: mineOf.has(g.to) });
  return rows.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}
