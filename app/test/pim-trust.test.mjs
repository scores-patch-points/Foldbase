// Who may hold a person's mail accounts (pim-trust.mjs, pim.mjs): only helpers the founder approved, under the key they were approved with, and an
// approved helper passes an account on to the others so the password is typed once.
// What would show it wrong: a guest putting an account on a helper, or taking one off; a helper that nobody approved taking an account from the founder;
// an announcement that names another device moving where the password is sealed; an approval a guest wrote; a helper whose approval was taken back
// keeping what the space gave it; a removed account coming back; a password appearing in the log.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import { pimPass, putAccount, loadConfig, accountFrom } from '../pim.mjs';
import { approvals, announced, helpersOf, specOf, trustOf, writerId } from '../pim-trust.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const dirs = [], relays = [], spaces = [];
test.after(async () => { for (const s of spaces) s.close(); for (const r of relays) await r.close(); for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
const open = async (extra = {}) => { const s = await openSpace({ name: 'eodb', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, ...extra }); spaces.push(s); return s; };
const empty = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'pimt-')); dirs.push(d); return d; };
const PASS = 'abcdefghijklmnop';
const deps = { claimWaitMs: 20, imapCheck: async () => {}, smtpCheck: async () => {}, imapFetch: async () => ({ uidValidity: 1, messages: [] }), smtpSend: async () => ({ accepted: true, status: '250', messageId: 'x@x' }) };

/** a founder A, and `n` devices that joined from the page's own link (so they write as guests, as a helper started from "copy the helper command" does) */
async function space(n) {
  const rl = await startRelay({ port: 0 }); relays.push(rl);
  const A = await open({ passphrase: 'pw', iterations: 1000 }), link = await A.share({ routes: [`relay:${rl.url}`] }); await A.settle();
  const joined = []; for (let i = 0; i < n; i++) joined.push(await open({ join: link, passphrase: `pw${i + 2}`, iterations: 1000 }));
  const all = [A, ...joined], sync = async () => { for (let r = 0; r < 2; r++) for (const s of all) await s.syncOnce(); };
  return { A, devices: joined, sync };
}
const approve = (A, d, on = true) => { const m = A.members().find((x) => x.pub === d.devicePub); A.append('pim-ok=', { dev: d.devicePub, box: m.box, on }); };
const give = async (A, to, id, extra = {}) => A.append('pim-cred+', { id, to: to.devicePub, label: id, w: await A.sealFor(to.boxPublic, JSON.stringify({ address: 'me@fastmail.com', pass: PASS, label: id, provider: 'fastmail', ...extra })) });
const kept = (dir) => loadConfig(dir).accounts;
const ops = (s, op) => s.view().filter((e) => e.op === op);

test('1. a helper that announces itself is offered with the key the space verified, and is waiting until the founder approves that key', async () => {
  const { A, devices: [H], sync } = await space(1), dir = empty();
  await pimPass(H, dir, deps); await sync();
  let h = helpersOf(A.view(), A.members(), trustOf(A));
  assert.deepEqual(h.map((x) => [x.dev, x.box, x.approved, x.rekeyed]), [[H.devicePub, H.boxPublic, false, false]]);
  approve(A, H); await sync();
  h = helpersOf(A.view(), A.members(), trustOf(A));
  assert.deepEqual([h[0].approved, h[0].rekeyed], [true, false]);
  assert.equal(approvals(A.view(), trustOf(A)).get(H.devicePub).box, H.boxPublic);
});

test('2. an announcement that names another device does not move where the password is sealed', async () => {
  const { A, devices: [H, G], sync } = await space(2), dir = empty();
  await pimPass(H, dir, deps); await sync();
  G.append('pim-helper=', { dev: H.devicePub, box: G.boxPublic, name: 'Not the helper' }); await sync();
  const seen = announced(A.view(), A.members(), trustOf(A)).filter((x) => x.dev === H.devicePub);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].box, H.boxPublic, 'the key is the one the space verified for that device, never the announcement\'s');
  assert.equal(seen[0].name, H.deviceName, 'and the name shown is the helper\'s own, not the impostor\'s');
  assert.notEqual(writerId(A.view().findLast((e) => e.op === 'pim-helper=').writer), H.devicePub.slice(0, 8));
});

