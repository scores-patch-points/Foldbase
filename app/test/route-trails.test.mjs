// Trails on routes (route-trails.mjs), over simulated relays with a fixed seed: full, slow, dead, one that recovers, and two good ones.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { routeTrails, NO_LONGEST_MS } from '../route-trails.mjs';

const seeded = (s) => () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

test('a full relay is left alone and found again, good ones are all kept, the faster one is asked first', () => {
  let now = 0; const random = seeded(20261227), trails = routeTrails({ now: () => now }), names = ['full', 'slow', 'dead', 'recovers', 'good', 'other'], tries = {}, took = {};
  const MINUTE = 60_000, END = 120 * MINUTE, BACK = 60 * MINUTE;
  const answer = (r) => (r === 'full' || (r === 'recovers' && now < BACK) ? 'full' : r === 'dead' ? 'silent' : 'ok');
  for (now = 1; now < END; now += 5000) {
    const size = 900_000 + Math.floor(random() * 100_000);
    for (const { uri } of trails.order(names.map((uri) => ({ uri })))) {
      if (!trails.allow(uri, 'file', size)) continue;
      tries[uri] = (tries[uri] || 0) + 1;
      const said = answer(uri);
      if (said === 'full') trails.refused(uri, 'file', size); else if (said === 'silent') trails.missed(uri);
      else { trails.delivered(uri, 'file', size, uri === 'slow' ? 4000 : 100 + random() * 100); (took[uri] ||= []).push(now); }
    }
  }
  const sends = Math.ceil(END / 5000);
  assert.ok(tries.full < sends / 20, `the full relay was tried ${tries.full} times in ${sends} sends`);
  assert.ok(tries.full >= END / NO_LONGEST_MS / 2, 'it is still looked at now and then');
  assert.equal(tries.good, sends); assert.equal(tries.other, sends); assert.equal(tries.slow, sends);
  assert.ok(took.recovers?.length && took.recovers[0] - BACK <= NO_LONGEST_MS * 1.1, 'found again after it recovered');
  const order = trails.order(names.map((uri) => ({ uri }))).map((r) => r.uri);
  assert.ok(order.indexOf('good') < order.indexOf('slow'), 'the faster trail is stronger');
  assert.equal(order.at(-1), 'full', 'the refusing one is asked last');
});

test('a note still goes where a large file was refused, and a delivery ends the mark', () => {
  let now = 1; const t = routeTrails({ now: () => now });
  t.refused('r', 'file', 900_000);
  assert.equal(t.allow('r', 'file', 1000), true); assert.equal(t.allow('r', 'file', 900_000), false); assert.equal(t.allow('r', 'log', 900_000), true);
  now += 61_000; assert.equal(t.allow('r', 'file', 900_000), true, 'the scout goes'); assert.equal(t.allow('r', 'file', 900_000), false, 'only one');
  t.delivered('r', 'file', 900_000); assert.equal(t.allow('r', 'file', 2_000_000), true);
});

test('what was found draws the next search there, fades, and does not say there is room', () => {
  let now = 1; const t = routeTrails({ now: () => now }), ask = () => t.order([{ uri: 'a' }, { uri: 'b' }]).map((r) => r.uri).join();
  t.found('b', 500_000, 100); assert.equal(ask(), 'b,a');
  t.found('a', 500_000, 100); t.found('a', 500_000, 100); assert.equal(ask(), 'a,b', 'the trail walked more is the stronger');
  const was = t.trail('a'); now += 30 * 60_000; assert.ok(t.trail('a') < was / 10, 'it fades');
  t.refused('r', 'file', 900_000); t.found('r', 900_000); assert.equal(t.allow('r', 'file', 900_000), false);
});
