// splice-pockets.mjs: the meeting point of the Splicer (hyphae/splice.mjs) and real pockets (spaces, engine.mjs). Foldbase's side of the line. Design: hyphae/SPLICE.md.
//
// Three messages, by hand, between the two founders (nothing here sends anything):
//   1. each founder gives the other their pocket's details:     partyText(space)
//   2. one pastes the other's details and gets an offer:        offer(space, detailsText)    -> text to send back
//   3. the other pastes the offer and says yes:                 answer(space, offerText)     -> the finished agreement, already written into this pocket; text to send back
//   4. the first pastes the finished agreement:                 accept(space, agreementText) -> written into this pocket
// Each founder's pocket then holds the same record, signed by both. The engine signs it only for the founder device of the pocket it names (`signStatement`). A member cannot start, answer or accept.
// What a person sees of the joined pocket is `joinedView`: who is in, the history of both, and where the two founders say different things. Nothing is merged or moved: see SPLICE.md.
// Typed gaps: no device is yet given the other pocket's key, so a device of one pocket does not yet READ the other's entries (a founder can see only that the agreement exists); a rules list
// does not exist, so only `audience` can clash; the details and the offer travel by hand and nothing compares codes first.
import * as H from './hyphae/index.mjs';
const S = H.splice;

export class SpliceRefusal extends Error { constructor(code, message) { super(message); this.name = 'SpliceRefusal'; this.code = code; } }

/** this pocket as its founder can show it to another founder. Only the device that made the pocket can: it holds the grant the root signed to it.
 * Bundles this pocket's device box keys exactly as the log holds them (kind `box-key`, each signed by its own
 * device), so the other founder can verify each one (`hyphae/splice.mjs validPartyBoxes`) and wrap this pocket's
 * key for them. Who receives a key is hyphae's `keyPlan`; this only carries the keys it needs. */
export function partyOf(space) {
  const root = space.rootPub, name = space.logName;
  const boxes = typeof space.raw === 'function'
    ? space.raw().filter((e) => e && e.kind === 'box-key' && e.body && typeof e.body.device === 'string').map((e) => e.body)
    : [];
  for (const c of space.standing()) {
    const party = { root, name, founder: c.subject, grant: { subject: c.subject, writer: c.writer, scope: c.scope, rights: c.rights, from: c.from ?? null, until: c.until ?? null, grantedBy: c.grantedBy, sig: c.sig } };
    if (c.subject === space.devicePub && S.grantProves(party)) return { ...party, boxes };
  }
  throw new SpliceRefusal('NOT_FOUNDER', 'only the person who made this network can join it to another');
}
export const partyText = (space) => S.partyToText(partyOf(space));

const readParty = (text) => S.partyFromText(text) || (() => { throw new SpliceRefusal('BAD_DETAILS', 'those are not the details of a network'); })();
const readRecord = (text) => S.fromText(text) || (() => { throw new SpliceRefusal('BAD_OFFER', 'that is not an offer to join two networks'); })();
const sign = (space) => (text) => space.signStatement(text);

/** write the finished agreement into this pocket, once */
function record(space, whole) {
  const here = space.view().some((e) => e.op === 'splice+' && S.toText(e.body) === S.toText(whole));
  if (!here) space.append('splice+', whole);
}

/** step 2: the founder who pastes the other's details signs first. Returns the offer, as text. Nothing is written yet. */
export function offer(space, detailsText) {
  return S.toText(S.propose({ mine: partyOf(space), theirs: readParty(detailsText), sign: sign(space) }));
}
/** step 3: the other founder answers an offer addressed to their pocket. The agreement is written here and returned as text for the first founder. */
export function answer(space, offerText) {
  const whole = S.countersign(readRecord(offerText), partyOf(space), sign(space));
  record(space, whole);
  return S.toText(whole);
}
/** step 4: the first founder takes the finished agreement, if it names this pocket and both signed */
export function accept(space, agreementText) {
  const whole = readRecord(agreementText), mine = partyOf(space);
  if (!S.isSplice(whole)) throw new SpliceRefusal('NOT_BOTH', 'that agreement is not signed by both founders');
  if (!whole.parties.some((p) => p.root === mine.root && p.founder === mine.founder && p.name === mine.name)) throw new SpliceRefusal('NOT_FOR_YOU', 'that agreement is for other networks');
  record(space, whole);
  return whole;
}

/** the agreement entries this pocket shows. Each carries both founders' signatures, so it needs no one's word that it is real: `joined` decides whether it counts, and a pocket's own entry is read the moment it is written */
export const agreementsIn = (space) => space.view().filter((e) => e.op === 'splice+').map((e) => e.body);

/** what a reader holds of one pocket: its people (from the grants in force), its history (what the page shows), and what its founder has stated. `audience` is stated even when never set: it then says "only mine". */
export function sideOfSpace(space) {
  return S.sideFrom({
    root: space.rootPub, name: space.logName, caps: space.standing(), settings: { audience: space.audience() },
    entries: space.view().map((e) => ({ id: e.id, by: e.writer, kind: e.op, at: new Date(e.ts).toISOString(), counts: e.ok === true })),
  });
}

/** the joined view over the pockets this device holds (each a real space) */
export const joinedView = (spaces) => S.joined(spaces.map(sideOfSpace), spaces.flatMap(agreementsIn));

/**
 * a founder settles a clash by making their own pocket say what the other says. Only what the engine lets a founder change can be settled this way (today: who the network is for); the rest is a
 * typed gap. Nothing is changed for the other pocket, and nothing is picked for them.
 */
export async function giveWay(space, clash) {
  const mine = space.rootPub, others = [...new Set(clash.sides.filter((s) => s.root !== mine).map((s) => JSON.stringify(s.value)))];
  if (!clash.sides.some((s) => s.root === mine)) throw new SpliceRefusal('NOT_YOURS', 'this note is not about your network');
  if (others.length !== 1) throw new SpliceRefusal('MANY_SIDES', 'the other networks do not agree with each other, so there is nothing single to match');
  if (clash.key !== 'audience') throw new SpliceRefusal('CANNOT_SET', 'this can only be changed by hand today');
  await space.setAudience(JSON.parse(others[0]));
}
