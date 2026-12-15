// link-scope.test.mjs: a link keeps what the founder picked - the whole space by default, chosen databases when asked.
// A scoped device receives only its databases, may change only what its prefixes name, and cannot add tables,
// files or documents, nor delete: those need a whole-space link. Verified end to end, not just asserted.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace, parseJoin } from '../engine.mjs';
import { server } from '../serve.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as A from '../vendor/pharos/access.mjs';

const cells = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const mk = () => ({ backend: B.memoryBackend(), blobBackend: B.memoryBackend() });
const opened = [];
after(() => { for (const s of opened) try { s.close(); } catch (e) {} try { server.closeAllConnections(); server.close(); } catch (e) {} });
const inScope = ['w1'];
async function pair(relay) {
  const F = await openSpace({ name: 'scope', ...mk(), cells, autosync: false }); opened.push(F);
  F.append('ws+', { id: 'w1', name: 'First' });
  F.append('ws+', { id: 'w2', name: 'Second' });
  F.append('tb+', { id: 't1', ws: 'w1', name: 'T1' });
  F.append('tb+', { id: 't2', ws: 'w2', name: 'T2' });
  F.append('row+', { tb: 't1', rid: 'r1' });
  F.append('doc+', { id: 'd1', ws: 'w1', title: 'D1', kind: 'note' });
  return F;
}
async function joinAs(link, name) {
  const G = await openSpace({ name: 'scope-' + name, ...mk(), cells, autosync: false, join: link });
  opened.push(G);
  return G;
}
async function round(F, G) { await F.syncOnce(); await G.syncOnce(); await F.syncOnce(); await G.syncOnce(); }
const names = (s, op, k) => s.viewAll().filter(function (e) { return e.op === op; }).map(function (e) { return e.body[k || 'id']; });

test('a scoped link names the chosen databases and still joins', async () => {
  await new Promise(function (r) { server.listen(0, '127.0.0.1', r); });
  const relay = 'relay:http://127.0.0.1:' + server.address().port;
  const F = await pair(relay);
  const link = await F.share({ routes: [relay], scope: { dbs: ['w1'] }, readsAll: true });
  assert.ok(String(link).indexOf('eodb-join:') === 0, 'a link');
  const inv = A.parseInvite(parseJoin(link).invite);
  const days = (Date.parse(inv.until) - Date.now()) / 86400e3;
  assert.ok(inv.until && days > 6.9 && days < 7.1, 'a scoped link joins for a week by default: a bearer link that never ends is the thing someone forgets');
  assert.ok(inv.scope.indexOf('ws:w1') >= 0, 'the ws prefix travels');
  assert.ok(inv.scope.indexOf('tb:t1') >= 0, 'tables travel as prefixes');
  assert.ok(inv.scope.filter(function (p) { return p.indexOf('w2') >= 0; }).length === 0, 'nothing of the other database travels');
  const G = await joinAs(link, 'a');
  await round(F, G);
  assert.deepEqual(names(G, 'ws+', 'id'), ['w1']);
  assert.deepEqual(names(G, 'tb+', 'id'), ['t1']);
});
test('out-of-scope writes are refused up front, with the whole-space link named', async () => {
  const relay = 'relay:http://127.0.0.1:' + server.address().port;
  const F = await pair(relay);
  const G = await joinAs(await F.share({ routes: [relay], scope: { dbs: ['w1'] }, readsAll: true }), 'b');
  await round(F, G);
  G.append('row+', { tb: 't1', rid: 'r2' });
  await round(F, G);
  assert.ok(F.viewAll().some(function (e) { return e.op === 'row+' && e.body.rid === 'r2'; }), 'an in-scope write lands');
  assert.throws(function () { G.append('ws+', { id: 'w3', name: 'Nope' }); }, /whole-space link/);
  assert.throws(function () { G.append('tb+', { id: 't9', ws: 'w1', name: 'New' }); }, /whole-space link/);
  assert.throws(function () { G.append('doc+', { id: 'd9', ws: 'w1', title: 'New', kind: 'note' }); }, /whole-space link/);
  var r2 = G.viewAll().filter(function (e) { return e.op === 'row+' && e.body.rid === 'r2'; })[0];
  assert.throws(function () { G.append('retract', { why: 't' }, [r2.id]); }, /whole-space link/);
  await round(F, G);
  assert.ok(!F.viewAll().some(function (e) { return e.op === 'ws+' && e.body.id === 'w3'; }), 'nothing half-shared');
});

