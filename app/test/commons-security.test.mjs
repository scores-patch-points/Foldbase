// The security suite every instance carries. What is attacked: that it changes anything, that it reports a person, that
// it installs a vaccine that attacks the patient, and that a diagnostic changes the answer it just gave.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as I from '../vendor/pharos/identity-pure.mjs';
import * as V from '../commons-vaccine.mjs';
import { makeSecurity, observationsOf, tools, INNATE } from '../commons-security.mjs';

I.usePure();

const maker = I.generateKey(), courier = I.generateKey(), me = I.generateKey();
const receptor = (id) => ({ id, kind: 'entry', all: [{ fact: 'authorized', eq: false }] });
const blanket = { id: 'blanket', all: [{ fact: 'present', eq: true }] };
const SELF = [{ kind: 'entry', subject: 'own-1', address: 'self', facts: { authorized: true, present: true } }];
const vaccine = (receptors = [receptor('vaccinated')], extra = {}) => V.makeVaccine({ maker, batch: 'batch-1', issued: '2026-12-11', receptors, note: 'measured', ...extra });

function env({ objects = [], self = SELF, trustedMakers = new Set([maker.pub]), device = me, store = null } = {}) {
  const saved = { security: store };
  return {
    name: 'test',
    observe: () => ({ objects, self, posture: { entries: 3, unsigned: 0 } }),
    trusted: () => trustedMakers,
    device: () => device,
    save: async (k, v) => { saved[k] = JSON.parse(JSON.stringify(v)); },
    load: async (k) => saved[k] || null,
    saved: () => saved,
  };
}

test('the suite names both layers, and the engine ops it does not reimplement', () => {
  const names = tools().map((t) => t.name);
  for (const n of ['oversight', 'rekey', 'revoke', 'vaccinate', 'audit', 'quarantine']) assert.ok(names.includes(n), n);
  assert.equal(tools().filter((t) => t.layer === 'engine').length, 6);
  assert.equal(tools().filter((t) => t.layer === 'organ').length, 12);
});

test('an instance is born with an innate repertoire, so it does not have to be attacked first', () => {
  const s = makeSecurity(env());
  assert.deepEqual(s.oversight().repertoire, INNATE.map((r) => r.id));
});

test('a clean instance is silent, and says so rather than saying nothing', () => {
  const o = makeSecurity(env()).oversight();
  assert.equal(o.silent, true);
  assert.deepEqual(o.recommendations, []);
  assert.equal(o.instance, 'test');
  assert.equal(o.selfTest.ok, true);
});

test('an unauthorized entry is named as an object, with the reason, and never as a writer', () => {
  const objects = observationsOf({ entries: [{ id: 'e1', kind: 'note' }], uncounted: [{ id: 'e1', why: 'unsigned' }] });
  const o = makeSecurity(env({ objects })).oversight();
  assert.equal(o.silent, false);
  assert.equal(o.recommendations.length, 1);
  assert.equal(o.recommendations[0].subject, 'e1');
  assert.equal(o.recommendations[0].kind, 'entry');
  assert.equal(o.recommendations[0].action, 'suspect');
  for (const r of o.recommendations) {
    assert.ok(!('writer' in r) && !('device' in r) && !('person' in r));
    assert.ok(['entry', 'addr', 'shelf', 'file', 'segment'].includes(r.kind));
  }
});

test('the genesis is not flagged: frame and kind entries are woven, not unsigned claims', () => {
  const objects = observationsOf({ entries: [{ id: 'f', kind: 'frame' }, { id: 'k', kind: 'kind' }], uncounted: [{ id: 'f', why: 'unsigned' }, { id: 'k', why: 'unsigned' }] });
  assert.deepEqual(objects, []);
});

test('a diagnostic does not change the answer it just gave: oversight is idempotent', () => {
  const objects = observationsOf({ entries: [{ id: 'e1', kind: 'note' }], uncounted: [{ id: 'e1', why: 'unsigned' }] });
  const s = makeSecurity(env({ objects }));
  for (let i = 0; i < 5; i++) {
    const o = s.oversight();
    assert.equal(o.recommendations.length, 1, 'habituation must not eat the fifth look');
    assert.equal(o.recommendations[0].action, 'suspect');
  }
});

