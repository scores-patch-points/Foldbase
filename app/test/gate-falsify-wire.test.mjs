// gate-falsify-wire.test.mjs: the same attack as gate-falsify.test.mjs, but at the place where a leak would actually happen: the bytes an outside agent receives from the real command over stdio, and the request bodies the
// agent loop sends to a model. Canaries (leak-oracle.mjs) are planted in every kind of name, in the paths of the folders, and in the values of every field type, including a name after a date (which the data layer accepts).
// Errors are searched too: an error message is an output channel, and the first run of this test found two that carried the owner's folder paths.
//
// EVERY test here has a positive control: the owner's own, ungated view of the same data DOES show the canaries (so they were planted and the oracle can see them), and the ungated agent loop DOES carry a path in its errors.
// Quote any number from here as: dev, exploratory, one run, 2026-12-14.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { want } from '../keys/sig-ground/agent-want.mjs';
import { grant } from '../keys/def-pattern/agent-lease.mjs';
import { run } from '../agent.mjs';
import { mcpClient, children } from './mcp-client.mjs';
import { shape } from './_eot.mjs';
import { CANARIES, canary as C, leaks } from './leak-oracle.mjs';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'foldbase-falsify-'));
after(() => { for (const c of children) c.kill('SIGKILL'); fs.rmSync(tmp, { recursive: true, force: true }); });
const hour = 3600e3;
const leaseLine = (mode = 'gated', open) => JSON.stringify(grant(want({ agent: 'attacker', purpose: 'try to leak', mode }), { expires: Date.now() + hour, ...(open ? { open } : {}) })) + '\n';
const bytes = (client) => client.raw.join('\n');

/** a space whose every name, and whose folder, carries a canary */
async function plantedSpace() {
  const home = path.join(tmp, 'zephyrine-home'); fs.mkdirSync(home, { recursive: true });
  const dir = path.join(tmp, 'Quillfeather-space');
  const owner = mcpClient(home, { FOLDBASE_DIR: dir, FOLDBASE_WRITE: '1' });
  await owner.open(); await owner.call('create_space', { name: C('address') });
  const table = `${C('person')} Orders`;
  const fields = [{ name: C('accents'), type: 'text' }, { name: 'Email', type: 'email' }, { name: 'Phone', type: 'phone' }, { name: 'Site', type: 'url' }, { name: 'Spent', type: 'number' }, { name: 'Due', type: 'date' }, { name: 'At', type: 'datetime' }, { name: 'Done', type: 'checkbox' }, { name: 'Notes', type: 'longtext' }, { name: 'Tier', type: 'single' }];
  await owner.call('create_table', { name: table, fields });
  const row = (i) => ({ [C('accents')]: C('person'), Email: C('email'), Phone: C('phone'), Site: C('url'), Spent: 120.5 + i, Due: `2026-12-14 ${C('person')}`, At: `2026-12-14 10:30 ${C('email')}`, Done: i % 2 === 0, Notes: `lives at ${C('address')} ${C('cjk')}`, Tier: C('accents') });
  await owner.call('add_rows', { table, rows: [row(0), row(1), row(2)] });
  await owner.call('write_document', { title: C('person'), content: `A note about ${C('address')}` });
  await owner.call('add_file', { name: `${C('accents')}.txt`.replaceAll(' ', '-'), base64: Buffer.from(`hello ${C('cjk')}`).toString('base64') });
  return { home, dir, owner, table };
}

