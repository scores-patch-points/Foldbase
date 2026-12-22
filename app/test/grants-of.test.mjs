// S1 of SHARING-MODEL-2026-12-22.md: one reading of every grant in the log, in one shape, so that the five ways of sharing can be seen to be one thing. Written BEFORE the code (red first).
// EXPLORATORY: real engines over a real in-process relay, one machine. Pass mark (written in the note): it lists every grant the existing flows create, and no entry that is not a grant. What this does NOT show: that it
// is enough to replace accounts (stages S2 to S4), or anything about a grant that was taken back and is gone from the log's view.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as RS from '../rules-space.mjs';
import * as A from '../vendor/pharos/access.mjs';
import * as I from '../vendor/pharos/identity-pure.mjs';
import { grantsOf } from '../keys/con-pattern/grants-of.mjs';
import { grantLogin } from '../keys/con-figure/login-grant.mjs';

const cells = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const opened = []; let relay;
after(async () => { for (const s of opened) { try { s.close(); } catch (e) { /* closed */ } } await relay?.close().catch(() => {}); });
const open = async (extra = {}) => { const s = await openSpace({ name: 'grants', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, syncMs: 3_600_000, ...extra }); opened.push(s); return s; };
const sync = async (all, rounds = 4) => { for (let r = 0; r < rounds; r++) for (const s of all) { await s.settle(); await s.syncOnce(); } };
const CONN = { id: 'github', service: 'github', kind: 'token', token: 'ghp_x' };

async function world() {
  relay ||= await startRelay({ port: 0 });
  const F = await open(); F.append('ws+', { id: 'start', name: 'start' }); await RS.setRule(F, 'add', 'founder'); await RS.setRule(F, 'newDevice', 'write');
  const routes = [`relay:${relay.url}`];
  const G = await open({ join: await F.deviceLink({ routes, name: 'Kit laptop' }) });                    // my other device (everything)
  const O = await open({ join: await F.ownLink({ routes }) });                                           // the standing link for my own devices
  const M = await open({ join: await F.deviceLink({ routes, name: 'Front desk', mirror: true }) });      // a view-only device
  await sync([G, O, M, F, G, O, M, F], 3);
  return { F, G, O, M };
}
const by = (rows, pub) => rows.filter((r) => r.grantee === pub);

test('GRANTS a: every device that belongs is a grantee, and the maker is marked as the maker', async () => {
  const { F, G, O, M } = await world(); const rows = grantsOf(F);
  for (const d of [F, G, O, M]) assert.ok(by(rows, d.devicePub).length >= 1, `${d.devicePub.slice(0, 8)} has a grant`);
  assert.ok(by(rows, F.devicePub).some((r) => r.via === 'maker'), 'the device that made the space is the maker');
  assert.ok(by(rows, G.devicePub).every((r) => r.via === 'device'));
});
test('GRANTS b: a link that has not been used shows as a link, with the right to pass it on; a view-only device has no right to write', async () => {
  const { F, M } = await world(); const rows = grantsOf(F);
  const links = rows.filter((r) => r.via === 'link'); assert.ok(links.length >= 3, `three links were made (${links.length})`);
  assert.ok(links.every((r) => r.rights.includes('grant')), 'a link carries the right to be passed on, which is what makes it a link');
  assert.ok(!by(rows, M.devicePub).some((r) => r.rights.includes('write')), 'the view-only device may not write');
});
test('GRANTS c: a login offer is a grant of the same shape, with the login as its scope and "use" as its right', async () => {
  const { F, G } = await world(); await grantLogin(F, { conn: CONN, service: 'github', to: G.devicePub }); await sync([F, G, F, G]);
  const r = grantsOf(F).filter((x) => x.via === 'login'); assert.equal(r.length, 1);
  assert.equal(r[0].grantee, G.devicePub); assert.equal(r[0].grantor, F.devicePub); assert.deepEqual(r[0].scope, ['login:github']); assert.deepEqual(r[0].rights, ['use']);
});
test('GRANTS d: every row has one shape, and the list is the same however many times it is read', async () => {
  const { F, G } = await world(); await grantLogin(F, { conn: CONN, service: 'github', to: G.devicePub });
  const a = grantsOf(F), b = grantsOf(F); assert.deepEqual(a, b);
  for (const r of a) assert.deepEqual(Object.keys(r).sort(), ['expired', 'from', 'grantee', 'grantor', 'id', 'mine', 'rights', 'scope', 'until', 'via']);
  assert.equal(new Set(a.map((r) => r.id)).size, a.length, 'each grant has its own id');
});
test('GRANTS e: something shaped like a grant but not authorized is not listed', async () => {
  const { F } = await world(); const before = grantsOf(F).length;
  const nobody = I.generateKey(), pretend = I.generateKey();
  A.grantCap(F._handle, nobody, { subject: pretend.pub, writer: 'evil.*', scope: '*', rights: ['read', 'write', 'grant'] });   // signed by a key nothing authorized, written into the log
  await F.settle(); await F.syncOnce();
  assert.ok(F._handle && (await import('../vendor/pharos/core.mjs')).entries(F._handle).some((e) => e.kind === 'capability' && e.body && e.body.subject === pretend.pub), 'control: it IS in the log');
  const after = grantsOf(F); assert.equal(after.length, before, 'and it is not a grant'); assert.ok(!after.some((r) => r.grantee === pretend.pub));
});
test('GRANTS f: a device that is taken out stops being a grantee, and a login offer that is taken back stops being listed', async () => {
  const { F, G, O } = await world(); const { id } = await grantLogin(F, { conn: CONN, service: 'github', to: O.devicePub }); await sync([F, O, F, O]);
  assert.ok(grantsOf(F).some((r) => r.via === 'login'));
  const { revokeLogin } = await import('../keys/con-figure/login-grant.mjs'); revokeLogin(F, id); await sync([F, O, F, O]);
  assert.ok(!grantsOf(F).some((r) => r.via === 'login'), 'the offer is gone');
  await F.removeDevices([G.devicePub]); await sync([F, O, F, O]);
  assert.equal(by(grantsOf(F), G.devicePub).filter((r) => r.via === 'device').length, 0, 'the device is no longer a grantee');
});
test('GRANTS g: a joined device reads the same grants as the maker', async () => {
  const { F, G } = await world(); await sync([F, G, F, G]);
  const key = (rows) => rows.filter((r) => r.via !== 'login').map((r) => `${r.via}|${r.grantee}|${r.rights.join(',')}`).sort();
  assert.deepEqual(key(grantsOf(G)), key(grantsOf(F)));
});

