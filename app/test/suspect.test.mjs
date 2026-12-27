// suspect.test.mjs: a place that serves an invalid object is SUSPECT; a place that merely lacks the newest pieces is LAGGING, topped up, and not blamed; a place that serves valid data slowly is neither.
// The places are in-process stand-ins (no provider, no network): a shelf is a Map of real pieces (real names, real records, real hashes), and each one misbehaves in one way.
// FALSIFIERS (any of these failing is the finding): a lagging place marked suspect; a place that served a forged object not marked; any change to what a device folds to.
// Part 1 is the organ alone, over those shelves. Part 2 is the gate, over the REAL engine and REAL relays (the pattern of commons-gate.test.mjs): with the organ on and off, every device ends in the same state.
// Quote any number from here as: dev, exploratory, one run, 2026-12-15.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as core from '../vendor/pharos/core.mjs';
import * as C from '../vendor/pharos/carrier.mjs';
import { QUORUM, STARTLE } from '../commons-immune.mjs';
import { CAP } from '../commons-peer.mjs';
import { makeSuspect, behindOf, waitFor, EVIDENCE, LIMITS } from '../suspect.mjs';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as N from '../net.mjs';
import { plan } from '../network-plan.mjs';
import { detailsHtml, JARGON } from '../network-ui.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
core.configure({ cells });

// ---------- stand-in pieces and places ----------
const entry = (by, n) => { const e = { v: 1, cell: cells.cells[0].id, kind: 'note', addr: `a-${by}-${n}`, by, at: '2026-12-15T00:00:00.000Z', of: [], seen: [], basis: {}, body: { n } }; return { ...e, id: core.entryId(e) }; };
/** a real piece of `writer`, number `seq`, holding `n` entries: { name, bytes, ids } */
async function piece(writer, seq, n = 2) {
  const h = core.open(`p-${writer}-${seq}`, { writer, store: core.memoryStore(), frame: false });
  const ents = []; for (let i = 0; i < n; i++) ents.push(entry(writer, seq * 100 + i));
  core.appendTo(h, `${writer}.phr`, ents);
  const mc = C.memoryCarrier(); await C.publish(h, mc);
  const [name] = await mc.list(), bytes = await mc.get(name);
  // the engine names pieces `<writer>/<seq>-<count>-<hash>.seg`; publish numbered it 1, so the number is given here
  const real = `${writer}/${String(seq).padStart(6, '0')}-${n}-${C.hash8(bytes)}.seg`;
  return { name: real, bytes, ids: ents.map((e) => e.id), writer, seq };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** a shelf: `files` (name -> bytes); `hide` the newest N names are not listed (a place that is behind); `latency` ms per call; `alter` returns other bytes for a name (a place that changes what it holds) */
function shelf({ files = [], hide = 0, hideNames = [], latency = 0, alter = () => null, silent = new Set() } = {}) {
  const held = new Map(files.map((p) => [p.name, p.bytes])), log = { gets: [], puts: [] };
  return {
    held, log,
    async list() { if (latency) await sleep(latency); const names = [...held.keys()].sort().filter((n) => !hideNames.includes(n)); return hide ? names.slice(0, names.length - hide) : names; },
    async get(n) { if (latency) await sleep(latency); log.gets.push(n); if (silent.has(n)) return null; const o = alter(n, held.get(n)); return o === null ? (held.get(n) || null) : o; },
    async putNew(n, b) { log.puts.push(n); if (held.has(n)) throw Object.assign(new Error('exists'), { status: 409 }); held.set(n, b); },
  };
}
/** one pass of this device over some places, the way carrier.fetch reads: list every place, get every name from the first place that has it */
async function pass(s, places, verdicts = {}) {
  const routes = s.wrap(Object.entries(places).map(([uri, carrier]) => ({ uri, carrier })));
  const seen = new Set();
  for (const r of routes) { const names = await r.carrier.list(); for (const n of names) if (!seen.has(n)) { seen.add(n); await r.carrier.get(n); } }
  s.close(() => ({ quarantined: [], uncounted: [], counted: new Set(), ...verdicts }));
  return routes;
}
const A = 'relay:https://a.example', Bp = 'relay:https://b.example', Cp = 'relay:https://c.example';
const state = (s, uri) => s.standing(uri).state;
const make = (extra = {}) => makeSuspect({ self: new Set(['me.tab']), label: (u) => u.split('//')[1], ...extra });

test('0. the rule is named: only an invalid OBJECT is evidence; an absence and the lag reasons are not', () => {
  assert.deepEqual([...EVIDENCE].sort(), ['bad signature', 'broken-record', 'forked-address', 'signer not authorized', 'unmet-claim']);
  for (const lag of ['unsigned', 'capability expired', 'capability not yet valid', "outside the key's scope"]) assert.ok(!EVIDENCE.includes(lag), `${lag} is lag, not evidence`);
  const s = make();
  for (const reason of ['unsigned', 'capability expired', 'listed but not readable yet', undefined]) assert.equal(s.served(A, { object: 'x', reason }).fire, false, `${reason} raises nothing`);
  assert.equal(state(s, A), 'ok');
});

// ---------- part 1: the organ over stand-in places ----------
test('1a. a place that serves bytes that do not match their own name becomes suspect; its honest sibling stays ok', async () => {
  const p1 = await piece('w1.a', 1), p2 = await piece('w1.a', 2), s = make();
  const honest = shelf({ files: [p1, p2] });
  const forging = shelf({ files: [p1, p2], alter: (n, b) => (n === p2.name ? Uint8Array.from([...b.slice(0, -1), b[b.length - 1] ^ 1]) : null) });
  await pass(s, { [A]: forging, [Bp]: honest });   // the forging place is asked first, so it is the one that is read
  assert.equal(state(s, A), 'suspect', JSON.stringify(s.standing(A)));
  assert.equal(state(s, Bp), 'ok');
  assert.deepEqual(s.standing(A).because, ['broken-record']);
  assert.ok(s.standing(A).words.includes('did not check out'));
  for (const w of ['malicious', 'attack', 'fraud', 'untrust', 'guilty', 'blame']) assert.ok(!s.standing(A).words.toLowerCase().includes(w), `the words are about the place, never a verdict on anyone (${w})`);
});

test('1b. a place that serves a whole piece whose records are damaged is suspect (the hash matches: it is not a partial write)', async () => {
  const junk = Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8, 9]), name = `w9.z/000001-1-${C.hash8(junk)}.seg`;
  const s = make(); await pass(s, { [A]: shelf({ files: [{ name, bytes: junk }] }) });
  assert.equal(state(s, A), 'suspect'); assert.deepEqual(s.standing(A).because, ['broken-record']);
});

