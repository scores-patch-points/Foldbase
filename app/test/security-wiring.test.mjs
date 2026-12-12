// The suite is ON every instance, in the real engine, and it is inert: same log, same folds, same answers. This is the
// house gate for adaptive code, applied to the security console rather than to the commons trace.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as I from '../vendor/pharos/identity-pure.mjs';
import * as V from '../commons-vaccine.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const mk = () => ({ backend: B.memoryBackend(), blobBackend: B.memoryBackend() });
I.usePure();
const maker = I.generateKey();
const opened = [];
const open = async () => {
  const sp = await openSpace({ holdEverything: true, name: 'eodb', ...mk(), cells, autosync: false, vaccineMakers: [maker.pub] });
  opened.push(sp);
  return sp;
};
test.after(() => { for (const sp of opened) sp.close(); });

test('every instance carries the suite, and can say what it carries', async () => {
  const sp = await open();
  const names = sp.securityTools().map((t) => t.name);
  for (const n of ['oversight', 'rekey', 'revoke', 'vaccinate', 'audit', 'quarantine', 'release']) assert.ok(names.includes(n), n);
  assert.ok(sp.securityTools().some((t) => t.layer === 'engine' && t.name === 'rekey'));
});

test('oversight is a real diagnostic over the real log, and it is silent on a healthy instance', async () => {
  const sp = await open();
  const o = sp.oversight();
  assert.equal(o.silent, true, JSON.stringify(o.recommendations));
  assert.ok(o.posture.entries > 0, 'it reads the engine posture, not a stub');
  assert.equal(o.posture.unsigned, 0);
  assert.equal(o.selfTest.ok, true);
  assert.deepEqual(o.recommendations, []);
  assert.equal(o.instance, 'eodb');
  assert.ok(o.tools.includes('oversight'));
});

test('THE GATE: a full security pass changes nothing the engine holds', async () => {
  const sp = await open();
  const before = JSON.stringify(sp.view());
  const n = sp.report().entries;
  sp.oversight();
  await sp.vaccinate(V.makeVaccine({ maker, batch: 'wiring-1', issued: '2026-12-11', receptors: [{ id: 'vaccinated', kind: 'entry', all: [{ fact: 'authorized', eq: false }] }], note: 'wiring' }));
  await sp.quarantineObject('some-object', 'held for a look');
  sp.oversight();
  await sp.releaseObject('some-object');
  assert.equal(JSON.stringify(sp.view()), before, 'the log is byte-identical');
  assert.equal(sp.report().entries, n);
});

test('an instance can be vaccinated and can show where the vaccine came from', async () => {
  const sp = await open();
  const v = V.makeVaccine({ maker, batch: 'wiring-2', issued: '2026-12-11', receptors: [{ id: 'from-a-maker', kind: 'entry', all: [{ fact: 'authorized', eq: false }] }], note: 'wiring' });
  const a = await sp.vaccinate(v);
  assert.equal(a.ok, true, a.why && a.why.join('; '));
  assert.ok(sp.oversight().repertoire.includes('from-a-maker'));
  const got = sp.vaccines();
  assert.equal(got.length, 1);
  assert.equal(got[0].batch, 'wiring-2');
  assert.equal(got[0].maker, maker.pub);
});

test('a contaminated vaccine is refused by the real engine too, and changes nothing', async () => {
  const sp = await open();
  const before = sp.oversight().repertoire.slice();
  const bad = V.makeVaccine({ maker, batch: 'wiring-3', issued: '2026-12-11', receptors: [{ id: 'blanket', all: [{ fact: 'present', eq: true }] }], note: 'bad' });
  const a = await sp.vaccinate(bad);
  assert.equal(a.ok, false);
  assert.equal(a.stage, 'purity');
  assert.deepEqual(sp.oversight().repertoire, before);
});

test('a vaccine from a maker this instance does not trust is refused', async () => {
  const sp = await open();
  const stranger = I.generateKey();
  const v = V.makeVaccine({ maker: stranger, batch: 'wiring-4', issued: '2026-12-11', receptors: [{ id: 'stranger', kind: 'entry', all: [{ fact: 'authorized', eq: false }] }], note: 'x' });
  const a = await sp.vaccinate(v);
  assert.equal(a.ok, false);
  assert.equal(a.stage, 'custody');
});

test('the instance names its makers: the space root, then every pinned maker', async () => {
  const sp = await open();
  const makers = sp.security.makers();
  assert.equal(makers.length, 2);
  assert.equal(makers[0].via, 'space-root');
  assert.deepEqual(makers[1], { pub: maker.pub, via: 'pinned' });
  assert.ok(sp.oversight().makers.length >= 2, 'the diagnostic carries the makers');
});

