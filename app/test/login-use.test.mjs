// The audit trail of a shared login: who used it, when, and what they asked (SIG·Figure, found missing by the cube reading, CUBE-READING-2026-12-22.md section 5). Written BEFORE the code (red first).
// EXPLORATORY: real engines over a real in-process relay, one machine, a stand-in `fetch`. The owner's device already leaves a `login-done+` entry for every call it answers; this reads them, and adds one sealed
// note, readable only by the owner's device, of what was asked. What it does NOT show: that a recipient cannot do harm within what a grant allows (it only makes it visible after the fact).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as RS from '../rules-space.mjs';
import { grantLogin, revokeLogin, callLogin, serveLoginsOnce } from '../keys/con-figure/login-grant.mjs';
import { loginUse } from '../keys/sig-figure/login-use.mjs';

const cells = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const opened = []; let relay;
after(async () => { for (const s of opened) { try { s.close(); } catch (e) { /* closed */ } } await relay?.close().catch(() => {}); });
const open = async (extra = {}) => { const s = await openSpace({ name: 'use', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, syncMs: 3_600_000, ...extra }); opened.push(s); return s; };
const sync = async (all, rounds = 4) => { for (let r = 0; r < rounds; r++) for (const s of all) { await s.settle(); await s.syncOnce(); } };
const SECRET = 'ghp_AUDIT_SECRET_0123456789';
const CONN = { id: 'github', service: 'github', kind: 'token', token: SECRET };
const conns = (id) => (id === 'github' ? CONN : null);
const stub = () => { const calls = []; return { calls, fetch: async (url, init = {}) => { calls.push({ url: String(url), init }); return { status: 201, ok: true, headers: new Map(), text: async () => '{"ok":1}' }; } }; };
async function trio() {
  relay ||= await startRelay({ port: 0 });
  const F = await open(); F.append('ws+', { id: 'start', name: 'start' }); await RS.setRule(F, 'add', 'founder'); await RS.setRule(F, 'newDevice', 'write');
  const routes = [`relay:${relay.url}`], G = await open({ join: await F.deviceLink({ routes, name: 'Kit laptop' }) }), H = await open({ join: await F.deviceLink({ routes, name: 'Other tablet' }) });
  await sync([G, H, F, G, H, F], 3); return { F, G, H };
}
async function use(F, G, id, req) {
  const { fetch } = stub(), asking = callLogin(G, id, req, { waitMs: 8000, pollMs: 40 }).then((v) => v, (e) => e);
  for (let i = 0; i < 40; i++) { await sync([G, F], 1); const r = await serveLoginsOnce(F, { conns, fetch }); if (r.served.length || r.refused.length) break; }
  const out = await asking; await sync([F, G, F, G], 2); return out;
}