test('1c. an entry that did not count when it ARRIVED (quarantined: bad signature, signer not authorized) puts the place that served it in suspect; an entry waiting for a signature does not', async () => {
  const p1 = await piece('w2.b', 1, 3), s = make();
  const bad = p1.ids[0], waiting = p1.ids[1];
  await pass(s, { [A]: shelf({ files: [p1] }) }, { quarantined: [{ id: bad, by: 'w2.b', why: 'signer not authorized' }, { id: waiting, by: 'w2.b', why: 'unsigned' }] });
  assert.equal(state(s, A), 'suspect'); assert.deepEqual(s.standing(A).because, ['signer not authorized']);
  const t = make(); await pass(t, { [A]: shelf({ files: [p1] }) }, { quarantined: [{ id: waiting, by: 'w2.b', why: 'unsigned' }, { id: p1.ids[2], by: 'w2.b', why: 'capability expired' }] });
  assert.equal(state(t, A), 'ok', 'unsigned and expired are lag, not evidence: nothing is raised');
  const u = make(); await pass(u, { [A]: shelf({ files: [p1] }) }, { quarantined: [{ id: bad, by: 'w2.b', why: 'bad signature' }] });
  assert.equal(state(u, A), 'suspect'); assert.deepEqual(u.standing(A).because, ['bad signature']);
});

test('1d. contradictory statements by ONE writer at one address are held against the place that served them; two members editing one cell are not', async () => {
  const p1 = await piece('w3.c', 1, 2), s = make();
  await pass(s, { [A]: shelf({ files: [p1] }) }, { conflicts: [{ a: p1.ids[0], b: p1.ids[1], by: ['w3.c', 'w3.c'] }] });
  assert.equal(state(s, A), 'suspect'); assert.deepEqual(s.standing(A).because, ['forked-address']);
  const t = make(); await pass(t, { [A]: shelf({ files: [p1] }) }, { conflicts: [{ a: p1.ids[0], b: p1.ids[1], by: ['w3.c', 'w4.d'] }] });
  assert.equal(state(t, A), 'ok', 'a conflict between two writers is an ordinary concurrent edit, not a contradiction');
});