test('vaccinate installs only after custody and purity, and re-installing is harmless', async () => {
  const s = makeSecurity(env());
  const v = vaccine();
  const a = await s.vaccinate(v);
  assert.equal(a.ok, true, a.why && a.why.join('; '));
  assert.equal(a.installed, 1);
  assert.ok(s.oversight().repertoire.includes('vaccinated'));
  const b = await s.vaccinate(v);
  assert.equal(b.ok, true);
  assert.equal(b.installed, 0, 'a duplicate id is ignored');
  assert.equal(s.vaccines().length, 1);
  assert.equal(s.vaccines()[0].batch, 'batch-1');
});

test('a contaminated vaccine is refused and NOT installed', async () => {
  const s = makeSecurity(env());
  const a = await s.vaccinate(vaccine([blanket]));
  assert.equal(a.ok, false);
  assert.equal(a.stage, 'purity');
  assert.match(a.why.join(' '), /attacks the patient/);
  assert.ok(!s.oversight().repertoire.includes('blanket'));
});

test('a vaccine from an untrusted maker is refused before its effects are even considered', async () => {
  const a = await makeSecurity(env({ trustedMakers: new Set() })).vaccinate(vaccine([blanket], { batch: 'b2' }));
  assert.equal(a.ok, false);
  assert.equal(a.stage, 'custody', 'provenance is judged before harm');
  assert.match(a.why.join(' '), /not trusted/);
});

test('a withdrawn batch is refused, and withdrawing uninstalls it', async () => {
  const s = makeSecurity(env({ device: maker }));
  const v = vaccine([receptor('taken')]);
  assert.equal((await s.vaccinate(v)).ok, true);
  assert.ok(s.oversight().repertoire.includes('taken'));
  const w = await s.withdrawBatch(v, 'lot recalled');
  assert.equal(w.ok, true);
  assert.equal(w.uninstalled, 1);
  assert.equal((await makeSecurity(env()).vaccinate(v, null)).ok, true, 'a fresh instance has not seen the withdrawal');
  const again = await s.vaccinate(v);
  assert.equal(again.ok, false);
  assert.equal(again.stage, 'withdrawn');
});

test('only the maker can withdraw, and a stranger is told so', async () => {
  const s = makeSecurity(env({ device: courier }));
  const v = vaccine();
  const w = await s.withdrawBatch(v, 'x');
  assert.equal(w.ok, false);
  assert.match(w.why, /only the maker/);
});

test('a vaccine can be handed down the chain, and only the holder can pass it', () => {
  const s = makeSecurity(env({ device: maker }));
  const v = vaccine();
  const toCourier = s.handoff(v, courier.pub);
  assert.equal(V.holderOf(toCourier), courier.pub);
  assert.equal(V.verifyCustody(toCourier, { trusted: new Set([maker.pub]) }).ok, true);
  const notHolder = makeSecurity(env({ device: courier }));
  assert.throws(() => notHolder.handoff(v, me.pub), /only the current holder/);
});

test('quarantine and release are local, object-scoped and reversible', async () => {
  const s = makeSecurity(env());
  assert.equal((await s.quarantine('e1', 'served invalid')).ok, true);
  assert.equal(s.oversight().quarantine.length, 1);
  assert.equal(s.oversight().quarantine[0].subject, 'e1');
  assert.equal((await s.release('e1')).released, true);
  assert.equal(s.oversight().quarantine.length, 0);
});

test('THE GATE: a full pass leaves everything the engine holds byte-identical', async () => {
  const entries = [{ id: 'e1', kind: 'note', body: { n: 1 } }];
  const before = JSON.stringify(entries);
  const objects = observationsOf({ entries, uncounted: [{ id: 'e1', why: 'unsigned' }] });
  const s = makeSecurity(env({ objects }));
  s.oversight();
  await s.vaccinate(vaccine());
  await s.quarantine('e1', 'held');
  s.audit(vaccine());
  await s.release('e1');
  s.oversight();
  assert.equal(JSON.stringify(entries), before, 'nothing the organ does may reach the log');
});

test('local state survives a restart, and forget drops it', async () => {
  const e = env();
  const a = makeSecurity(e);
  await a.vaccinate(vaccine());
  await a.quarantine('e1', 'held');
  const b = makeSecurity(e);
  await b.hydrate();
  assert.equal(b.vaccines().length, 1);
  assert.equal(b.oversight().quarantine.length, 1);
  await b.forget();
  assert.equal(b.vaccines().length, 0);
  assert.equal(b.oversight().quarantine.length, 0);
});