test('3. an approval a guest wrote counts for nothing', async () => {
  const { A, devices: [H, G], sync } = await space(2);
  await sync();
  G.append('pim-ok=', { dev: G.devicePub, box: G.boxPublic, on: true });
  H.append('pim-ok=', { dev: H.devicePub, box: H.boxPublic, on: true }); await sync();
  assert.equal(approvals(A.view(), trustOf(A)).size, 0);
  assert.equal(approvals(G.view(), trustOf(G)).size, 0);
  approve(A, H); await sync();
  assert.deepEqual([...approvals(A.view(), trustOf(A)).keys()], [H.devicePub], 'only the founder\'s is taken');
});

test('4. a helper nobody approved takes nothing, not even from the founder', async () => {
  const { A, devices: [H], sync } = await space(1), dir = empty();
  await pimPass(H, dir, deps); await sync();
  await give(A, H, 'acct1'); await sync();
  const r = await pimPass(H, dir, deps);
  assert.equal(r.accounts.approved, false);
  assert.equal(r.accounts.added, 0);
  assert.deepEqual(kept(dir), []);
  assert.match(r.error, /waiting to be approved/);
});

test('5. a guest cannot put an account on an approved helper, or take one off', async () => {
  const { A, devices: [H, G], sync } = await space(2), dir = empty();
  await pimPass(H, dir, deps); await sync(); approve(A, H); await give(A, H, 'acct1'); await sync();
  assert.equal((await pimPass(H, dir, deps)).accounts.added, 1);
  await sync();
  G.append('pim-cred+', { id: 'evil', to: H.devicePub, label: 'evil', w: await G.sealFor(H.boxPublic, JSON.stringify({ address: 'x@fastmail.com', pass: 'attackerpass1', provider: 'fastmail' })) });
  G.append('pim-cred+', { id: 'acct1', to: H.devicePub, rm: true });
  G.append('pim-cred+', { id: 'evil2', to: H.devicePub, fwd: true, w: await G.sealFor(H.boxPublic, JSON.stringify({ address: 'y@fastmail.com', pass: 'attackerpass2', provider: 'fastmail' })) });
  await sync();
  const r = await pimPass(H, dir, deps);
  assert.equal(r.accounts.refused, 3);
  assert.deepEqual(kept(dir).map((a) => a.id), ['acct1'], 'nothing added, and the account it holds was not taken off');
  assert.ok(!ops(H, 'pim-acct=').some((e) => e.body.id === 'evil' || e.body.id === 'evil2'), 'a refused entry gets no answer written about it');
});

test('6. an approved helper passes the account on to one approved later, and the password is never in the log', async () => {
  const { A, devices: [H1, H2], sync } = await space(2), d1 = empty(), d2 = empty();
  await pimPass(H1, d1, deps); await pimPass(H2, d2, deps); await sync();
  approve(A, H1); await give(A, H1, 'acct1'); await sync();
  assert.equal((await pimPass(H1, d1, deps)).accounts.added, 1);
  assert.deepEqual(kept(d2), [], 'the second helper has nothing yet');
  approve(A, H2); await sync();
  assert.equal((await pimPass(H1, d1, deps)).shared, 1, 'the first helper passes it on');
  await sync();
  const r = await pimPass(H2, d2, deps);
  assert.equal(r.accounts.added, 1);
  const a = kept(d2)[0];
  assert.deepEqual([a.id, a.address, a.mail.pass, a.via], ['acct1', 'me@fastmail.com', PASS, 'space']);
  const passed = ops(A, 'pim-cred+').filter((e) => e.body.to === H2.devicePub);
  assert.equal(passed.length, 1);
  assert.equal(passed[0].body.fwd, true);
  assert.equal(passed[0].writer.split('.')[1], H1.devicePub.slice(0, 8), 'written by the first helper, not the founder');
  assert.ok(!JSON.stringify(A.view()).includes(PASS), 'the password is not in the log in the clear');
  await assert.rejects(A.openSealed(passed[0].body.w), 'the founder\'s own device cannot open what was sealed to the helper');
  assert.equal((await pimPass(H1, d1, deps)).shared, 0, 'passed on once');
  assert.equal((await pimPass(H2, d2, deps)).shared, 0, 'and not back to the one it came from');
});