test('2. a place MISSING recent entries is LAGGING: topped up, not suspect; the Witness (read numbers, signed heads) tells it from a place that served something invalid', async () => {
  const w1 = [await piece('w1.a', 1), await piece('w1.a', 2), await piece('w1.a', 3)], w2 = [await piece('w2.b', 1), await piece('w2.b', 2)];
  const all = [...w1, ...w2];
  // this device read w1.a up to piece 3 (a read number), and w2.b's signed head says its newest is 2
  const witness = { judged: true, lost: [], healed: [], read: { 'w1.a': 3 }, heads: { 'w2.b': 2 } };
  const s = make({ witness: () => witness, sticks: () => 'sticks' });
  const behind = shelf({ files: all.filter((p) => p !== w1[2] && p !== w2[1]) }), full = shelf({ files: all });   // holds all but the newest piece of each writer
  await pass(s, { [A]: full, [Bp]: behind });
  const lag = s.standing(Bp);
  assert.equal(lag.state, 'lagging', JSON.stringify(lag)); assert.notEqual(lag.state, 'suspect', 'FALSIFIER: a lagging place marked suspect');
  assert.deepEqual(lag.behind.map((b) => [b.writer, b.listed, b.known]).sort(), [['w1.a', 2, 3], ['w2.b', 1, 2]].sort());
  assert.equal(lag.by, 1, 'one writer\'s own signed head says it is behind: one independent witness of lag');
  assert.equal(lag.repair, 'holds', 'a lagging place stays repaired (sticks)');
  assert.equal(state(s, A), 'ok');
  assert.ok(lag.words.includes('is behind') && lag.words.includes('not a fault'));
  // topped up: the engine's bridge copies what it lacks; the Witness says so, and then it lists everything
  const copied = []; for (const p of all) if (!behind.held.has(p.name)) { await behind.putNew(p.name, p.bytes); copied.push(p.name); }
  assert.equal(copied.length, 2, 'control: two pieces were missing and are now copied');
  const witness2 = { ...witness, healed: [{ uri: Bp, place: 'b.example', copied: copied.length, refused: 0 }] };
  const t = make({ witness: () => witness2 }); await pass(t, { [A]: full, [Bp]: behind });
  assert.equal(state(t, Bp), 'lagging', 'in the pass it was topped up it is still said to be lagging (copied), and never suspect');
  assert.notEqual(state(t, Bp), 'suspect');
  const u = make({ witness: () => ({ ...witness2, healed: [] }) }); await pass(u, { [A]: full, [Bp]: behind });
  assert.equal(state(u, Bp), 'ok', 'once it lists what is known to exist, it is ok');
});

test('2b. a lagging place that does NOT keep what it is given is said to ("does not hold") and is still not suspect: it served nothing invalid', async () => {
  const w1 = [await piece('w1.a', 1), await piece('w1.a', 2)];
  const s = make({ witness: () => ({ judged: true, lost: [], healed: [], read: { 'w1.a': 2 }, heads: {} }), sticks: () => 'refuses' });
  await pass(s, { [A]: shelf({ files: w1 }), [Bp]: shelf({ files: w1, hide: 1 }) });
  const x = s.standing(Bp); assert.equal(x.state, 'lagging'); assert.equal(x.repair, 'does not hold'); assert.ok(x.words.includes('does not stay there'));
  const y = make({ witness: () => ({ judged: true, lost: [], healed: [], read: { 'w1.a': 2 }, heads: {} }), sticks: () => null }); await pass(y, { [Bp]: shelf({ files: w1, hide: 1 }) });
  assert.equal(y.standing(Bp).repair, null, 'no evidence yet about whether a repair stays: said as unknown, never guessed');
});

test('2c. a piece that no place lists is the Witness\'s "gone", not any one place\'s doing: nobody is marked, nobody is called behind', async () => {
  const w1 = [await piece('w1.a', 1), await piece('w1.a', 2)];
  const w = { judged: true, lost: [{ writer: 'w1.a', seq: 3, listed: 2, from: 'read' }], healed: [], read: { 'w1.a': 3 }, heads: {} };
  const s = make({ witness: () => w }); await pass(s, { [A]: shelf({ files: w1 }), [Bp]: shelf({ files: w1 }) });
  assert.equal(state(s, A), 'ok'); assert.equal(state(s, Bp), 'ok');
  assert.deepEqual(behindOf(['w1.a/000002-2-aaaaaaaa.seg'], w), [], 'a writer whose newest piece is gone everywhere is left out');
});