test('the engine tools answer through the suite when the instance provides them', async () => {
  const e = env();
  e.verify = () => ({ counted: 3, uncounted: [] });
  e.witness = () => ({ state: 'w' });
  e.repair = () => [{ route: 'r', waiting: 0, worst: 0, suspect: false }];
  e.makers = () => [{ pub: maker.pub, via: 'pinned' }];
  e.rekey = async (pubs) => ({ ok: true, removed: pubs.length, kept: 1 });
  e.revoke = async (entryId) => ({ ok: true, entry: entryId });
  const s = makeSecurity(e);
  assert.equal(s.verify().counted, 3);
  assert.deepEqual(s.witness(), { state: 'w' });
  assert.equal(s.repair().length, 1);
  assert.deepEqual(s.makers(), [{ pub: maker.pub, via: 'pinned' }]);
  assert.equal((await s.rekey(['a'])).removed, 1);
  assert.equal((await s.revoke('e1', 'x')).ok, true);
  assert.ok(s.oversight().makers.length >= 1, 'the diagnostic names the makers');
});

test('without an engine behind it, the suite says what it cannot do instead of failing', async () => {
  const s = makeSecurity(env());
  assert.deepEqual(s.makers(), []);
  assert.equal(s.witness(), null);
  assert.equal(s.repair(), null);
  assert.equal((await s.rekey(['a'])).ok, false);
  assert.equal((await s.revoke('e1', 'x')).ok, false);
});

test('hosts are extracted for reputation, ports and users stripped, garbage failing closed', async () => {
  const m = await import('../commons-security.mjs');
    assert.equal(m.hostOf('relay:https://Example.COM:8080/x'), 'example.com');
    assert.equal(m.hostOf('relay:https://1.2.3.4/y'), '1.2.3.4');
    assert.equal(m.hostOf('user@h.com/p'), 'h.com');
    assert.equal(m.hostOf('[::1]:8080'), '::1');
    assert.equal(m.hostOf('hand:paper'), 'paper');
  });


test('software and routes ride the same seat: a listed C2 route fires, a clean one does not', async () => {
  const m = await import('../commons-security.mjs');
  const objects = m.observationsOf({ entries: [], uncounted: [], conflicts: [], routes: ['relay:https://1.2.3.4/x', 'relay:https://example.com/y'], sw: [{ name: 'chromium', version: '120.0' }] });
  assert.equal(objects.filter((o) => o.kind === 'route').length, 2);
  assert.equal(objects.filter((o) => o.kind === 'sw').length, 1);
  const s = makeSecurity(env({ objects }));
  assert.equal(s.oversight().singleWell, null, 'two hosts is not one well');
  const one = makeSecurity(env({ objects: m.observationsOf({ routes: ['relay:https://a.com/1', 'relay:https://a.com/2'] }) }));
  assert.equal(one.oversight().singleWell, 'a.com');
  const none = makeSecurity(env({ objects: [] }));
  assert.equal(none.oversight().singleWell, null);
});

test('confirm teaches: three reviewed-benign releases silence the receptor, one harm sensitizes it', async () => {
  const V = await import('../commons-vaccine.mjs');
  const objects = observationsOf({ entries: [{ id: 'e1', kind: 'note' }], uncounted: [{ id: 'e1', why: 'unsigned' }] });
  const s = makeSecurity(env({ objects }));
  for (let i = 0; i < 3; i++) { await s.quarantine('e1', 'look'); await s.release('e1'); }
  assert.equal(s.oversight().fires.length, 0, 'three benign reviews habituate');
  const t = makeSecurity(env({ objects }));
  const c = t.confirm('e1', true);
  assert.equal(c.ok, true);
  assert.deepEqual(c.taught, ['unauthorized']);
  assert.equal(t.oversight().fires[0].reason, 'sensitized', 'one confirmed harm primes the class');
});

test('release of nothing held teaches nothing', async () => {
  const objects = observationsOf({ entries: [{ id: 'e1', kind: 'note' }], uncounted: [{ id: 'e1', why: 'unsigned' }] });
  const s = makeSecurity(env({ objects }));
  assert.equal((await s.release('e1')).released, false);
  assert.equal(s.oversight().fires.length, 1, 'no habituation without a hold');
});

test('vaccines carry their age, and old ones ask for a booster', async () => {
  const s = makeSecurity(env());
  const old = vaccine(undefined, { issued: '2020-01-01', batch: 'old-1' });
  const a = await s.vaccinate(old);
  assert.equal(a.ok, true);
  const v = s.oversight().vaccines[0];
  assert.ok(v.ageDays > 365, 'age in days, got ' + v.ageDays);
  assert.equal(v.boosterDue, true);
});

