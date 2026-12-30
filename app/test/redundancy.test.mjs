// The device finds its own redundancy (app/redundancy.mjs) and counts copies by OPERATOR (repack.mjs operatorOf), not by host name.
// Each test is the falsifier for one claim the design makes; the claim is in the title.
//
//   - The unit tests run the organ over a stand-in space (an in-process object with the engine's own door shapes: routeList, nodes, locations, keptAt, copyFileTo, ...), so that what it decides can be
//     checked place by place and call by call. The stand-in WRITES NOTHING a log would hold: its `append` throws, so an organ that wrote to the log would fail the test it is in.
//   - The engine tests run the REAL engine over real local relays that are given invented host names (alpha.test, beta.test, ...), so two of them can be one operator and a third another.
// None of this ran against a real provider. Every place here is a stand-in or a local relay.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace, sha } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as N from '../net.mjs';
import { operatorOf, planMoves, safetyFromCensus } from '../repack.mjs';
import { makeRedundancy, operatorOf as operatorOfHere } from '../redundancy.mjs';
import { makeReserve } from '../commons-fdic.mjs';
import { makeTrace } from '../commons-trace.mjs';
import { standingsOf } from '../commons-standing.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const mk = () => ({ backend: B.memoryBackend(), blobBackend: B.memoryBackend() });
const opened = [], relays = [];
test.after(async () => { for (const sp of opened) sp.close(); for (const r of relays) await r.close().catch(() => {}); });
const U = (host) => `relay:http://${host}`;

// ---------------------------------------------------------------- 1. the operator map, and the two places that use it

test('1. operatorOf: one operator behind drive, api and mail; one under a domain; an unknown host is itself', () => {
  assert.equal(operatorOfHere, operatorOf, 'one function, exported where the repack counts with it');
  for (const u of ['https://drive.google.com/x', 'relay:https://www.googleapis.com/drive/v3', 'gmail:me@example.org', 'gmail', 'https://mail.google.com/']) assert.equal(operatorOf(u), 'google', u);
  for (const u of ['outlook:tenant-id/app-id', 'https://graph.microsoft.com/v1.0/me', 'onedrive', 'https://onedrive.live.com/x', 'https://outlook.office365.com/']) assert.equal(operatorOf(u), 'microsoft', u);
  for (const u of ['jmap:api.fastmail.com', 'https://api.fastmail.com/jmap/session']) assert.equal(operatorOf(u), 'fastmail', u);
  assert.equal(operatorOf('relay:https://a.relay.example.org'), operatorOf('relay:https://b.relay.example.org:8443/x'), 'two machines of one registrable domain count once');
  assert.equal(operatorOf('relay:https://a.relay.example.org'), 'example.org');
  assert.notEqual(operatorOf('https://one.example.org'), operatorOf('https://one.example.net'), 'a different registrable domain is a different operator');
  assert.equal(operatorOf('matrix:matrix.example.co.uk'), 'example.co.uk', 'a two-part public suffix keeps one more label');
  assert.equal(operatorOf('relay:http://127.0.0.1:8080'), '127.0.0.1', 'an address is itself'); assert.equal(operatorOf('relay:http://[::1]:99'), '::1'); assert.equal(operatorOf('relay://a'), 'a'); assert.equal(operatorOf('localhost'), 'localhost');
  assert.equal(operatorOf(''), ''); assert.equal(operatorOf(null), '');
  assert.notEqual(operatorOf('https://google.example.org'), 'google', 'a name that merely contains an operator\'s is not that operator');
});

test('2. planMoves and safety count by operator: two places of one operator are one copy, and the plan goes to another operator', () => {
  const f = (hash) => ({ hash, size: 10, names: [hash], cold: false, local: true });
  const drive = 'relay:https://drive.google.com/a', api = 'relay:https://www.googleapis.com/b', mail = 'jmap:api.fastmail.com', ms = 'outlook:t/app';
  const plan = planMoves({ files: [f('h')], locations: { h: [drive, api] }, routes: [drive, api, mail, ms] }, { copies: 2 });
  assert.equal(plan.moves.length, 1, 'two places, one operator: not satisfied'); assert.deepEqual(plan.moves[0].to, [mail], 'and the next copy goes to a different operator, once');
  assert.equal(planMoves({ files: [f('h')], locations: { h: [drive, mail] }, routes: [drive, api, mail] }, { copies: 2 }).moves.length, 0, 'google and fastmail are two');
  const shared = planMoves({ files: [f('h')], locations: { h: ['http://a.relay.example.org/x'] }, routes: ['http://a.relay.example.org/x', 'http://b.relay.example.org/y', 'http://other.example.net/z'] }, { copies: 2 });
  assert.deepEqual(shared.moves[0].to, ['http://other.example.net/z'], 'a second machine under one domain is not a second copy');
  const s = safetyFromCensus({ files: [f('h')], pins: [], locations: { h: [drive, api] }, local: ['h'], ringDepth: 1 }, { copies: 2 });
  assert.equal(s.files[0].copies, 1); assert.deepEqual(s.files[0].operators, ['google']); assert.equal(s.files[0].hosts.length, 2, 'two hosts, one operator');
  assert.equal(s.files[0].atRisk, true); assert.ok(s.files[0].reasons[0].startsWith('only 1 of 2 copies') && s.files[0].reasons[0].includes('2 places, 1 operator'), s.files[0].reasons[0]);
  assert.equal(s.summary.atRisk, 1);
});

