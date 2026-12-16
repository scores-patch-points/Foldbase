// Opening a file is asking for it. A device that does not hold a file asks the places it knows (fetchFile), keeps asking for it, and can say who it asked and what each answered
// (fileTrail), so "no place has it" is never a bare sentence and a file that turns up later arrives without being asked for again.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace, parseJoin, sha } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as N from '../net.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const mk = () => ({ backend: B.memoryBackend(), blobBackend: B.memoryBackend() });
const opened = [], relays = [];
const open = async (extra = {}) => { const sp = await openSpace({ holdEverything: true, name: 'eodb', ...mk(), cells, autosync: false, syncMs: 3_600_000, ...extra }); opened.push(sp); return sp; };
const relay = async () => { const r = await startRelay(); relays.push(r); return r; };
test.after(async () => { for (const sp of opened) sp.close(); for (const r of relays) await r.close().catch(() => {}); });

const bytesOf = (length, seed) => { const out = new Uint8Array(length); for (let i = 0; i < length; i++) out[i] = (i * 31 + (i >> 11) + seed) & 255; return out; };
const add = (sp, name, bytes) => { const hash = sha(bytes); sp.blobs.put(hash, bytes, 'image/png'); sp.append('file+', { ws: 'w1', hash, name, size: bytes.length, type: 'image/png', at: 'now' }); return hash; };
const ruled = (rule) => ({ relay: (uri, spaceKey) => { const c = N.httpCarrier(uri.slice('relay:'.length), { spaceKey }); return { list: () => c.list(), get: async (n) => { rule.get?.(n); return c.get(n); }, putNew: async (n, b) => c.putNew(n, b) }; } });
const refusal = (status) => Object.assign(new Error(`relay get failed: ${status}`), { status });
const words = (t) => t.asked.map((a) => `${a.where}: ${a.said}`);

/** a founder that adds a screenshot but keeps it on its own device (so the relay never gets it), and a second device that asks for it only when it is opened */
async function pair(joinExtra = {}) {
  const r = await relay(), A = await open(), J = await open({ join: await A.share({ routes: [`relay:${r.url}`] }), holdEverything: false, ...joinExtra });
  const hash = add(A, 'screenshot.png', bytesOf(40_000, 5)); A.keepAt(hash, [A.nodeId]);
  for (let i = 0; i < 3; i++) { await A.syncOnce(); await J.syncOnce(); }
  return { r, A, J, hash };
}

test('1. asked for a file that no place has: it says which place was asked and that it does not have it, and the file arrives by itself once a place does', async () => {
  const { r, A, J, hash } = await pair();
  assert.ok(J.view().some((e) => e.op === 'file+' && e.body.hash === hash), 'the second device knows the file is there');
  assert.equal(J.blobs.has(hash), false, 'but not its bytes: it only takes what is asked for here');
  assert.equal(await J.fetchFile(hash), false);
  const t = J.fileTrail(hash);
  assert.deepEqual([t.have, t.wanted], [false, true]); assert.equal(t.asked.length, 1);
  assert.match(words(t)[0], /does not have it$/); assert.ok(words(t)[0].startsWith('127.0.0.1'), 'it names the place');
  // the file becomes available at a place; nobody asks again
  A.keepAt(hash, null); await A.syncOnce();
  await J.syncOnce();
  assert.equal(J.blobs.has(hash), true, 'it was still asked for, so it was taken the moment it was there');
  assert.deepEqual([J.fileTrail(hash).have], [true]);
  assert.equal(r.store.size > 0, true);
});

test('2. a file nobody asked for is not taken just because it could be, and was never reported as wanted', async () => {
  const { J, hash } = await pair();
  await J.syncOnce(); await J.syncOnce();
  assert.equal(J.blobs.has(hash), false);
  const t = J.fileTrail(hash); assert.equal(t.wanted, false); assert.match(words(t)[0], /has not been asked yet$/, 'it has not asked, so it does not claim to have been told no');
});

test('3. a place that fails says why, and once it works the file is had and the trail says so', async () => {
  let bad = '';
  const r = await relay(), A = await open();
  const link = await A.share({ routes: [`relay:${r.url}`] });
  const J = await open({ join: link, holdEverything: false, adapters: ruled({ get: (n) => { if (n === bad) throw refusal(502); } }) });
  const hash = add(A, 'a.png', bytesOf(2000, 9)); bad = N.placeNames(N.nameSealer(parseJoin(link).key).placeKey(N.routeSalt(r.url))).wire(await A.blobName(hash));   // the relay's own name for it
  for (let i = 0; i < 3; i++) { await A.syncOnce(); await J.syncOnce(); }
  assert.equal(await J.fetchFile(hash), false);
  assert.match(words(J.fileTrail(hash))[0], /it answered with error 502$/, 'the reason the place gave, not "no place has it"');
  bad = ''; assert.equal(await J.fetchFile(hash), true);
  assert.equal(J.fileTrail(hash).have, true);
});

test('4. a place that cannot be reached is said to be unreachable, not to lack the file', async () => {
  const { r, J, hash } = await pair();
  await r.close(); relays.splice(relays.indexOf(r), 1);
  assert.equal(await J.fetchFile(hash), false);
  const said = words(J.fileTrail(hash))[0];
  assert.match(said, /could not be reached/); assert.ok(!/does not have it/.test(said), said);
});

test('5. a file that is here needs no asking', async () => {
  const r = await relay(), A = await open(); await A.share({ routes: [`relay:${r.url}`] });
  const hash = add(A, 'mine.png', bytesOf(500, 2));
  const t = A.fileTrail(hash); assert.equal(t.have, true); assert.equal(await A.fetchFile(hash), true);
});
