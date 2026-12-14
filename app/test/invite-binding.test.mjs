// An invitation says who sent it, and the seal must agree. Found 2026-12-14 (exploratory, one run): a sealed invitation was bound only to the device
// it was for, so any member could copy another member's sealed invitation from the log and post it again under its own name, with a new id or another
// purpose; the device it was for listed it twice, once as from the member who copied it.
// Falsifiers: a copy re-posted by another member, under any id or purpose, is not listed; the original is, as from the one who sealed it; an honest
// invitation from any member is listed as from that member; one sealed to another device does not open. A link sealed bare (the shape before
// invitations were bound) says nothing about who sent it and is not listed: such an invitation is sent again.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const opened = [], relays = [];
test.after(async () => { for (const sp of opened) sp.close(); for (const r of relays) await r.close(); });
const open = async (extra = {}) => { const sp = await openSpace({ name: 'eodb', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, ...extra }); opened.push(sp); return sp; };

async function three() {
  const r = await startRelay({ port: 0 }); relays.push(r);
  const F = await open(); F.append('ws+', { id: 'w1', name: 'W' }); await F.settle();
  const link = await F.share({ routes: [`relay:${r.url}`] }); await F.settle(); await F.syncOnce();
  const M = await open({ join: link }), X = await open({ join: link });
  const all = [F, M, X], sync = async () => { for (let i = 0; i < 4; i++) for (const s of all) { await s.settle(); await s.syncOnce(); } };
  await sync();
  return { F, M, X, sync };
}
const who = (inv, F, M) => (inv.by.startsWith(F.devicePub.slice(0, 8)) ? 'F' : inv.by.includes(M.devicePub.slice(0, 8)) ? 'M' : inv.by);

test('a member who re-posts another member\'s sealed invitation, under any id or purpose, gets nothing listed; the original and honest ones are', async () => {
  const { F, M, X, sync } = await three();
  await F.sealInvite(X.devicePub, 'LINK-MADE-BY-F', 'dm', { allowUnverified: true }); await sync();
  const orig = M.raw().find((e) => e.kind === 'sealed-invite' && e.body && e.body.to === X.devicePub);
  assert.ok(orig, 'control: the member sees the sealed invitation in its copy of the log');
  M.append('sinv+', { id: globalThis.crypto.randomUUID(), to: X.devicePub, purpose: 'dm', sealed: orig.body.sealed });
  M.append('sinv+', { id: orig.body.id, to: X.devicePub, purpose: 'oversight', sealed: orig.body.sealed });
  M.append('sinv+', { id: globalThis.crypto.randomUUID(), to: X.devicePub, purpose: 'oversight', sealed: orig.body.sealed });
  await M.sealInvite(X.devicePub, 'LINK-MADE-BY-M', 'dm', { allowUnverified: true });
  await M.sealInvite(F.devicePub, 'FOR-F-ONLY', 'dm', { allowUnverified: true });
  await sync();
  const got = (await X.invitesForMe()).map((i) => `${who(i, F, M)} ${i.purpose} ${i.link}`).sort();
  assert.deepEqual(got, ['F dm LINK-MADE-BY-F', 'M dm LINK-MADE-BY-M']);
  const forF = (await F.invitesForMe()).map((i) => `${who(i, F, M)} ${i.purpose} ${i.link}`);
  assert.deepEqual(forF, ['M dm FOR-F-ONLY'], 'control: the device it was sealed to lists it');
});

test('a link sealed bare, with nothing in it to say who sent it, is not listed', async () => {
  const { M, X, sync } = await three();
  M.append('sinv+', { id: globalThis.crypto.randomUUID(), to: X.devicePub, purpose: 'dm', sealed: await M.sealFor(X.boxPublic, 'BARE-LINK') });
  await sync();
  assert.deepEqual((await X.invitesForMe()).map((i) => i.link), []);
});
