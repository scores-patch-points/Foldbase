// splice-keys.mjs: after two founders have agreed (splice-pockets.mjs), each pocket's devices can read what the other's write. The key exchange of hyphae/SPLICE.md.
//
// HOW. A device of pocket B reads pocket A as a view-only member of A, in a store of its own on that device. Nothing is copied from one log to the other, and B's devices gain no right to write in A.
// A's founder gives each of B's devices a HANDOUT: a view-only link into A, made from an invitation of its own, sealed to that one device's key and signed by A's founder device. A handout is an entry
// (`splice-key+`), so it travels as entries do:
//   - the first one, for B's founder device, is passed by hand, like the agreement was (offerKey, takeKey): before it, neither founder can read the other's log;
//   - every later one is written in A, B's founder reads it there and copies it into B, and the device it is for finds it in its own log (reconcile, readsFor).
// Which devices are B's is read from B's own log, through the founder's view-only copy of it: the grants in force there. Never from anything the other founder says about them.
//
// TAKING A DEVICE OUT. When B's founder removes a device, A's founder sees the grant gone in B's log and takes that device's way into A away: A's key changes, without it (reconcile). The same the other way.
// The same happens to all of them if either founder says their pocket is for its own devices only.
//
// WHAT A READER CHECKS before it opens anything: the handout is signed by the founder of a pocket this pocket has an agreement with, both founders signed that agreement, the handout is for this very
// device, what opens is a link into that very pocket, by that very invitation, and it gives no right to write.
//
// LIMITS, said plainly (SPLICE.md):
//   - whoever can get into either pocket can read both. That is what joining them means.
//   - a removal reaches the other pocket when that pocket's founder device next runs `reconcile` with a fresh copy. Until then the removed device can still read what the other pocket writes.
//   - what a device already read, it keeps. A new key stops what comes after.
import { agreementsIn, joinedView, handoutsBy, handoutText, readersOf, devicesOf, HANDOUT_OP } from './splice-pockets.mjs';
import * as H from './hyphae/index.mjs';
import { parseJoin } from './engine.mjs';
import * as A from './vendor/pharos/access.mjs';
import { verifyBytes } from './vendor/pharos/identity.mjs';
const S = H.splice;

export class SpliceKeyRefusal extends Error { constructor(code, message) { super(message); this.name = 'SpliceKeyRefusal'; this.code = code; } }

const INNER = 'eodb-splice-read/1', TEXT_TAG = 'hyphae-splice-key/1.';
const te = new TextEncoder();
const founds = (space, pub) => space.standing().some((c) => c.subject === pub && c.grantedBy === space.rootPub && !String(c.writer).startsWith('guest.') && c.rights.includes('grant'));

/** the pockets this one has an agreement with that counts: both founders signed it, and this pocket's side of it is this pocket, under the founder its own log shows. [{ root, name, founder, party }] */
export function partners(space) {
  const out = new Map();
  for (const r of agreementsIn(space)) {
    if (!S.isSplice(r)) continue;
    const i = r.parties.findIndex((p) => p.root === space.rootPub && p.name === space.logName);
    if (i < 0 || !founds(space, r.parties[i].founder)) continue;
    const p = r.parties[1 - i];
    out.set(p.root, { root: p.root, name: p.name, founder: p.founder, party: p });
  }
  return [...out.values()];
}

/** is this handout one that pocket `from` (a partner, or this pocket itself) made for a device of pocket `into`, signed by that pocket's founder? */
function signedBy(b, from, into) {
  if (!b || b.v !== 1 || !b.from || b.from.root !== from.root || b.from.name !== from.name || b.from.founder !== from.founder || b.into !== into || typeof b.sig !== 'string') return false;
  try { return verifyBytes(from.founder, te.encode(handoutText(b)), b.sig); } catch (e) { return false; }
}
const myHandouts = (space, into) => handoutsBy(space, space.rootPub).filter((b) => b.into === into);
/** the handouts `partner` made for devices of pocket `into`, as they stand in `space`'s log (this pocket's own, or the view-only copy of the partner's) */
const theirHandouts = (space, partner, into) => space.view().filter((e) => e.op === HANDOUT_OP).map((e) => e.body).filter((b) => signedBy(b, partner, into));
const has = (space, b) => space.view().some((e) => e.op === HANDOUT_OP && e.body && e.body.sig === b.sig);

