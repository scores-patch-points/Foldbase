// The doors for AIs: with no lease nothing is answered, on this computer or not; what is answered went through the gate and is written down first; and the CLI asks for a person.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Session, lockedFile } from '../connect/session.mjs';
import { makeKeeper, askKeeper, doorOf, journalFile, journalOf } from '../connect/keeper.mjs';
import { apiServer } from '../connect/api.mjs';
import { run } from '../connect/cli.mjs';
import { createTable, addRows } from '../connect/data.mjs';
import { WORDS, ask } from './_words.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)), MCP = path.join(here, '..', 'connect', 'mcp.mjs'), CLI = path.join(here, '..', 'connect', 'cli.mjs');
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'keep-'))), dir = path.join(tmp, 's'), closing = [];
after(async () => { for (const c of closing.reverse()) await c(); fs.rmSync(tmp, { recursive: true, force: true }); });
const SECRETS = ['Quillon', 'Vantreight', 'ada@made-up.example', '5550134', 'hunter2pw', 'Patients', 'Notes'];
const clean = (x) => { const s = JSON.stringify(x); for (const w of SECRETS) assert.ok(!s.includes(w), `${w} in ${s}`); return s; };

let session, keeper, token, port;
test('a new Foldbase is locked with the person\'s words: no key and no name lie beside it', async () => {
  session = new Session({ dir, words: WORDS, write: true, syncMs: 3_600_000 });
  const space = await session.create({ name: 'Quillon family' });
  createTable(space, { name: 'Patients', fields: [{ name: 'Name' }, { name: 'Notes', type: 'longtext' }, { name: 'Mail', type: 'email' }, { name: 'Age', type: 'number' }] });
  await addRows(space, { table: 'Patients', rows: [{ Name: 'Ada Quillon', Notes: 'she was at the house of Vantreight, password is hunter2pw, call 555-0134', Mail: 'ada@made-up.example', Age: 41 }] });
  await space.settle();
  assert.deepEqual(fs.readdirSync(dir).filter((f) => f.startsWith('passphrase')), ['passphrase.locked']);
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
  for (const f of walk(dir)) { const s = f + fs.readFileSync(f, 'latin1'); for (const w of SECRETS) assert.ok(!s.includes(w), `${w} lies in ${f}`); assert.equal(fs.statSync(f).mode & 0o077, 0, f); }
  assert.ok(session.provedBy(WORDS)); assert.ok(!session.provedBy('other words here'));
  await assert.rejects(new Session({ dir }).get(), /locked/); await assert.rejects(new Session({ dir, words: 'other words here' }).get(), /not the words/);
});
test('no lease, a made-up one, an ended one and a tool it does not cover: refused, and each is written down', async () => {
  keeper = await makeKeeper(session, { judge: async (ts) => ts.map(() => []) }); await keeper.listen({ idleMs: 0 }); closing.push(() => session.close(), () => keeper.close());
  const at = doorOf(dir);
  assert.equal(fs.statSync(at).mode & 0o077, 0, 'only this login opens the socket');
  for (const lease of [undefined, '', 'fbl_guess', WORDS]) await assert.rejects(askKeeper(at, { op: 'ask', lease, tool: 'space_overview', args: {} }), /nothing without a lease/);
  await assert.rejects(askKeeper(at, { op: 'lease', words: 'wrong words here', agent: 'x', expires: Date.now() + 1e6 }), /not the words/);
  const l = await askKeeper(at, { op: 'lease', words: WORDS, agent: 'Claude', expires: Date.now() + 3600e3 }); token = l.lease;
  for (const tool of ['search', 'list_files', 'read_document', 'get_link', 'add_rows', 'shred', 'Quillon']) await assert.rejects(askKeeper(at, { op: 'ask', lease: token, tool, args: { text: 'Ada' } }), (e) => !!clean(e.message));
  const brief = await askKeeper(at, { op: 'lease', words: WORDS, agent: 'Other', expires: Date.now() + 3600e3 });
  await askKeeper(at, { op: 'end', words: WORDS, which: 'Other' });
  await assert.rejects(askKeeper(at, { op: 'ask', lease: brief.lease, tool: 'space_overview', args: {} }), /ended by the owner/);
  const { rows, problem } = await keeper.journal.check(); assert.equal(problem, ''); assert.equal(rows.length, 12); assert.ok(rows.every((r) => r.refused)); clean(rows);
});
const seen = async (askOne) => {
  const o = await askOne('space_overview', {}); clean(o); const table = o.databases[0].tables[0].name;
  const r = await askOne('query', { table }); clean(r); const [, name, notes, mail, age] = r.rows[0];
  assert.match(name, /^⟦word\.[0-9a-f]{12}⟧ ⟦word/); assert.match(notes, /was at the .* of ⟦word/); assert.ok(notes.includes('⟦secret⟧'), notes); assert.match(mail, /^⟦email\./); assert.equal(age, 41);
  return { table, name };
};
test('two leases share no stand-in: what one assistant was shown cannot be matched with what another was', async () => {
  const at = doorOf(dir), shown = async (lease) => { const ask = (tool, args) => askKeeper(at, { op: 'ask', lease, tool, args }), o = await ask('space_overview', {}); return [o, await ask('query', { table: o.databases[0].tables[0].name })]; };
  const marks = (x) => new Set(JSON.stringify(x).match(/[0-9a-f]{12}/g)), other = await askKeeper(at, { op: 'lease', words: WORDS, agent: 'Second', expires: Date.now() + 3600e3 });
  const a = marks(await shown(token)), again = marks(await shown(token)), b = marks(await shown(other.lease));
  assert.ok(a.size > 5 && b.size === a.size); assert.deepEqual(again, a, 'within one lease they stay'); assert.deepEqual([...a].filter((x) => b.has(x)), []);
});
test('over MCP: the process holds no key, and a key in its settings is refused', async () => {
  const mcp = (env) => { const c = spawn(process.execPath, [MCP], { env: { PATH: process.env.PATH, HOME: tmp, FOLDBASE_DIR: dir, ...env }, stdio: ['pipe', 'pipe', 'ignore'] }); let buf = '', n = 0; const wait = new Map(); c.stdout.on('data', (d) => { buf += d; let k; while ((k = buf.indexOf('\n')) >= 0) { const j = JSON.parse(buf.slice(0, k)); buf = buf.slice(k + 1); wait.get(j.id)?.(j); } }); return { call: (method, params) => new Promise((r) => { wait.set(++n, r); c.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: n, method, params })}\n`); }), end: () => c.stdin.end() }; };
  const tool = (c) => async (name, args) => { const { result } = await c.call('tools/call', { name, arguments: args }); if (result.isError) throw new Error(result.content[0].text); return JSON.parse(result.content[0].text); };
  const good = mcp({ FOLDBASE_LEASE_TOKEN: token }), bare = mcp({}), whole = mcp({ FOLDBASE_LINK: 'eodb-join:x', FOLDBASE_LEASE_TOKEN: token }), words = mcp({ FOLDBASE_PASSPHRASE: WORDS });
  const first = await seen(tool(good)); assert.deepEqual(await seen(tool(good)), first, 'the same stand-ins each time');
  assert.deepEqual((await good.call('tools/list')).result.tools.map((t) => t.name).sort(), ['query', 'space_overview']);
  // set up before leases, or without one: every tool, and every old way, gets one plain sentence saying what to do, and nothing else
  const said = async (c, name) => { let m = ''; await assert.rejects(tool(c)(name, { text: 'Ada', table: 'Patients' }), (e) => { m = e.message; return true; }); clean(m); assert.equal(m.split(/[.!?](?:\s|$)/).filter(Boolean).length, 1, m); assert.ok(m.endsWith('.') && m.includes('`foldbase unlock`') && m.includes('`foldbase lease') && m.includes('FOLDBASE_LEASE_TOKEN'), m); return m; };
  const olds = [[{ FOLDBASE_LINK: 'eodb-join:x' }, 'FOLDBASE_LINK'], [{ FOLDBASE_LINK: 'eodb-join:x', FOLDBASE_WRITE: '1', FOLDBASE_PASSPHRASE: WORDS }, 'FOLDBASE_LINK and FOLDBASE_PASSPHRASE'], [{ FOLDBASE_LEASE: path.join(dir, 'lease.json') }, 'FOLDBASE_LEASE'], [{ EODB_PASSPHRASE: WORDS }, 'EODB_PASSPHRASE']].map(([env, names]) => [mcp(env), names]);
  for (const name of ['space_overview', 'query', 'search', 'read_document', 'add_rows']) { await said(bare, name); for (const c of [whole, words]) assert.match(await said(c, name), /old way and is closed/); for (const [c, names] of olds) assert.ok((await said(c, name)).includes(`take ${names} out`)); }
  for (const [c] of olds) c.end();
  for (const c of [good, bare, whole, words]) c.end();
});
test('over HTTP: a lease or nothing, and no way to the raw routes', async () => {
  const server = apiServer(session, { ask: (...a) => keeper.ask(...a, 'http') }); await new Promise((r) => server.listen(0, '127.0.0.1', r)); port = server.address().port; closing.push(() => { server.closeAllConnections(); server.close(); });
  const get = async (p, key, method = 'GET') => { const r = await fetch(`http://127.0.0.1:${port}${p}`, { method, headers: key ? { authorization: `Bearer ${key}` } : {} }); return { status: r.status, body: await r.json().catch(() => null) }; };
  for (const p of ['/api/overview', '/api/tables', '/api/tables/Patients', '/api/export.sql', '/api/export.json', '/api/convert', '/api/files', '/api/automations', '/api/query?sql=select+1', '/api/search?q=Ada']) for (const key of [null, 'wrong', server.apiToken, WORDS]) { const r = await get(p, key); assert.equal(r.status, 401, `${p} ${JSON.stringify(r)}`); clean(r.body); }
  for (const p of ['/api/tables', '/api/export.sql', '/api/export.json', '/api/convert', '/api/files', '/api/automations', '/api/query?sql=select+1', '/api/search?q=Ada']) { const r = await get(p, token); assert.equal(r.status, 403, p); clean(r.body); }
  assert.equal((await get('/api/links', token, 'POST')).status, 403);
  await seen(async (tool, { table } = {}) => (await get(tool === 'query' ? `/api/tables/${table}` : '/api/overview', token)).body);
  const shut = apiServer(session, {}); await new Promise((r) => shut.listen(0, '127.0.0.1', r)); assert.equal((await fetch(`http://127.0.0.1:${shut.address().port}/api/overview`)).status, 401); shut.closeAllConnections(); shut.close();
});
test('what was asked in the app shows in the audit: added once, never shown back, and not from the AIs\' own door', async () => {
  const at = doorOf(dir), row = { id: 'r1', at: Date.now() - 1000, agent: 'gemma2:2b', door: 'chat', tool: 'ask', mode: 'device', released: 1, text: 'Ada Quillon' }, was = (await keeper.journal.check()).rows.length;
  assert.deepEqual(await askKeeper(at, { op: 'app', rows: [row, row, { agent: 'no id' }] }), { kept: 1 }); assert.deepEqual(await askKeeper(at, { op: 'app', rows: [row] }), { kept: 0 }); assert.deepEqual(await askKeeper(at, { op: 'app', rows: 'x' }), { kept: 0 });
  const { rows, problem } = await keeper.journal.check(); assert.equal(problem, ''); assert.equal(rows.length, was + 1); assert.equal(rows.at(-1).door, 'app: chat'); clean(rows);
});
test('if a look cannot be written down it is not given', async () => {
  const at = journalFile(dir), kept = fs.readFileSync(at); fs.rmSync(at); fs.mkdirSync(at);
  await assert.rejects(keeper.ask(token, 'space_overview', {}, 'mcp'));
  fs.rmdirSync(at); fs.writeFileSync(at, kept, { mode: 0o600 });
  await keeper.ask(token, 'space_overview', {}, 'mcp');
});
test('the command line: a program with no terminal gets nothing, wrong words get nothing, the person sees everything', async () => {
  const env = { PATH: process.env.PATH, HOME: tmp }, sh = (...a) => spawnSync(process.execPath, [CLI, ...a, '--dir', dir], { env: { ...env, FOLDBASE_PASSPHRASE: '' }, encoding: 'utf8', detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  for (const a of [['status'], ['call', 'query', '{"table":"Patients"}'], ['devices'], ['audit'], ['site', path.join(tmp, 'site')], ['link', '--write']]) { const r = sh(...a); assert.notEqual(r.status, 0); clean(r.stdout + r.stderr); }
  await assert.rejects(run(['call', 'query', '{"table":"Patients"}', '--dir', dir], { env: {}, out: () => {}, ask: async () => 'wrong words here' }), /not the words/);
  let got; await run(['call', 'query', '{"table":"Patients"}', '--dir', dir], { env: {}, out: (v) => { got = v; }, ask }); assert.ok(JSON.stringify(got).includes('Quillon'));
});
test('the audit: listed, filtered, kept across a restart, and a changed record shows', async () => {
  const audit = async (...a) => { const got = []; await run(['audit', ...a, '--dir', dir], { env: {}, out: (v) => got.push(v), ask }); return got; };
  const [all] = await audit('--json'); assert.ok(all.whole && all.rows.length > 20); clean(all); assert.ok(!JSON.stringify(all).includes('⟦'));
  const read = all.rows.filter((r) => r.agent === 'Claude' && r.tool === 'query' && !r.refused); assert.ok(read.length >= 3); assert.equal(read[0].withheld, 0); assert.ok(read[0].kinds.word > 0 && read[0].kinds.secret === 1); assert.deepEqual([...new Set(read.map((r) => r.door))].sort(), ['http', 'mcp']);
  assert.ok((await audit('--json', '--assistant', 'claude'))[0].rows.every((r) => r.agent === 'Claude')); assert.equal((await audit('--json', '--until', '2020-01-01'))[0].rows.length, 0);
  assert.deepEqual((await audit('--check'))[0], { rows: all.rows.length, whole: true });
  const at = journalFile(dir), lines = fs.readFileSync(at, 'utf8').trim().split('\n'); clean(fs.readFileSync(at, 'utf8'));
  const flip = (l) => l.slice(0, 40) + (l[40] === 'A' ? 'B' : 'A') + l.slice(41);
  for (const [what, changed] of [['changed', lines.with(3, flip(lines[3]))], ['taken out', lines.toSpliced(3, 1)], ['swapped', lines.with(3, lines[4]).with(4, lines[3])], ['cut off the end', lines.slice(0, -1)], ['emptied', []], ['repeated', [...lines, lines.at(-1)]]]) {
    fs.writeFileSync(at, changed.map((l) => `${l}\n`).join('')); await assert.rejects(audit('--check'), /was changed/, what);
  }
  const space = await session.get(); fs.writeFileSync(at, `${lines.slice(0, -1).join('\n')}\n`);
  await assert.rejects((await journalOf(space, dir)).write({ agent: 'x' }), /damaged/, 'nothing is added to a changed record');
  fs.writeFileSync(at, `${lines.join('\n')}\n`); assert.equal((await audit('--check'))[0].whole, true);
});
test('a folder from before still opens, and is locked once the person says so', async () => {
  const old = path.join(tmp, 'old'), s = new Session({ dir: old, passphrase: 'x'.repeat(43), write: true, syncMs: 3_600_000 }); await s.create({ name: 'Old' }); await s.close();
  // as it was made before: the key in the open beside the data
  const legacy = path.join(tmp, 'legacy'); fs.mkdirSync(legacy, { mode: 0o700 }); fs.writeFileSync(path.join(legacy, 'passphrase'), `${'y'.repeat(43)}\n`, { mode: 0o600 });
  const l = new Session({ dir: legacy, write: true, syncMs: 3_600_000 }); await l.create({ name: 'Legacy' }); createTable(l.space, { name: 'T', fields: [{ name: 'a' }] }); await l.close();
  await assert.rejects(run(['status', '--dir', legacy], { env: {}, out: () => {}, ask }), /lies open/);
  await run(['protect', '--dir', legacy], { env: {}, out: () => {}, ask });
  assert.ok(!fs.existsSync(path.join(legacy, 'passphrase')) && fs.existsSync(lockedFile(legacy)));
  let got; await run(['status', '--dir', legacy], { env: {}, out: (v) => { got = v; }, ask }); assert.ok(JSON.stringify(got).includes('"T"'));
});
test('left alone, it locks; and a second keeper is refused while one is there', async () => {
  const d = path.join(tmp, 'idle'), s = new Session({ dir: d, words: WORDS, write: true, syncMs: 3_600_000 }); await s.create({}); const k = await makeKeeper(s); let locked = false;
  await k.listen({ idleMs: 40, onIdle: () => { locked = true; } }); const k2 = await makeKeeper(s); await assert.rejects(k2.listen(), /already unlocked/);
  await new Promise((r) => setTimeout(r, 250)); assert.ok(locked); k.close(); await assert.rejects(askKeeper(doorOf(d), { op: 'ask' }), /locked/); await s.close();
});
test('a row\'s id and a field\'s type are words somebody wrote: neither leaves as it is', async () => {
  const at = path.join(tmp, 'ids'), one = new Session({ dir: at, words: WORDS, write: true, syncMs: 3_600_000 }), space = await one.create({ name: 'Quillon ids' }); createTable(space, { name: 'Patients', fields: [{ name: 'Age', type: 'number' }] }); await addRows(space, { table: 'Patients', rows: [{ Age: 41 }] });
  const mine = await makeKeeper(one, {}); closing.push(() => one.close(), () => mine.close()); const l = (await mine.lease({ agent: 'x', expires: Date.now() + 1e6 })).lease, tb = space.view().find((e) => e.op === 'tb+').body.id;
  space.append('row+', { tb, id: 'Ada.Quillon', v: {} }); space.append('fld+', { tb, id: 'f-odd', n: 'Odd', t: 'Vantreight' }); await space.settle();
  const go = (tool, args) => mine.ask(l, tool, args, 'test'), o = await go('space_overview', {}), table = o.databases[0].tables[0].name;
  clean(o); const r = await go('query', { table }); clean(r); assert.equal(r.rows.length, 2); assert.notEqual(r.rows[0][0], r.rows[1][0]); assert.deepEqual((await go('query', { table })).rows.map((x) => x[0]), r.rows.map((x) => x[0]), 'the same row, the same handle');
});

test('a field is opened only by a name that fits one field: a second one by that name, also a later one, closes it again', async () => {
  const at = path.join(tmp, 'twice'), one = new Session({ dir: at, words: WORDS, write: true, syncMs: 3_600_000 }), space = await one.create({ name: 'Two shops' });
  const make = async (database, text) => { createTable(space, { name: 'People', database, fields: [{ name: 'Notes', type: 'longtext' }] }); await addRows(space, { table: 'People', database, rows: [{ Notes: text }] }); };
  await make('East', 'Vantreight');
  const k = await makeKeeper(one, { judge: async (ts) => ts.map(() => []) }); await k.listen({ idleMs: 0 }); closing.push(() => one.close(), () => k.close());
  const door = doorOf(at), lease = (fields) => askKeeper(door, { op: 'lease', words: WORDS, agent: 'Claude', expires: Date.now() + 3600e3, fields });
  const cells = async (l) => { const ask = (tool, args) => askKeeper(door, { op: 'ask', lease: l.lease, tool, args }), out = []; for (const d of (await ask('space_overview', {})).databases) for (const t of d.tables) out.push((await ask('query', { table: t.name })).rows[0][1]); return out; };
  const short = await lease(['People.Notes']); assert.deepEqual(await cells(short), ['Vantreight'], 'the one field the person opened');
  await assert.rejects(lease(['People.Nothing']), /no field called/);
  await make('West', 'Quillon');
  await assert.rejects(lease(['People.Notes']), /more than one field.*East\.People\.Notes.*West\.People\.Notes/);
  const none = await cells(short); assert.equal(none.length, 2); assert.ok(none.every((c) => !/Vantreight|Quillon/.test(c)), JSON.stringify(none));
  const full = await cells(await lease(['East.People.Notes'])); assert.ok(full.includes('Vantreight') && !JSON.stringify(full).includes('Quillon'), JSON.stringify(full));
});
