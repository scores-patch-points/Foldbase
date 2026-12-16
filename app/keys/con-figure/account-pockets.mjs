// account-pockets.mjs: the meeting point of an account (hyphae/account.mjs) and a pocket (a space, engine.mjs). Foldbase's side of the line: it knows both, and
// each of them knows only itself.
//
// An account is signed by DEVICE keys and kept on the person's own devices. A pocket has NODE keys of its own, one per device. A device joins the two once per pocket
// with `bindNode`: the pocket key signs its consent (the engine's signStatement), the device key signs the binding, and the record goes in the account's log, never in
// the pocket's. So no pocket learns which others a device is in, and revoking the device in the account is the only thing a person does.
//
// ENFORCING a revocation in a pocket is the pocket's own mechanism, engine removeDevices: a new key that the devices that stay receive, and the grants of the removed
// ones revoked. Only the device that FOUNDED a pocket can do that, so there are two paths, and the person does nothing on either:
//   - In a pocket one of the person's own devices founded, `tend` removes every node the account has revoked.
//   - In a pocket someone else founded, a node of the person's that has authority over the lost one (its PAIR, hyphae/pair.mjs) writes an ASK into the pocket, and the
//     founder's device, running `honorAsks`, checks the two signatures and removes the node. The pair is made when the younger node joins: `offerPairs` on the
//     younger, `completePairs` on the elder (whose device checks, in the account log, that the younger's device is one it let in). Neither entry names the account.
//   - Where no pair exists (the elder was offline when the younger joined, or the elder is the one lost) the node is listed under `needsHand`: the person tells the
//     founder, who removes it on the Devices screen. That is the one thing the design cannot do for them.
// Typed gaps: removeDevices keeps what the removed device wrote before (the founder vouches for it), so the account's `keptThrough` plays no part here. The page calls `tend` (through `tendAccount`) and
// `honorAsks` every 8 s (index.html `accountTick`); a device with no page does not, so a pocket founded on a headless device is not tended.
import * as H from '../../hyphae/index.mjs';

/** the log record that binds this space's key to `deviceKey`'s account: the pocket key consents (signStatement), the device signs. Returns the record to append to the account's log. */
export function bindNode(space, log, deviceKey) {
  const st = H.fold(log);
  return H.bind(log, deviceKey, { pocketNode: space.devicePub, proof: space.signStatement(H.bindText(st.acct, deviceKey.pub, space.devicePub)) });
}

/** the other devices of this pocket whose node the account has revoked. The founder reads the devices it holds grants for (the ones it can remove); any other device reads who has published a key. */
export function revokedIn(space, state) {
  const others = space.networkSummary().founder ? space.devices() : space.members().filter((m) => !m.self);
  return others.filter((d) => H.nodeStatus(state, d.pub) === 'revoked');
}

// What the pocket holds, counted or not yet. A pair and an ask check themselves by the full keys that signed them, so the account's own devices read what they just wrote
// at once (an entry is not marked counted until the next signing pass, and a second call in the same moment must not write it again). Only the founder, who acts on what
// others wrote, reads counted entries alone.
const bodies = (space, op, { counted = false } = {}) => space.view().filter((e) => e.op === op && (!counted || e.ok === true)).map((e) => e.body);
const mineIn = (space, state) => { const n = state.pocketNodes.get(space.devicePub); return n && n.status === 'active' ? n : null; };

/** the younger side of a pair: for each node here whose device let this device into the account, write this node's signed half. Returns the elders offered to. */
export function offerPairs(space, state) {
  const me = mineIn(space, state); if (!me) return [];
  const held = new Set(bodies(space, 'acct-pair+').filter((b) => b.younger === space.devicePub).map((b) => b.elder)), out = [];
  for (const m of space.members()) {
    const other = m.self || held.has(m.pub) ? null : state.pocketNodes.get(m.pub);
    if (!other || other.status !== 'active' || !H.sponsees(state, other.device).includes(me.device)) continue;
    space.append('acct-pair+', H.halfPair({ elder: m.pub, younger: space.devicePub, sigYounger: space.signStatement(H.pairText(m.pub, space.devicePub)) }));
    out.push(m.pub);
  }
  return out;
}

