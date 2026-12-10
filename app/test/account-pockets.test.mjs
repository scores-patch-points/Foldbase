// An account's revocation reaching a pocket (account-pockets.mjs): M1's gate on real spaces, not on records alone.
// Add a second device, revoke it in the account, and the pocket the account founded takes it out: it gets nothing new, nothing it writes counts, and a device that is
// not the person's carries on.
// What would show it wrong: a revoked device still receiving what the pocket writes next; an entry it writes after counting; a device that is not in the account removed
// along with it; a device that did not found the pocket pretending to remove one; a revoked device acting for the account; a key that signs any statement it is handed;
// anything of the account (a device key, the account id) turning up in a pocket's log.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as I from '../vendor/pharos/identity-pure.mjs';
import * as H from '../../hyphae/index.mjs';
import { bindNode, revokedIn, enforce } from '../account-pockets.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const relays = [], spaces = [];
test.after(async () => { for (const s of spaces) s.close(); for (const r of relays) await r.close(); });
const open = async (extra = {}) => { const s = await openSpace({ name: 'eodb', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, ...extra }); spaces.push(s); return s; };
const names = (s) => s.view().filter((e) => e.op === 'ws+').map((e) => e.body.name);
const write = (s, n) => s.append('ws+', { id: n.replace(/ /g, '-'), name: n });

/** a pocket founded by the person's phone F, joined by their laptop L and by a friend's device K; the account has the phone and the laptop, bound to their nodes here */
async function pocket() {
  const rl = await startRelay({ port: 0 }); relays.push(rl);
  const F = await open({ passphrase: 'pw', iterations: 1000 }), link = await F.share({ routes: [`relay:${rl.url}`] }); await F.settle();
  const L = await open({ join: link, passphrase: 'pw2', iterations: 1000 }), K = await open({ join: link, passphrase: 'pw3', iterations: 1000 });
  const all = [F, L, K], sync = async () => { for (let r = 0; r < 3; r++) for (const s of all) await s.syncOnce(); };
  const phone = I.generateKey(), laptop = I.generateKey();
  const found = H.found(phone);
  const add = H.add([found], phone, { node: laptop.pub, proof: H.consent(found.id, phone.pub, laptop) });
  let log = [found, add]; log.push(bindNode(F, log, phone)); log.push(bindNode(L, log, laptop));
  await sync();
  return { F, L, K, sync, phone, laptop, log, state: () => H.fold(log) };
}

test('1. THE GATE on a real pocket: revoke the laptop in the account, and the pocket the phone founded takes it out', async () => {
  const p = await pocket(), { F, L, K, sync } = p;
  assert.deepEqual([...p.state().pocketNodes.keys()].sort(), [F.devicePub, L.devicePub].sort());
  assert.deepEqual(revokedIn(F, p.state()), []);
  assert.deepEqual(await enforce(F, p.state()), { removed: [], askFounder: [] }, 'nothing revoked, nothing removed');

  write(L, 'from laptop'); await sync();
  assert.ok(names(F).includes('from laptop') && names(K).includes('from laptop'), 'while it belongs, the laptop writes like any device');

  p.log.push(H.revoke(p.log, p.phone, p.laptop));                                   // the person's one step, in the account
  assert.deepEqual(revokedIn(F, p.state()).map((d) => d.pub), [L.devicePub]);
  assert.deepEqual(await enforce(F, p.state()), { removed: [L.devicePub], askFounder: [] });
  assert.deepEqual(F.devices().map((d) => d.pub).sort(), [K.devicePub], 'the friend\'s device is not the laptop, and stays');

  write(F, 'after revoke'); write(L, 'laptop after'); await sync();
  assert.ok(names(K).includes('after revoke'), 'those who stay receive new work');
  assert.ok(!names(L).includes('after revoke'), 'the laptop receives nothing new');
  assert.ok(!names(F).includes('laptop after') && !names(K).includes('laptop after'), 'and what it writes now counts for nobody');
  assert.ok(names(F).includes('from laptop'), 'what it wrote while it belonged stays: the pocket vouched for it');
  assert.deepEqual(await enforce(F, p.state()), { removed: [], askFounder: [] }, 'again: nothing left to do');
});

test('2. a device that did not found the pocket cannot remove anyone, and says whom to ask', async () => {
  const p = await pocket(), { K } = p;
  p.log.push(H.revoke(p.log, p.phone, p.laptop));
  // K is the friend's device, so it has no account here: it is handed the state to read, and does not act on it
  const r = await enforce(K, p.state());
  assert.deepEqual(r.removed, []);
  assert.deepEqual(r.askFounder, [p.L.devicePub]);
});

test('3. a revoked device does not act for the account', async () => {
  const p = await pocket(), { L } = p;
  p.log.push(H.revoke(p.log, p.phone, p.laptop));
  const r = await enforce(L, p.state());
  assert.deepEqual([r.removed, r.askFounder], [[], []]); assert.match(r.refused, /itself revoked/);
});

test('4. a pocket key signs a binding to a device and nothing else', async () => {
  const p = await pocket(), { F } = p, acct = p.state().acct, device = p.phone.pub;
  const good = H.bindText(acct, device, F.devicePub);
  assert.ok(F.signBinding(good));
  for (const [why, text] of [
    ['another key', H.bindText(acct, device, p.L.devicePub)],
    ['another tag', good.replace('hyphae-account-bind/1', 'pharos-sig/1')],
    ['an extra line', `${good}\nand more`],
    ['a pharos capability text', `pharos-cap/1\nlog\n${F.devicePub}\nguest.*\n*\nread,write,grant\n\n`],
    ['a non-hex account', H.bindText('not-hex', device, F.devicePub)],
    ['nothing', ''],
  ]) assert.throws(() => F.signBinding(text), (e) => e.code === 'NOT_A_BINDING', why);
});

test('5. nothing of the account is in the pocket: no device key, no account id, no binding', async () => {
  const p = await pocket(), { F, L, K } = p, st = p.state();
  write(F, 'hello'); await p.sync();
  for (const s of [F, L, K]) {
    const dump = JSON.stringify(s.view()) + JSON.stringify(s.viewAll());
    for (const secret of [p.phone.pub, p.laptop.pub, st.acct]) assert.equal(dump.includes(secret), false);
  }
  assert.ok(st.pocketNodes.has(F.devicePub), 'yet the account knows which node here is its own');
});

test('6. a revoked device cannot bind a node to the account', async () => {
  const p = await pocket(), extra = await open({ passphrase: 'pw9', iterations: 1000 });
  p.log.push(H.revoke(p.log, p.phone, p.laptop));
  assert.throws(() => bindNode(extra, p.log, p.laptop), (e) => e.code === 'NOT_ACTIVE');
  assert.ok(bindNode(extra, p.log, p.phone), 'while the phone, still active, can');
});
