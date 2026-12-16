// Who may make something public. Anyone who can write to a log can write a grant, a group and a retraction in it, so what `db site export` (and the site a stranger is served)
// shows of a value is decided by the writer of that value: it is public only if they shared it with everyone, themselves or through a grant they allowed to be passed on.
// What would show it wrong: a value in an export that its writer never shared with everyone, or took back; and, the other way, what its writer did share missing.
//
// This file needs no clone of pharos: it stands in for the three modules the facade is handed (PHAROS_SRC) with a log of its own in a temp folder, which is all these paths use.
import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'facade-public-'));
process.on('exit', () => fs.rmSync(root, { recursive: true, force: true }));
const put = (rel, text) => { fs.mkdirSync(path.dirname(path.join(root, 'src', rel)), { recursive: true }); fs.writeFileSync(path.join(root, 'src', rel), text); };
put('lib/pharos.mjs', `
import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto';
const file = (dir) => path.join(dir, 'log.phr');
const read = (dir) => (fs.existsSync(file(dir)) ? fs.readFileSync(file(dir), 'utf8').split('\\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
export function open(name, { dir, writer }) { fs.mkdirSync(dir, { recursive: true }); return { dir, by: writer }; }
export function weave(h, e) {
  const entry = { ...e, of: e.of || [], by: h.by, at: new Date().toISOString(), id: crypto.createHash('sha256').update(JSON.stringify([e, h.by, read(h.dir).length])).digest('hex') };
  fs.appendFileSync(file(h.dir), JSON.stringify(entry) + '\\n'); return entry;
}
export const entries = (h) => read(h.dir);
export function fold(h, { addr }) {
  const all = read(h.dir), gone = new Set();
  for (let i = all.length - 1; i >= 0; i--) if (all[i].kind === 'retract' && !gone.has(all[i].id)) for (const id of all[i].of) gone.add(id);
  return { entries: all.filter((e) => e.addr === addr && e.kind !== 'retract' && !gone.has(e.id)) };
}
export function migrate() {}
`);
put('eoql/src/index.mjs', `
export const openEntries = (entries) => ({ entries });
export function close() {}
export function run(h, q) {
  const all = h.entries, gone = new Set();
  for (let i = all.length - 1; i >= 0; i--) if (all[i].kind === 'retract' && !gone.has(all[i].id)) for (const id of all[i].of) gone.add(id);
  let rows = all.map((e, i) => ({ _id: e.id, _cell: e.cell, _kind: e.kind, _addr: e.addr, _by: e.by, _at: e.at, _of: e.of, _pos: i, _retracted: gone.has(e.id) ? 1 : 0, body: e.body }));
  const after = (mark, end) => { const i = q.indexOf(mark); return i < 0 ? null : JSON.parse(q.slice(i + mark.length, q.indexOf(end, i + mark.length) + (end === ']' ? 1 : 0))); };
  const addr = after('addr: ', q.includes('; collapse') ? ')' : ')'), kinds = after('kinds: ', ']');
  if (addr !== null) rows = rows.filter((r) => r._addr === addr);
  if (kinds !== null) rows = rows.filter((r) => kinds.includes(r._kind));
  if (!q.startsWith('DEF(')) rows = rows.filter((r) => r._kind !== 'retract' && r._kind !== 'kind');
  return { rows };
}
`);
put('eoql/vendor/placed/placed.mjs', `export function openRoot() { throw new Error('this stand-in keeps plain logs only'); }\n`);
process.env.PHAROS_SRC = path.join(root, 'src');
process.env.DB_STORE = 'plain';

const { openLog, say, forget } = await import('./db.mjs');
const { lend, give, group, revoke, putKind, liveKind, GRANT_CELL } = await import('./grant.mjs');
const { defineSite, exportSite, renderSinglePageHtml } = await import('./site.mjs');

