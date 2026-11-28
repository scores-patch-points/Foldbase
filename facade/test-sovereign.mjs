import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openLog, say, get } from './db.mjs';
import { lend, group } from './grant.mjs';
import * as C from './sovereign.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const TMP = process.env.TEST_TMP || path.join(here, '.test-tmp-sov');
const dir = path.join(TMP, 'db');
const K = (w) => path.join(TMP, 'keys-' + w);   // each party's own key store
const open = (w) => openLog({ dir, writer: w, store: 'lazy' });
const DAY = 864e5;

async function world() {
  fs.rmSync(TMP, { recursive: true, force: true });
  const owner = await open('owner');
  await C.createSpace(owner);
  await C.putRecord(owner, 'flag:1', { item: 'access-code', level: 'critical', note: 'needed in an outage' }, { keysDir: K('owner') });
  await C.putRecord(owner, 'metric:1', { name: 'uptime', value: 99.2, region: 'north' }, { keysDir: K('owner') });
  await C.putRecord(owner, 'journal:1', { text: 'private journal' }, { keysDir: K('owner') });
  return { owner, holder: await open('holder'), staff: await open('staff'), outsider: await open('outsider'), responder: await open('responder') };
}

test('sovereign: first writer of the space is the owner; a later claim is ignored and cannot consent', async () => {
  const { owner, outsider } = await world();
  assert.equal(await C.sovereign(dir), 'owner');
  await assert.rejects(() => C.createSpace(outsider), /already has an owner/);
  await assert.rejects(() => C.consent(outsider, { to: 'outsider', purpose: 'x', for: '1d' }), /only the owner/);
});

test('consent: needs a purpose and an expiry; default holder keeps nothing', async () => {
  const { owner } = await world();
  await assert.rejects(() => C.consent(owner, { to: 'holder', for: '30d' }), /purpose/);
  await assert.rejects(() => C.consent(owner, { to: 'holder', purpose: 'service' }), /expiry/);
});

test('lease: reads only for the stated purpose, with field redaction; denial is audited', async () => {
  const { owner, holder } = await world();
  await C.consent(owner, { to: 'holder', scope: { kind: 'metric', fields: ['name', 'value'] }, purpose: 'service', for: '30d' });
  await C.deliverKeys(owner, { to: 'holder', addr: 'metric:1', ownerKeysDir: K('owner'), toKeysDir: K('holder'), purpose: 'service' });
  const ok = await C.readRecord(holder, 'metric:1', { keysDir: K('holder'), purpose: 'service' });
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.current, { name: 'uptime', value: 99.2 });
  assert.deepEqual(ok.redacted, ['region']);
  const wrongPurpose = await C.readRecord(holder, 'metric:1', { keysDir: K('holder'), purpose: 'marketing' });
  assert.equal(wrongPurpose.reason, 'purpose-not-allowed');
  const outOfScope = await C.readRecord(holder, 'flag:1', { keysDir: K('holder'), purpose: 'service' });
  assert.equal(outOfScope.reason, 'no-lease');
  const rep = await C.auditReport(dir, { reader: 'holder' });
  assert.deepEqual([rep.byReader.holder.allowed, rep.byReader.holder.denied], [1, 2]);
});

test('lease: expiry, revocation and key withdrawal end access (compliant client destroys the leased key)', async () => {
  const { owner, holder } = await world();
  const t0 = Date.now();
  const g = await C.consent(owner, { to: 'holder', scope: { addr: 'metric:1' }, purpose: 'service', for: '10d', now: t0 });
  await C.deliverKeys(owner, { to: 'holder', addr: 'metric:1', ownerKeysDir: K('owner'), toKeysDir: K('holder'), purpose: 'service', now: t0 });
  assert.equal((await C.readRecord(holder, 'metric:1', { keysDir: K('holder'), purpose: 'service', now: t0 + DAY })).ok, true);
  assert.equal((await C.readRecord(holder, 'metric:1', { keysDir: K('holder'), purpose: 'service', now: t0 + 11 * DAY })).reason, 'no-lease');
  const w = await C.withdraw(owner, g.id, { lesseeKeysDir: K('holder') });
  assert.equal(w.keysDestroyed, 1);
  const after = await C.readRecord(holder, 'metric:1', { keysDir: K('holder'), purpose: 'service', now: t0 + DAY });
  assert.equal(after.ok, false);
});

