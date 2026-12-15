// access-journal-wiring.test.mjs: the pocket says WHAT it handed out (by id); the account says WHO. This holds the pocket
// half: grants() lists exactly the capabilities a journal row may cite, and stops listing one the moment it is revoked.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import { server } from '../serve.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';

const cells = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const mk = () => ({ backend: B.memoryBackend(), blobBackend: B.memoryBackend() });
const opened = [];
after(() => { for (const s of opened) s.close(); try { server.closeAllConnections(); server.close(); } catch (e) {} });

test('a pocket lists what it handed out, by capability id, and forgets a capability the moment it is revoked', async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const relay = 'relay:http://127.0.0.1:' + server.address().port;
  const F = await openSpace({ name: 'journal', ...mk(), cells, autosync: false }); opened.push(F);
  F.append('ws+', { id: 'w1', name: 'Home' });

  assert.deepEqual(F.grants(), [], 'nothing handed out yet');

  await F.share({ routes: [relay] });
  const one = F.grants();
  assert.equal(one.length, 1);
  assert.equal(one[0].label, 'Share link');
  assert.match(one[0].capId, /^[0-9a-z]/i, 'the id is the capability entry, not a scope description');
  assert.deepEqual(one[0].scope, ['*']);

  await F.share({ routes: [relay], scope: { dbs: ['w1'] }, readsAll: true });
  const two = F.grants();
  assert.equal(two.length, 2);
  const scoped = two.find((g) => g.purpose === 'w1');
  assert.ok(scoped, 'the narrowed link is listed, by the databases it keeps');
  assert.deepEqual(scoped.scope, ['ws:w1']);

  await F.unshare();
  assert.deepEqual(F.grants(), [], 'a revoked capability is not in the list, so the journal can record its end');
});

test('a guest never lists grants: only the device that handed access out has any', async () => {
  const relay = 'relay:http://127.0.0.1:' + server.address().port;
  const F = await openSpace({ name: 'journal2', ...mk(), cells, autosync: false }); opened.push(F);
  const G = await openSpace({ name: 'journal2-g', ...mk(), cells, autosync: false, join: await F.share({ routes: [relay] }) }); opened.push(G);
  assert.deepEqual(G.grants(), []);
});

test('the account kind is private, so a space holding the journal can never be opened to other people', () => {
  const src = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'engine.mjs'), 'utf8');
  const set = /const PERSONAL_KINDS = new Set\(\[([^\]]*)\]\)/.exec(src);
  assert.ok(set, 'PERSONAL_KINDS exists');
  assert.ok(set[1].includes("'acct-journal'"), 'acct-journal is in the private set');
});

test('the page weaves the op, but every body comes from the module', () => {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const read = (p) => fs.readFileSync(path.join(here, '..', p), 'utf8');
  assert.ok(read('hyphae/access-journal.mjs').includes("'acct-journal+'"), 'the module names the op');
  assert.ok(read('hyphae/kinds.mjs').includes("'acct-journal+'"), 'the kind is declared');
  const page = read('index.html');
  assert.ok(page.includes('window.EODB_ACCESS=AccessJournal'), 'the page imports the module');
  assert.ok(page.includes('J.granted(') && page.includes('J.revokedOf('), 'every row comes from the module');
  assert.equal((page.match(/'acct-journal\+'/g) || []).length, 2, 'exactly the two appends: a grant and a revocation');
});