test('verify, witness and repair answer through the suite on a real instance', async () => {
  const sp = await open();
  const v = sp.security.verify();
  assert.ok(v.counted > 0, 'entries count');
  assert.deepEqual(v.uncounted, []);
  assert.ok(sp.security.witness(), 'witness state answers');
  assert.equal(sp.security.repair(), null, 'no ladder, no repair: null, not a failure');
});

test('rekey on a solo instance is refused by the engine, through the suite, without side effects', async () => {
  const sp = await open();
  const before = JSON.stringify(sp.view());
  await assert.rejects(() => sp.security.rekey(['nobody']), /NOT_FOUNDER|only the device that made/);
  assert.equal(JSON.stringify(sp.view()), before, 'a refused rekey writes nothing');
});

test('the root vouches the starter: a fixed public payload, signed by the space root', async () => {
  const sp = await open();
  const b = sp.starterVaccine();
  assert.equal(b.batch, 'innate-1');
  assert.equal(b.receptors.length, 4);
  const a = await sp.vaccinate(b);
  assert.equal(a.ok, true, a.why && a.why.join('; '));
  assert.equal(a.installed, 0, 'the starter IS the innate set: nothing new, and that is the point');
  assert.ok(sp.oversight().repertoire.includes('unauthorized'));
  assert.equal(sp.vaccines()[0].maker, sp.security.makers()[0].pub, 'the giver is the space root');
});

test('dep observations ride the same seat and stay silent on a healthy instance', async () => {
  const sp = await open();
  const o = sp.oversight();
  assert.equal(o.silent, true, JSON.stringify(o.recommendations));
  assert.ok(o.posture.entries > 0);
});


test('a KEV-listed product in the declared fleet draws one startle, about the software', async () => {
  const K = await import('../vaccine-makers.mjs');
  const sp = await openSpace({ holdEverything: true, name: 'eodb', ...mk(), cells, autosync: false, vaccineMakers: [maker.pub], software: [{ name: 'vite', version: '6.0.0' }] });
  opened.push(sp);
  const records = [{ cve: 'CVE-2026-140097', vendor: 'Vite', product: 'Vite', name: 'Improper Encoding', added: '2026-12-11', action: 'Apply mitigations', due: '2027-01-01', ransomware: false, tokens: ['vite'] }];
  const a = await sp.vaccinate(K.kevBundle({ maker, issued: '2026-12-11', tokens: ['vite'], records }));
  assert.equal(a.ok, true, a.why && a.why.join('; '));
  const o = sp.oversight();
  assert.equal(o.silent, false);
  assert.equal(o.recommendations.length, 1);
  assert.equal(o.recommendations[0].kind, 'sw');
  assert.equal(o.recommendations[0].receptor, 'kev-vite');
  assert.ok(!('writer' in o.recommendations[0]) && !('device' in o.recommendations[0]));
});

test('the booster clock is wired: check, auto-run, and stop, through the space', async () => {
  const V = await import('../commons-vaccine.mjs');
  const sp = await open();
  assert.equal(typeof sp.checkBoosters, 'function');
  assert.equal(typeof sp.startAutoBoost, 'function');
  assert.equal(sp.boosters().running, false);
  const first = V.makeVaccine({ maker, batch: 'wire-1', issued: '2026-12-11', receptors: [{ id: 'wire-r1', kind: 'entry', all: [{ fact: 'authorized', eq: false }] }], note: 'wiring' });
  assert.equal((await sp.vaccinate(first)).ok, true);
  const d1 = V.digestOf(first);
  const next = V.makeVaccine({ maker, batch: 'wire-2', issued: '2026-12-12', receptors: [{ id: 'wire-r2', kind: 'entry', all: [{ fact: 'authorized', eq: false }] }], note: 'wiring', supersedes: d1 });
  const held = await sp.checkBoosters([next]);
  assert.equal(held.installed.length, 0, 'held for review by default');
  assert.equal(held.held[0].stage, 'review');
  const auto = await sp.checkBoosters([next], { autoInstall: true });
  assert.equal(auto.installed.length, 1);
  assert.ok(sp.oversight().repertoire.includes('wire-r2'));
  const h = sp.startAutoBoost({ fetch: async () => [], intervalMs: 30 });
  assert.equal(h.running, true);
  assert.equal(sp.boosters().running, true);
  assert.equal(sp.stopAutoBoost().running, false);
});