test('2d. a place that was not asked in the last pass (paced) says nothing of lag: its listing is stale, not behind', async () => {
  const w1 = [await piece('w1.a', 1), await piece('w1.a', 2)];
  const s = make({ witness: () => ({ judged: false, lost: [], healed: [], read: { 'w1.a': 2 }, heads: {} }) });
  await pass(s, { [A]: shelf({ files: w1 }), [Bp]: shelf({ files: w1, hide: 1 }) });
  assert.equal(state(s, Bp), 'lagging');
  await pass(s, { [A]: shelf({ files: w1 }) });   // the next pass does not visit B
  assert.equal(state(s, Bp), 'ok', 'not asked, so nothing is claimed');
});

test('3. a place that serves VALID data SLOWLY is neither lagging nor suspect (time is never evidence); a name it cannot read yet is not either', async () => {
  const w1 = [await piece('w1.a', 1), await piece('w1.a', 2)], s = make({ witness: () => ({ judged: true, lost: [], healed: [], read: { 'w1.a': 2 }, heads: {} }) });
  const slow = shelf({ files: w1, latency: 30 }); const t0 = Date.now();
  for (let i = 0; i < 3; i++) await pass(s, { [A]: slow });
  assert.ok(Date.now() - t0 >= 150, 'control: the place really was slow');
  assert.equal(state(s, A), 'ok'); assert.equal(s.view().find((v) => v.uri === A).strikes, 0);
  const mailbox = shelf({ files: w1, silent: new Set([w1[1].name]) }), u = make();
  await pass(u, { [A]: mailbox }); await pass(u, { [A]: mailbox });
  assert.equal(state(u, A), 'ok', 'listed but not readable yet is a mailbox that lists before it can read (witness.mjs), not an invalid object');
});

test('4. a suspect place BACKS OFF with DOUBLING waits, and its startle EXPIRES BY ITSELF', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5].map((n) => waitFor(n)), [0, 3, 6, 12, 24, 48]);
  assert.equal(waitFor(CAP), STARTLE.ticks * 2 ** (CAP - 1)); assert.equal(waitFor(CAP + 10), waitFor(CAP), 'bounded by the cap, not runaway');
  const s = make(), waits = []; let at = 10;
  for (let n = 1; n <= 5; n++) { const r = s.served(A, { object: `o${n}`, reason: 'bad signature', by: 'w2.b' }, at); waits.push(r.until - at); at = r.until; }   // each new bad object is served the moment the last wait ends
  assert.deepEqual(waits, [3, 6, 12, 24, 48], 'doubling, from the startle\'s own length');
  assert.equal(s.standing(A, at - 1).state, 'suspect', 'still waiting'); assert.equal(s.standing(A, at).state, 'ok', 'the startle expires BY ITSELF: nothing confirmed it');
});

test('4b. an answer given WHILE waiting does not shorten the wait; once the wait is over each valid answer is one step back', async () => {
  const s = make(), good = shelf({ files: [] });
  const answer = async () => { const r = s.wrap([{ uri: A, carrier: good }]); await r[0].carrier.list(); s.close(null); };
  s.wrap([]); s.served(A, { object: 'a', reason: 'bad signature', by: 'w2.b' });   // tick 1: strike 1, wait 3 -> until 4
  s.wrap([]); s.served(A, { object: 'b', reason: 'bad signature', by: 'w2.b' });   // tick 2: a new object, strike 2, wait 6 -> until 8
  assert.equal(s.standing(A).state, 'suspect');
  const strikes = () => s.view().find((v) => v.uri === A).strikes;
  for (let t = 3; t < 8; t++) { await answer(); assert.equal(s.tick, t); assert.equal(strikes(), 2, `tick ${t}: a good answer inside the wait buys nothing`); }
  assert.equal(state(s, A), 'suspect');
  await answer();   // tick 8: the wait is over and the answer is valid: one step down
  assert.equal(strikes(), 1); assert.equal(state(s, A), 'ok', 'its wait has run out');
  await answer(); assert.equal(strikes(), 0);
  // bad again after the wait: the wait doubles from where it was left
  const t = make(); let at = 1; t.served(A, { object: 'a', reason: 'bad signature', by: 'w2.b' }, at);
  const second = t.served(A, { object: 'b', reason: 'bad signature', by: 'w2.b' }, 4);   // after the first wait (4) ran out
  assert.equal(second.until - 4, 6, 'the second offence waits twice as long');
});