// ---------------------------------------------------------------- the stand-in space for the unit tests

function fake({ places, files = [], held = {}, local = [], pins = {}, standing = null, healed = [], refuse = [], size = 100 }) {
  const calls = [], heldBy = new Map(places.map((p) => [p.uri, new Set(held[p.uri] || [])])), mine = new Set(local), refused = new Set(refuse);
  const entries = files.map((h, i) => ({ id: `e${i}`, op: 'file+', body: { hash: h, name: `${h}.bin`, size: typeof size === 'function' ? size(h) : size, type: 'application/octet-stream' }, at: '2026-12-01T00:00:00.000Z' }));
  const up = (p) => p.ok !== false;
  const sp = {
    calls, heldBy, mine, refused, entries, places, pins, healed: healed.slice(), standing,
    viewAll: () => entries, keyRing: () => ({ depth: 1 }), blobs: { has: (h) => mine.has(h) },
    async locations() { calls.push(['locations']); const out = {}; for (const p of places) if (up(p)) for (const h of heldBy.get(p.uri)) (out[h] ||= []).push(p.uri); return out; },
    nodes: () => places.map((p, i) => ({ id: `r:${i}`, kind: 'place', type: 'relay', name: p.uri, uri: p.uri, ok: up(p) })),
    routeList: () => places.map((p) => ({ uri: p.uri, ok: up(p), error: null })),
    keptAt: (h) => (Object.hasOwn(pins, h) ? pins[h] : null),
    async copyFileTo(uri, h) {
      calls.push(['copy', uri, h]); const p = places.find((x) => x.uri === uri);
      if (!p || !up(p)) return { ok: false, why: 'the place does not answer' }; if (refused.has(uri)) return { ok: false, why: 'the place refused it' };
      if (!mine.has(h)) return { ok: false, code: 'bytes-not-here', why: 'the bytes are not on this device' };
      heldBy.get(uri).add(h); return { ok: true };
    },
    async fetchFile(h) { calls.push(['fetch', h]); if (places.some((p) => up(p) && heldBy.get(p.uri).has(h))) mine.add(h); return mine.has(h); },
    witness: () => ({ healed: sp.healed, lost: [] }), commons: () => sp.standing,
    append() { throw new Error('the organ wrote to the log'); }, keepAt() { throw new Error('the organ wrote a placement to the log'); },
  };
  return sp;
}
const place = (host, extra = {}) => ({ uri: U(host), ...extra });
const copies = (sp) => sp.calls.filter((c) => c[0] === 'copy');
const operatorsOf = (sp, h) => new Set([...sp.heldBy].filter(([uri, set]) => set.has(h) && sp.places.find((p) => p.uri === uri).ok !== false).map(([uri]) => operatorOf(uri)));

// ---------------------------------------------------------------- 3. the check and its top-up

test('3. a file with fewer operators than the target is copied to another operator, and only that: nothing is written to the log, nothing is taken away', async () => {
  const sp = fake({ places: [place('p1.alpha.test'), place('p2.alpha.test'), place('p3.beta.test')], files: ['f1', 'f2'], held: { [U('p1.alpha.test')]: ['f1', 'f2'], [U('p2.alpha.test')]: ['f1'] }, local: ['f1', 'f2'] });
  const org = makeRedundancy(sp);
  const row = await org.check('asked');
  assert.equal(row.atRiskBefore, 2, 'both files were on one operator'); assert.equal(row.atRisk, 0); assert.equal(row.moves.done, 2);
  for (const h of ['f1', 'f2']) assert.equal(operatorsOf(sp, h).size, 2, h);
  assert.deepEqual(copies(sp).map((c) => c[1]), [U('p3.beta.test'), U('p3.beta.test')], 'one copy each, to the one place of the other operator (not to p2, which is alpha)');
  assert.deepEqual([...sp.heldBy.get(U('p1.alpha.test'))].sort(), ['f1', 'f2'], 'nothing was moved away from where it was');
  assert.deepEqual(org.summary().why, []); assert.equal(org.summary().atRisk, 0);
});

test('4. two places of one operator are counted once, and the file is still reported at risk, with the reason in words', async () => {
  const sp = fake({ places: [{ uri: 'gmail:me@example.org' }, { uri: 'gdrive:me@example.org' }], files: ['f1'], held: { 'gmail:me@example.org': ['f1'], 'gdrive:me@example.org': ['f1'] }, local: ['f1'] });
  const org = makeRedundancy(sp);
  const row = await org.check('asked');
  assert.equal(row.atRisk, 1, 'held at two places, by one operator'); assert.equal(copies(sp).length, 0, 'there is nowhere else to copy to, and it did not pretend');
  assert.deepEqual(row.why.map((w) => w.cause), ['no-other-operator']);
  assert.ok(row.why[0].text.includes('google (2 places)') && row.why[0].text.includes('another operator'), row.why[0].text);
  const s = org.summary(); assert.equal(s.atRisk, 1); assert.deepEqual(s.operators, [{ operator: 'google', places: 2 }]);
  assert.equal(s.copies, 2); assert.ok(s.copiesIs.includes('typed gap') && s.copiesIs.includes('not measured'), 'the target of 2 says what it is: ' + s.copiesIs);
  assert.equal(makeRedundancy(sp, { copies: 1 }).summary().copiesIs, 'set by the caller, not measured', 'and a caller\'s own number is not called measured either');
  assert.equal((await makeRedundancy(sp, { copies: 1 }).check()).atRisk, 0, 'one operator is enough only when the target says one');
});

