// Sharing a login (PQ-FOLD-2026-12-22.md, "sharing logins"). Written BEFORE the module (red first). EXPLORATORY: real engines over a real in-process relay, one machine, a stand-in `fetch` (no network).
// The default way to share is USE: the owner's device holds the secret and makes the call; the other device only ever sees the answer, and stopping it is one revoke. GIVE THE SECRET is a second, explicit choice that
// refuses to run until the caller says it has been warned, because nothing can take a secret back once a device has it.
// What this does NOT show: that a recipient device could not do harm with what a login lets it ask for (a read grant on a token that can read everything reads everything), the engine's page flows, or any real service.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as RS from '../rules-space.mjs';
import { grantLogin, revokeLogin, grants, callLogin, serveLoginsOnce, openSharedSecret, originOf, LoginGrantError } from '../keys/con-figure/login-grant.mjs';

const cells = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const opened = []; let relay;
after(async () => { for (const s of opened) { try { s.close(); } catch (e) { /* closed */ } } await relay?.close().catch(() => {}); });
const open = async (extra = {}) => { const s = await openSpace({ name: 'login', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, syncMs: 3_600_000, ...extra }); opened.push(s); return s; };
const sync = async (all, rounds = 4) => { for (let r = 0; r < rounds; r++) for (const s of all) { await s.settle(); await s.syncOnce(); } };
const SECRET = 'ghp_THE_OWNERS_SECRET_TOKEN_0123456789';
const CONN = { id: 'github', service: 'github', kind: 'token', token: SECRET };
const conns = (id) => (id === 'github' ? CONN : null);
/** a stand-in service: records what it was asked and with what, answers 200 with a small body */
const stub = (over = {}) => { const calls = []; const fetch = async (url, init = {}) => { calls.push({ url: String(url), init }); return { status: 200, ok: true, headers: new Map([['content-type', 'application/json'], ['set-cookie', 'a=b'], ['x-ratelimit-remaining', '59']]), text: async () => over.body ?? '{"login":"owner"}' }; }; return { fetch, calls }; };

async function trio() {
  relay ||= await startRelay({ port: 0 });
  const F = await open(); F.append('ws+', { id: 'start', name: 'start' });
  await RS.setRule(F, 'add', 'founder'); await RS.setRule(F, 'newDevice', 'write');
  const routes = [`relay:${relay.url}`], G = await open({ join: await F.deviceLink({ routes, name: 'Kit laptop' }) }), H = await open({ join: await F.deviceLink({ routes, name: 'Other tablet' }) });
  await sync([G, H, F, G, H, F], 3);
  assert.equal(G.report().share.pin.state, 'verified', 'control: the joiners are confirmed, so they may write');
  return { F, G, H };
}
const pubOf = (s) => s.devicePub;
/** the owner serves until it has answered, the asker waits for it */
async function useOnce(F, G, grantId, req, over) {
  const { fetch, calls } = stub(over), asking = callLogin(G, grantId, req, { waitMs: 8000, pollMs: 40 }).then((v) => v, (e) => e);   // a refusal is a value here, caught at once
  for (let i = 0; i < 40; i++) { await sync([G, F], 1); const r = await serveLoginsOnce(F, { conns, fetch }); if (r.served.length || r.refused.length) break; if ((await Promise.race([asking, null])) instanceof Error) break; }
  return { out: await asking, calls };
}

