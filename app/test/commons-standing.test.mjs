// What the trace says of a device's own routes, on the cases that matter. Exploratory: invented but faithful event streams, no real traffic.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeTrace, noAnswer, labelOf, CAPS } from '../commons-trace.mjs';
import { unreachable } from '../route-memory.mjs';
import { standingOf, standingsOf } from '../commons-standing.mjs';

const miss = () => Object.assign(new TypeError('fetch failed'), {});
const refuse = (status) => Object.assign(new Error(`relay put failed: ${status}`), { status });

// one engine pass against several routes: put the new name on each, then list each. `shows(route, passIndex, name)` says whether the route lists a name yet.
function passes(trace, routes, n, { shows, newPerPass = 1, first = 0 }) {
  const held = new Map(routes.map((r) => [r, []]));   // names this device pushed, per route
  for (let i = first; i < first + n; i++) {
    for (const r of routes) for (let k = 0; k < newPerPass; k++) { const name = `s${i}.${k}`; trace.pushed(r, name); held.get(r).push({ name, pass: i }); }
    for (const r of routes) trace.listed(r, held.get(r).filter((x) => shows(r, i, x)).map((x) => x.name), 3);
  }
}

test('1. a shelf that accepts writes and never lists them REFUSES; an honest sibling STICKS', () => {
  const t = makeTrace();
  passes(t, ['relay:https://honest', 'relay:https://hole'], 40, { shows: (r) => r.includes('honest') });
  const hole = standingOf(t, 'relay:https://hole'), ok = standingOf(t, 'relay:https://honest');
  assert.equal(hole.sticks.verdict, 'refuses'); assert.equal(ok.sticks.verdict, 'sticks');
  assert.ok(hole.differs.some((d) => /do not stay repaired/.test(d)));
  assert.equal(ok.differs.length, 0);
});

test('2. an honest but SLOW shelf is not called a refuser: it shows each name five listings late', () => {
  const t = makeTrace();
  passes(t, ['relay:https://fast', 'relay:https://slow'], 60, { shows: (r, i, x) => r.includes('fast') || i - x.pass >= 5 });
  assert.equal(standingOf(t, 'relay:https://slow').sticks.verdict, 'sticks');
});

test('2b. a VERY slow honest shelf (twenty listings late) is not a refuser even when most of its recent batches are still in flight', () => {
  // 36 batches; only the 16 older than twenty listings have shown. Counting the 20 in flight as refusals would make 20 of 36 zeros and condemn it. Lag-normalised, they are not observations yet.
  const t = makeTrace();
  passes(t, ['relay:https://fast', 'relay:https://slow'], 36, { shows: (r, i, x) => r.includes('fast') || i - x.pass >= 20 });
  assert.equal(t.lagBound(), 21); assert.equal(standingOf(t, 'relay:https://slow').sticks.verdict, 'sticks');   // 21: the listing at which a batch first shows counts
});

test('3. a big first sync is ONE batch: it cannot condemn a slow shelf on its first day', () => {
  const t = makeTrace();
  passes(t, ['relay:https://fast', 'relay:https://slow'], 4, { newPerPass: 20, shows: (r, i, x) => r.includes('fast') || i - x.pass >= 5 });
  const s = standingOf(t, 'relay:https://slow').sticks;
  assert.notEqual(s.verdict, 'refuses'); assert.equal(s.gap, 'insufficient_history');
});

test('4. with no lag evidence anywhere there is no verdict, not a default', () => {
  const t = makeTrace(); passes(t, ['relay:https://hole'], 30, { shows: () => false });
  assert.equal(standingOf(t, 'relay:https://hole').sticks.gap, 'no_lag_evidence');
});

test('5. a route that changes its mind more than chance is flapping; a route down for one long stretch is not', () => {
  const flap = makeTrace(), down = makeTrace();
  for (let i = 0; i < 40; i++) { if (i % 2) flap.failed('r', miss()); else flap.answered('r', 5); }
  for (let i = 0; i < 40; i++) { if (i >= 14 && i < 30) down.failed('r', miss()); else down.answered('r', 5); }
  assert.equal(standingOf(flap, 'r').flapping.flapping, true); assert.equal(standingOf(down, 'r').flapping.flapping, false);
});

test('6. a route that was good for a long time and has just gone dark is "changed", and says what it is lately', () => {
  const t = makeTrace(); for (let i = 0; i < 64; i++) t.answered('r', 5); for (let i = 0; i < 32; i++) t.failed('r', miss());
  const s = standingOf(t, 'r');
  assert.equal(s.answers.verdict, 'changed'); assert.equal(s.answers.now, 'silent'); assert.equal(s.typed.backsOff, true);
});