test('5. a file the person pinned is not copied past the pin by the top-up; it is reported with that cause. A file whose bytes are not here is reported, not guessed at', async () => {
  const sp = fake({ places: [place('p1.alpha.test'), place('p3.beta.test')], files: ['pinned', 'far'], held: { [U('p1.alpha.test')]: ['pinned', 'far'] }, local: ['pinned'], pins: { pinned: ['r:0'] } });
  const org = makeRedundancy(sp);
  const row = await org.check('asked');
  assert.equal(copies(sp).length, 0, 'the pin is the person\'s word'); assert.deepEqual(Object.fromEntries(row.atRiskFiles.map((x) => [x.hash, x.cause])), { pinned: 'pinned', far: 'bytes-not-here' });
  assert.equal(row.atRisk, 2); assert.ok(row.why.some((w) => w.cause === 'pinned' && w.text.includes('chose where')));
  assert.ok(!sp.calls.some((c) => c[0] === 'fetch'), 'the top-up does not pull bytes onto a device that does not hold them (only escape does)');
});

test('6. a copy that fails is a line in the report, never a throw; the next trigger tries again and finishes it', async () => {
  const sp = fake({ places: [place('p1.alpha.test'), place('p3.beta.test')], files: ['f1'], held: { [U('p1.alpha.test')]: ['f1'] }, local: ['f1'], refuse: [U('p3.beta.test')] });
  const org = makeRedundancy(sp);
  const row = await org.check('asked');
  assert.equal(row.atRisk, 1); assert.deepEqual(row.why.map((w) => w.cause), ['copy-failed']); assert.equal(row.moves.failed, 1); assert.equal(row.moved[0].to[0].why, 'the place refused it');
  sp.refused.clear(); const again = await org.check('place-answers-again');
  assert.equal(again.atRisk, 0); assert.equal(again.moves.done, 1);
});

// ---------------------------------------------------------------- 7. the triggers

test('7. by itself, on the edge: a place added, a place behind, a file added each start one check, and a state that merely stays true starts none', async () => {
  const sp = fake({ places: [place('p1.alpha.test'), place('p3.beta.test')], files: ['f1'], held: { [U('p1.alpha.test')]: ['f1'] }, local: ['f1'] });
  const org = makeRedundancy(sp), runs = () => org.report().recent.map((x) => x.trigger.join('+'));
  org.nudge({}); await org.settled();
  assert.deepEqual(runs(), ['opened'], 'the first pass counts what is there'); assert.equal(org.summary().atRisk, 0, 'and it topped f1 up, with no one asking');
  org.nudge({}); org.nudge({}); await org.settled(); assert.deepEqual(runs(), ['opened'], 'a quiet pass is not a trigger');
  sp.places.push(place('p4.gamma.test')); sp.heldBy.set(U('p4.gamma.test'), new Set());
  org.nudge({}); await org.settled(); assert.deepEqual(runs().slice(1), ['place-added']);
  sp.entries.push({ id: 'e9', op: 'file+', body: { hash: 'f2', name: 'f2.bin', size: 5, type: 'x' }, at: '2026-12-02T00:00:00.000Z' }); sp.mine.add('f2'); sp.heldBy.get(U('p1.alpha.test')).add('f2');
  org.nudge({ fetched: 0, published: 0 }); await org.settled(); assert.equal(runs().length, 2, 'a pass that changed nothing does not even look at the log');
  org.nudge({ published: 1 }); await org.settled(); assert.deepEqual(runs().slice(2), ['file-added']); assert.equal(operatorsOf(sp, 'f2').size, 2, 'and the new file got its second operator');
  sp.healed = [{ uri: U('p3.beta.test'), place: 'p3.beta.test', copied: 4, refused: 0 }];
  org.nudge({}); await org.settled(); assert.deepEqual(runs().slice(3), ['place-behind']);
  org.nudge({}); await org.settled(); org.nudge({}); await org.settled();
  assert.equal(runs().length, 4, 'a place that stays behind is one check, not one per pass'); sp.healed = []; org.nudge({}); await org.settled(); assert.equal(runs().length, 4, 'and one that catches up is not a trigger');
  sp.healed = [{ uri: U('p3.beta.test'), place: 'p3', copied: 1, refused: 0 }]; org.nudge({}); await org.settled(); assert.equal(runs().length, 5, 'falling behind again is');
});

