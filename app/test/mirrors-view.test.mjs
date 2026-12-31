// The Devices page lists the founder's mirrors, which of them are marked always-on, and the relays among its routes.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const mk = () => ({ name: 'home', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false });
const opened = [], servers = [];
after(async () => { for (const s of opened) s.close(); for (const s of servers) await s.close(); });
const open = async (o) => { const s = await openSpace(o); opened.push(s); return s; };
const round = async (...all) => { for (let i = 0; i < 3; i++) for (const s of all) { await s.settle(); await s.syncOnce(); } };

async function family() {
  const relay = await startRelay(); servers.push(relay);
  const kept = mk(), owner = await open(kept);
  const mirrorLink = await owner.mirrorLink({ routes: [`relay:${relay.url}`] });
  const mirror = await open({ ...mk(), join: mirrorLink });
  const editor = await open({ ...mk(), join: await owner.share() });
  await round(mirror, editor, owner);
  const m = () => owner.devices().find((d) => d.mirror), e = () => owner.devices().find((d) => !d.mirror);
  return { relay, kept, owner, mirror, editor, m, e };
}

test('a mirror is listed, unmarked until the founder marks it, and the mark can be taken back', async () => {
  const { owner, m } = await family();
  assert.equal(m().alwaysOn, false);
  const entry = owner.markAlwaysOn(m().pub, true);
  assert.equal(m().alwaysOn, true);
  owner.markAlwaysOn(m().pub, false);
  assert.equal(m().alwaysOn, false);
  owner.markAlwaysOn(m().pub, true);
  assert.equal(m().alwaysOn, true);
  await entry; assert.ok(!owner.view().some((e) => e.op === 'dev='), 'the mark is under seal, not in the clear');
});

test('a retract of the sealed mark by somebody else changes nothing: only the maker takes it back', async () => {
  const { owner, editor, m } = await family();
  await owner.markAlwaysOn(m().pub, true); await round(owner, editor);
  for (const e of editor.raw().filter((x) => x.kind === 'own')) editor.append('retract', { of: e.id, why: 'undo' });
  await round(editor, owner); assert.equal(m().alwaysOn, true);
  await owner.markAlwaysOn(m().pub, false); assert.equal(m().alwaysOn, false);
});

test('the mark is still there when the founder opens the space again', async () => {
  const { owner, kept, m } = await family();
  owner.markAlwaysOn(m().pub, true);
  await owner.settle();
  owner.close();
  const again = await open(kept);
  assert.equal(again.devices().find((d) => d.mirror).alwaysOn, true);
});

test('only a mirror can be marked, only by the founder, and another device\'s mark is not counted', async () => {
  const { owner, mirror, editor, m, e } = await family();
  assert.throws(() => owner.markAlwaysOn(e().pub, true), /not a linked mirror/);
  assert.throws(() => editor.markAlwaysOn(m().pub, true), /made the space/);
  assert.throws(() => mirror.markAlwaysOn(m().pub, true), /made the space/);
  editor.append('dev=', { device: m().pub, alwaysOn: true });
  await round(editor, owner);
  assert.equal(m().alwaysOn, false);
});