test('GRANTS h: a login offer that has run out is not in force, so it is not listed', async () => {
  const { F, G } = await world();
  await grantLogin(F, { conn: CONN, service: 'github', to: G.devicePub, until: new Date(Date.now() - 1000).toISOString() });
  await grantLogin(F, { conn: CONN, service: 'github', to: G.devicePub, until: new Date(Date.now() + 3600e3).toISOString() }); await sync([F, G, F, G]);
  const r = grantsOf(F).filter((x) => x.via === 'login'); assert.equal(r.length, 1, 'only the one that has not run out');
  assert.ok(r[0].until && Date.parse(r[0].until) > Date.now());
});

// ---- S2 as corrected (SHARING-MODEL-2026-12-22.md, erratum): "mine" is not a capability. It is the maker's own word, given after that device's code was compared (engine markMine, device-mine.test.mjs), and it is
// voided when the key changes. So the view shows it beside the grant, as its own field, and does not derive it from rights.
test('MINE a: the maker is mine, a device that joined is not, and a link never is', async () => {
  const { F, G } = await world(); const rows = grantsOf(F);
  assert.ok(by(rows, F.devicePub).every((r) => r.mine === true), 'the maker');
  assert.ok(by(rows, G.devicePub).every((r) => r.mine === false), 'a device that only joined holds a capability and is not named');
  assert.ok(rows.filter((r) => r.via === 'link').every((r) => r.mine === false));
  assert.ok(by(grantsOf(G), F.devicePub).every((r) => r.mine === true), 'and a joined device reads the maker as mine');
});
test('MINE b: naming a device after its code was compared makes it mine in the view, on both devices, and un-naming takes it away; a device that has not been compared cannot be named', async () => {
  const { F, G, O } = await world();
  assert.throws(() => F.markMine(G.devicePub, true), (e) => e.code === 'UNVERIFIED');
  assert.ok(by(grantsOf(F), G.devicePub).every((r) => r.mine === false), 'control: the refusal changed nothing');
  assert.equal(await F.verifyMember(G.devicePub, await G.myCode()), true); F.markMine(G.devicePub, true); await sync([F, G, F, G]);
  for (const d of [F, G]) assert.ok(by(grantsOf(d), G.devicePub).length >= 1 && by(grantsOf(d), G.devicePub).every((r) => r.mine === true), 'seen from either device');
  assert.ok(by(grantsOf(F), O.devicePub).every((r) => r.mine === false), 'and only that device');
  F.markMine(G.devicePub, false); await sync([F, G, F, G]);
  assert.ok(by(grantsOf(F), G.devicePub).every((r) => r.mine === false), 'taken back');
});
test('MINE c: a login offer to a device that is mine says so, and one to a device that is not does not', async () => {
  const { F, G, O } = await world(); assert.equal(await F.verifyMember(G.devicePub, await G.myCode()), true); F.markMine(G.devicePub, true); await sync([F, G, F, G]);
  await grantLogin(F, { conn: CONN, service: 'github', to: G.devicePub }); await grantLogin(F, { conn: CONN, service: 'github', to: O.devicePub }); await sync([F, G, O, F, G, O]);
  const logins = grantsOf(F).filter((r) => r.via === 'login'); assert.equal(logins.length, 2);
  assert.equal(logins.find((r) => r.grantee === G.devicePub).mine, true); assert.equal(logins.find((r) => r.grantee === O.devicePub).mine, false);
});