test('5. TWO CLOCKS: one device\'s incidents are ONE voice and expire; a QUORUM of independent witnesses confirms, and holds the place past the startle until valid answers bring it back', async () => {
  const s = make();
  s.served(A, { object: 'o1', reason: 'signer not authorized', by: 'w2.b' }, 5); s.served(A, { object: 'o2', reason: 'signer not authorized', by: 'w2.b' }, 5);
  assert.equal(s.judge(A)[0].verdict, 'insufficient', 'two incidents from one device are one voice'); assert.equal(s.judge(A)[0].gap, 'thin_independence');
  assert.equal(s.standing(A, 9).state, 'ok', 'the startle ran out by itself (3 passes)');
  // three witnesses, but from ONE address, are one voice too
  for (const w of ['m1', 'm2', 'm3']) s.witnessed(A, { receptor: 'unauthorized', witness: w, address: 'same-key', claim: 'harm' });
  assert.notEqual(s.judge(A).find((v) => v.group.startsWith('unauthorized'))?.verdict, 'confirmed', 'witnesses behind one address are one voice (effectiveN)');
  // independent: distinct addresses, at least the quorum
  const t = make(); t.served(A, { object: 'o1', reason: 'signer not authorized', by: 'w2.b' }, 5);
  for (const w of ['m1', 'm2']) t.witnessed(A, { receptor: 'unauthorized', witness: w, address: w, claim: 'harm' });
  assert.equal(t.judge(A)[0].verdict, 'confirmed', `own voice + 2 independent members = ${QUORUM.witnesses} witnesses, ${QUORUM.effective} effective`);
  assert.equal(t.standing(A, 9).state, 'suspect', 'confirmed: held past the startle\'s own wait'); assert.equal(t.standing(A, 9).confirmed, true);
  assert.equal(t.standing(A, 600).state, 'suspect', 'it does not expire by itself');
  const good = shelf({ files: [] });
  for (let i = 0; i < 12 && t.standing(A).state === 'suspect'; i++) { const r = t.wrap([{ uri: A, carrier: good }]); await r[0].carrier.list(); t.close(null); }
  assert.equal(t.standing(A).state, 'ok', 'recovers after valid answers');
  // reports with no harm in them are lag: "repair", never a confirmation (commons-immune: lagging is not malicious)
  const u = make(); for (const w of ['m1', 'm2', 'm3']) u.witnessed(A, { receptor: 'behind', witness: w, address: w, claim: 'lag' });
  assert.equal(u.judge(A)[0].verdict, 'repair'); assert.equal(u.standing(A).state, 'ok');
});

test('6. an object later shown FINE is cleared, its startle habituated, and the strike given back (a grant that was in flight; a piece that was only partly written)', async () => {
  const p1 = await piece('w2.b', 1, 2), s = make();
  await pass(s, { [A]: shelf({ files: [p1] }) }, { quarantined: [{ id: p1.ids[0], by: 'w2.b', why: 'signer not authorized' }] });
  assert.equal(state(s, A), 'suspect');
  await pass(s, { [A]: shelf({ files: [p1] }) }, { quarantined: [], counted: new Set(p1.ids) });   // the grant arrived: it counts now
  assert.equal(state(s, A), 'ok', 'cleared'); assert.equal(s.view().find((v) => v.uri === A).strikes, 0);
  // a partly written piece: altered once, whole the next time
  const p2 = await piece('w2.b', 2, 2), half = { n: 0 };
  const flaky = shelf({ files: [p2], alter: (n, b) => (half.n++ === 0 ? b.slice(0, b.length - 3) : null) });
  const t = make(); await pass(t, { [A]: flaky }); assert.equal(state(t, A), 'suspect');
  await pass(t, { [A]: flaky }); assert.equal(state(t, A), 'ok', 'read whole the second time: it was not complete, not altered');
  // and the startle for that very object is habituated: the same object, again and again, stops startling
  const u = make(); let fired = 0; for (let i = 0; i < 6; i++) { u.wrap([]); if (u.served(A, { object: 'same', reason: 'bad signature', by: 'w2.b' }).fire) { fired++; u.cleared(A, 'same'); } }
  assert.ok(fired < 6 && fired >= 1, `habituation: fired ${fired} of 6`);
});