let n = 0;
/** alice's contact, unsealed and shared with nobody, and a site with one page over contacts that says it is public */
async function setup() {
  const dir = path.join(root, `log-${++n}`);
  const open = (writer) => openLog({ dir, writer, store: 'plain' });
  const alice = await open('alice'), bob = await open('bob');
  await say(alice, 'add', 'contact:ana', { name: 'Ana', phone: 'ALICE-PHONE' });
  await defineSite(alice, { title: 'T', pages: [{ path: '/', title: 'People', kind: 'contact', access: 'public' }] });
  return { dir, alice, bob };
}
async function exported(dir) {
  const out = path.join(root, `out-${++n}`);
  await exportSite(dir, out);
  return fs.readFileSync(path.join(out, 'index.html'), 'utf8');
}
const notThere = async (dir, what = ['ALICE-PHONE', 'Ana']) => {
  const html = await exported(dir), served = (await renderSinglePageHtml(dir, '/', { reader: '*', authed: false, shared: true })).html;
  for (const x of what) { assert.ok(!html.includes(x), `${x} is in the export`); assert.ok(!served.includes(x), `${x} is served to a stranger`); }
};

test('what nobody shared is not exported', async () => {
  const { dir } = await setup();
  await notThere(dir);
});

/* ---- only the writer of a value makes it public ---- */

test('another writer\'s grant of everything to everyone does not', async () => {
  const { dir, bob } = await setup();
  await lend(bob, { to: '*', scope: {}, can: ['read'] });
  await notThere(dir);
});

test('nor a grant of that address, of its kind, or of one of its fields, nor a gift', async () => {
  for (const [act, scope] of [[lend, { addr: 'contact:ana' }], [lend, { kind: 'contact' }], [lend, { kind: 'contact', fields: ['phone'] }], [give, { addr: 'contact:ana' }]]) {
    const { dir, bob } = await setup();
    await act(bob, { to: '*', scope, can: ['read'] });
    await notThere(dir);
  }
});

test('nor a grant that says it is from the writer and was written by somebody else', async () => {
  const { dir, bob } = await setup();
  await putKind(bob, GRANT_CELL, 'grant', 'grant:alice:*:claimed', { from: 'alice', to: '*', scope: {}, can: ['read'], until: null, gift: false, basis: [] });
  await notThere(dir);
});

test('nor being a writer at the same address', async () => {
  const { dir, bob } = await setup();
  await say(bob, 'set', 'contact:ana', { note: 'mine' });
  await lend(bob, { to: '*', scope: { addr: 'contact:ana' }, can: ['read'] });
  const html = await exported(dir);
  assert.ok(!html.includes('ALICE-PHONE') && !html.includes('Ana'));
  assert.ok(html.includes('mine'), 'what bob wrote there himself, and shared, is his to show');
});

test('nor a group, whoever says who is in it: everyone is only ever "*"', async () => {
  const { dir, alice, bob } = await setup();
  await lend(alice, { to: 'group:friends', scope: { addr: 'contact:ana' }, can: ['read'] });
  await group(bob, 'friends', ['*']);
  await notThere(dir);
});

test('nor passing on a grant made to a group, by somebody who put themselves in the group', async () => {
  const { dir, alice, bob } = await setup();
  await group(alice, 'editors', ['carol']);
  const g = await lend(alice, { to: 'group:editors', scope: { addr: 'contact:ana' }, can: ['read', 'delegate'] });
  await group(bob, 'editors', ['bob']);
  await lend(bob, { to: '*', scope: { addr: 'contact:ana' }, can: ['read'], basis: [g.id] });
  await notThere(dir);
});

test('nor passing on a grant that was for reading only, or passing on more of it than was given', async () => {
  {
    const { dir, alice, bob } = await setup();
    const g = await lend(alice, { to: 'bob', scope: { addr: 'contact:ana' }, can: ['read'] });
    await lend(bob, { to: '*', scope: { addr: 'contact:ana' }, can: ['read'], basis: [g.id] });
    await notThere(dir);
  }
  {
    const { dir, alice, bob } = await setup();
    const g = await lend(alice, { to: 'bob', scope: { addr: 'contact:ana', fields: ['name'] }, can: ['read', 'delegate'] });
    await lend(bob, { to: '*', scope: { addr: 'contact:ana' }, can: ['read'], basis: [g.id] });
    await notThere(dir, ['ALICE-PHONE']);
  }
});

/* ---- taken back stays taken back ---- */

test('what the writer stopped sharing is not shared again by somebody else undoing that', async () => {
  const { dir, alice, bob } = await setup();
  const g = await lend(alice, { to: '*', scope: { addr: 'contact:ana' }, can: ['read'] });
  assert.ok((await exported(dir)).includes('ALICE-PHONE'));
  const off = await revoke(alice, g.id);
  await notThere(dir);
  bob.weave({ cell: 'NUL·Figure', kind: 'retract', addr: off.addr, body: {}, of: [off.id] });
  await notThere(dir);
});