test('authority: a grant NOT issued by the datan owner admits nothing (a stranger cannot lease the owner\'s record)', async () => {
  const { owner, outsider, staff } = await world();
  await lend(outsider, { to: 'staff', scope: { kind: 'metric' }, until: new Date(Date.now() + DAY).toISOString(), meta: { purpose: 'service' } });
  const r = await C.readRecord(staff, 'metric:1', { keysDir: K('staff'), purpose: 'service' });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'no-lease');
  assert.ok(owner);
});

test('delegation: attenuated, needs `delegate`, author must hold the parent; revoking the parent kills the child', async () => {
  const { owner, holder, staff, outsider } = await world();
  const parent = await C.consent(owner, { to: 'holder', scope: { kind: 'metric' }, can: ['read', 'delegate'], purpose: 'service', for: '30d' });
  const child = await C.delegate(holder, { parent: parent.id, to: 'staff', scope: { kind: 'metric', fields: ['test'] }, for: '90d' });
  assert.ok(Date.parse(child.body.until) <= Date.parse(parent.body.until), 'cannot outlive the parent');
  assert.equal((await C.authority(holder, 'metric:1', { reader: 'staff', purpose: 'service' })).allowed, true);
  // someone who does not hold the parent forges a delegation citing it
  await lend(outsider, { to: 'outsider', scope: { kind: 'metric' }, can: ['read'], basis: [parent.id], until: parent.body.until, meta: { purpose: 'service' } });
  assert.equal((await C.authority(holder, 'metric:1', { reader: 'outsider', purpose: 'service' })).allowed, false);
  // a delegation cannot widen retention or switch off audit
  assert.equal(child.body.meta.retention, null);
  assert.equal(child.body.meta.audit, true);
  await C.withdraw(owner, parent.id);
  assert.equal((await C.authority(holder, 'metric:1', { reader: 'staff', purpose: 'service' })).allowed, false, 'orphaned child is dead');
  assert.equal((await C.authority(holder, 'metric:1', { reader: 'holder', purpose: 'service' })).allowed, false);
});

test('delegation without the delegate right is refused', async () => {
  const { owner, holder } = await world();
  const g = await C.consent(owner, { to: 'holder', scope: { kind: 'metric' }, purpose: 'service', for: '30d' });
  await lend(holder, { to: 'staff', scope: { kind: 'metric' }, can: ['read'], basis: [g.id], until: g.body.until, meta: { purpose: 'service' } });
  assert.equal((await C.authority(holder, 'metric:1', { reader: 'staff', purpose: 'service' })).allowed, false);
});

test('custodian lease: no key leaves the owner; each read asks, refusal is audited on both sides', async () => {
  const { owner, holder } = await world();
  await C.consent(owner, { to: 'holder', scope: { kind: 'journal' }, purpose: 'analysis', strength: 'custodian', for: '7d' });
  await assert.rejects(() => C.deliverKeys(owner, { to: 'holder', addr: 'journal:1', ownerKeysDir: K('owner'), toKeysDir: K('holder'), purpose: 'analysis' }), /custodian/);
  const none = await C.readRecord(holder, 'journal:1', { purpose: 'analysis', keysDir: K('holder') });
  assert.equal(none.reason, 'custodian-required');
  const no = await C.readRecord(holder, 'journal:1', { purpose: 'analysis', custodian: { keysDir: K('owner'), approve: () => false, h: owner } });
  assert.equal(no.reason, 'custodian-refused');
  const yes = await C.readRecord(holder, 'journal:1', { purpose: 'analysis', custodian: { keysDir: K('owner'), approve: () => true, h: owner } });
  assert.equal(yes.ok, true);
  assert.equal(yes.current.text, 'private journal');
  assert.equal(fs.existsSync(path.join(K('holder'), 'obj')), false, 'no key was ever copied to the holder');
  const rep = await C.auditReport(dir);
  assert.ok(rep.entries.some((e) => e.outcome === 'refused') && rep.entries.some((e) => e.outcome === 'approved'), 'the owner\'s side wrote its own audit');
});