test('7. this device\'s own material is never held against a place (tolerance), and what this device put there itself is not the place\'s doing', async () => {
  const s = make();
  assert.equal(s.served(A, { object: 'mine', reason: 'bad signature', by: 'me.tab' }).fire, false);
  const p1 = await piece('me.tab', 1, 1), forged = Uint8Array.from([...p1.bytes.slice(0, -1), p1.bytes[p1.bytes.length - 1] ^ 1]);
  const place = shelf({ files: [], alter: () => forged });
  const routes = s.wrap([{ uri: A, carrier: place }]);
  await routes[0].carrier.putNew(p1.name, p1.bytes);   // this device sent it
  await routes[0].carrier.get(p1.name);
  s.close(null); assert.equal(state(s, A), 'ok');
  const t = make(); const r2 = t.wrap([{ uri: A, carrier: place }]); await r2[0].carrier.get(p1.name); t.close(null);
  assert.equal(state(t, A), 'suspect', 'control: the same altered bytes from a piece this device did NOT put there are held against it');
});

test('8. it is advice with no teeth: bytes in are bytes out, nothing is written, a failure inside is swallowed, and nobody is dropped from the dial order', async () => {
  const p1 = await piece('w1.a', 1), place = shelf({ files: [p1] }), s = make();
  const [r] = s.wrap([{ uri: A, carrier: place, raw: 'raw', keeps: true }]);
  assert.equal(r.raw, 'raw'); assert.deepEqual(await r.carrier.list(), [p1.name]); assert.equal(await r.carrier.get(p1.name), p1.bytes, 'the very same bytes');
  assert.deepEqual(place.log.puts, [], 'nothing was written to the place');
  const direct = { uri: 'webrtc:x', direct: true, carrier: { list: async () => [] } }; assert.equal(s.wrap([direct])[0], direct, 'a connected browser or nearby device is not a place and is left as it is');
  const broken = make({ witness: () => { throw new Error('boom'); } });
  await pass(broken, { [A]: shelf({ files: [p1], hide: 1 }) }); assert.deepEqual(broken.row(A), {}); assert.ok(broken.errors >= 0);
  assert.deepEqual(make().wrap(undefined), undefined, 'garbage in, the same garbage out: nothing thrown');
  const o = make(); o.wrap([]); o.served(Bp, { object: 'x', reason: 'bad signature', by: 'w2.b' });
  assert.deepEqual(o.order([Bp, A, Cp]), [A, Cp, Bp], 'the place that is waiting is dialled last, never refused'); assert.equal(o.order([Bp]).length, 1);
  assert.ok(LIMITS.places >= 1);
});

test('8b. what the person reads: the words reach the Network window, and use none of the technical words that window avoids', async () => {
  const p1 = await piece('w1.a', 1), s = make({ witness: () => ({ judged: true, lost: [], healed: [], read: { 'w1.a': 1 }, heads: {} }), sticks: () => 'refuses' });
  const bad = Uint8Array.from([...p1.bytes.slice(0, -1), p1.bytes[p1.bytes.length - 1] ^ 1]);
  await pass(s, { [A]: shelf({ files: [p1], alter: () => bad }), [Bp]: shelf({ files: [] }), [Cp]: shelf({ files: [p1] }) });
  const row = (u) => ({ uri: u, ok: true, label: s.standing(u).words ? u.split('//')[1] : u.split('//')[1], ...s.row(u) });
  const places = [row(A), row(Bp), row(Cp)], nodes = [{ id: 'a', nodeId: 'WXYZ-5678', self: true, role: 'node', name: 'amber fox' }];
  const summary = { ids: { network: 'ABCD-1234', node: 'WXYZ-5678', networkShort: 'ABCD', nodeShort: 'WXYZ' }, spaceName: 'Work', deviceName: 'amber fox', role: 'node', founder: true, mirror: false, audience: 'me', places, nodes, plan: plan({ places, nodes, people: 1, linked: true }) };
  const html = detailsHtml(summary, {}), seen = [s.standing(A).words, s.standing(Bp).words];
  assert.equal(s.standing(A).state, 'suspect'); assert.equal(s.standing(Bp).state, 'lagging'); assert.equal(s.standing(Cp).state, 'ok');
  assert.ok(seen[0] && seen[1]); for (const w of seen) assert.ok(html.includes(w), `the Network window carries: ${w}`);
  const bits = (w) => { const out = []; let cur = ''; for (const ch of w.toLowerCase()) { if (ch >= 'a' && ch <= 'z') cur += ch; else { if (cur) out.push(cur); cur = ''; } } if (cur) out.push(cur); return out; };
  for (const w of seen) { const words = bits(w); for (const bad of JARGON) assert.ok(bad.includes(' ') ? !w.toLowerCase().includes(bad) : !words.includes(bad), `"${bad}" in: ${w}`); }
  assert.ok(!html.includes('undefined'), 'a place with nothing against it adds nothing');
});