test('8. a place that stops answering for the `answers` standing starts an escape, once; when it answers again it is a trigger and nothing is left marked', async () => {
  const sp = fake({ places: [place('p1.alpha.test'), place('p3.beta.test')], files: ['f1'], held: { [U('p1.alpha.test')]: ['f1'] }, local: ['f1'], pins: { f1: ['r:0'] } });
  const trace = makeTrace(), dead = Object.assign(new TypeError('fetch failed'), {});
  for (let i = 0; i < 64; i++) { trace.answered(U('p1.alpha.test'), 5); trace.answered(U('p3.beta.test'), 5); }
  sp.standing = standingsOf(trace);
  const org = makeRedundancy(sp); org.nudge({}); await org.settled();
  assert.deepEqual(org.summary().silent, [], 'both answer'); assert.equal(sp.standing.find((r) => r.route === 'relay:p1.alpha.test').answers.verdict, 'answers');
  for (let i = 0; i < 32; i++) trace.failed(U('p1.alpha.test'), dead);
  sp.standing = standingsOf(trace);
  const row = sp.standing.find((r) => r.route === 'relay:p1.alpha.test'); assert.equal(row.answers.verdict, 'changed'); assert.equal(row.answers.now, 'silent', 'the real standing says: it was good, and lately it is silent');
  sp.places[0].ok = false;
  org.nudge({}); await org.settled();
  assert.deepEqual(org.summary().silent, [U('p1.alpha.test')]); assert.equal(org.report().lastEscape.trigger[0], 'place-silent');
  assert.equal(org.report().lastEscape.moved.length, 1, 'f1 was only there (as far as this device saw), so it was copied elsewhere first'); assert.equal(org.report().lastEscape.moved[0].overrodePin, true, 'past the pin, and it says so');
  assert.deepEqual([...sp.heldBy.get(U('p3.beta.test'))], ['f1']);
  const n = org.report().recent.length; org.nudge({}); org.nudge({}); await org.settled(); assert.equal(org.report().recent.length, n, 'it stays silent: that is one escape, not one per pass');
  for (let i = 0; i < 64; i++) trace.answered(U('p1.alpha.test'), 5); sp.standing = standingsOf(trace); sp.places[0].ok = true;
  org.nudge({}); await org.settled(); assert.deepEqual(org.summary().silent, []); assert.ok(org.report().recent.at(-1).trigger.includes('place-answers-again'));
  assert.equal(org.summary().standing, true); assert.equal(makeRedundancy(fake({ places: [place('x.test')] })).summary().standing, null, 'without a trace there is no standing, and the summary does not say there is');
});

// ---------------------------------------------------------------- 9. escape

test('9. a host reclaimed: what only it holds is copied to ANOTHER operator first, then the rest is topped up, and no file ends on one operator', async () => {
  const P = ['p1.alpha.test', 'p2.alpha.test', 'p3.beta.test', 'p4.gamma.test'].map((h) => place(h)), files = ['sole', 'twin', 'wide', 'pinned'];
  const sp = fake({ places: P, files, held: { [P[0].uri]: ['sole', 'twin', 'wide', 'pinned'], [P[1].uri]: ['twin', 'wide'], [P[2].uri]: ['wide'] }, local: files, pins: { pinned: ['r:0'] } });
  const org = makeRedundancy(sp);
  const rep = await org.reclaim({ host: 'p1.alpha.test', reason: 'the owner wants the machine back' });
  assert.equal(rep.found, true); assert.deepEqual(rep.leaving, [P[0].uri]);
  const esc = rep.escape; assert.equal(esc.sole, 2, 'sole and pinned are held only by the leaving place'); assert.deepEqual(esc.moved.map((m) => m.hash).sort(), ['pinned', 'sole']);
  assert.ok(esc.moved.every((m) => operatorOf(m.to) !== 'alpha.test'), 'to another operator, never to its sibling p2');
  assert.equal(esc.moved.find((m) => m.hash === 'pinned').overrodePin, true); assert.ok(!esc.moved.find((m) => m.hash === 'sole').overrodePin);
  const order = sp.calls.filter((c) => c[0] === 'copy').map((c) => c[2]); assert.deepEqual(order.slice(0, 2).sort(), ['pinned', 'sole'], 'the sole copies are the first things copied');
  sp.places[0].ok = false;   // the host goes
  for (const h of files) { const ops = operatorsOf(sp, h); assert.ok(ops.size >= 2, `${h} ends held by ${[...ops]}: ${JSON.stringify(sp.calls.filter((c) => c[0] === 'copy'))}`); assert.ok(!ops.has('alpha.test') || h !== 'sole'); }
  assert.equal(rep.check.atRisk, 0, 'the check that follows counts the leaving place as gone and finds nothing short');
  assert.equal(org.audit().ledger.filter((l) => l.kind === 'reclaim').length, 1);
  assert.deepEqual(org.summary().leaving, [P[0].uri]);
});

test('10. nowhere to go is said, not hidden: with one operator left the sole-held files are uncovered and still reported at risk', async () => {
  const P = [place('p1.alpha.test'), place('p2.alpha.test')], sp = fake({ places: P, files: ['f1'], held: { [P[0].uri]: ['f1'] }, local: ['f1'] });
  const org = makeRedundancy(sp), rep = await org.reclaim({ uri: P[0].uri });
  assert.equal(rep.escape.moved.length, 0, 'the escape goes to another operator, and there is none'); assert.deepEqual(rep.escape.uncovered.map((u) => u.hash), ['f1']); assert.equal(rep.check.atRisk, 1, 'and the file is still reported at risk');
  assert.deepEqual(copies(sp).map((c) => c[1]), [P[1].uri], 'the top-up that follows put a copy at the sibling place, the best there is: another machine, the same operator');
  assert.deepEqual([...operatorsOf(sp, 'f1')], ['alpha.test'], 'which is still one operator, and it does not call that two');
  assert.deepEqual((await org.reclaim({ host: 'nowhere.test' })).found, false);
});