/** the elder side: complete each half that names this node, when the account log says the younger's device is one this device let in. Returns the younger nodes paired. */
export function completePairs(space, state) {
  const me = mineIn(space, state); if (!me) return [];
  const all = bodies(space, 'acct-pair+'), done = new Set(all.filter((b) => H.isPair(b) && b.elder === space.devicePub).map((b) => b.younger)), out = [];
  for (const b of all) {
    if (!H.isHalf(b) || b.elder !== space.devicePub || done.has(b.younger)) continue;
    const young = state.pocketNodes.get(b.younger);
    if (!young || young.status !== 'active' || !H.sponsees(state, me.device).includes(young.device)) continue;
    space.append('acct-pair+', H.completePair(b, space.signStatement(H.pairText(space.devicePub, b.younger))));
    done.add(b.younger); out.push(b.younger);
  }
  return out;
}

/**
 * a node of the person's, in a pocket it did not found: for each node here the account has revoked, write an ask if this node is the one with authority over it.
 * @returns { asked:[pub], needsHand:[pub] }  needsHand: revoked nodes here that no active node of the person has authority over
 */
export function askRemovals(space, state) {
  const out = { asked: [], needsHand: [] }; if (!mineIn(space, state)) return out;
  const held = H.pairs(bodies(space, 'acct-pair+')), asked = new Set(bodies(space, 'acct-ask+').filter((b) => b.elder === space.devicePub).map((b) => b.node));
  for (const m of space.members()) {
    if (m.self || H.nodeStatus(state, m.pub) !== 'revoked') continue;
    const elders = [...(held.get(m.pub) || [])].filter((e) => H.nodeStatus(state, e) === 'active');
    if (!elders.length) out.needsHand.push(m.pub);
    else if (elders.includes(space.devicePub) && !asked.has(m.pub)) {
      space.append('acct-ask+', H.askBody({ elder: space.devicePub, node: m.pub, sig: space.signStatement(H.askText(space.devicePub, m.pub)) }));
      out.asked.push(m.pub);
    }
  }
  return out;
}

/**
 * the founder's side, and it needs no account: remove every node that a member with a pair over it has asked to have removed. Both signatures are checked, and the
 * asker must still belong here. Safe to call again.
 * @returns { removed:[pub] }
 */
export async function honorAsks(space) {
  if (!space.networkSummary().founder) return { removed: [], refused: 'only the device that founded this pocket removes devices' };
  const live = new Set(space.devices().map((d) => d.pub)), members = new Set(space.members().map((m) => m.pub));
  const out = H.asksThatCount(bodies(space, 'acct-pair+', { counted: true }), bodies(space, 'acct-ask+', { counted: true })).filter((a) => live.has(a.node) && members.has(a.elder)).map((a) => a.node);
  if (out.length) await space.removeDevices(out);
  return { removed: out };
}

/**
 * the founder's side of cutting a person out with everything they let in (engine prune; DESIGN NOT CONFIRMED BY THE OWNER, see hyphae/README.md): `node`, the nodes a pair both signed says are the same
 * person's, and every node that came in by a link made for any of them, until nothing is new, in one removal. It needs no account. It sees only paired nodes: a device of the same person that
 * was never paired is not found, and a pocket someone else founded cannot be pruned from here (a guest gets NOT_FOUNDER).
 * @returns { removed, kept, pruned:[pub], unattributed:[pub] }
 */
export const prunePerson = (space, node) => space.prune([node], { kin: H.samePerson(bodies(space, 'acct-pair+', { counted: true })) });

const sorted = (xs) => [...xs].sort();
const sameList = (a, b) => { const x = sorted(a || []), y = sorted(b || []); return x.length === y.length && x.every((p, i) => p === y[i]); };

/**
 * what cutting `seeds` out would do, worked out and NOT done. Pure: it reads the rows the engine gives (`devices()`, `lineage()`) and the kin map (`H.samePerson`) and nothing else, and it follows the engine's own
 * `prune` step for step (the same `pruneSet`, the same founder's key left out, the same `unattributed`), so that what a person is shown is what `prune` then does. Two things the engine does that `pruneSet` does not say:
 * `removeDevices` also takes every device that cannot yet be given a new key (`ready: false`), and whoever came in only on links made for those, so both go too (`also`); and the engine's `unattributed` counts them even though they go, so `stay` leaves them out.
 * @param devices  space.devices()    @param lineage  space.lineage()    @param kin  Map from H.samePerson    @param self  this (the founder's) device key
 * @returns { pruned, also, go, why: { [pub]: 'chosen' | 'same-person' | 'let-in' | 'not-ready' }, unattributed, stay }  every list sorted
 */
