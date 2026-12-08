// files in automations, copies sent to places, and the record of what went where
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import { workerPass } from '../worker.mjs';
import { items, bytesOf, send, ledger, whereMap, placeAddress } from '../places.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';

console.log = () => {};
const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const te = new TextEncoder(), td = new TextDecoder();
const spaces = [];
after(() => spaces.forEach((s) => s.close()));
let n = 0;

async function setup() {
  const s = await openSpace({ name: `places-${n++}`, backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false });
  spaces.push(s);
  const addFile = (name, text, type) => { const bytes = te.encode(text), hash = s.sha(bytes); s.blobs.put(hash, bytes, type); s.append('file+', { ws: 'w1', hash, name, size: bytes.length, type }); return `file:${hash}`; };
  const web = s.append('place+', { id: 'p1', name: 'My server', kind: 'web', url: 'https://files.example.com/box' }).id;
  const got = [];
  const ctx = { fetch: async (url, o) => { got.push({ url, headers: o.headers, text: td.decode(o.body) }); return { ok: true, status: 201 }; }, placeSecret: async () => 'me:pw' };
  return { s, addFile, web, got, ctx };
}

test('everything in the space can be named and read: files, notes, tables', async () => {
  const { s, addFile } = await setup();
  addFile('a.csv', 'x,y\n1,2\n', 'text/csv');
  s.append('doc+', { id: 'd1', ws: 'w1', title: 'Plan', kind: 'note' }); s.append('blk+', { doc: 'd1', id: 'b1', t: 'todo', x: 'call' });
  s.landTable({ name: 'People', columns: ['Name'], rows: [{ Name: 'Ann' }] });
  const all = items(s);
  assert.deepEqual(all.map((i) => i.name), ['a.csv', 'Plan.md', 'People.csv']);
  assert.equal(td.decode(bytesOf(s, all[1])), '# Plan\n\n- [ ] call\n');
  assert.equal(td.decode(bytesOf(s, all[2])), 'Name\nAnn\n');
  assert.deepEqual(items(s, { what: 'everything', type: 'images' }), []);
});

test('send writes once, again only when changed, and the record says where each thing is', async () => {
  const { s, addFile, web, got, ctx } = await setup();
  addFile('a.txt', 'one', 'text/plain');
  const { tableId } = s.landTable({ name: 'People', columns: ['Name'], rows: [{ Name: 'Ann' }] });
  const graph = { name: 'back up', nodes: [{ id: 'f', type: 'files', fields: { what: 'everything' } }, { id: 's', type: 'send', fields: { place: web } }], edges: [{ from: 'f', fromPort: 'files', to: 's', toPort: 'files' }] };
  const first = await s.runAutomation(graph, ctx);
  assert.equal(first.results.s.output.sent.length, 2);
  assert.equal(got[0].url, 'https://files.example.com/box/a.txt');
  assert.ok(got[0].headers.authorization.startsWith('Basic '));
  assert.equal((await s.runAutomation(graph, ctx)).results.s.output.sent.length, 0);
  s.append('row+', { tb: tableId, id: 'r9', v: {} });
  let map = whereMap(s, [{ name: 'back up', when: 'every day at 08:00', graph }]);
  assert.equal(map.places[0].copies.find((c) => c.name === 'People.csv').state, 'changed since');
  assert.deepEqual(map.places[0].rules, [{ place: web, rule: 'back up', when: 'every day at 08:00', what: 'everything' }]);
  const third = await s.runAutomation(graph, ctx);
  assert.deepEqual(third.results.s.output.sent.map((x) => x.name), ['People.csv']);
  assert.ok(!JSON.stringify(s.view()).includes('me:pw'), 'the password is not in the log');
});

test('two things with one name do not overwrite each other; a refusal is reported and not recorded', async () => {
  const { s, addFile, web, got, ctx } = await setup();
  addFile('a.txt', 'one', 'text/plain'); addFile('a.txt', 'two', 'text/plain');
  await send(s, web, items(s), ctx);
  assert.equal(new Set(got.map((g) => g.url)).size, 2);
  const other = s.append('place+', { id: 'p2', name: 'Closed', kind: 'web', url: 'https://no.example.com' }).id;
  await assert.rejects(send(s, other, items(s), { fetch: async () => ({ ok: false, status: 401 }) }), { message: /refused it: 401/ });
  assert.equal(ledger(s).filter((x) => x.place === other).length, 0);
});

test('only https, or this computer', () => {
  assert.equal(placeAddress('https://a.example.com/x'), 'https://a.example.com/x/');
  assert.equal(placeAddress('http://localhost:8080'), 'http://localhost:8080/');
  assert.throws(() => placeAddress('http://example.com'), /https/);
  assert.throws(() => placeAddress('https://u:p@example.com'), /password/);
});

test('a folder: a file already there that we did not write is left alone', async () => {
  const { s, addFile } = await setup();
  const files = new Map([['a.txt', 'theirs']]);
  const dir = { async getFileHandle(name, o = {}) { if (!files.has(name) && !o.create) throw new Error('none'); return { createWritable: async () => ({ write: async (b) => files.set(name, td.decode(b)), close: async () => {} }) }; } };
  const folder = s.append('place+', { id: 'p3', name: 'Backup', kind: 'folder' }).id;
  addFile('a.txt', 'mine', 'text/plain');
  await send(s, folder, items(s), { folder: async () => dir });
  assert.equal(files.get('a.txt'), 'theirs');
  assert.equal(files.size, 2);
});

test('a new file runs the automation once, with that file', async () => {
  const { s, addFile, web, got, ctx } = await setup();
  addFile('old.txt', 'old', 'text/plain');
  const def = s.append('auto+', { name: 'mirror', nodes: [{ id: 'n', type: 'newfile', fields: {} }, { id: 's', type: 'send', fields: { place: web } }], edges: [{ from: 'n', fromPort: 'files', to: 's', toPort: 'files' }] }).id;
  s.registerTrigger({ auto: def, type: 'file' });
  assert.equal((await workerPass(s, ctx)).events.length, 0);
  addFile('new.txt', 'new', 'text/plain');
  assert.equal((await workerPass(s, ctx)).events.length, 1);
  assert.deepEqual(got.map((g) => g.text), ['new']);
});