test('AUDIT a: the owner can see who used a login, when, and what they asked and got', async () => {
  const { F, G } = await trio(); const { id } = await grantLogin(F, { conn: CONN, service: 'github', to: G.devicePub, rights: ['read', 'write'] }); await sync([F, G, F, G]);
  const t0 = Date.now(); await use(F, G, id, { method: 'POST', path: '/repos/x/issues', body: '{"t":1}' });
  const rows = await loginUse(F, { grant: id }); assert.equal(rows.length, 1);
  const r = rows[0]; assert.equal(r.outcome, 'served'); assert.equal(r.grantee, G.devicePub); assert.equal(r.grant, id);
  assert.ok(Math.abs(Date.parse(r.at) - t0) < 120_000, `the time is about now (${r.at})`);
  assert.equal(r.method, 'POST'); assert.equal(r.path, '/repos/x/issues'); assert.equal(r.status, 201);
});
test('AUDIT b: a refused call is recorded with its reason, and nothing about what was asked', async () => {
  const { F, G } = await trio(); const { id } = await grantLogin(F, { conn: CONN, service: 'github', to: G.devicePub }); await sync([F, G, F, G]);
  const asking = callLogin(G, id, { method: 'GET', path: '/user' }, { waitMs: 8000, pollMs: 40 }).then((v) => v, (e) => e);
  await new Promise((r) => setTimeout(r, 150)); await sync([G, F], 2); revokeLogin(F, id); await sync([F, G], 2);
  for (let i = 0; i < 10; i++) { const r = await serveLoginsOnce(F, { conns, fetch: stub().fetch }); if (r.refused.length) break; await sync([F, G], 1); }
  await asking; const rows = await loginUse(F, { grant: id, includeTakenBack: true });
  assert.equal(rows.length, 1); assert.equal(rows[0].outcome, 'refused'); assert.match(rows[0].why, /offer|taken back/); assert.equal(rows[0].path, undefined);
});
test('AUDIT c: the record the owner keeps of what was asked is sealed to the owner: the log does not hold the path, the method or the secret in the clear, and the recipient and a third device cannot open it', async () => {
  const { F, G, H } = await trio(); const { id } = await grantLogin(F, { conn: CONN, service: 'github', to: G.devicePub }); await sync([F, G, H, F, G, H]);
  await use(F, G, id, { method: 'GET', path: '/user/private-thing' }); await sync([F, G, H, F, G, H]);
  for (const [name, d] of [['owner', F], ['recipient', G], ['third', H]]) { const log = JSON.stringify(d.view()); assert.ok(!log.includes('/user/private-thing') && !log.includes(SECRET), `${name}: not in the log in the clear`); }
  const asG = await loginUse(G, { grant: id }), asH = await loginUse(H, { grant: id });
  assert.equal(asG.length, 1); assert.equal(asG[0].outcome, 'served'); assert.equal(asG[0].path, undefined, 'the recipient sees that it happened, not the owner\'s record of it');
  assert.equal(asH.length, 1); assert.equal(asH[0].path, undefined); assert.equal(asH[0].status, undefined);
});
test('AUDIT d: an answer written by another member, pretending to be the owner\'s, is not in the trail', async () => {
  const { F, G, H } = await trio(); const { id } = await grantLogin(F, { conn: CONN, service: 'github', to: G.devicePub }); await sync([F, G, H, F, G, H]);
  H.append('login-done+', { req: 'forged-call-id', grant: id, refused: 'pretending' }); await sync([H, F, G, H, F, G]);
  assert.deepEqual(await loginUse(F, { grant: id }), []); assert.deepEqual(await loginUse(G, { grant: id }), []);
});
test('AUDIT e: the trail is in time order, covers every grant when none is named, and can be cut to the newest few', async () => {
  const { F, G } = await trio(); const a = await grantLogin(F, { conn: CONN, service: 'github', to: G.devicePub }), b = await grantLogin(F, { conn: CONN, service: 'github', to: G.devicePub }); await sync([F, G, F, G]);
  await use(F, G, a.id, { method: 'GET', path: '/one' }); await use(F, G, b.id, { method: 'GET', path: '/two' }); await use(F, G, a.id, { method: 'GET', path: '/three' });
  const all = await loginUse(F); assert.deepEqual(all.map((r) => r.path), ['/one', '/two', '/three']);
  assert.deepEqual((await loginUse(F, { grant: a.id })).map((r) => r.path), ['/one', '/three']);
  assert.deepEqual((await loginUse(F, { limit: 2 })).map((r) => r.path), ['/two', '/three'], 'the newest two, still in order');
});
test('AUDIT f: the trail of an offer that was taken back is left out unless asked for', async () => {
  const { F, G } = await trio(); const { id } = await grantLogin(F, { conn: CONN, service: 'github', to: G.devicePub }); await sync([F, G, F, G]);
  await use(F, G, id, { method: 'GET', path: '/one' }); revokeLogin(F, id); await sync([F, G, F, G]);
  assert.deepEqual(await loginUse(F, { grant: id }), []); assert.deepEqual((await loginUse(F, { grant: id, includeTakenBack: true })).map((r) => r.path), ['/one']);
});