test('USE a: the other device gets the answer, the owner makes the call with the secret, and the secret is nowhere the other device can see', async () => {
  const { F, G } = await trio();
  const { id } = await grantLogin(F, { conn: CONN, service: 'github', to: pubOf(G) });
  await sync([F, G, F, G]);
  const { out, calls } = await useOnce(F, G, id, { method: 'GET', path: '/user' });
  assert.equal(out.status, 200); assert.match(out.body, /owner/);
  assert.equal(calls.length, 1); assert.equal(calls[0].url, 'https://api.github.com/user');
  assert.equal(calls[0].init.headers.Authorization, `Bearer ${SECRET}`, 'the owner sent its own login');
  const everythingG = JSON.stringify([G.view(), await G._debugStore?.() || '']);
  assert.ok(!everythingG.includes(SECRET), 'the secret is not in anything the other device holds');
  assert.ok(!JSON.stringify(F.view()).includes('/user'), 'and the log does not carry the request in the clear');
  assert.equal(out.headers['set-cookie'], undefined, 'a service\'s cookies are not handed on');
});
test('USE b: a device the grant is not for cannot use it, and cannot read the sealed call or answer of the one it is for', async () => {
  const { F, G, H } = await trio();
  const { id } = await grantLogin(F, { conn: CONN, service: 'github', to: pubOf(G) }); await sync([F, G, H, F, G, H]);
  const { out } = await useOnce(F, H, id, { method: 'GET', path: '/user' });
  assert.ok(out instanceof LoginGrantError && out.code === 'NOT_FOR_YOU', 'H is told the grant is not for it, before anything is sent');
  const call = F.view().find((e) => e.op === 'login-call+'); assert.equal(call, undefined, 'nothing was written');
  await useOnce(F, G, id, { method: 'GET', path: '/user' }); await sync([F, G, H, F, G, H]);
  const entry = H.view().find((e) => e.op === 'login-call+'); assert.ok(entry, 'H can see that a call was made');
  await assert.rejects(H.openSealed(entry.body.seal), 'but it cannot open it');
  const done = H.view().find((e) => e.op === 'login-done+'); await assert.rejects(H.openSealed(done.body.seal), 'nor the answer');
});
test('USE c: a revoked grant and an expired one are refused by the owner, and a revoked one is refused even for a call already written', async () => {
  const { F, G } = await trio();
  const gone = await grantLogin(F, { conn: CONN, service: 'github', to: pubOf(G) }), old = await grantLogin(F, { conn: CONN, service: 'github', to: pubOf(G), until: new Date(Date.now() - 1000).toISOString() });
  await sync([F, G, F, G]);
  assert.deepEqual(revokeLogin(F, gone.id), { revoked: true, secretStillHeld: false }); await sync([F, G, F, G]);
  for (const g of [gone, old]) { const { out, calls } = await useOnce(F, G, g.id, { method: 'GET', path: '/user' }); assert.ok(out instanceof Error, 'refused'); assert.equal(calls.length, 0, 'and the service was never asked'); }
  assert.deepEqual(grants(F).filter((g) => g.live).map((g) => g.id), [], 'neither is live');
});
test('USE c2: a call already written is refused if the grant is taken back before the owner serves it, and the asker is told, and the service is never asked', async () => {
  const { F, G } = await trio();
  const { id } = await grantLogin(F, { conn: CONN, service: 'github', to: pubOf(G) }); await sync([F, G, F, G]);
  const asking = callLogin(G, id, { method: 'GET', path: '/user' }, { waitMs: 8000, pollMs: 40 }).then((v) => v, (e) => e);
  await new Promise((r) => setTimeout(r, 150)); await sync([G, F], 2);
  assert.ok(F.view().some((e) => e.op === 'login-call+'), 'control: the call reached the owner');
  revokeLogin(F, id); await sync([F, G], 2);
  const { fetch, calls } = stub(); let r; for (let i = 0; i < 10 && !(r && r.refused.length); i++) { r = await serveLoginsOnce(F, { conns, fetch }); await sync([F, G], 1); }
  const out = await asking; assert.ok(out instanceof LoginGrantError && out.code === 'REFUSED', String(out && out.message)); assert.equal(calls.length, 0);
});
test('CAP: a member who is not the recipient cannot spend someone else\'s grant by writing a call for it: the call without the capability is refused and the service is never asked', async () => {
  const { F, G, H } = await trio();
  const { id } = await grantLogin(F, { conn: CONN, service: 'github', to: pubOf(G) }); await sync([F, G, H, F, G, H]);
  const owner = H.members().find((m) => m.mine && !m.self), forged = 'f'.repeat(16);
  for (const cap of ['wrong'.repeat(13), undefined]) {
    H.append('login-call+', { id: forged + (cap ? 'a' : 'b'), grant: id, to: owner.pub, seal: await H.sealFor(owner.box, JSON.stringify({ v: 1, id: forged + (cap ? 'a' : 'b'), grant: id, cap, method: 'GET', path: '/user', headers: {}, body: null })) });
  }
  await sync([H, F], 2);
  const { fetch, calls } = stub(); let r; for (let i = 0; i < 6 && !(r && r.refused.length >= 2); i++) { r = await serveLoginsOnce(F, { conns, fetch }); await sync([F, H], 1); }
  assert.equal(calls.length, 0, 'the service was never asked'); assert.ok(r.refused.length >= 2, `both forged calls were refused (${JSON.stringify(r)})`);
  assert.match(r.refused[0].why, /key to this offer/);
});
test('USE d: the owner only ever sends the secret to the service the grant names: absolute, protocol-relative, backslash and encoded-escape paths are refused and the service is never asked', async () => {
  const { F, G } = await trio();
  const { id } = await grantLogin(F, { conn: CONN, service: 'github', to: pubOf(G), rights: ['read', 'write'] }); await sync([F, G, F, G]);
  for (const path of ['https://evil.example/x', '//evil.example/x', '\\\\evil.example\\x', 'user', '/user\n/other', '/a b']) {
    const { out, calls } = await useOnce(F, G, id, { method: 'GET', path });
    assert.ok(out instanceof Error, `${JSON.stringify(path)} refused`); assert.equal(calls.length, 0, `${JSON.stringify(path)}: the service was not asked, so the secret was not sent`);
  }
});
test('USE e: a read grant allows reading only, and a call cannot bring its own credentials or choose the host', async () => {
  const { F, G } = await trio();
  const read = await grantLogin(F, { conn: CONN, service: 'github', to: pubOf(G) }), write = await grantLogin(F, { conn: CONN, service: 'github', to: pubOf(G), rights: ['read', 'write'] }); await sync([F, G, F, G]);
  const w = await useOnce(F, G, read.id, { method: 'POST', path: '/repos/x/issues', body: '{}' }); assert.ok(w.out instanceof Error); assert.equal(w.calls.length, 0);
  const ok = await useOnce(F, G, write.id, { method: 'POST', path: '/repos/x/issues', body: '{"title":"t"}', headers: { Authorization: 'Bearer attacker', Cookie: 'x=1', Host: 'evil.example', 'X-Safe': '1' } });
  assert.equal(ok.out.status, 200); const h = ok.calls[0].init.headers;
  assert.equal(h.Authorization, `Bearer ${SECRET}`, 'the caller\'s own Authorization was replaced'); assert.equal(h.Cookie, undefined); assert.equal(h.Host, undefined); assert.equal(h['X-Safe'], '1');
});
test('USE f: a long answer is cut and says so, so a login cannot be used to pull an unbounded body through the log', async () => {
  const { F, G } = await trio();
  const { id } = await grantLogin(F, { conn: CONN, service: 'github', to: pubOf(G) }); await sync([F, G, F, G]);
  const { out } = await useOnce(F, G, id, { method: 'GET', path: '/big' }, { body: 'x'.repeat(300_000) });
  assert.equal(out.truncated, true); assert.ok(out.body.length < 300_000);
});
test('SECRET a: handing over the secret itself refuses to run until the caller says it was warned, and then the recipient can open it and the log holds no plain secret', async () => {
  const { F, G } = await trio();
  await assert.rejects(grantLogin(F, { conn: CONN, service: 'github', to: pubOf(G), mode: 'secret' }), (e) => e.code === 'NEEDS_ACK' && /cannot be taken back|change it at/i.test(e.message));
  assert.equal(F.view().some((e) => e.op === 'login-grant+'), false, 'nothing was written');
  const { id } = await grantLogin(F, { conn: CONN, service: 'github', to: pubOf(G), mode: 'secret', acknowledge: true }); await sync([F, G, F, G]);
  assert.ok(!JSON.stringify(F.view()).includes(SECRET) && !JSON.stringify(G.view()).includes(SECRET), 'sealed in the log');
  const got = await openSharedSecret(G, id); assert.equal(got.token, SECRET);
  assert.deepEqual(revokeLogin(F, id), { revoked: true, secretStillHeld: true }, 'and revoking says plainly that the other device still has it');
});
test('SECRET b: only the device it was sealed to can open a shared secret', async () => {
  const { F, G, H } = await trio();
  const { id } = await grantLogin(F, { conn: CONN, service: 'github', to: pubOf(G), mode: 'secret', acknowledge: true }); await sync([F, G, H, F, G, H]);
  await assert.rejects(openSharedSecret(H, id), (e) => e instanceof LoginGrantError);
});
test('ORIGIN: the service a login may be spent at comes from the service and the saved address, nothing a caller sends', () => {
  assert.equal(originOf('github', CONN), 'https://api.github.com');
  assert.equal(originOf('opencode', { kind: 'token', token: 't', url: 'http://127.0.0.1:4096/some/path' }), 'http://127.0.0.1:4096');
  assert.throws(() => originOf('custom', { kind: 'token', token: 't' }), (e) => e.code === 'NO_ORIGIN');
  assert.throws(() => originOf('nosuch', CONN), (e) => e.code === 'NO_ORIGIN');
});