test('7. an account is passed on to approved helpers only, and only if it arrived through the space', async () => {
  const { A, devices: [H1, H2], sync } = await space(2), d1 = empty(), d2 = empty();
  await pimPass(H1, d1, deps); await pimPass(H2, d2, deps); await sync();
  approve(A, H1); await give(A, H1, 'acct1'); await sync();
  putAccount(d1, { ...accountFrom({ address: 'hand@fastmail.com', pass: 'handmadepass1', provider: 'fastmail', id: 'byhand' }) });   // set up on this device by its own person
  const r = await pimPass(H1, d1, deps);
  assert.equal(r.shared, 0, 'a helper nobody approved is not offered the account');
  assert.ok(!ops(A, 'pim-cred+').some((e) => e.body.to === H2.devicePub));
  approve(A, H2); await sync();
  await pimPass(H1, d1, deps); await sync();
  assert.deepEqual(ops(A, 'pim-cred+').filter((e) => e.body.to === H2.devicePub).map((e) => e.body.id), ['acct1'], 'the one made by hand stays on its device');
});

test('8. an approval pins the key: the same device under another key is not trusted until approved again', async () => {
  const { A, devices: [H], sync } = await space(1), dir = empty();
  await pimPass(H, dir, deps); await sync();
  A.append('pim-ok=', { dev: H.devicePub, box: 'ab'.repeat(65), on: true }); await sync();
  assert.deepEqual(helpersOf(A.view(), A.members(), trustOf(A)).map((x) => [x.approved, x.rekeyed]), [[false, true]]);
  await give(A, H, 'acct1'); await sync();
  assert.equal((await pimPass(H, dir, deps)).accounts.approved, false, 'the helper itself checks that its key is the approved one');
  assert.deepEqual(kept(dir), []);
});

test('9. taking the approval back makes a helper forget what the space gave it, and keep what its own person set up', async () => {
  const { A, devices: [H], sync } = await space(1), dir = empty();
  await pimPass(H, dir, deps); await sync(); approve(A, H); await give(A, H, 'acct1'); await sync();
  await pimPass(H, dir, deps);
  putAccount(dir, accountFrom({ address: 'hand@fastmail.com', pass: 'handmadepass1', provider: 'fastmail', id: 'byhand' }));
  assert.deepEqual(kept(dir).map((a) => a.id).sort(), ['acct1', 'byhand']);
  approve(A, H, false); await sync();
  const r = await pimPass(H, dir, deps);
  assert.deepEqual([r.accounts.approved, r.accounts.removed], [false, 1]);
  assert.deepEqual(kept(dir).map((a) => a.id), ['byhand']);
  assert.equal(approvals(A.view(), trustOf(A)).size, 0);
});

test('10. a removed account is not passed on, and does not come back from a late copy', async () => {
  const { A, devices: [H1, H2], sync } = await space(2), d1 = empty(), d2 = empty();
  await pimPass(H1, d1, deps); await pimPass(H2, d2, deps); await sync();
  approve(A, H1); approve(A, H2); await give(A, H1, 'acct1'); await sync();
  await pimPass(H1, d1, deps);
  A.append('pim-cred+', { id: 'acct1', to: H1.devicePub, rm: true });
  A.append('pim-cred+', { id: 'acct1', to: H2.devicePub, rm: true }); await sync();
  assert.equal((await pimPass(H1, d1, deps)).shared, 0, 'nothing is passed on for an account that was taken off');
  await sync();
  const r = await pimPass(H2, d2, deps);
  assert.equal(r.accounts.added, 0);
  assert.deepEqual(kept(d2), []);
  assert.deepEqual(kept(d1), []);
});

test('11. what a helper keeps can be made into what the page sealed, for every kind of account', () => {
  const kinds = [
    { address: 'me@fastmail.com', pass: 'abcdefghijklmnop', provider: 'fastmail', label: 'Personal' },
    { address: 'me@own.org', pass: 'secretsecret', label: 'Own', imap: { host: 'mail.own.org', port: 993 }, smtp: { host: 'mail.own.org', port: 587 }, dav: { url: 'https://dav.own.org/', user: 'me', pass: 'davpass1234' } },
    { address: 'me@cal.org', pass: 'calpass1234', label: 'Calendar', calOnly: true, dav: { url: 'https://cal.org/dav/' } },
  ];
  for (const spec of kinds) {
    const a = accountFrom({ ...spec, id: 'x1' });
    assert.deepEqual(accountFrom({ ...specOf(a), id: 'x1' }), a, spec.label);
  }
});