test('11. the escape fetches what this device does not hold while the leaving place still answers, then copies it; when nothing can give it, it is uncovered', async () => {
  const P = [place('p1.alpha.test'), place('p3.beta.test')], sp = fake({ places: P, files: ['far', 'gone'], held: { [P[0].uri]: ['far', 'gone'] }, local: [] });
  const fetchOnly = sp.fetchFile; sp.fetchFile = async (h) => (h === 'gone' ? false : fetchOnly(h));
  const rep = await makeRedundancy(sp).reclaim({ host: 'p1.alpha.test' });
  assert.deepEqual(rep.escape.moved.map((m) => m.hash), ['far']); assert.deepEqual(rep.escape.uncovered.map((u) => u.hash), ['gone']); assert.ok(rep.escape.uncovered[0].reason.includes('not on this device'));
});

test('12. the reserve: a pledged place is the fallback when no ordinary place can take it, and every pledge and every draw is recorded', async () => {
  const P = [place('p1.alpha.test'), place('p3.beta.test'), place('r1.reserve.test')], sp = fake({ places: P, files: ['a', 'b', 'c'], held: { [P[0].uri]: ['a', 'b', 'c'] }, local: ['a', 'b', 'c'], size: (h) => ({ a: 300, b: 300, c: 300 })[h] });
  sp.refused.add(P[1].uri);   // the one ordinary place refuses everything: the reserve is all that is left
  const reserve = makeReserve(), org = makeRedundancy(sp, { reserve });
  assert.notEqual(await org.pledge('relay:http://not-a-place-here.test', 'sam', 1000), null, 'a pledge on a place this space does not have is still a record');
  assert.deepEqual(await org.pledge(P[2].uri, 'sam', 700), { host: P[2].uri, member: 'sam', capacity: 700, used: 0 }, 'the reserve says what is pledged');
  assert.equal(await org.pledge(P[2].uri, 'sam', 0), null, 'a pledge of nothing is not one');
  const rep = await org.reclaim({ uri: P[0].uri, reason: 'reclaimed' });
  assert.deepEqual(rep.escape.moved.map((m) => [m.hash, m.via]), [['a', 'reserve'], ['b', 'reserve']], 'two fit in 700 bytes');
  assert.deepEqual(rep.escape.uncovered.map((u) => u.hash), ['c'], 'the third does not fit: it is said so, not dropped');
  const a = org.audit();
  assert.deepEqual(a.ledger.filter((l) => l.kind === 'pledge').map((l) => [l.uri === P[2].uri ? 'r1' : 'other', l.member, l.capacity]), [['other', 'sam', 1000], ['r1', 'sam', 700]], 'every pledge, in order, with who made it');
  assert.deepEqual(a.ledger.filter((l) => l.kind === 'draw').map((l) => [l.uri, l.file, l.bytes, l.ok]), [[P[2].uri, 'a', 300, true], [P[2].uri, 'b', 300, true]], 'every draw: where, for what, how much');
  assert.equal(a.reserve.pledged.find((p) => p.host === P[2].uri).used, 600); assert.equal(a.reserve.pledged.find((p) => p.host === P[2].uri).free, 100);
  assert.equal(a.reserve.draws.length, 2, 'and the reserve\'s own books agree with the ledger');
  assert.equal(org.summary().reserve.draws, 2);
});

test('13. a pledge, a draw and a reclaim survive a restart when the device keeps them with its other small state', async () => {
  const store = new Map(), keep = { get: async () => store.get('r') || null, put: async (b) => { store.set('r', b); } };
  const P = [place('p1.alpha.test'), place('r1.reserve.test')], sp = fake({ places: P, files: ['a'], held: { [P[0].uri]: ['a'] }, local: ['a'], size: 50 });
  const one = makeRedundancy(sp, { keep }); await one.pledge(P[1].uri, 'sam', 200); await one.reclaim({ uri: P[0].uri });
  assert.equal(one.audit().ledger.filter((l) => l.kind === 'draw').length, 1);
  const two = makeRedundancy(fake({ places: P, files: [], local: [] }), { keep }); await two.settled(); await two.pledge('relay:http://x.test', 'amy', 5);
  const a = two.audit(); assert.deepEqual(a.ledger.map((l) => l.kind), ['pledge', 'reclaim', 'draw', 'pledge'], 'the earlier account is read back, and the new line follows it');
  assert.deepEqual(a.reserve.pledged.find((p) => p.host === P[1].uri), { host: P[1].uri, member: 'sam', capacity: 200, used: 50, free: 150 }, 'the reserve itself is rebuilt: what was drawn stays drawn');
  assert.deepEqual(two.summary().leaving, [P[0].uri], 'and the place that was reclaimed is still counted as gone');
  assert.equal(await two.restore(P[0].uri), true); assert.deepEqual(two.summary().leaving, []);
});