test('nor is a value its writer hid', async () => {
  const { dir, alice, bob } = await setup();
  await lend(alice, { to: '*', scope: { addr: 'contact:ana' }, can: ['read'] });
  const hid = await forget(alice, 'contact:ana');
  bob.weave({ cell: 'NUL·Figure', kind: 'retract', addr: 'contact:ana', body: {}, of: [hid.id] });
  const out = path.join(root, `out-${++n}`);
  await exportSite(dir, out);
  assert.ok(!fs.readFileSync(path.join(out, 'index.html'), 'utf8').includes('ALICE-PHONE'));
});

test('nor an earlier, wider version of a grant the writer has since narrowed', async () => {
  const { dir, alice, bob } = await setup();
  await lend(alice, { to: '*', scope: { addr: 'contact:ana' }, can: ['read'] });
  const live = (await liveKind(dir, 'grant'))[0];
  const narrowed = alice.weave({ cell: GRANT_CELL, kind: 'grant', addr: live.addr, body: { ...live.body, until: '2020-01-01T00:00:00Z' }, of: [live.id] });
  await notThere(dir);
  bob.weave({ cell: 'NUL·Figure', kind: 'retract', addr: live.addr, body: {}, of: [narrowed.id] });
  await notThere(dir);
});

/* ---- what must keep working ---- */

test('the writer shares a record with everyone and it is exported', async () => {
  const { dir, alice } = await setup();
  await lend(alice, { to: '*', scope: { addr: 'contact:ana' }, can: ['read'] });
  const html = await exported(dir);
  assert.ok(html.includes('Ana') && html.includes('ALICE-PHONE'));
});

test('a kind, everything, or a gift: each as the writer said it', async () => {
  for (const [act, scope] of [[lend, { kind: 'contact' }], [lend, {}], [give, { addr: 'contact:ana' }]]) {
    const { dir, alice } = await setup();
    await act(alice, { to: '*', scope, can: ['read'] });
    assert.ok((await exported(dir)).includes('ALICE-PHONE'), JSON.stringify(scope));
  }
});

test('one field shared is one field exported', async () => {
  const { dir, alice } = await setup();
  await lend(alice, { to: '*', scope: { addr: 'contact:ana', fields: ['name'] }, can: ['read'] });
  const html = await exported(dir);
  assert.ok(html.includes('Ana') && !html.includes('ALICE-PHONE'));
});

test('another writer\'s later value at the address is not shown under the first writer\'s grant', async () => {
  const { dir, alice, bob } = await setup();
  await lend(alice, { to: '*', scope: { addr: 'contact:ana' }, can: ['read'] });
  await say(bob, 'set', 'contact:ana', { phone: 'BOB-SAYS' });
  const html = await exported(dir);
  assert.ok(html.includes('ALICE-PHONE') && !html.includes('BOB-SAYS'));
});

test('a grant the writer allowed to be passed on can be passed on to everyone', async () => {
  const { dir, alice, bob } = await setup();
  const g = await lend(alice, { to: 'bob', scope: { kind: 'contact' }, can: ['read', 'delegate'] });
  await lend(bob, { to: '*', scope: { kind: 'contact', fields: ['name'] }, can: ['read'], basis: [g.id] });
  const html = await exported(dir);
  assert.ok(html.includes('Ana') && !html.includes('ALICE-PHONE'));
});

test('and by a member of the group it was given to, when the writer says who is in the group', async () => {
  const { dir, alice, bob } = await setup();
  await group(alice, 'editors', ['bob']);
  const g = await lend(alice, { to: 'group:editors', scope: { addr: 'contact:ana' }, can: ['read', 'delegate'] });
  await lend(bob, { to: '*', scope: { addr: 'contact:ana' }, can: ['read'], basis: [g.id] });
  assert.ok((await exported(dir)).includes('ALICE-PHONE'));
});

test('each writer shares their own', async () => {
  const { dir, bob } = await setup();
  await say(bob, 'add', 'contact:ben', { name: 'Ben' });
  await lend(bob, { to: '*', scope: { kind: 'contact' }, can: ['read'] });
  const html = await exported(dir);
  assert.ok(html.includes('Ben') && !html.includes('Ana') && !html.includes('ALICE-PHONE'));
});
