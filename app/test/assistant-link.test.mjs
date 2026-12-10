// A link made for assistants: view only unless asked, the devices that come in by it are known, and each can be cut off without losing the others.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace, parseJoin } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';

const cells = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const opened = []; let relay;
after(async () => { for (const s of opened) s.close(); await relay?.close(); });
const open = async (join) => { const s = await openSpace({ name: 'home', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, join }); opened.push(s); return s; };
const names = (s) => s.view().filter((e) => e.op === 'ws+').map((e) => e.body.name);
const assistants = (F) => F.devices().filter((d) => d.assistant);
// after a key change a device takes the news in one pass and reads with the new key in the next
const catchUp = async (...spaces) => { for (const s of spaces) { await s.syncOnce(); await s.syncOnce(); } };

test('assistant links: told apart, cut off one at a time, withdrawn with sharing', async () => {
  relay = await startRelay({ port: 0 });
  const routes = [`relay:${relay.url}`];
  const F = await open(); F.append('ws+', { id: 'w1', name: 'a' });
  assert.equal(F.assistantOffered, false);
  const view = await F.assistantLink({ routes });
  assert.ok(view.startsWith('eodb-join:3:'), 'view only unless asked');
  assert.equal(await F.assistantLink({ routes }), view, 'asking again gives the same one');
  assert.notEqual(view, await F.mirrorLink({ routes }), 'not the link given to a person\'s own view-only device');
  assert.equal(F.assistantOffered, true);

  const reader = await open(view), person = await open(await F.mirrorLink({ routes }));
  const edit = await F.assistantLink({ routes, write: true });
  assert.ok(edit.startsWith('eodb-join:2:'));
  const writer = await open(edit);
  assert.throws(() => reader.append('ws+', { id: 'x', name: 'x' }), /mirror/);
  writer.append('ws+', { id: 'w2', name: 'from the assistant' }); await writer.settle(); await writer.syncOnce();
  await reader.syncOnce(); await person.syncOnce(); await F.syncOnce();
  assert.ok(names(F).includes('from the assistant'));
  assert.deepEqual(assistants(F).map((d) => [d.mirror, d.device]).sort(), [[false, 'AI assistant'], [true, 'AI assistant']]);
  assert.equal(F.devices().length, 3);
  assert.ok(F.devices().some((d) => !d.assistant && d.mirror), 'a person\'s own mirror is not taken for an assistant');

  // cut the reader off: the other two stay, and the one that is an assistant is still known as one
  await F.removeDevices([F.devices().find((d) => d.assistant && d.mirror).pub]);
  F.append('ws+', { id: 'w3', name: 'after' }); await F.settle(); await F.syncOnce();
  await catchUp(reader, writer, person);
  assert.ok(!names(reader).includes('after') && reader.report().share.removed);
  assert.deepEqual([names(writer).includes('after'), writer.report().share.removed, names(person).includes('after'), person.report().share.removed], [true, false, true, false]);
  assert.deepEqual(assistants(F).map((d) => d.mirror), [false]);
  assert.equal(F.assistantOffered, false, 'the links made before no longer open it');

  // a new link is a different one; the old one lets nobody in
  const next = await F.assistantLink({ routes });
  assert.notEqual(next, view);
  assert.notEqual(parseJoin(next).key, parseJoin(view).key);
  await F.unshare();
  assert.equal(F.assistantOffered, false, 'withdrawn with the share link');
});