// ---------- part 2: the gate, over the real engine and real relays ----------
const mk = () => ({ backend: B.memoryBackend(), blobBackend: B.memoryBackend() });
const opened = [], relays = [];
const open = async (b, extra = {}) => { const sp = await openSpace({ holdEverything: true, name: 'eodb', ...b, cells, autosync: false, ...extra }); opened.push(sp); return sp; };
const relay = async () => { const r = await startRelay({}); relays.push(r); return r; };
test.after(async () => { for (const sp of opened) sp.close(); for (const r of relays) await r.close().catch(() => {}); });
const BASE = [['ws+', { id: 'w1', name: 'Shared work' }], ['tb+', { id: 't1', ws: 'w1', name: 'T' }], ['fld+', { tb: 't1', id: 'f1', n: 'N', t: 'text' }], ['row+', { tb: 't1', id: 'r1', v: { f1: 'start' } }]];
const valuesOf = (sp) => sp.view().filter((x) => x.op === 'cell=').map((x) => x.body.v).sort();
const foldOf = (sp) => JSON.stringify(sp.view().map((x) => [x.op, x.op === 'retract' ? x.body.why : x.body]).sort());   // a retract points at a capability id, which is new on every run
const sync = async (...s) => { for (const x of s) { await x.settle(); await x.syncOnce(); } };

/** the founder F shares through relay r2 only; a member M joins and writes; F then adds relay r1 and REVOKES M. M, who has not heard, keeps writing to r2: what it writes now does not count at F, and r2 is the place that served it. */
async function scenario(commons) {
  const r2 = await relay(), r1 = await relay();
  const F = await open(mk(), { commons }); for (const [op, body] of BASE) F.append(op, body);
  const link = await F.share({ routes: [`relay:${r2.url}`] }); await F.settle();
  const M = await open(mk(), { join: link, commons });
  await sync(F, M, F); M.append('cell=', { tb: 't1', rid: 'r1', fid: 'f1', v: 'M-before' }); await sync(M, F, M, F);
  await F.addRoute(`relay:${r1.url}`); await sync(F);
  const cap = core.entries(F._handle).find((e) => e.kind === 'capability' && e.body && e.body.subject === M.devicePub);
  assert.ok(cap, 'control: M holds a grant');
  await F.security.revoke(cap.id, 'test revoke'); await sync(F);
  for (let i = 0; i < 4; i++) { M.append('cell=', { tb: 't1', rid: 'r1', fid: 'f1', v: `M-after-${i}` }); F.append('cell=', { tb: 't1', rid: 'r1', fid: 'f1', v: `F-${i}` }); await M.syncOnce(); await F.syncOnce(); }
  await sync(F, M, F, M, F);
  return { F, M, r1, r2, routes: () => F.routeList(), uris: { r1: `relay:${r1.url}`, r2: `relay:${r2.url}` } };
}