test('14. whatever fails inside the organ stays inside it: a broken space, standing, keep port or copy does not reach the caller', async () => {
  const boom = () => { throw new Error('broken on purpose'); }, sp = fake({ places: [place('p1.alpha.test'), place('p3.beta.test')], files: ['f1'], held: { [U('p1.alpha.test')]: ['f1'] }, local: ['f1'] });
  const org = makeRedundancy(sp, { standing: boom, keep: { get: boom, put: boom } });
  assert.doesNotThrow(() => org.nudge({})); await org.settled(); assert.equal(org.summary().atRisk, 0, 'and it still did its work');
  const wrecked = makeRedundancy({ routeList: boom, viewAll: boom, witness: boom }, { standing: boom });
  assert.doesNotThrow(() => wrecked.nudge({ published: 1 })); await wrecked.settled(); assert.doesNotThrow(() => wrecked.summary()); assert.ok(typeof wrecked.report() === 'object');
  const sp2 = fake({ places: [place('p1.alpha.test'), place('p3.beta.test')], files: ['f1'], held: { [U('p1.alpha.test')]: ['f1'] }, local: ['f1'] }); sp2.copyFileTo = async () => boom();
  const row = await makeRedundancy(sp2).check(); assert.equal(row.atRisk, 1); assert.equal(row.moved[0].to[0].why, 'broken on purpose');
  assert.equal((await makeRedundancy({ ...sp2, routeList: () => [] }).check()).skipped, 'there is no place to copy to yet', 'no place is not a failure, and it says so');
});

// ---------------------------------------------------------------- the real engine, over real local relays under invented host names

const gone = () => Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }) });
/** places: each host name is a local relay. `rule.down` makes a place unreachable; `rule.refuseBlobs` (host -> the one object it refuses, null until the first is seen) makes it take everything but ONE file's bytes
 *  (one, so that the engine's own route memory, which holds a route after two failures in a row, does not take the place out of reach). */
async function world(hosts) {
  const rs = new Map(), rule = { down: new Set(), refuseBlobs: new Map() };
  for (const h of hosts) { const r = await startRelay({}); relays.push(r); rs.set(h, r); }
  const adapters = { relay: (uri, spaceKey) => {
    const host = new URL(uri.slice('relay:'.length)).hostname, c = N.httpCarrier(rs.get(host).url, { spaceKey }), go = (f, name) => async (...a) => {
      if (rule.down.has(host)) throw gone();
      if (name && rule.refuseBlobs.has(host) && String(a[0]).startsWith('blob/')) { if (rule.refuseBlobs.get(host) === null) rule.refuseBlobs.set(host, a[0]); if (rule.refuseBlobs.get(host) === a[0]) throw Object.assign(new Error('it will not take this file'), { status: 500 }); }
      return f(...a);
    };
    return { list: go(() => c.list()), get: go((n) => c.get(n)), putNew: go((n, b) => c.putNew(n, b), true) };
  } };
  return { rs, rule, adapters, uri: U };
}
const open = async (extra = {}) => { const sp = await openSpace({ name: 'eodb', ...mk(), cells, autosync: false, syncMs: 3_600_000, ...extra }); opened.push(sp); return sp; };
const bytesOf = (seed, length = 4000) => new Uint8Array(length).map((_, i) => (i * 31 + seed) & 255);
const addFile = (A, seed, name) => { const bytes = bytesOf(seed), hash = sha(bytes); A.blobs.put(hash, bytes, 'application/octet-stream'); A.append('file+', { ws: 'w1', hash, name, size: bytes.length, type: 'application/octet-stream' }); return { hash, bytes, name }; };
const operatorsHolding = async (A, hash) => new Set(((await A.locations())[hash] || []).map(operatorOf));

test('15. off by default: nothing is added to the engine\'s answers, and `redundancy` is null', async () => {
  const w = await world(['p1.alpha.test']), A = await open({ adapters: w.adapters }); await A.share({ routes: [w.uri('p1.alpha.test')] });
  assert.equal(A.redundancy, null); assert.ok(!('redundancy' in A.networkSummary()), 'the summary has no field for what is not running');
});

test('16. the engine: two places of one operator are one copy, the summary says how many files are at risk and why, and a third operator ends it', async () => {
  const w = await world(['p1.alpha.test', 'p2.alpha.test', 'p3.beta.test']), A = await open({ adapters: w.adapters, redundancy: true });
  await A.share({ routes: [w.uri('p1.alpha.test'), w.uri('p2.alpha.test')] });
  const f = addFile(A, 1, 'one.bin'); await A.syncOnce(); await A.redundancy.settled();
  assert.equal((await A.locations())[f.hash].length, 2, 'it is at both places'); assert.equal((await operatorsHolding(A, f.hash)).size, 1, 'and held by one operator');
  const s = A.networkSummary().redundancy;
  assert.equal(s.atRisk, 1); assert.equal(s.files, 1); assert.deepEqual(s.why.map((x) => x.cause), ['no-other-operator']); assert.ok(s.why[0].text.includes('alpha.test (2 places)'), s.why[0].text);
  assert.equal((await A.safety()).summary.atRisk, 1, 'and the repack\'s own safety judgment says the same'); assert.equal(s.copies, 2); assert.ok(s.copiesIs.includes('typed gap'));
  assert.ok(s.trigger.includes('file-added') || s.trigger.includes('opened'), 'it ran by itself: ' + s.trigger);
  await A.addRoute(w.uri('p3.beta.test')); await A.redundancy.settled();
  const t = A.networkSummary().redundancy; assert.equal(t.atRisk, 0, JSON.stringify(t.why)); assert.deepEqual(t.why, []); assert.ok(t.trigger.includes('place-added'), 'the place being added started the check: ' + t.trigger);
  assert.equal((await operatorsHolding(A, f.hash)).size, 2); assert.equal((await A.safety()).summary.atRisk, 0);
});