test('withdrawing a batch takes its receptors out, but keeps what others still need', async () => {
  const s = makeSecurity(env());
  const shared = receptor('shared');
  await s.vaccinate(vaccine([shared, receptor('solo')]));
  await s.vaccinate(vaccine([shared, receptor('other')], { batch: 'batch-2' }));
  assert.ok(s.oversight().repertoire.includes('solo'));
  const v = s.vaccines().find((x) => x.batch === 'batch-1');
  const w = await makeSecurity(env({ device: null })).withdrawBatch(v, 'x');
  assert.equal(w.ok, false, 'withdrawing needs the maker key, tested elsewhere');
  const m = makeSecurity(env({ device: maker }));
  await m.vaccinate(vaccine([shared, receptor('solo')]));
  await m.vaccinate(vaccine([shared, receptor('other')], { batch: 'batch-2' }));
  const r = await m.withdrawBatch(vaccine(), 'lot recalled');
  assert.equal(r.ok, true);
  assert.deepEqual(r.retired.sort(), ['solo'], 'shared stays (batch-2 needs it), innate stays, solo leaves');
  assert.ok(!m.oversight().repertoire.includes('solo'));
  assert.ok(m.oversight().repertoire.includes('shared'));
  assert.ok(m.oversight().repertoire.includes('unauthorized'), 'the innate set is never retired');
});

test('a superseding batch replaces the record and retires what it drops', async () => {
  const s = makeSecurity(env());
  const first = vaccine([receptor('old-one')]);
  assert.equal((await s.vaccinate(first)).ok, true);
  const d1 = (await import('../commons-vaccine.mjs')).digestOf(first);
  const second = vaccine([receptor('new-one')], { batch: 'batch-2', supersedes: d1 });
  const a = await s.vaccinate(second);
  assert.equal(a.ok, true, a.why && a.why.join('; '));
  assert.ok(!s.oversight().repertoire.includes('old-one'), 'dropped by the supersede');
  assert.ok(s.oversight().repertoire.includes('new-one'));
  assert.equal(s.vaccines().length, 1, 'one record: the line moved on');
  assert.equal(s.vaccines()[0].batch, 'batch-2');
});

test('checkBoosters: held by default, installed on policy, lineage enforced', async () => {
  const V = await import('../commons-vaccine.mjs');
  const s = makeSecurity(env());
  const first = vaccine([receptor('r1')]);
  assert.equal((await s.vaccinate(first)).ok, true);
  const d1 = V.digestOf(first);
  const next = vaccine([receptor('r2')], { batch: 'batch-2', supersedes: d1 });
  const fresh = vaccine([receptor('r3')], { batch: 'batch-9' });
  const held = await s.checkBoosters([next, fresh]);
  assert.equal(held.installed.length, 0, 'default policy installs nothing by itself');
  assert.equal(held.held.length, 2);
  assert.ok(held.held.some((h) => h.stage === 'review'), 'a continuing line is held for review, with its gates passed');
  assert.ok(held.held.some((h) => h.stage === 'lineage'), 'a new line needs a human first install');
  const auto = await s.checkBoosters([next, fresh], { autoInstall: true });
  assert.equal(auto.installed.length, 1);
  assert.equal(auto.installed[0].batch, 'batch-2');
  assert.equal(auto.held[0].stage, 'lineage');
  assert.ok(s.oversight().repertoire.includes('r2'));
  assert.ok(!s.oversight().repertoire.includes('r1'), 'superseded on install');
});

test('checkBoosters never throws for one bad candidate', async () => {
  const s = makeSecurity(env());
  const r = await s.checkBoosters([null, { kind: 'junk' }, 'text'], { autoInstall: true });
  assert.equal(r.installed.length, 0);
  assert.equal(r.errors.length + r.held.length, 3);
});

test('startAutoBoost polls on a timer, stops clean, and records what it decided', async () => {
  const s = makeSecurity(env());
  await s.vaccinate(vaccine([receptor('r1')]));
  let calls = 0;
  const h = s.startAutoBoost({ fetch: async () => { calls++; return []; }, intervalMs: 20, policy: {} });
  assert.equal(h.running, true);
  await new Promise((r) => setTimeout(r, 80));
  assert.ok(calls >= 2, 'polled more than once, got ' + calls);
  const st = s.stopAutoBoost();
  assert.equal(st.running, false);
  assert.ok(st.last && st.last.checked === 0);
  const n = calls;
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(calls, n, 'stopped means stopped');
});

test('startAutoBoost without a fetch is refused, loudly', () => {
  const s = makeSecurity(env());
  assert.throws(() => s.startAutoBoost({}), /needs a fetch/);
});