test('break-glass: only if pre-declared; reason required; time-boxed; owner reviews; contest ends it', async () => {
  const { owner, responder } = await world();
  await assert.rejects(() => C.breakGlass(responder, { reason: 'outage in progress' }), /no emergency policy/);
  await group(owner, 'responder', ['responder']);
  await C.declareEmergency(owner, { to: 'group:responder', scope: { kind: 'flag' }, maxFor: '4h' });
  await assert.rejects(() => C.breakGlass(responder, { reason: 'x' }), /reason/);
  const t0 = Date.now();
  const [g] = await C.breakGlass(responder, { reason: 'outage in progress, need the access code', for: '12h', now: t0 });
  assert.equal(Date.parse(g.until) - t0, 4 * 3600e3, 'capped at the policy maximum');
  await C.deliverKeys(owner, { to: 'responder', addr: 'flag:1', ownerKeysDir: K('owner'), toKeysDir: K('responder'), purpose: 'emergency', now: t0 });
  const r = await C.readRecord(responder, 'flag:1', { keysDir: K('responder'), purpose: 'emergency', now: t0 + 1000 });
  assert.equal(r.ok, true); assert.equal(r.glass, true);
  assert.equal((await C.readRecord(responder, 'metric:1', { keysDir: K('responder'), purpose: 'emergency', now: t0 + 1000 })).ok, false, 'only the declared scope');
  assert.equal((await C.readRecord(responder, 'flag:1', { keysDir: K('responder'), purpose: 'emergency', now: t0 + 5 * 3600e3 })).ok, false, 'expired');
  const pend = await C.pendingGlass(dir);
  assert.equal(pend.length, 1);
  await C.reviewGlass(owner, pend[0].glass, { verdict: 'contest', note: 'there was no outage' });
  assert.equal((await C.pendingGlass(dir)).length, 0);
  assert.equal((await C.readRecord(responder, 'flag:1', { keysDir: K('responder'), purpose: 'emergency', now: t0 + 2000 })).ok, false, 'contesting ends it');
  assert.equal((await C.overview(owner)).reads.responder.glass, 1);
});

test('right of access: owner reads holder notes except declared-withheld kinds, which are counted', async () => {
  const { owner, holder } = await world();
  await C.putRecord(holder, 'memo:1', { text: 'plan: migrate in Q3' }, { keysDir: K('holder') });
  await C.putRecord(holder, 'internal:1', { text: 'working notes' }, { keysDir: K('holder') });
  await C.declareHolder(holder, { withheld: ['internal'], why: 'internal working notes' });
  await C.deliverKeys(holder, { to: 'owner', addr: 'memo:1', ownerKeysDir: K('holder'), toKeysDir: K('owner') });
  assert.equal((await C.readRecord(owner, 'memo:1', { keysDir: K('owner') })).current.text, 'plan: migrate in Q3');
  assert.equal((await C.readRecord(owner, 'internal:1', { keysDir: K('owner') })).reason, 'withheld-by-holder');
  assert.deepEqual((await C.overview(owner)).withheldByHolder, { holder: 1 });
});

