// What one person shares reaches only whom it was meant for, is listed for as long as it is open, and can be ended.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { openSpace, parseJoin, sha } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as N from '../net.mjs';
import * as C from '../browser-core.mjs';
import * as L from '../doc-link.mjs';
import * as P from '../portal.mjs';
import { exposure } from '../exposure.mjs';
import { materialize } from '../relational.mjs';

const cells = JSON.parse(fs.readFileSync(new URL('../vendor/pharos/cells.json', import.meta.url), 'utf8'));
const opened = [], relays = [];
after(async () => { for (const s of opened) try { s.close(); } catch { /* closed */ } for (const r of relays) await r.close().catch(() => {}); });
const open = async (extra = {}) => { const s = await openSpace({ name: 'eodb', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, syncMs: 3_600_000, ...extra }); opened.push(s); return s; };
const relay = async (port = 0) => { const r = await startRelay({ port }); relays.push(r); return r; };
const sync = async (...all) => { for (let i = 0; i < 3; i++) for (const s of all) { await s.settle(); await s.syncOnce(); } };
const file = (s, words, name = 'a.txt') => { const bytes = new TextEncoder().encode(words), hash = sha(bytes); s.blobs.put(hash, bytes, 'text/plain'); return { hash, entry: s.append('file+', { ws: 'w1', hash, name, size: bytes.length, type: 'text/plain', at: 'now' }) }; };
const opens = async (link) => { try { return new TextDecoder().decode((await N.fetchSharedFile(link)).bytes); } catch { return null; } };
const kinds = (s) => s.openLinks().map((x) => x.kind);

test('what a guest chooses for their own browser is not chosen for the owner, and the other way round', async () => {
  const r = await relay(), A = await open(), G = await open({ join: await A.share({ routes: [`relay:${r.url}`], edit: true }) });
  const put = (s, w) => s.append(w.op, w.body), at = (s) => C.dataOf({ space: s }).get();
  put(G, C.write.setting('sendTabs', true)); put(G, C.write.site('https://meet.example', 'geolocation', 'allow'));
  put(A, C.write.site('https://meet.example', 'media', 'allow'));
  await sync(G, A, G);
  assert.ok(C.fold(A.view()).settings.sendTabs, 'control: the guest\'s entry is here');
  assert.equal(at(A).settings.sendTabs, false); assert.equal(C.permissionFor(at(A).sites, 'https://meet.example', 'geolocation'), 'ask');
  assert.equal(at(G).settings.sendTabs, true); assert.equal(C.permissionFor(at(G).sites, 'https://meet.example', 'geolocation'), 'allow');
  assert.equal(C.permissionFor(at(G).sites, 'https://meet.example', 'media'), 'ask', 'nor the owner\'s for the guest');
});

test('a link to one file is listed, opens, and can be ended; the file and a new link go on', async () => {
  const r = await relay(), A = await open(); await A.share({ routes: [`relay:${r.url}`] });
  const f = file(A, 'PASSPORT', 'passport.jpg'), link = await A.shareFile(f.hash);
  assert.equal(await opens(link), 'PASSPORT'); assert.equal(await A.shareFile(f.hash), link, 'asked for twice, one link');
  const [row] = A.openLinks().filter((x) => x.kind === 'file'); assert.equal(row.name, 'passport.jpg');
  assert.deepEqual(await A.endLink(row.id), { ended: true, waiting: false });
  assert.equal(await opens(link), null); assert.ok(!kinds(A).includes('file'));
  const next = await A.shareFile(f.hash); assert.notEqual(next, link); assert.equal(await opens(next), 'PASSPORT'); assert.equal(await opens(link), null, 'the old one stays ended');
});

test('a large file goes and is ended in all its pieces', async () => {
  const r = await relay(), A = await open(); await A.share({ routes: [`relay:${r.url}`] });
  const big = 'x'.repeat(2_000_000), f = file(A, big), link = await A.shareFile(f.hash); assert.equal((await opens(link))?.length, big.length);
  const had = r.files.size; await A.endLink(A.openLinks().find((x) => x.kind === 'file').id);
  assert.equal(await opens(link), null); assert.ok(r.files.size < had - 1, 'the pieces went too');
});

test('deleting a file ends its link, and restoring it does not bring the link back; so does Stop sharing with every device', async () => {
  const r = await relay(), A = await open(); await A.share({ routes: [`relay:${r.url}`] });
  const one = file(A, 'one'), two = file(A, 'two'), a = await A.shareFile(one.hash), b = await A.shareFile(two.hash);
  const gone = A.append('retract', { of: one.entry.id, why: 'delete' }); await sync(A);
  for (let i = 0; i < 50 && await opens(a); i++) await new Promise((x) => setTimeout(x, 50));
  assert.equal(await opens(a), null); assert.equal(await opens(b), 'two', 'only that one');
  A.append('retract', { of: gone.id, why: 'restore' }); await sync(A); assert.equal(await opens(a), null);
  await A.stopSharing(); assert.equal(await opens(b), null); assert.deepEqual(A.openLinks(), []);
});