test('17. the engine: a place that refused the bytes and is well again is topped up at the next trigger, past the engine\'s own wait, and the files at risk say why until then', async () => {
  const w = await world(['p1.alpha.test', 'p2.alpha.test', 'p3.beta.test']), A = await open({ adapters: w.adapters, redundancy: true });
  await A.share({ routes: ['p1.alpha.test', 'p2.alpha.test', 'p3.beta.test'].map(w.uri) }); w.rule.refuseBlobs.set('p3.beta.test', null);
  const f = addFile(A, 2, 'two.bin'); await A.syncOnce(); await A.syncOnce(); await A.syncOnce(); await A.redundancy.settled();
  assert.equal((await operatorsHolding(A, f.hash)).size, 1, 'beta refused the bytes'); assert.deepEqual(A.networkSummary().redundancy.why.map((x) => x.cause), ['copy-failed']);
  assert.ok(A.fileProblems().some((p) => p.to === 'send'), 'and the engine is holding it back, waiting out its own retry');
  w.rule.refuseBlobs.clear(); await A.syncOnce();
  assert.equal((await operatorsHolding(A, f.hash)).size, 1, 'well again, the engine\'s pass is still waiting');
  const row = await A.redundancy.check('place-answers-again'); assert.equal(row.atRisk, 0, JSON.stringify(row.moved)); assert.equal((await operatorsHolding(A, f.hash)).size, 2);
  assert.equal(row.moves.done, 1);
});

test('18. THE GATE: with the organ on, every device ends holding exactly what it holds with it off, and agrees; the organ wrote nothing to the log and only ADDED copies', async () => {
  const CONTENT = new Set(['ws+', 'tb+', 'fld+', 'row+', 'cell=', 'file+', 'keep=', 'retract']);
  const content = (sp) => sp.viewAll().filter((e) => CONTENT.has(e.op)).map((e) => `${e.op} ${JSON.stringify(e.body)}`).sort();
  async function scenario(on) {
    const w = await world(['p1.alpha.test', 'p2.alpha.test', 'p3.beta.test']), extra = on ? { redundancy: true } : {};
    const A = await open({ adapters: w.adapters, holdEverything: true, ...extra }); for (const [op, body] of [['ws+', { id: 'w1', name: 'Shared' }], ['tb+', { id: 't1', ws: 'w1', name: 'T' }], ['fld+', { tb: 't1', id: 'f1', n: 'N', t: 'text' }], ['row+', { tb: 't1', id: 'r1', v: { f1: 'start' } }]]) A.append(op, body);
    const link = await A.share({ routes: ['p1.alpha.test', 'p2.alpha.test'].map(w.uri) }); await A.settle();
    const G = await open({ adapters: w.adapters, holdEverything: true, join: link, ...extra });
    const files = [addFile(A, 11, 'a.bin'), addFile(A, 12, 'b.bin')];
    for (let i = 0; i < 4; i++) { A.append('cell=', { tb: 't1', rid: 'r1', fid: 'f1', v: `A${i}` }); G.append('cell=', { tb: 't1', rid: 'r1', fid: 'f1', v: `G${i}` }); await A.syncOnce(); await G.syncOnce(); }
    w.rule.refuseBlobs.set('p3.beta.test', null); await A.addRoute(w.uri('p3.beta.test'));   // a place that takes the log and refuses the bytes: the engine waits, and a gap is left for the organ
    for (let i = 0; i < 3; i++) { await A.syncOnce(); await G.syncOnce(); }
    w.rule.refuseBlobs.clear(); await A.syncOnce();
    if (A.redundancy) { await A.redundancy.settled(); await A.redundancy.check('asked'); }
    if (A.redundancy) await A.redundancy.reclaim({ host: 'p1.alpha.test', reason: 'the machine is wanted back' });   // and the most it does: a host reclaimed
    w.rule.down.add('p1.alpha.test');
    for (let i = 0; i < 3; i++) { await A.syncOnce(); await G.syncOnce(); }
    if (A.redundancy) await A.redundancy.settled();
    return { A, G, files, held: await A.locations() };
  }
  const off = await scenario(false), on = await scenario(true);
  assert.deepEqual(content(on.A), content(off.A)); assert.deepEqual(content(on.G), content(off.G)); assert.deepEqual(content(on.A), content(on.G), 'the two devices agree');
  assert.ok(content(on.A).length >= 8, 'and there was something to agree on'); assert.equal(on.A.viewAll().filter((e) => e.op === 'keep=').length, 0, 'no placement was written'); assert.equal(on.A.viewAll().filter((e) => e.op === 'retract').length, 0, 'and nothing was deleted');
  for (const f of on.files) {
    for (const sp of [on.A, on.G]) assert.deepEqual(await (await sp.openRemoteFile(f.hash)).read(0, f.bytes.length), f.bytes, 'the bytes are intact');
    const was = new Set(Object.values(off.held[f.hash] || []).map(operatorOf)), now = new Set((on.held[f.hash] || []).map(operatorOf));
    assert.ok([...was].every((o) => now.has(o)), 'it only added copies: every operator that held it with the organ off holds it with the organ on');
    assert.ok(now.size >= 2, `both files are on two operators with the organ on: ${[...now]}`);
  }
  const ran = on.A.redundancy.report();
  assert.ok(ran.recent.length >= 3, 'and it did run, by itself, when asked and for the reclaim');
  assert.ok(ran.recent.some((r) => r.moves.done >= 1), 'and it made at least one copy of its own: ' + JSON.stringify(ran.recent.map((r) => r.moves)));
  const before = on.A.viewAll().length; await on.A.redundancy.check('asked'); assert.equal(on.A.viewAll().length, before, 'a check changes nothing the log holds');
});