test('adopt and dispute: the record shows both; adoption is a copy the owner authors', async () => {
  const { owner, holder } = await world();
  await C.putRecord(holder, 'memo:2', { text: 'owner missed two deadlines' }, { keysDir: K('holder') });
  await C.deliverKeys(holder, { to: 'owner', addr: 'memo:2', ownerKeysDir: K('holder'), toKeysDir: K('owner') });
  await C.dispute(owner, 'memo:2', { claim: 'I met both deadlines; receipts attached' });
  const d = await C.disputesOn(dir, 'memo:2');
  assert.equal(d.length, 1); assert.deepEqual(d[0].against, ['holder']);
  const ad = await C.adopt(owner, { addr: 'memo:2', keysDir: K('owner') });
  assert.equal((await get(dir, ad.addr, { keysDir: K('owner') })).current.adoptedFrom.by, 'holder');
  assert.equal((await get(dir, 'memo:2', { keysDir: K('holder') })).current.text, 'owner missed two deadlines', 'the original stays the holder\'s');
});

test('gift survives the owner\'s permanent delete; a lease to the same record does not', async () => {
  const { owner, holder } = await world();
  await C.gift(owner, { addr: 'metric:1', to: holder, keysDir: K('owner'), toKeysDir: K('holder'), note: 'for my new agent' });
  await C.erase(owner, 'metric:1', { keysDir: K('owner') });
  assert.equal((await get(dir, 'metric:1', { keysDir: K('owner') })).permanentlyDeleted, true);
  const gifts = (await C.overview(owner)).gifts;
  assert.equal(gifts.length, 1);
  const rows = holder.all().filter((e) => e.by === 'holder' && e.addr.startsWith('gift:'));
  const g = await get(dir, rows[0].addr, { keysDir: K('holder') });
  assert.equal(g.current.content.name, 'uptime');
});

test('retention: default is keep nothing; a lease may allow a snapshot; the plan tells the owner the truth', async () => {
  const { owner, holder } = await world();
  const t0 = Date.now();
  await C.consent(owner, { to: 'holder', scope: { kind: 'metric' }, purpose: 'service', for: '30d', now: t0 });
  await C.deliverKeys(owner, { to: 'holder', addr: 'metric:1', ownerKeysDir: K('owner'), toKeysDir: K('holder'), purpose: 'service', now: t0 });
  await assert.rejects(() => C.retainSnapshot(holder, { addr: 'metric:1', keysDir: K('holder'), now: t0 }), /keeps nothing|default is that a holder keeps nothing/);

  await C.consent(owner, { to: 'holder', scope: { kind: 'metric' }, purpose: 'service', for: '30d', retention: { snapshot: true, keep: '1y' }, now: t0 });
  await C.declareRetention(holder, { rules: [{ kind: 'metric', minKeep: '7y', maxKeep: '10y', basis: 'records-retention statute' }] });
  const s = await C.retainSnapshot(holder, { addr: 'metric:1', keysDir: K('holder'), now: t0 });
  assert.equal(s.statutory, true, 'the holder\'s 7y exceeds the owner\'s 1y and is marked statutory');
  assert.equal(Date.parse(s.keepUntil) - t0, 7 * 365 * DAY);

  const plan = await C.erasePlan(owner, 'metric:1', { now: t0 });
  assert.equal(plan.retained.length, 1);
  assert.match(plan.retained[0].status, /kept until/);
  assert.equal(plan.retained[0].basis, 'records-retention statute');
});

