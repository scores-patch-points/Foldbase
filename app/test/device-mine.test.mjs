// A person's own devices, and who may approve the helper that holds their mail (engine markMine, pim-trust.mjs, pim.mjs).
// The rule being tested: only the maker's own word makes a device "mine", and only after that device's code was compared; a device that merely joined (a person invited,
// or a link that leaked) is never one, so it cannot approve a helper or hand it an account. And a space for other people too holds no one's mail: whoever joins reads all of it.
// What would show it wrong: a guest naming itself; a device named without its code compared; an approval from a device that is no longer named still counting; a named
// device's approval not counting; a space that already holds mail being opened to others; a helper reading mail into a space that is for others.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import { pimPass, loadConfig } from '../pim.mjs';
import { approvals, helpersOf, ownedPubs } from '../pim-trust.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const dirs = [], relays = [], spaces = [];
test.after(async () => { for (const s of spaces) s.close(); for (const r of relays) await r.close(); for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
const open = async (extra = {}) => { const s = await openSpace({ name: 'eodb', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, ...extra }); spaces.push(s); return s; };
const empty = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'mine-')); dirs.push(d); return d; };
const PASS = 'abcdefghijklmnop';
const deps = { claimWaitMs: 20, imapCheck: async () => {}, smtpCheck: async () => {}, imapFetch: async () => ({ uidValidity: 1, messages: [] }), smtpSend: async () => ({ accepted: true, status: '250', messageId: 'x@x' }) };

/** the maker A, and `n` devices that joined from its link (all of them write as guests, like a phone, a person invited, or a helper) */
async function space(n) {
  const rl = await startRelay({ port: 0 }); relays.push(rl);
  const A = await open({ passphrase: 'pw', iterations: 1000 }), link = await A.share({ routes: [`relay:${rl.url}`] }); await A.settle();
  const joined = []; for (let i = 0; i < n; i++) joined.push(await open({ join: link, passphrase: `pw${i + 2}`, iterations: 1000 }));
  const all = [A, ...joined], sync = async () => { for (let r = 0; r < 3; r++) for (const s of all) await s.syncOnce(); };
  await sync();
  return { A, devices: joined, sync };
}
const nameIt = async (A, D) => { assert.equal(await A.verifyMember(D.devicePub, await D.myCode()), true, 'the code that device shows is the one compared'); return A.markMine(D.devicePub, true); };
const approveBy = (who, H, on = true) => { const m = who.members().find((x) => x.pub === H.devicePub); who.append('pim-ok=', { dev: H.devicePub, box: m.box, on }); };
const give = async (who, to, id) => who.append('pim-cred+', { id, to: to.devicePub, label: id, w: await who.sealFor(to.boxPublic, JSON.stringify({ address: 'me@fastmail.com', pass: PASS, label: id, provider: 'fastmail' })) });

test('1. the maker is mine; a device that joined is not, and no one can name itself', async () => {
  const { A, devices: [N], sync } = await space(1);
  assert.deepEqual(A.members().filter((m) => m.mine).map((m) => m.pub), [A.devicePub]);
  assert.deepEqual(N.members().filter((m) => m.mine).map((m) => m.pub), [A.devicePub], 'a joined device sees the maker as the only one');
  N.append('dev=', { device: N.devicePub, mine: true }); await sync();   // a guest writing its own mark
  assert.equal(A.members().find((m) => m.pub === N.devicePub).mine, false, 'what a guest wrote about itself counts for nothing');
  assert.equal(N.members().find((m) => m.self).mine, false);
  assert.throws(() => N.markMine(N.devicePub, true), (e) => e.code === 'NOT_FOUNDER', 'a joined device cannot name devices');
});