test('9. over the real engine: the place that served an entry that did not count is suspect at the founder; the place that served nothing invalid is not; both are shown in route health and in the network summary', async () => {
  const s = await scenario(true);
  const row = (u) => s.routes().find((x) => x.uri === u);
  assert.ok(row(s.uris.r1) && row(s.uris.r2), `routes: ${JSON.stringify(s.routes().map((x) => x.uri))}`);
  assert.equal(row(s.uris.r2).standing?.state, 'suspect', JSON.stringify(row(s.uris.r2)));   // FALSIFIER if absent: a place that served a forged object not marked
  assert.ok(!row(s.uris.r1).standing || row(s.uris.r1).standing.state !== 'suspect', 'the place that served nothing invalid is not suspect');
  const summary = s.F.networkSummary(), place = summary.places.find((x) => x.uri === s.uris.r2);
  assert.equal(place.standing?.state, 'suspect'); assert.ok(place.standing.words.includes('did not check out'));
  assert.equal(summary.places.find((x) => x.uri === s.uris.r1).standing?.state === 'suspect', false);
  assert.equal(s.M.routeList().some((x) => x.standing), false, 'the member that wrote them has nothing against any place');
});

test('10. THE GATE: with the organ on or off, every device ends holding exactly the same, and they agree (and with it off there is nothing to read)', async () => {
  const off = await scenario(false), on = await scenario(true);
  assert.equal(off.F.routeList().some((x) => x.standing), false, 'off: nothing is surfaced');
  assert.deepEqual(valuesOf(on.F), valuesOf(off.F)); assert.deepEqual(valuesOf(on.M), valuesOf(off.M)); assert.equal(foldOf(on.F), foldOf(off.F), 'the founder folds to the same state');
  assert.equal(foldOf(on.M), foldOf(off.M), 'and so does the member');
  assert.equal(on.F.report().entries, off.F.report().entries, 'the same entries are held'); assert.equal(on.F.report().share.quarantined, off.F.report().share.quarantined);
  assert.ok(on.F.routeList().some((x) => x.standing), 'and it did surface something with it on');
});

test('11. a failure INSIDE the organ cannot reach the engine: a witness that throws and a trace that throws, the devices still end the same', async () => {
  const off = await scenario(false);
  const boom = () => { throw new Error('the shadow is broken'); };
  const sab = await scenario({ listed: boom, answered: boom, pushed: boom, failed: boom, report: boom, forget: boom });
  assert.deepEqual(valuesOf(sab.F), valuesOf(off.F)); assert.deepEqual(valuesOf(sab.M), valuesOf(off.M)); assert.equal(foldOf(sab.F), foldOf(off.F));
});

test('12. a place that is BEHIND in the real engine (it lists new names late) is seen as lagging by the device that reads the other\'s pieces, is never suspect, and the data converges', async () => {
  const r1 = await relay(), r2 = await relay();
  // r2 takes writes and shows each name only after it has been listed six times: slow, honest (a pass lists a place once, and once more after it wrote there)
  const seen = new Map(); const late = (url) => ({ relay: (uri, spaceKey) => { const c = N.httpCarrier(uri.slice('relay:'.length), { spaceKey }); const mine = uri === `relay:${url}`; return { list: async () => { const names = await c.list(); if (!mine) return names; return names.filter((n) => { const k = (seen.get(n) || 0) + 1; seen.set(n, k); return k > 6; }); }, get: (n) => c.get(n), putNew: (n, b) => c.putNew(n, b) }; } });
  const adapters = late(r2.url), slow = `relay:${r2.url}`;
  const F = await open(mk(), { commons: true, adapters }); for (const [op, body] of BASE) F.append(op, body);
  const link = await F.share({ routes: [`relay:${r1.url}`, slow] }); await F.settle();
  const M = await open(mk(), { join: link, commons: true, adapters });
  const states = [];   // what each device says of the slow place after each pass
  for (let i = 0; i < 10; i++) {
    F.append('cell=', { tb: 't1', rid: 'r1', fid: 'f1', v: `F${i}` }); await F.syncOnce(); await M.syncOnce();
    for (const sp of [F, M]) states.push(sp.routeList().filter((x) => x.uri === slow).map((x) => (x.standing ? x.standing.state : 'ok'))[0]);
  }
  await F.syncOnce(); await M.syncOnce();
  assert.ok(!states.includes('suspect'), `FALSIFIER: a lagging place marked suspect: ${JSON.stringify(states)}`);
  assert.ok(states.includes('lagging'), `control: the slow place WAS seen as behind at some pass (else this proves nothing): ${JSON.stringify(states)}`);
  assert.equal(valuesOf(F).length, valuesOf(M).length, 'the data converged');
  for (const sp of [F, M]) assert.ok(sp.routeList().every((x) => !x.standing || x.standing.state !== 'suspect'));
});