test('7. one noisy miss on a good route: the typed rule would not back off, and the material agrees', () => {
  const t = makeTrace(); for (let i = 0; i < 40; i++) { if (i === 17) t.failed('r', miss()); else t.answered('r', 5); }
  const s = standingOf(t, 'r'); assert.equal(s.answers.verdict, 'answers'); assert.equal(s.typed.backsOff, false); assert.equal(s.differs.length, 0);
});

test('8. an OUTAGE does not erase the history: ten thousand failed calls leave the older evidence in place, and make almost no ticks', () => {
  const t = makeTrace(); for (let i = 0; i < 40; i++) t.answered('r', 5);
  const before = t.ticks; for (let i = 0; i < 10_000; i++) t.failed('r', miss());
  const a = t.answersOf('r');
  assert.ok(a.length <= CAPS.answers); assert.ok(a.filter((x) => x === 1).length >= 40, 'the good history is still there');
  assert.ok(t.ticks - before <= 1, `time passed ${t.ticks - before} ticks while nothing made a difference`);
});

test('9. "answered no" is up, "no answer" is a miss', () => {
  assert.equal(noAnswer(miss()), true); assert.equal(noAnswer(refuse(503)), true); assert.equal(noAnswer(Object.assign(new Error('x'), { code: 'ECONNREFUSED' })), true);
  assert.equal(noAnswer(refuse(409)), false); assert.equal(noAnswer(refuse(507)), false); assert.equal(noAnswer(refuse(403)), false);
  const t = makeTrace(); assert.equal(t.failed('r', refuse(507)), 'answered-no'); assert.equal(t.answersOf('r')[0], 1); assert.equal(t.refusalsOf('r'), 1);
});

test('10. memory is bounded however long it runs, over many routes', () => {
  const t = makeTrace(), routes = Array.from({ length: 50 }, (_, i) => `relay:https://r${i}`);
  passes(t, routes.slice(0, 3), 3000, { shows: () => true });
  for (let i = 0; i < 20_000; i++) { const r = routes[i % 50]; if (i % 7) t.answered(r, i % 13); else t.failed(r, miss()); t.pushed(r, `n${i}`); }
  const bound = CAPS.routes * (CAPS.answers + CAPS.ms + CAPS.lags + CAPS.batches + CAPS.batches * CAPS.namesPerBatch);
  assert.ok(t.size() <= bound, `${t.size()} held, bound ${bound}`); assert.ok(t.routes().length <= CAPS.routes);
});

test('11. nothing that identifies a route beyond its host leaves the report: no path, no fragment, no credential', () => {
  const t = makeTrace(), u = 'relay:https://user:pw@host.example:8443/some/path?token=Q#SECRETKEY';
  for (let i = 0; i < 20; i++) t.answered(u, 4);
  const json = JSON.stringify(standingsOf(t));
  for (const bad of ['SECRETKEY', 'token', 'user', 'pw@', '/some/path']) assert.ok(!json.includes(bad), `report leaked ${bad}`);
  assert.equal(labelOf(u), 'relay:host.example:8443'); assert.equal(labelOf('gdrive:123-abc.apps.googleusercontent.com'), 'gdrive');
});

test('12. the report holds nothing about any other device: every row is one of this device\'s own routes', () => {
  const t = makeTrace(); passes(t, ['relay:https://a', 'relay:https://b'], 20, { shows: () => true });
  const rows = standingsOf(t); assert.equal(rows.length, 2);
  for (const r of rows) assert.deepEqual(Object.keys(r).sort(), ['answers', 'differs', 'flapping', 'refusals', 'route', 'sticks', 'timeout', 'typed']);
});

test('13. a route that route-memory is HOLDING (it failed at once with `backoff`) was not called: it is not recorded, and so cannot make a dead route look alive', () => {
  const t = makeTrace(); for (let i = 0; i < 20; i++) t.failed('r', miss());   // really dead
  const before = t.answersOf('r').slice();
  for (let i = 0; i < 500; i++) assert.equal(t.failed('r', Object.assign(new Error('not tried for now: no answer 2 times in a row'), { backoff: true })), 'held');
  assert.deepEqual(t.answersOf('r'), before, 'nothing was added: a held route says nothing about the route');
  assert.equal(standingOf(t, 'r').typed.backsOff, true);
});

test('14. "no answer" is route-memory.mjs\'s own rule, imported and not copied', () => {
  assert.equal(noAnswer, unreachable);
});
