// A device on an older version meets entries a newer one wrote: it keeps them, passes them on, does not show them, and says so (report().newer) instead of leaving them out without a word.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { openSpace } from '../engine.mjs';
import { APP_KINDS } from '../kinds.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import { startRelay } from '../relay.mjs';
import vm from 'node:vm';
import * as SEAL from '../keys/seg-figure/sealed.mjs';

const cells = JSON.parse(fs.readFileSync(new URL('../vendor/pharos/cells.json', import.meta.url), 'utf8'));
const open = (o = {}) => openSpace({ name: 'eodb', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, extend: [], ...o });
const TOMORROW = [...APP_KINDS, { op: 'hologram+', kind: 'hologram', cell: 'INS·Figure', addr: (b) => `hologram:${b.id}` }];

test('an entry kind from a newer version is held, counted and passed on, never shown and never silent', async (t) => {
  const relay = await startRelay({ port: 0 }); t.after(() => relay.close());
  const newer = await open({ kinds: TOMORROW }), link = await newer.share({ routes: [`relay:${relay.url}`] });
  const old = await open({ join: link });
  assert.equal(old.report().newer, 0, 'nothing strange yet');
  newer.append('ws+', { id: 'w1', name: 'plain' }); newer.append('hologram+', { id: 'x1', of: 'tomorrow' });
  await newer.settle(); await newer.syncOnce(); await old.syncOnce();
  assert.deepEqual(old.view().filter((e) => e.op === 'ws+').map((e) => e.body.name), ['plain']);
  assert.equal(old.view().some((e) => e.body && e.body.of === 'tomorrow'), false);
  assert.equal(old.report().newer, 1, 'one kind it does not know');
  // updated: the same entries, read with the newer table
  const third = await open({ join: link, kinds: TOMORROW }); await third.syncOnce();
  assert.equal(third.view().filter((e) => e.op === 'hologram+').length, 1); assert.equal(third.report().newer, 0);
  for (const s of [newer, old, third]) s.close();
});

test('a file sealed by a later version is counted as newer; a wrong key or a damaged one is not', async () => {
  const key = SEAL.newKey(), sealed = await SEAL.seal(SEAL.pack('text/plain', new Uint8Array(40)), key, 'f'), was = SEAL.newerSeen();
  assert.equal(await SEAL.open(sealed, SEAL.newKey(), 'f'), null); assert.equal(SEAL.newerSeen(), was);
  sealed[0] = SEAL.VERSION + 1; assert.equal(await SEAL.open(sealed, key, 'f'), null); assert.equal(SEAL.newerSeen(), was + 1);
});

test('the page looks once, however much newer data comes in and however often it is read again', async () => {
  const page = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8'), at = page.indexOf('let NEWER_SAID'), fn = page.slice(at, page.indexOf('const phone=()=>', at));
  let newer = 0, looks = 0; const ctx = vm.createContext({ ENGINE: { report: () => ({ newer }) }, EODB_VERSIONS: { running: async () => ({ sha: 'a' }), pin: async () => null }, window: { EODB_CHECK: async () => { looks++; return false; } } });
  vm.runInContext(`${fn};globalThis.see=newerSeen`, ctx); await ctx.see(); assert.equal(looks, 0); for (newer = 1; newer < 50; newer++) await ctx.see(); assert.equal(looks, 1);
});

test('the desktop app, which updates itself, is told to look and asks the person for nothing; one that cannot still says so', async () => {
  const page = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8'), at = page.indexOf('let NEWER_SAID'), fn = page.slice(at, page.indexOf('const phone=()=>', at));
  for (const [keeps, bars] of [[true, 0], [false, 1]]) {
    let looks = 0; const added = [], host = { update: async () => { looks++; return keeps; } };
    const ctx = vm.createContext({ ENGINE: { report: () => ({ newer: 1 }) }, EODB_VERSIONS: { running: async () => ({ sha: 'a', installed: true }), pin: async () => null }, foldbaseHost: host, window: { foldbaseHost: host }, document: { getElementById: () => null, createElement: () => ({}), body: { appendChild: (b) => added.push(b) } } });
    vm.runInContext(`${fn};globalThis.see=newerSeen`, ctx); await ctx.see(); assert.equal(looks, 1); assert.equal(added.length, bars);
  }
});