test('19. the engine, sabotaged: a standing, a keep port and a copy that all throw change nothing the devices end up holding', async () => {
  const boom = () => { throw new Error('the organ is broken'); };
  const w = await world(['p1.alpha.test', 'p3.beta.test']), A = await open({ adapters: w.adapters, redundancy: { standing: boom, keep: { get: boom, put: boom } } });
  await A.share({ routes: ['p1.alpha.test', 'p3.beta.test'].map(w.uri) }); const f = addFile(A, 5, 'x.bin'); A.append('ws+', { id: 'w1', name: 'S' });
  A.copyFileTo = boom;
  for (let i = 0; i < 3; i++) { const r = await A.syncOnce(); assert.ok(!r.error, 'no pass reported an error: ' + r.error); }
  await A.redundancy.settled(); assert.equal((await operatorsHolding(A, f.hash)).size, 2, 'the engine\'s own pass did its work');
  assert.doesNotThrow(() => A.networkSummary()); assert.equal(A.networkSummary().redundancy.on, true);
});

test('20. the engine, a host reclaimed: its sole-held files are copied to another operator first and are readable after it is gone; no file ends on one operator', async () => {
  const w = await world(['p1.alpha.test', 'p2.alpha.test', 'p3.beta.test', 'p4.gamma.test']), A = await open({ adapters: w.adapters, redundancy: true });
  await A.share({ routes: ['p1.alpha.test', 'p2.alpha.test', 'p3.beta.test', 'p4.gamma.test'].map(w.uri) });
  const node = A.nodes().find((n) => n.kind === 'place' && n.uri === w.uri('p1.alpha.test')).id;
  const wide = addFile(A, 31, 'wide.bin'), tied = (() => { const bytes = bytesOf(32), hash = sha(bytes); A.keepAt(hash, [node]); A.blobs.put(hash, bytes, 'application/octet-stream'); A.append('file+', { ws: 'w1', hash, name: 'tied.bin', size: bytes.length, type: 'application/octet-stream' }); return { hash, bytes }; })();
  for (let i = 0; i < 2; i++) await A.syncOnce(); await A.redundancy.settled();
  assert.deepEqual([...await operatorsHolding(A, tied.hash)], ['alpha.test'], 'tied to one place by the person, so only the engine\'s pass put it there: one operator'); assert.equal((await operatorsHolding(A, wide.hash)).size, 3);
  assert.deepEqual(A.networkSummary().redundancy.why.map((x) => x.cause), ['pinned'], 'and the summary says that is the person\'s choice');
  const rep = await A.redundancy.reclaim({ host: 'p1.alpha.test', reason: 'the machine is wanted back' });
  assert.equal(rep.found, true); assert.deepEqual(rep.escape.moved.map((m) => [m.hash, m.overrodePin]), [[tied.hash, true]], 'the one file only the leaving host held was copied first, past its pin, and it says so');
  w.rule.down.add('p1.alpha.test');   // gone
  A.evictLocal(tied.hash); A.evictLocal(wide.hash);
  for (const f of [tied, wide]) { assert.deepEqual(await (await A.openRemoteFile(f.hash)).read(0, f.bytes.length), f.bytes, 'nothing is lost: it opens from the places that are left'); }
  const left = ['p2.alpha.test', 'p3.beta.test', 'p4.gamma.test'].map(w.uri), loc = await A.locations();
  for (const f of [tied, wide]) assert.ok(new Set((loc[f.hash] || []).filter((u) => left.includes(u)).map(operatorOf)).size >= 2, `${f.hash.slice(0, 6)} is held by ${(loc[f.hash] || []).map(operatorOf)}`);
  assert.equal(A.networkSummary().redundancy.atRisk, 0); assert.deepEqual(A.networkSummary().redundancy.leaving, [w.uri('p1.alpha.test')]);
  assert.equal(A.viewAll().filter((e) => e.op === 'retract').length, 0, 'and nothing was deleted anywhere');
});