/** how far a handout of this pocket's reaches now: `reading` are the devices that came in by it and are still in, `waiting` that nobody has and it would still let one in */
function reachOf(space, b) {
  const standing = space.standing(), now = new Set(standing.map((c) => c.subject));
  const reading = [...readersOf(space, b.invite)].filter((p) => now.has(p));
  return { reading, live: now.has(b.invite), current: b.key === space.keyRing().current };
}
const stillGood = (space, b) => { const r = reachOf(space, b); return r.reading.length > 0 || (r.live && r.current); };
/** could the device this was made for still read anything written from now on? Also true of a link nobody has used: it carries the key. */
const stillOpen = (space, b) => { const r = reachOf(space, b); return r.reading.length > 0 || r.live || r.current; };

async function issue(space, into, to, box) {
  const { invite, link } = await space.readerLink();
  const from = { root: space.rootPub, name: space.logName, founder: space.devicePub };
  const b = { v: 1, from, into, to, invite, key: space.keyRing().current, sealed: await space.sealFor(box, JSON.stringify({ v: INNER, from: from.root, to, invite, link })) };
  b.sig = space.signStatement(handoutText(b));
  space.append(HANDOUT_OP, b);
  await space.settle(); await space.syncOnce();
  return b;
}

/**
 * founder to founder, the first time: the handout for the OTHER founder's device, as text to send them. `other` is the other pocket's root (it can be left out when there is one agreement).
 * The key it is sealed to is the one that founder's device signed for itself, carried in its details; no other device is given anything here.
 */
export async function offerKey(space, other = null) {
  if (space.role !== 'founder') throw new SpliceKeyRefusal('NOT_FOUNDER', 'only the person who made this network can let another network read it');
  const all = partners(space), p = other ? all.find((x) => x.root === other) : all.length === 1 ? all[0] : null;
  if (!p) throw new SpliceKeyRefusal('NO_AGREEMENT', other || !all.length ? 'there is no agreement with that network yet' : 'say which network: this one is joined to several');
  const box = S.validPartyBoxes(p.party).valid.find((x) => x.device === p.founder);
  if (!box) throw new SpliceKeyRefusal('NO_KEY_YET', 'the person who made the other network has not published a key to be written to yet: ask them to open it once and send their details again');
  const had = myHandouts(space, p.root).find((b) => b.to === p.founder && stillGood(space, b));
  const b = had || await issue(space, p.root, p.founder, box.box);
  return TEXT_TAG + A.toB64u(JSON.stringify(b));
}

/** the other founder pastes it: kept in this pocket if it is signed by the founder they agreed with and is for a device of this pocket. Returns the other pocket's root. */
export function takeKey(space, text) {
  let b = null;
  try { if (typeof text === 'string' && text.startsWith(TEXT_TAG)) b = JSON.parse(A.fromB64u(text.slice(TEXT_TAG.length))); } catch (e) { /* not one */ }
  if (!b || !b.from) throw new SpliceKeyRefusal('BAD_KEY', 'that is not a key from another network');
  const p = partners(space).find((x) => x.root === b.from.root);
  if (!p) throw new SpliceKeyRefusal('NO_AGREEMENT', 'there is no agreement with the network that sent this');
  if (!signedBy(b, p, space.rootPub)) throw new SpliceKeyRefusal('BAD_KEY', 'that is not signed for this network by the person who made the other one');
  if (!devicesOf(space).includes(b.to)) throw new SpliceKeyRefusal('NOT_FOR_YOU', 'that key is for a device that is not in this network');
  if (!has(space, b)) space.append(HANDOUT_OP, b);
  return p.root;
}

/**
 * what this device can read of the pockets this one is joined to. Opens each handout addressed to this device and hands the link inside to `openReplica({ root, name, link })`, which opens it as a space
 * in a store of its own (a new `name` for each invitation). `have` is a Map of root -> space already open; one that is still being read is left as it is. Returns that Map.
 */
export async function readsFor(space, openReplica, have = new Map()) {
  for (const p of partners(space)) {
    const cur = have.get(p.root);
    if (cur && !cur.report().share?.removed) continue;
    for (const b of theirHandouts(space, p, space.rootPub).reverse()) {   // newest first
      if (b.to !== space.devicePub) continue;
      let link = null;
      try {
        const m = JSON.parse(await space.openSealed(b.sealed));
        if (!m || m.v !== INNER || m.from !== p.root || m.to !== space.devicePub || m.invite !== b.invite || typeof m.link !== 'string') continue;
        const j = parseJoin(m.link), inv = A.parseInvite(j.invite);
        if (j.root !== p.root || j.space !== p.name || inv.pub !== b.invite || inv.rights.length !== 1 || inv.rights[0] !== 'read') continue;
        link = m.link;
      } catch (e) { continue; /* not sealed to this device, or not a link */ }
      try {
        const r = await openReplica({ root: p.root, name: `reads-${p.root.slice(0, 16)}-${b.invite.slice(0, 16)}`, link });
        if (r.report().share?.removed || r.rootPub !== p.root) { r.close(); continue; }
        if (cur) cur.close();
        have.set(p.root, r); break;
      } catch (e) { /* that link has been taken back, or the other pocket cannot be reached now: the next one is tried, and this one again later */ }
    }
  }
  return have;
}