test('a link can be asked to never end, or to end on a date: until: null, or a date', async () => {
  if (!server.listening) await new Promise(function (r) { server.listen(0, '127.0.0.1', r); });
  const relay = 'relay:http://127.0.0.1:' + server.address().port;
  const F = await pair(relay);
  assert.equal(A.parseInvite(parseJoin(await F.share({ routes: [relay], scope: { dbs: ['w1'] }, readsAll: true, until: null })).invite).until, null, 'asked for no end: none');
  const day = new Date(Date.now() + 86400e3).toISOString();
  assert.equal(A.parseInvite(parseJoin(await F.share({ routes: [relay], scope: { dbs: ['w2'] }, readsAll: true, until: day })).invite).until, day, 'asked for a date: that date');
});
test('a bad scope is refused when the link is made, not when it is opened', async () => {
  const relay = 'relay:http://127.0.0.1:' + server.address().port;
  const F = await pair(relay);
  await assert.rejects(F.share({ routes: [relay], scope: { dbs: [] }, readsAll: true }), /pick at least one/);
  await assert.rejects(F.share({ routes: [relay], scope: { dbs: ['nope'] }, readsAll: true }), /no such database/);
});

test('tables added later arrive read-only', async () => {
  const relay = 'relay:http://127.0.0.1:' + server.address().port;
  const F = await pair(relay);
  const G = await joinAs(await F.share({ routes: [relay], scope: { dbs: ['w1'] }, readsAll: true }), 'c');
  await round(F, G);
  F.append('tb+', { id: 't9', ws: 'w1', name: 'Later' });
  await round(F, G);
  assert.ok(G.viewAll().some(function (e) { return e.op === 'tb+' && e.body.id === 't9'; }), 'the new table arrives');
  assert.throws(function () { G.append('row+', { tb: 't9', rid: 'rx' }); }, /whole-space link/);
});

test('a scoped mirror sees its database and still writes nothing', async () => {
  const relay = 'relay:http://127.0.0.1:' + server.address().port;
  const F = await pair(relay);
  const M = await joinAs(await F.mirrorLink({ routes: [relay], scope: { dbs: ['w1'] }, readsAll: true }), 'm');
  await round(F, M);
  assert.equal(M.mirror, true);
  assert.deepEqual(names(M, 'ws+', 'id'), ['w1']);
  assert.throws(function () { M.append('row+', { tb: 't1', rid: 'rx' }); }, /mirror/);
});

test('unshare retires scoped links: the next code is a fresh one', async () => {
  const relay = 'relay:http://127.0.0.1:' + server.address().port;
  const F = await pair(relay);
  const first = await F.share({ routes: [relay], scope: { dbs: ['w1'] }, readsAll: true });
  await F.unshare();
  const second = await F.share({ routes: [relay], scope: { dbs: ['w1'] }, readsAll: true });
  assert.notEqual(first, second);
});

test('no scope means the whole space, exactly as before', async () => {
  const relay = 'relay:http://127.0.0.1:' + server.address().port;
  const F = await pair(relay);
  const link = await F.share({ routes: [relay] });
  const inv = A.parseInvite(parseJoin(link).invite);
  assert.deepEqual(inv.scope, ['*']);
  const G = await joinAs(link, 'd');
  await round(F, G);
  assert.deepEqual(names(G, 'ws+', 'id').sort(), ['w1', 'w2']);
});
test('a link to some databases carries the key to everything, so it is not made unless the caller says it knows that', async () => {
  if (!server.listening) await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const relay = 'relay:http://127.0.0.1:' + server.address().port;
  const F = await pair(relay);
  const whole = parseJoin(await F.share({ routes: [relay] }));
  const narrow = parseJoin(await F.share({ routes: [relay], scope: { dbs: ['w1'] }, readsAll: true }));
  assert.equal(narrow.key, whole.key, 'why: the narrowed link holds the same key, and whoever holds it reads every database');
  await assert.rejects(F.share({ routes: [relay], scope: { dbs: ['w1'] } }), (e) => e.code === 'SCOPE_READS_ALL');
  await assert.rejects(F.mirrorLink({ routes: [relay], scope: { dbs: ['w1'] } }), (e) => e.code === 'SCOPE_READS_ALL');
});
