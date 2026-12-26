// desktop/updates.cjs: it runs the updater, records the answer, reads it back, and puts it in words. The updater here is a stand-in that prints one line, as update.mjs does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import vm from 'node:vm';
import { createRequire } from 'node:module';
const { createUpdates, oldShell, TYPED, PAGE_SAFE } = createRequire(import.meta.url)('../../desktop/updates.cjs');

const SHA = 'a4b3f8713d434ea482a5255f484008a98bdc75f2';
function setup(stub) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fb-upd-'));
  if (stub !== null) fs.writeFileSync(path.join(dir, 'update.mjs'), stub);
  fs.writeFileSync(path.join(dir, 'VERSION'), `${SHA}\n`);
  return { dir, u: createUpdates({ fs, path, spawn, execPath: process.execPath, dir }) };
}
const printing = (o) => `console.log(${JSON.stringify(JSON.stringify(o))});`;

test('there is nothing to check where there is no updater (a run from the source)', () => {
  const { u } = setup(null);
  assert.equal(u.available(), false);
});

test('the version is the first seven characters of VERSION', () => {
  const { u } = setup(printing({ status: 'current' }));
  assert.equal(u.short(), 'a4b3f87');
});

test('a check returns the updater\'s answer and records it, and last() reads it back', async () => {
  const { u } = setup(printing({ status: 'updated', from: SHA, to: 'b'.repeat(40) }));
  const r = await u.check();
  assert.equal(r.status, 'updated');
  const seen = u.last();
  assert.equal(seen.status, 'updated');
  assert.equal(seen.to, 'b'.repeat(40));
});

test('an updater that prints nothing readable is a failure that says so, not a hang or a throw', async () => {
  const { u } = setup('console.log("not json");');
  const r = await u.check();
  assert.equal(r.status, 'failed');
  assert.match(r.why, /did not answer/);   // regex-ok: a test's check of our own message, not language
});

test('an updater that crashes is a failure too', async () => {
  const { u } = setup('process.exit(3);');
  assert.equal((await u.check()).status, 'failed');
});

test('every answer has words the person can read, and only an update asks for a restart', () => {
  const { u } = setup(printing({ status: 'current' }));
  const said = Object.fromEntries(['current', 'updated', 'offline', 'skipped', 'busy', 'failed'].map((status) => [status, u.say({ status, to: 'c'.repeat(40), why: 'because' })]));
  assert.equal(said.updated.restart, true);
  for (const k of ['current', 'offline', 'skipped', 'busy', 'failed']) assert.equal(said[k].restart, false, k);
  assert.ok(said.offline.text.includes('a4b3f87'), 'offline names the version still in use');
  assert.ok(said.failed.text.includes('because'), 'a failure says why');
});

test('last() is null before any check, and skips lines that are not answers', () => {
  const { dir, u } = setup(printing({ status: 'current' }));
  assert.equal(u.last(), null);
  fs.writeFileSync(path.join(dir, 'update.log'), '2026-12-17T00:00:00.000Z {"status":"offline","why":"x"}\n2026-12-17T00:01:00.000Z not json\n');
  assert.equal(u.last().status, 'offline');
});

test('the repeating check calls back only when a new copy was put in place', async () => {
  const { u } = setup(printing({ status: 'current' }));
  let called = 0;
  const stop = u.every(() => { called++; }, 20);
  await new Promise((r) => setTimeout(r, 250));
  stop();
  assert.equal(called, 0);
});

test('a new copy on the disk is started once nobody is at the window and nothing typed would be lost, whoever put it there', async () => {
  const { dir, u } = setup(printing({ status: 'current' }));
  let away = 0, safe = false, restarts = 0;
  const k = u.keep({ away: () => away, safe: async () => safe, restart: () => { restarts++; }, lookMs: 1e9, tryMs: 1e9 });
  await k.look(); assert.equal(restarts, 0, 'nothing new');
  fs.writeFileSync(path.join(dir, 'VERSION'), 'e'.repeat(40));   // the launcher, pressed again while the app was open
  assert.equal(u.waiting(), true);
  await k.look(); assert.equal(restarts, 0, 'the person is at it');
  away = 9e8; await k.look(); assert.equal(restarts, 0, 'something typed is still there');
  safe = true; await k.look(); await k.look(); assert.equal(restarts, 1, 'once');
  k.stop();
});

test('an Electron a whole number behind what the code was made for is old; a newer or the same one is not', () => {
  assert.equal(oldShell('43.1.0', '^45.7.0'), true); assert.equal(oldShell('45.0.0', '^45.7.0'), false); assert.equal(oldShell('46.0.0', '^45.7.0'), false); assert.equal(oldShell('45.7.0', undefined), false);
});

test('what is asked of a tab: something typed counts, what a page came with does not', () => {
  const ask = (fields, active = null) => vm.runInNewContext(TYPED, { document: { activeElement: active, querySelectorAll: () => fields } });
  assert.equal(ask([{ type: 'text', value: 'a', defaultValue: 'a' }, { type: 'checkbox', value: 'on', defaultValue: '' }]), false);
  assert.equal(ask([{ type: 'textarea', value: 'a letter', defaultValue: '' }]), true); assert.equal(ask([], { isContentEditable: true }), true);
  assert.equal(vm.runInNewContext(PAGE_SAFE(1000), {}), false, 'a page still on its way in is not interrupted');
  assert.equal(vm.runInNewContext(PAGE_SAFE(1000), { updateSafe: () => true, askedAgain: () => 3600000 }), false, 'nor is a password asked for too soon');
  assert.equal(vm.runInNewContext(PAGE_SAFE(4e6), { updateSafe: () => true, askedAgain: () => 3600000 }), true);
});