test('a file link that could not be ended is still listed, and is ended when the server answers', async () => {
  let r = await relay(); const port = Number(new URL(r.url).port), A = await open(); await A.share({ routes: [`relay:${r.url}`] });
  const f = file(A, 'later'), link = await A.shareFile(f.hash), id = A.openLinks().find((x) => x.kind === 'file').id;
  const real = globalThis.fetch; globalThis.fetch = async (u, o = {}) => { if (o.method === 'DELETE') throw new TypeError('no answer'); return real(u, o); };
  try { assert.deepEqual(await A.endLink(id), { ended: true, waiting: true }); assert.equal(A.openLinks().find((x) => x.id === id).ending, true); } finally { globalThis.fetch = real; }
  await sync(A); for (let i = 0; i < 50 && await opens(link); i++) await new Promise((x) => setTimeout(x, 50));
  assert.equal(await opens(link), null); assert.ok(!kinds(A).includes('file')); assert.ok(port);
});

test('a link that lets people in is listed until it is ended; who came in stays, and it lets nobody else in', async () => {
  const r = await relay(), routes = [`relay:${r.url}`], A = await open(); file(A, 'secret');
  assert.deepEqual(A.openLinks(), []);
  const edit = await A.share({ routes, edit: true }), view = await A.mirrorLink({ routes }); await A.deviceLink({ routes, name: 'My phone' });
  assert.deepEqual(A.openLinks().map((x) => [x.kind, x.name, x.write]).sort(), [['device', 'My phone', true], ['edit', '', true], ['mirror', '', false]]);
  const M = await open({ join: edit }); await sync(M, A, M);
  assert.deepEqual(M.openLinks(), [], 'a guest is not told'); await assert.rejects(M.endLink('x'), (e) => e.code === 'NOT_FOUNDER');
  await A.endLink(A.openLinks().find((x) => x.kind === 'edit').id); await sync(A, M);
  assert.deepEqual(A.openLinks(), [], 'the key changed, so the others stopped too and are not listed as open');
  assert.ok(A.devices().some((d) => d.pub === M.devicePub));
  for (const link of [edit, view]) { let J = null; try { J = await open({ join: link }); await sync(J, A, J); } catch { /* refused */ } if (J) assert.ok(!J.view().some((e) => e.op === 'file+'), 'reads nothing'); }
  assert.notEqual(parseJoin(await A.share({ routes, edit: true })).invite, parseJoin(edit).invite); assert.deepEqual(kinds(A), ['edit']);
});

test('a link ended while passes run beside it changes the key once, and who is in goes on', async () => {
  const r = await relay(), A = await open({ autosync: true, syncMs: 20 }), link = await A.share({ routes: [`relay:${r.url}`], edit: true }), G = await open({ join: link });
  await sync(G, A, G); assert.equal(A.devices().length, 1);
  const pass = setInterval(() => A.syncOnce().catch(() => {}), 1), before = parseJoin(await A.share({ edit: true })).key;
  try { assert.equal((await A.endLink(A.openLinks()[0].id)).ended, true); } finally { clearInterval(pass); }
  assert.equal(A.raw().filter((e) => e.kind === 'rekey').length, 1); assert.deepEqual(kinds(A), []);
  assert.notEqual(parseJoin(await A.share({ edit: true })).key, before);
  const f = file(A, 'after'); await sync(A, G, G); assert.ok(G.view().some((e) => e.body && e.body.hash === f.hash));
});

test('restoring a document does not put its link back; a link made afterwards works', async () => {
  const A = await open(), doc = { id: 'd1', title: 'T', kind: 'doc', blocks: [{ id: 'b', t: 'p', x: 'x' }] }, made = A.append('doc+', { id: 'd1', title: 'T', kind: 'doc' });
  const mark = async () => { const link = await L.newLink(); A.append('link=', await L.onMark(A.view(), doc, link, 'https://relay.example', (t) => A.sealForOwners(t))); return link; };
  const first = await mark(), state = () => L.foldLinks(A.view(), A.owner()); assert.ok(state().live.has('d1'));
  const gone = A.append('retract', { of: made.id, why: 'delete' }); A.append('retract', { of: gone.id, why: 'restore' });
  assert.equal(state().live.has('d1'), false); assert.equal(state().out.has('d1'), false); assert.deepEqual(state().off.map((m) => m.reader), [first.reader]);
  const second = await mark(); assert.equal(state().live.get('d1').reader, second.reader); assert.deepEqual(state().off.map((m) => m.reader), [first.reader]);
});