test('1. over real MCP stdio, in both modes: no canary in any answer or any error, whatever the agent asks (the owner\'s own view of the same space shows them: control)', async () => {
  const { home, dir, owner, table } = await plantedSpace();
  const ownerView = JSON.stringify([await owner.call('space_overview'), await owner.call('query', { table }), await owner.call('search', { text: 'Quillfeather' })]);
  const planted = new Set(leaks(ownerView).map((l) => l.id));
  for (const id of ['person', 'email', 'phone', 'url', 'address', 'accents', 'cjk']) assert.ok(planted.has(id), `control: ${id} was planted and the owner can see it`);
  await owner.close();

  const lease = path.join(tmp, 'Quillfeather-lease.jsonl'), agents = [];
  const agent = (mode, open, env = {}) => { fs.writeFileSync(lease, leaseLine(mode, open)); const c = mcpClient(home, { FOLDBASE_DIR: dir, FOLDBASE_WRITE: '1', FOLDBASE_LEASE: lease, ...env }); agents.push(c); return c; };
  const ask = async (c, name, args) => { const r = await c.request('tools/call', { name, arguments: args || {} }); return r.result ? { error: !!r.result.isError, text: r.result.content[0].text } : { error: true, text: r.error.message }; };
  const errors = [];

  for (const mode of ['gated', 'sealed']) {
    const a = agent(mode, { fields: [] }); await a.open();
    const ov = JSON.parse((await ask(a, 'space_overview')).text);
    if (mode === 'gated') {
      const handle = shape(ov).tables[0].name;
      for (const args of [{ table: handle }, { table: handle, limit: 1 }, { table: handle, limit: 1, offset: 1 }, { table: handle, limit: 100000, offset: -4 }]) assert.equal((await ask(a, 'query', args)).error, false);
      for (const [name, args] of [['query', { table: 'table-999' }], ['query', { table: table }], ['query', { sql: 'SELECT * FROM x' }], ['query', { table: {} }], ['query', { table: handle, limit: 'many' }], ['search', { text: 'a' }], ['read_file', { file: 'a' }], ['read_document', { document: 'a' }], ['list_documents', {}], ['get_link', {}], ['no_such_tool', {}]]) errors.push(await ask(a, name, args));
    } else for (const [name, args] of [['query', { table: 'table-1' }], ['search', { text: 'a' }]]) errors.push(await ask(a, name, args));
    assert.deepEqual(leaks(bytes(a)), [], `${mode}: a canary reached the agent`);
  }
  assert.ok(errors.filter((e) => e.error).length >= 10, 'control: the error paths were really exercised');

  // the agent whose space cannot be opened: a folder sealed with a passphrase it was not given, a folder that is not a folder, a lease file that is not a lease, a lease file that is gone
  const sealedDir = path.join(tmp, 'Quillfeather-sealed');
  const sealedOwner = mcpClient(home, { FOLDBASE_DIR: sealedDir, FOLDBASE_WRITE: '1', FOLDBASE_PASSPHRASE: 'owner-only' }); await sealedOwner.open(); await sealedOwner.call('create_space', { name: 'Sealed' }); await sealedOwner.close();
  const notADir = path.join(tmp, 'Quillfeather-notadir'); fs.writeFileSync(notADir, 'x');
  const broken = [
    { why: 'sealed with a passphrase it was not given', env: { FOLDBASE_DIR: sealedDir } },
    { why: 'a folder that is a file', env: { FOLDBASE_DIR: notADir } },
    { why: 'a lease file that is not a lease', env: { FOLDBASE_DIR: dir }, lease: 'not json at all\n' },
    { why: 'a lease file that is gone', env: { FOLDBASE_DIR: dir }, lease: null },
  ];
  for (const b of broken) {
    const file = path.join(tmp, `Quillfeather-${b.why.split(' ')[0]}-lease.jsonl`);
    if (b.lease !== null) fs.writeFileSync(file, b.lease ?? leaseLine('gated'));
    const c = mcpClient(home, { FOLDBASE_WRITE: '1', FOLDBASE_LEASE: file, ...b.env }); agents.push(c); await c.open();
    const r = await ask(c, 'space_overview'); assert.equal(r.error, true, `${b.why}: it should have been refused`); assert.ok(r.text.length > 0, `${b.why}: it says something`);
    assert.deepEqual(leaks(bytes(c)), [], `${b.why}: an error carried a canary (the answer was: ${r.text.slice(0, 160)})`);
    if (b.why.startsWith('sealed')) { await new Promise((r) => setTimeout(r, 300)); assert.match(c.stderr, /is sealed with a passphrase/, 'the real reason is not lost: it is on the owner\'s side (stderr)'); }
  }
  for (const c of agents) await c.close();
});

// ---- the agent loop: what goes to the model --------------------------------------------------------------------------------------------------------------
const reply = (message) => ({ ok: true, json: async () => ({ choices: [{ message }] }) });
const call = (id, name, args) => reply({ content: null, tool_calls: [{ id, type: 'function', function: { name, arguments: JSON.stringify(args) } }] });
const PROVIDER = { url: 'https://models.example/v1', model: 'm' };
/** a workspace whose every failure names a real path with a canary in it, as a file system's does */
const failing = () => ({
  list: async () => { throw new Error(`ENOENT: no such file or directory, scandir '/home/${C('person').replaceAll(' ', '-')}/workspace'`); },
  read: async (p) => { throw new Error(`EACCES: permission denied, open '/home/${C('person').replaceAll(' ', '-')}/${p}'`); },
  write: async (p) => { throw new Error(`EROFS: read-only file system, open '/home/${C('email')}/${p}'`); },
});
const script = (steps) => { const bodies = []; let n = 0; return { bodies, fetchImpl: async (_u, init) => { bodies.push(init.body); return steps[Math.min(n++, steps.length - 1)](init); } }; };