/**
 * the founder's own round, safe to run as often as wanted. For each pocket this one is joined to, with this device's view-only copy of it (`reads`: Map root -> space, from readsFor):
 *   1. handouts written there for this pocket's devices are copied into this pocket;
 *   2. a device that was removed there loses its way into this pocket (the key here changes, without it), and so does every one of theirs if either pocket is now for its own devices only;
 *   3. each device that is in there now, and has published a key, is given a handout if it has none that works.
 * -> { copied: [device], shut: [device], given: [device], waiting: [device], cut: [root] }   `cut`: the copy of that pocket has been taken away from this device, so nothing is known of it and nothing new is given.
 */
export async function reconcile(space, reads) {
  if (space.role !== 'founder') throw new SpliceKeyRefusal('NOT_FOUNDER', 'only the person who made this network can let another network read it');
  const out = { copied: [], shut: [], given: [], waiting: [], cut: [] };
  for (const p of partners(space)) {
    const theirs = reads.get(p.root);
    const cut = !!theirs && !!theirs.report().share?.removed;
    if (cut) out.cut.push(p.root);
    const seen = theirs && !cut && theirs.rootPub === p.root ? theirs : null;
    if (seen) for (const b of theirHandouts(seen, p, space.rootPub)) {
      if (!has(space, b)) { space.append(HANDOUT_OP, b); out.copied.push(b.to); }
    }
    // a copy that has only half arrived decides nothing: a device is gone when its grant WAS there and is not now, and the other pocket is closed when its founder HAS SAID so
    const theySay = seen && seen.raw().some((e) => e.kind === 'locator' && e.body && e.body.uri === 'network:audience') ? seen.audience() : null;
    const shutAll = space.audience() !== 'others' || theySay === 'me';
    const inThere = seen ? new Set(devicesOf(seen)) : null;
    const everThere = seen ? new Set(seen.raw().filter((e) => e.kind === 'capability' && e.body).map((e) => e.body.subject)) : null;
    await space.syncOnce();   // whoever has come in by a handout since the last look is known before anybody is taken out
    const close = myHandouts(space, p.root).filter((b) => stillOpen(space, b) && (shutAll || (seen && everThere.has(b.to) && !inThere.has(b.to))));
    if (close.length) {
      const reading = () => [...new Set(close.flatMap((b) => reachOf(space, b).reading))];
      await space.removeDevices(reading());
      for (let late = reading(); late.length; late = reading()) await space.removeDevices(late);   // one that came in while the key was being changed
      out.shut.push(...new Set(close.map((b) => b.to)));
    }
    if (shutAll || theySay !== 'others') continue;
    const boxes = new Map(seen.members().map((m) => [m.pub, m.box]));
    for (const d of inThere) {
      if (myHandouts(space, p.root).some((b) => b.to === d && stillGood(space, b))) continue;
      if (!boxes.has(d)) { out.waiting.push(d); continue; }
      await issue(space, p.root, d, boxes.get(d)); out.given.push(d);
    }
  }
  return out;
}

/** the one view: what this pocket shows and what the pockets it is joined to show, as this device can read them now, each entry with `home` (the pocket it was written in). By time, then id. */
export function sharedView(space, reads = new Map()) {
  const open = [space, ...[...reads.values()].filter((r) => !r.report().share?.removed)];
  const pocket = joinedView(open).pockets.find((x) => x.roots.includes(space.rootPub));
  const roots = new Set(pocket ? pocket.roots : [space.rootPub]);
  return open.filter((s) => roots.has(s.rootPub))
    .flatMap((s) => s.view().filter((e) => e.op !== HANDOUT_OP && e.op !== 'splice+').map((e) => ({ ...e, home: s.rootPub })))
    .sort((x, y) => x.ts - y.ts || (x.id < y.id ? -1 : 1));
}
