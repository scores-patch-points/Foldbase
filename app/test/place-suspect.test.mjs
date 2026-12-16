// Bad-place detection as the app uses it: on, acted on (a suspect place is asked less often by the passes the engine starts itself), and shown in the network window.
// suspect.test.mjs holds the rule itself. Here the places are in-process stand-ins behind the REAL engine, and the bad object is really sealed under the space's key: a piece whose bytes do not match its own name.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace, parseJoin } from '../engine.mjs';
import { detailsHtml } from '../network-ui.mjs';
import { makeSuspect } from '../suspect.mjs';
import * as N from '../net.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const opened = [];
test.after(() => { for (const sp of opened) sp.close(); });

function place() {
  const store = new Map(), seen = { lists: 0, puts: 0 };
  return { store, seen, carrier: {
    async list() { seen.lists++; return [...store.keys()]; },
    async get(n) { return store.has(n) ? store.get(n).slice() : null; },
    async putNew(n, b) { seen.puts++; if (store.has(n)) throw Object.assign(new Error('exists'), { status: 409 }); store.set(n, b.slice()); },
  } };
}
const U = (name) => `mailbox:https://${name}.example#t`;
async function space(names, extra = {}) {
  const places = new Map(names.map((n) => [U(n), place()]));
  const sp = await openSpace({ name: 'eodb', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, syncMs: 3_600_000, commons: true, adapters: { mailbox: (uri) => places.get(uri)?.carrier || null }, ...extra });
  opened.push(sp);
  sp.append('ws+', { id: 'w1', name: 'S' });
  const link = await sp.share({ routes: names.map(U) }); await sp.settle(); await sp.syncOnce();
  return { sp, link, at: (n) => places.get(U(n)) };
}
/** put, at one place, a piece that opens under the space's key and is not what its name says */
async function forge(link, where) {
  const key = parseJoin(link).key;
  await N.segmentCarrier(where.carrier, await N.importKey(key), 'x', N.nameSealer(key)).putNew('w9.z/000001-1-00000000.seg', new Uint8Array(48));
}
const standing = (sp, name) => sp.routeList().find((r) => r.uri === U(name)).standing;

test('1. a place that hands over something invalid is left out of the passes the engine starts by itself, and the others carry on', async () => {
  const { sp, link, at } = await space(['good', 'bad']);
  await forge(link, at('bad')); await sp.syncOnce();
  assert.equal(standing(sp, 'bad')?.state, 'suspect', JSON.stringify(sp.routeList()));
  assert.notEqual(standing(sp, 'good')?.state, 'suspect');
  let badVisits = 0, goodVisits = 0;
  for (let i = 0; i < 9; i++) {
    const before = { bad: at('bad').seen.lists, good: at('good').seen.lists };
    const r = await sp.syncOnce({ auto: true }); assert.ok(!r.error, r.error);
    if (at('bad').seen.lists > before.bad) badVisits++;
    if (at('good').seen.lists > before.good) goodVisits++;
  }
  assert.equal(goodVisits, 9, 'the good place is asked every time');
  assert.ok(badVisits >= 1 && badVisits <= 3, `the bad one is asked when its wait runs out, not otherwise: ${badVisits} of 9`);
});

test('2. a pass somebody asked for goes to every place, suspect or not', async () => {
  const { sp, link, at } = await space(['good', 'bad']);
  await forge(link, at('bad')); await sp.syncOnce();
  assert.equal(standing(sp, 'bad')?.state, 'suspect');
  const before = at('bad').seen.lists; await sp.syncOnce();
  assert.ok(at('bad').seen.lists > before);
});

test('3. what this device writes meanwhile still goes out, to the places that are not waiting', async () => {
  const { sp, link, at } = await space(['good', 'bad']);
  await forge(link, at('bad')); await sp.syncOnce();
  const before = { good: at('good').store.size, bad: at('bad').store.size };
  sp.append('ws+', { id: 'w2', name: 'Written while one place waits' }); await sp.settle();
  await sp.syncOnce({ auto: true });
  assert.ok(at('good').store.size > before.good); assert.equal(at('bad').store.size, before.bad);
});

test('4. when it is the only place, it is still asked: a space is never left with nowhere to sync', async () => {
  const { sp, link, at } = await space(['only']);
  await forge(link, at('only')); await sp.syncOnce();
  assert.equal(standing(sp, 'only')?.state, 'suspect');
  for (let i = 0; i < 3; i++) { const before = at('only').seen.lists; await sp.syncOnce({ auto: true }); assert.ok(at('only').seen.lists > before); }
});

test('5. rest(): what is left out and what never is', () => {
  const s = makeSuspect();
  s.wrap([]); s.served('a', { object: 'x', reason: 'bad signature', by: 'w' });
  const R = (uri, extra = {}) => ({ uri, ...extra });
  assert.deepEqual(s.rest([R('a'), R('b')]).map((r) => r.uri), ['b']);
  assert.deepEqual(s.rest([R('a')]).map((r) => r.uri), ['a'], 'the only place stays');
  assert.deepEqual(s.rest([R('a'), R('p', { live: true, direct: true })]).map((r) => r.uri), ['a', 'p'], 'a connected browser is not somewhere that keeps things');
  s.wrap([]); s.wrap([]);
  assert.deepEqual(s.rest([R('a'), R('b')]).map((r) => r.uri), ['a', 'b'], 'the wait is over');
});

test('6. without the trace nothing is marked and nothing is left out', async () => {
  const { sp, link, at } = await space(['good', 'bad'], { commons: false });
  await forge(link, at('bad')); await sp.syncOnce();
  assert.equal(standing(sp, 'bad'), undefined);
  const before = at('bad').seen.lists; await sp.syncOnce({ auto: true });
  assert.ok(at('bad').seen.lists > before);
});

test('7. the network window shows it, on the place\'s own row', async () => {
  const { sp, link, at } = await space(['good', 'bad']);
  await forge(link, at('bad')); await sp.syncOnce();
  const html = detailsHtml(sp.networkSummary(), {}), row = html.split('class="mrow"').find((x) => x.includes('<b>bad.example</b>')), ok = html.split('class="mrow"').find((x) => x.includes('<b>good.example</b>'));
  assert.ok(row.includes('Asked less often') && row.includes('did not check out'), row);
  assert.ok(ok.includes('Working') && !ok.includes('Asked less often'), ok);
});

test('8. it is on in the app', () => {
  assert.ok(fs.readFileSync(path.join(here, '..', 'index.html'), 'utf8').includes('commons:true'));
});