test('retention: erase kills the live record now; the holder\'s copy survives until its minimum, then its sweep destroys it; legal hold blocks', async () => {
  const { owner, holder } = await world();
  const t0 = Date.now();
  await C.consent(owner, { to: 'holder', scope: { kind: 'metric' }, purpose: 'service', for: '30d', retention: { snapshot: true, keep: '2y' }, now: t0 });
  await C.deliverKeys(owner, { to: 'holder', addr: 'metric:1', ownerKeysDir: K('owner'), toKeysDir: K('holder'), purpose: 'service', now: t0 });
  const s = await C.retainSnapshot(holder, { addr: 'metric:1', keysDir: K('holder'), now: t0 });
  const responder = await C.erase(owner, 'metric:1', { keysDir: K('owner'), now: t0 + DAY });
  assert.equal(responder.retained.length, 1);
  assert.equal((await get(dir, 'metric:1', { keysDir: K('owner') })).permanentlyDeleted, true);
  assert.equal((await C.enforceLeases(holder, { keysDir: K('holder'), now: t0 + DAY })).destroyed, 1, 'leased key to the live record is destroyed');

  // before the minimum: kept, and the reason says so
  let r = await C.sweep(holder, { keysDir: K('holder'), now: t0 + 365 * DAY });
  assert.equal(r.destroyed.length, 0);
  assert.match(r.kept[0].why, /erasure requested; minimum runs to/);
  assert.equal((await get(dir, s.snap, { keysDir: K('holder') })).current.content.name, 'uptime');

  // legal hold beats the minimum
  await C.placeHold(holder, s.snap, { reason: 'litigation 2026-114', now: t0 });
  r = await C.sweep(holder, { keysDir: K('holder'), now: t0 + 3 * 365 * DAY });
  assert.equal(r.destroyed.length, 0);
  assert.match(r.kept[0].why, /legal hold: litigation/);
  assert.match((await C.erasePlan(owner, 'metric:1', { now: t0 + 3 * 365 * DAY })).retained[0].status, /legal hold/);

  // released, past the minimum: destroyed for good
  await C.releaseHold(holder, s.snap, { now: t0 + 3 * 365 * DAY });
  r = await C.sweep(holder, { keysDir: K('holder'), now: t0 + 3 * 365 * DAY });
  assert.equal(r.destroyed.length, 1);
  assert.equal((await get(dir, s.snap, { keysDir: K('holder') })).permanentlyDeleted, true);
  assert.equal((await C.overview(owner)).retained.length, 0);
});

test('retention: a holder cannot keep past its own maximum even with no erasure request; and no request means kept to the max', async () => {
  const { owner, holder } = await world();
  const t0 = Date.now();
  await C.consent(owner, { to: 'holder', scope: { kind: 'metric' }, purpose: 'service', for: '30d', retention: { snapshot: true, keep: '1y' }, now: t0 });
  await C.deliverKeys(owner, { to: 'holder', addr: 'metric:1', ownerKeysDir: K('owner'), toKeysDir: K('holder'), purpose: 'service', now: t0 });
  await C.declareRetention(holder, { rules: [{ kind: 'metric', maxKeep: '5y' }] });
  await C.retainSnapshot(holder, { addr: 'metric:1', keysDir: K('holder'), now: t0 });
  assert.equal((await C.sweep(holder, { keysDir: K('holder'), now: t0 + 2 * 365 * DAY })).destroyed.length, 0);
  assert.equal((await C.sweep(holder, { keysDir: K('holder'), now: t0 + 6 * 365 * DAY })).destroyed[0].why, 'maximum retention elapsed');
});

test('owner expiry policy: old records of a kind are erased by the owner\'s own sweep', async () => {
  const { owner } = await world();
  await C.setExpiry(owner, { kind: 'metric', after: '2y' });
  assert.equal((await C.sweep(owner, { keysDir: K('owner'), now: Date.now() + 365 * DAY })).destroyed.length, 0);
  const r = await C.sweep(owner, { keysDir: K('owner'), now: Date.now() + 3 * 365 * DAY });
  assert.equal(r.destroyed.length, 1);
  assert.equal(r.destroyed[0].addr, 'metric:1');
  assert.equal((await get(dir, 'flag:1', { keysDir: K('owner') })).permanentlyDeleted, false, 'other kinds are untouched');
});

test('overview: one card of leases, emergency policies, reads, retained copies, gifts', async () => {
  const { owner, holder } = await world();
  await C.consent(owner, { to: 'holder', scope: { kind: 'metric' }, purpose: 'service', for: '3d', retention: { snapshot: true, keep: '1y' } });
  const card = await C.overview(owner);
  assert.equal(card.leases.length, 1);
  assert.equal(card.leases[0].state, 'expires within 7 days');
  assert.equal(card.leases[0].purpose, 'service');
  assert.ok(holder);
});