export function previewOf({ devices = [], lineage = [], kin = new Map(), self = null } = {}, seeds = []) {
  const who = new Map(lineage.map((l) => [l.pub, l.sponsors])), chosen = (seeds || []).filter((p) => p && p !== self);
  const pruned = H.pruneSet(chosen, { nodes: devices.map((d) => d.pub), sponsorsOf: (p) => who.get(p) || [], kin });
  const also = devices.filter((d) => !d.ready && !pruned.includes(d.pub)).map((d) => d.pub), notReady = new Set(also);
  // and whoever came in only on links made for people who go (the engine's removal takes them: engine.mjs goingWith)
  for (let grew = true; grew;) { grew = false; for (const l of lineage) if (!pruned.includes(l.pub) && !also.includes(l.pub) && l.sponsors.length && l.sponsors.every((s) => s !== null && (pruned.includes(s) || also.includes(s)))) { also.push(l.pub); grew = true; } }
  also.sort();
  // why each goes: the order they are reached in, from the person chosen (a device is "the same person" when reached through a pair, "let in" when through a link made for one that goes)
  const why = {}, queue = [...chosen]; for (const p of chosen) if (pruned.includes(p)) why[p] = 'chosen';
  while (queue.length) {
    const p = queue.shift();
    for (const q of pruned) if (!why[q] && (kin.get(p) || new Set()).has(q)) { why[q] = 'same-person'; queue.push(q); }
    for (const q of pruned) if (!why[q] && (who.get(q) || []).includes(p)) { why[q] = 'let-in'; queue.push(q); }
  }
  for (const p of also) why[p] = notReady.has(p) ? 'not-ready' : 'let-in';
  const unattributed = lineage.filter((l) => !l.known && !pruned.includes(l.pub)).map((l) => l.pub).sort();
  return { pruned, also, go: sorted([...pruned, ...also]), why, unattributed, stay: unattributed.filter((p) => !also.includes(p)) };
}

/** what `prunePerson(space, node)` would do, read and not done (founder's device only: a guest gets NOT_FOUNDER, as `prune` gives it). Nothing is written, nothing is sent. */
export function prunePreview(space, node) {
  if (!space.networkSummary().founder) throw Object.assign(new Error('only the device that made this space can cut a person off'), { code: 'NOT_FOUNDER' });
  return { node, ...previewOf({ devices: space.devices(), lineage: space.lineage(), kin: H.samePerson(bodies(space, 'acct-pair+', { counted: true })), self: space.devicePub }, [node]) };
}

/**
 * cut `node` off only if the list of who would go is still the one the person was shown: asked again just now, after the places were looked at once more (a device may have come in, or been linked, since). When it
 * is not, nothing is removed and the new list is given back to be shown. `shown` is `{ go }` from `prunePreview`. A device could still come in between this check and the removal, a window of the one
 * pass `prune` itself makes; what `prune` removes is told afterwards, in `pruned`, so the person is told the truth either way.
 * @returns { changed: true, preview } | { changed: false, removed, kept, pruned, unattributed }
 */
export async function prunePersonChecked(space, node, shown) {
  await space.syncOnce();
  const now = prunePreview(space, node);
  if (!sameList(now.go, shown && shown.go)) return { changed: true, preview: now };
  return { changed: false, ...(await prunePerson(space, node)) };
}

/**
 * one pass for a device that belongs to an account, in one pocket: pair, then act on every revocation the account holds. Idempotent. The app's sync pass calls it.
 * @returns { paired:[pub], removed:[pub], asked:[pub], needsHand:[pub], refused? }
 */
export async function tend(space, state) {
  const out = { paired: [], removed: [], asked: [], needsHand: [] };
  if (H.nodeStatus(state, space.devicePub) === 'revoked') return { ...out, refused: 'this device is itself revoked: it does not act for the account' };
  if (!mineIn(space, state)) return { ...out, refused: 'this device is not one of the account\'s here' };
  out.paired.push(...offerPairs(space, state), ...completePairs(space, state));
  if (space.networkSummary().founder) {
    const gone = revokedIn(space, state).map((d) => d.pub);
    if (gone.length) { await space.removeDevices(gone); out.removed = gone; }
  } else Object.assign(out, askRemovals(space, state));
  return out;
}