test('2. a device is named only after its code was compared, and only by the maker', async () => {
  const { A, devices: [N], sync } = await space(1);
  assert.throws(() => A.markMine(N.devicePub, true), (e) => e.code === 'UNVERIFIED', 'its code was not compared');
  assert.equal(await A.verifyMember(N.devicePub, 'wrong code, not its own'), false);
  assert.throws(() => A.markMine(N.devicePub, true), (e) => e.code === 'UNVERIFIED', 'a wrong code does not count');
  await nameIt(A, N); await sync();
  assert.equal(A.members().find((m) => m.pub === N.devicePub).mine, true);
  assert.equal(N.members().find((m) => m.self).mine, true, 'the device sees that it is named: the maker\'s entry is what counts');
  assert.throws(() => A.markMine(A.devicePub, true), (e) => e.code === 'NO_SUCH_MEMBER', 'the maker is mine already');
});

test('3. an approval from a named device counts; one from a device that joined, or was named then un-named, does not', async () => {
  const { A, devices: [N, G, H], sync } = await space(3), dir = empty();
  await pimPass(H, dir, deps); await sync();
  approveBy(G, H); await sync();   // G joined and was never named
  assert.equal(approvals(A.view(), ownedPubs(A.members())).size, 0, 'a device that merely joined cannot approve a helper');
  await nameIt(A, N); await sync();
  approveBy(N, H); await sync();
  assert.deepEqual([...approvals(A.view(), ownedPubs(A.members())).keys()], [H.devicePub], 'a device the maker named can');
  assert.equal(helpersOf(A.view(), A.members())[0].approved, true);
  assert.equal(helpersOf(H.view(), H.members())[0].approved, true, 'and the helper itself sees it');
  A.markMine(N.devicePub, false); await sync();
  assert.equal(approvals(A.view(), ownedPubs(A.members())).size, 0, 'once it is not named, what it approved stops counting');
  assert.equal(helpersOf(A.view(), A.members())[0].approved, false);
});

test('4. a helper takes an account from a named device, and not from one that only joined', async () => {
  const { A, devices: [N, G, H], sync } = await space(3), dir = empty();
  await pimPass(H, dir, deps); await sync();
  await nameIt(A, N); await sync();
  approveBy(N, H); await sync();
  await give(G, H, 'from-a-stranger'); await sync();
  let r = await pimPass(H, dir, deps);
  assert.equal(loadConfig(dir).accounts.length, 0, 'an account a joined device sent is not taken');
  assert.equal(r.accounts.refused, 1);
  await give(N, H, 'mine'); await sync();
  r = await pimPass(H, dir, deps);
  assert.deepEqual(loadConfig(dir).accounts.map((a) => a.id), ['mine'], 'one a named device sent is');
});

test('5. a space that holds mail is never opened to other people; one that holds none can be', async () => {
  const { A, devices: [H], sync } = await space(1), dir = empty();
  await pimPass(H, dir, deps); await sync();
  approveBy(A, H); await sync(); await give(A, H, 'mine'); await sync(); await pimPass(H, dir, deps); await sync();
  assert.equal(A.audience(), 'me');
  await assert.rejects(() => A.setAudience('others'), (e) => e.code === 'HOLDS_MAIL', 'it already holds an account\'s sign-in and status');
  assert.equal(A.audience(), 'me', 'and nothing was changed');
  const { A: B2 } = await space(0);
  assert.equal(await B2.setAudience('others'), 'others', 'a space with no mail in it can be for others');
  assert.equal(await B2.setAudience('me'), 'me');
});

test('6. in a space that is for others, a helper keeps out: no account taken, no mail read', async () => {
  const { A, devices: [H], sync } = await space(1), dir = empty();
  await pimPass(H, dir, deps); await sync();
  approveBy(A, H); await sync();
  await A.setAudience('others'); await sync();
  await give(A, H, 'mine'); await sync();
  const r = await pimPass(H, dir, { ...deps, imapFetch: async () => { throw new Error('read mail in a space for others'); } });
  assert.match(r.error, /for other people/);
  assert.equal(loadConfig(dir).accounts.length, 0);
  assert.equal(H.view().filter((e) => e.op === 'mail+').length, 0);
});
