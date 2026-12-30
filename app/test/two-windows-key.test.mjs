// two-windows-key.test.mjs: one device has a space open twice (two tabs, or a shared folder's frame and the page around it). Someone is taken out in one: the other must not go on writing under the key they hold.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';

const cells = JSON.parse(fs.readFileSync(new URL('../vendor/pharos/cells.json', import.meta.url), 'utf8'));
const disk = () => ({ backend: B.memoryBackend(), blobBackend: B.memoryBackend() });
const open = (o) => openSpace({ name: 'f', cells, autosync: false, ...o });
const titles = (s) => s.view().filter((e) => e.op === 'doc+').map((e) => e.body.title).sort();
const say = async (s, t) => { s.append('doc+', { id: t, title: t, kind: 'note' }); await s.settle(); await s.syncOnce().catch(() => {}); };

async function three() {
  const relay = await startRelay({ port: 0 }), mine = disk(), one = await open(mine), link = await one.share({ routes: [`relay:${relay.url}`], edit: true });
  const out = await open({ ...disk(), join: link }), stays = await open({ ...disk(), join: link }), all = [one, out, stays];
  for (let i = 0; i < 4; i++) for (const s of all) { await s.settle(); await s.syncOnce(); }
  const two = await open(mine); await two.syncOnce();
  return { one, two, out, stays, mine, end: async () => { for (const s of [...all, two]) s.close(); await relay.close(); } };
}
const settle = async (...all) => { for (let i = 0; i < 4; i++) for (const s of all) await s.syncOnce().catch(() => {}); };

test('taken out in one window: what the other window writes afterwards does not reach them, and does reach whoever stays', async () => {
  const w = await three();
  try {
    await say(w.two, 'before'); await settle(w.out); assert.ok(titles(w.out).includes('before'), 'control: the second window reached them until then');
    await w.one.removeDevices([w.out.devicePub]); await say(w.one, 'one after'); await say(w.two, 'two after'); await settle(w.one, w.two, w.out, w.stays);
    assert.ok(!titles(w.out).includes('one after')); assert.ok(!titles(w.out).includes('two after'), 'the window that was left behind');
    for (const s of [w.one, w.two, w.stays]) assert.ok(['before', 'one after', 'two after'].every((t) => titles(s).includes(t)), titles(s).join());
  } finally { await w.end(); }
});

test('the window left behind does not save the old key over the new one: opened again, the space is under the new key', async () => {
  const w = await three();
  try {
    await w.one.removeDevices([w.out.devicePub]); await say(w.two, 'two after'); await settle(w.two, w.one);
    const again = await open(w.mine); await say(again, 'after a restart'); await settle(again, w.stays, w.out); again.close();
    assert.ok(!titles(w.out).includes('after a restart')); assert.ok(titles(w.stays).includes('after a restart'));
  } finally { await w.end(); }
});

test('then the second window takes someone out: the first follows it in turn', async () => {
  const w = await three();
  try {
    await w.one.removeDevices([w.out.devicePub]); await w.two.removeDevices([w.stays.devicePub]); await say(w.one, 'alone'); await settle(w.one, w.two, w.stays, w.out);
    assert.ok(!titles(w.stays).includes('alone')); assert.ok(!titles(w.out).includes('alone')); assert.ok(titles(w.two).includes('alone'));
  } finally { await w.end(); }
});