test('a portal row given to another customer stops going to the first, and is offered for the second', async () => {
  const S = await open(); for (const [op, body] of P.exampleEntries('crm')) S.append(op, body);
  const fold = () => P.foldPortals(S.view(), S.owner()), db = () => materialize(S.view()), portal = [...fold().portals.values()][0], rec = portal.records[0];
  const [maya, tom] = db().tables.find((t) => t.id === portal.people.table).rows, row = db().tables.find((t) => t.id === rec.table).rows[0], people = db().tables.find((t) => t.id === portal.people.table);
  const gets = (p) => P.recordsFor(db(), portal, p.id, fold().ties).tables[1].rows.map((r) => r.id), waits = (p) => P.untiedFor(db(), portal, p.id, fold().ties);
  assert.ok(gets(maya).includes(row.id), 'control');
  S.append('cell=', { tb: rec.table, rid: row.id, fid: rec.link, v: 'Tom Berg' });
  assert.ok(!gets(maya).includes(row.id) && !gets(tom).includes(row.id)); assert.equal(waits(tom).find((x) => x.rid === row.id)?.moved, undefined); assert.equal(waits(maya).find((x) => x.rid === row.id).moved, 'Tom Berg');
  S.append('tie=', { portal: portal.id, tb: rec.table, rid: row.id, person: tom.id, on: true }); assert.ok(gets(tom).includes(row.id) && !gets(maya).includes(row.id));
  S.append('cell=', { tb: rec.table, rid: row.id, fid: rec.link, v: '' }); assert.ok(!gets(tom).includes(row.id), 'naming nobody is not shared');
  const kept = gets(maya); S.append('cell=', { tb: people.id, rid: maya.id, fid: people.columns[0].id, v: 'Maya O.' }); assert.deepEqual(gets(maya), kept, 'a person whose name was changed keeps what is theirs');
});

test('a row given to somebody who is not in the portal, or whose name is typed another way, stops going to the first person; one whose column is gone goes on', async () => {
  const S = await open(); for (const [op, body] of P.exampleEntries('crm')) S.append(op, body);
  const st = () => P.foldPortals(S.view(), S.owner()), db = () => materialize(S.view()), portal = [...st().portals.values()][0], rec = portal.records[0], maya = db().tables.find((t) => t.id === portal.people.table).rows[0], row = db().tables.find((t) => t.id === rec.table).rows[0];
  const gets = () => P.recordsFor(db(), portal, maya.id, st().ties, st().since).tables[1].rows.some((r) => r.id === row.id), say = (v) => S.append('cell=', { tb: rec.table, rid: row.id, fid: rec.link, v });
  for (const v of ['Zoe New', 'tom berg ']) { say(v); assert.equal(gets(), false, v); say('maya okafor'); assert.equal(gets(), true, 'and is hers again'); }
  S.append('retract', { of: S.view().find((e) => e.op === 'fld+' && e.body.id === rec.link).id }); assert.equal(gets(), true);
});

test('editing a file leaves the link to the version that was sent; deleting the file ends it', async () => {
  const r = await relay(), A = await open(); await A.share({ routes: [`relay:${r.url}`] });
  const one = file(A, 'v1'), link = await A.shareFile(one.hash), bytes = new TextEncoder().encode('v2'), hash = sha(bytes); A.blobs.put(hash, bytes, 'text/plain');
  const two = A.append('file+', { ws: 'w1', hash, name: 'a.txt', size: 2, type: 'text/plain', prev: one.entry.id }); A.append('retract', { of: one.entry.id });
  await sync(A); await new Promise((x) => setTimeout(x, 200)); assert.equal(await opens(link), 'v1'); assert.ok(kinds(A).includes('file'));
  A.append('retract', { of: two.id }); await sync(A); for (let i = 0; i < 50 && await opens(link); i++) await new Promise((x) => setTimeout(x, 50));
  assert.equal(await opens(link), null);
});

test('a link for an assistant and a link for a member are listed as soon as they are made', async () => {
  const r = await relay(), routes = [`relay:${r.url}`], A = await open(), G = await open({ join: await A.share({ routes, edit: true }) }); await sync(G, A);
  await A.assistantLink({ routes }); assert.ok(kinds(A).includes('assistant'));
  await A.sponsorLink({ routes, for: G.devicePub }); assert.ok(kinds(A).includes('member'));
});

test('who can see what: a guest is told of everybody, links and pages are listed, and a place that keeps a copy is not called nothing', () => {
  assert.match(exposure({ role: 'guest' }).headline.title, /You and everyone else/); assert.match(exposure({ role: 'guest', devices: [{ name: 'Ann' }, { name: 'Bo' }] }).headline.title, /3 holders/);
  const g = exposure({ role: 'founder', links: [{ name: 'Link that can edit', kind: 'door', write: true, sub: 'Opens everything until Friday' }, ...['thing', 'page', 'form', 'portal'].map((kind) => ({ name: kind, kind }))] }).groups.find((x) => x.title === 'LINKS AND PUBLIC PAGES');
  assert.deepEqual(g.actors.map((a) => a.name), ['Link that can edit', 'thing', 'page', 'form', 'portal']); assert.match(g.actors[0].read, /Everything.*deleted/);
  const solo = exposure({ role: 'solo', routes: [{ uri: 'gmail:me' }] }); assert.ok(!JSON.stringify(solo).includes('leaves')); assert.match(JSON.stringify(exposure({ role: 'solo' })), /nothing leaves it/);
});
