// Foldbase.html in their Drive: the file holds the app and the data but never the code, one file is written over and not doubled, and only the code
// opens it. Drive is a stand-in; nothing reaches Google.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import * as H from '../drive-html.mjs';
import { makePhr, readPhr } from '../portable/open.mjs';
import { assemble } from '../portable/bundle.mjs';
import { newRecoveryKey } from '../keys/ins-figure/recovery.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const opened = [];
const open = async (extra = {}) => { const s = await openSpace({ holdEverything: true, name: 'eodb', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, syncMs: 3_600_000, ...extra }); opened.push(s); return s; };
test.after(() => { for (const s of opened) s.close(); });
const app = new TextEncoder().encode(assemble({ app: '{"x":"\\u003cb"}' }));

test('the file holds the app and the sealed data, never the code, and the code alone opens it', async () => {
  const A = await open(); A.append('ws+', { id: 'a', name: 'only in the data' }); await A.settle();
  const code = newRecoveryKey(), phr = (await makePhr(A, { key: code })).bytes, file = H.withData(app, phr), text = new TextDecoder().decode(file);
  assert.ok(!text.includes(code) && !text.includes(code.replace(/-/g, '')) && !text.includes('only in the data'));
  assert.deepEqual(H.dataIn(file), phr); assert.equal(H.dataIn(app), null);
  const got = await readPhr(H.dataIn(file), code.toLowerCase()), B2 = await open({ join: got.link, file: got.sealed });
  assert.ok(B2.view().some((e) => e.body && e.body.name === 'only in the data'));
  await assert.rejects(readPhr(H.dataIn(file), newRecoveryKey()), /did not open/);
});

test('one file: made once, written over after, made again only if it is gone', async () => {
  const files = new Map(); let n = 0, pending = null; const asked = [];
  const res = (status, body, headers = {}) => ({ ok: status < 300, status, headers: { get: (k) => headers[k] || null }, json: async () => body, text: async () => body });
  const fetcher = async (url, init = {}) => {
    const u = new URL(url), id = u.pathname.split('/files/')[1]; asked.push(init.method || 'GET');
    assert.equal(init.headers.authorization, 'Bearer T');
    if (u.pathname === '/drive/v3/files') return res(200, { files: [...files.keys()].slice(0, 1).map((x) => ({ id: x })) });
    if (u.pathname.startsWith('/upload/') && init.method !== 'PUT') { if (id && !files.has(id)) return res(404, {}); pending = id || `file-000000${++n}`; if (!id) assert.equal(JSON.parse(init.body).appProperties.foldbase, 'html'); return res(200, {}, { location: 'https://drive.test/upload/session' }); }
    if (init.method === 'PUT') { files.set(pending, init.body); return res(200, { id: pending }); }
    if (u.searchParams.get('fields') === 'ownedByMe') return res(200, { ownedByMe: true });
    return res(200, files.get(id));
  };
  const d = H.driveFile({ token: () => 'T', api: 'https://drive.test', fetcher });
  const first = await d.write('one'); assert.equal(await d.write('two', first), first); assert.equal(await d.write('three'), first, 'found again without its id');
  assert.equal(files.size, 1); assert.equal(await d.read(first), 'three');
  files.clear(); const next = await d.write('four', first); assert.notEqual(next, first); assert.equal(files.size, 1);
  await assert.rejects(d.read('../x'), /not a Drive file/);
});

test('only Drive’s own open request is read from the address', () => {
  const q = (s) => '?gapp=x&state=' + encodeURIComponent(JSON.stringify(s));
  assert.deepEqual(H.driveState(q({ action: 'open', ids: ['1AbcDEF_ghij-klm'] })), { id: '1AbcDEF_ghij-klm' });
  for (const no of [q({ action: 'create', ids: ['1AbcDEF_ghij-klm'] }), q({ action: 'open', ids: ['../secret'] }), '?state=oops', '']) assert.equal(H.driveState(no), null);
});

test('the file is written again after a change to the data, and after a new version of the app, never twice in a hurry', async () => {
  const { due, BETWEEN_MS } = await import('../drive-html.mjs'), has = { saved: 5, app: 'a', at: 1000 }, later = 1000 + BETWEEN_MS;
  assert.equal(due(has, { entries: 5, app: 'a', at: later }), false, 'nothing new');
  assert.equal(due(has, { entries: 6, app: 'a', at: later }), true);
  assert.equal(due(has, { entries: 5, app: 'b', at: later }), true, 'a new version alone');
  assert.equal(due(has, { entries: 5, app: '', at: later }), false, 'a host that does not say its version changes nothing');
  assert.equal(due(has, { entries: 6, app: 'b', at: later - 1 }), false);
  assert.equal(due(has, { entries: 6, app: 'b', at: later }, later - 5), false, 'a try that failed waits too');
  assert.equal(due(null, { entries: 1, app: 'a', at: later }), false, 'not asked for');
});