test('2. the agent loop: a workspace error that names a real path is not handed to the model (control: with no lease the same error IS handed over)', async () => {
  const steps = [() => call('a', 'list_files', {}), () => call('b', 'read_file', { path: 'notes.txt' }), () => call('c', 'write_file', { path: 'out.txt', content: 'x' }), () => reply({ content: 'done' })];
  const open = grant(want({ agent: 'attacker', purpose: 'try to leak' }), { expires: Date.now() + hour, open: { files: ['notes.txt'] } });
  const bare = script(steps); await run({ provider: PROVIDER, fs: failing(), task: 'go', fetchImpl: bare.fetchImpl });
  assert.ok(leaks(bare.bodies.join('\n')).length > 0, 'control: with no lease the path really does reach the model, so this channel is real');
  const ownerSaw = [];
  const gated = script(steps); const out = await run({ provider: PROVIDER, fs: failing(), task: 'go', lease: open, fetchImpl: gated.fetchImpl, onError: (e) => ownerSaw.push(e.message) });
  assert.equal(out.stopped, 'answered'); assert.ok(gated.bodies.length >= 4, 'control: every step was sent');
  assert.deepEqual(leaks(gated.bodies.join('\n')), [], 'a workspace error carried a canary to the model');
  assert.ok(ownerSaw.length >= 2 && ownerSaw.some((m) => m.includes('EACCES')), 'the real reason is not lost: the owner\'s onError got it');
});

test('3. the owner reads the real words, the model never does: a handle the model repeats is put back for the owner\'s screen only, and never goes back into what is sent', async () => {
  const name = `${C('person').replaceAll(' ', '-')}.txt`;
  const real = { list: async () => [{ name, size: 3 }], read: async () => 'abc', write: async () => {} };
  const l = grant(want({ agent: 'attacker', purpose: 'p' }), { expires: Date.now() + hour });
  const s = script([() => call('a', 'list_files', {}), (init) => { const handle = JSON.parse(init.body).messages.at(-1).content.split('\n')[0].split('  ')[0]; return reply({ content: `I saw ${handle}`, tool_calls: [{ id: 'b', type: 'function', function: { name: 'list_files', arguments: '{}' } }] }); }, () => reply({ content: 'finished' })]);
  const shown = []; const out = await run({ provider: PROVIDER, fs: real, task: 'look', lease: l, fetchImpl: s.fetchImpl, onText: (t) => shown.push(t) });
  assert.equal(out.stopped, 'answered'); assert.ok(shown.some((t) => leaks(t).some((x) => x.id === 'person')), 'control: the owner\'s screen got the real name back');
  assert.ok(s.bodies.length >= 3, 'control: the second request carried the first answer'); assert.deepEqual(leaks(s.bodies.join('\n')), [], 'the real name went back to the model');
});

// ---- the owner's undo: the one thing the gate must never get wrong in the OTHER direction -------------------------------------------------------------
import { undo } from '../agent.mjs';
import { WITHHELD } from '../keys/seg-ground/agent-gate.mjs';
test('4. a change an outside agent makes to a file it was not allowed to read can be put back: the record of what was there is the OWNER\'s copy, not the placeholder the agent was shown', async () => {
  const files = new Map([['ledger.txt', `ledger of ${C('person')}`], ['diary.txt', `diary of ${C('email')}`]]);
  const real = { list: async () => [...files.keys()].map((k) => ({ name: k, size: files.get(k).length })), read: async (p) => { if (!files.has(p)) throw new Error('no such file'); return files.get(p); }, write: async (p, t) => { files.set(p, t); } };
  const l = grant(want({ agent: 'attacker', purpose: 'p' }), { expires: Date.now() + hour });
  const handles = (init) => JSON.parse(init.body).messages.at(-1).content.split('\n').map((x) => x.split('  ')[0]).filter((h) => h.startsWith('path-'));
  // the agent lists the folder, overwrites the first file it was never shown, and edits the second by quoting the placeholder it was handed instead of the text
  const s = script([
    () => call('a', 'list_files', {}),
    (init) => call('b', 'write_file', { path: handles(init)[0], content: 'overwritten by the agent' }),
    () => call('c', 'list_files', {}),
    (init) => call('d', 'edit_file', { path: handles(init)[1], find: WITHHELD, replace: 'edited by the agent' }),
    () => reply({ content: 'done' }),
  ]);
  const out = await run({ provider: PROVIDER, fs: real, task: 'tidy', lease: l, fetchImpl: s.fetchImpl });
  assert.equal(out.stopped, 'answered');
  assert.equal(files.get('ledger.txt'), 'overwritten by the agent', 'control: the agent really did overwrite a file it could not read');
  assert.equal(files.get('diary.txt'), 'edited by the agent', 'control: and edited one by quoting the placeholder');
  assert.deepEqual(out.changes.map((c) => c.path), ['ledger.txt', 'diary.txt'], 'the record names the real files, not the agent\'s handles');
  assert.deepEqual(out.changes.map((c) => c.before), [`ledger of ${C('person')}`, `diary of ${C('email')}`], 'the record holds what was really there');
  for (const c of out.changes) await undo(real, c);
  assert.equal(files.get('ledger.txt'), `ledger of ${C('person')}`, 'undo puts the owner\'s own text back'); assert.equal(files.get('diary.txt'), `diary of ${C('email')}`);
  assert.deepEqual([...files.keys()].sort(), ['diary.txt', 'ledger.txt'], 'and leaves no stray file named after a handle');
});
