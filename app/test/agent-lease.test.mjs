// What an outside agent is given (keys/: agent-want, agent-lease, agent-gate; connect/leased.mjs; agent.mjs `lease`): the owner's rule is that an outside agent gets either SEALED content (counts, nothing named) or GATED content
// (what is typed as an identity is replaced by a stand-in; free text stays home). The test seeds names into every kind of field and several wordings, and looks for them in EVERYTHING that leaves, in both modes.
// The fake reader here is a stand-in for khora's reader, which this repo does not have: it only shows the door works when a reader is given. It is not a detector.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { want } from '../keys/sig-ground/agent-want.mjs';
import { grant, revoke, check, live, fromLines, LeaseError, READ_TOOLS } from '../keys/def-pattern/agent-lease.mjs';
import { makeGate, gateFs, kindOf, WITHHELD } from '../keys/seg-ground/agent-gate.mjs';
import { run } from '../agent.mjs';
import { shape } from './_eot.mjs';
import { mcpClient, children } from './mcp-client.mjs';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'foldbase-lease-'));
after(() => { for (const c of children) c.kill('SIGKILL'); fs.rmSync(tmp, { recursive: true, force: true }); });
const NOW = 1_800_000_000_000, hour = 3600e3;
const lease = (mode = 'gated', o = {}) => grant(want({ agent: 'an-outside-model', purpose: 'summarise stock', mode }), { expires: NOW + hour, now: NOW, ...o });

// names written in different ways: none of these may be found in anything that leaves
const SECRETS = ['Margarete Okonkwo-Brandt', 'ana.pereira@example.org', '+44 20 7946 0958', 'https://example.org/u/jdoe', 'Rue du Château 12, Liège', 'José Ñandú', '山田 太郎'];

test('a lease has an end the owner chose, names only tools the gate can release, and is ended by a new line, never by an edit', () => {
  assert.throws(() => grant(want({ agent: 'a', purpose: 'p' }), { now: NOW }), (e) => e instanceof LeaseError && e.code === 'NO_EXPIRY', 'no default end');
  assert.throws(() => grant(want({ agent: 'a', purpose: 'p' }), { now: NOW, expires: NOW - 1 }), /cannot already be over/);
  assert.throws(() => grant(want({ agent: 'a', purpose: 'p' }), { now: NOW, expires: NOW + 1, tools: ['search'] }), /free text/);
  assert.throws(() => want({ agent: 'a', purpose: '  ' }), /what it wants the space for/);
  assert.throws(() => want({ agent: 'a', purpose: 'p', mode: 'open' }), /sealed or gated/);
  assert.throws(() => grant(want({ agent: 'a', purpose: 'p', tools: ['query'] }), { now: NOW, expires: NOW + 1, tools: ['space_overview'] }), (e) => e.code === 'NO_TOOL');
  const l = lease('gated'), n = grant(want({ agent: 'a', purpose: 'p', tools: ['query'] }), { now: NOW, expires: NOW + 1 });
  assert.deepEqual([...l.tools], READ_TOOLS); assert.deepEqual([...n.tools], ['query'], 'what the agent asked for narrows what it is given');
  assert.equal(check(l, 'query', { now: NOW + 1 }), true);
  assert.throws(() => check(l, 'get_link', { now: NOW + 1 }), (e) => e.code === 'TOOL');
  assert.throws(() => check(l, 'query', { now: NOW + hour }), (e) => e.code === 'EXPIRED', 'the end is exclusive');
  const line = revoke(l, { now: NOW + 5, why: 'done' });
  assert.throws(() => check(l, 'query', { now: NOW + 6, revoked: [line] }), (e) => e.code === 'REVOKED');
  assert.throws(() => live(null), (e) => e.code === 'SHAPE');
  const file = `${JSON.stringify(l)}\n${JSON.stringify(line)}\n`, back = fromLines(file);
  assert.equal(back.lease.id, l.id); assert.deepEqual(back.revoked, [line]); assert.equal(back.lease.expires, l.expires, 'the lease line is still there after the revocation');
  assert.throws(() => fromLines('not json'), (e) => e.code === 'SHAPE'); assert.throws(() => fromLines(''), (e) => e.code === 'NO_LEASE');
});

test('sealed: nothing the space says leaves, even a number that a caller forgot to hold back', () => {
  const g = makeGate(lease('sealed'));
  for (const type of ['number', 'email', 'text', 'date', 'checkbox']) for (const value of [3, 'x', true, SECRETS[0]]) assert.equal(g.cell({ type, value }), WITHHELD, `${type} ${value}`);
  assert.equal(g.cell({ type: 'text', value: SECRETS[0], open: true }), WITHHELD, 'even a field the owner opened stays home when the lease is sealed');
});

test('gated: a value goes out by what its field IS: plain as it is, identities as stand-ins, free text withheld; the same value is always the same stand-in', () => {
  const g = makeGate(lease('gated', { open: { fields: ['People.Nickname'] } }));
  assert.equal(g.cell({ type: 'number', value: 42 }), 42); assert.equal(g.cell({ type: 'date', value: '2026-12-14' }), '2026-12-14'); assert.equal(g.cell({ type: 'checkbox', value: true }), true);
  const a = g.cell({ type: 'email', value: SECRETS[1] }), b = g.cell({ type: 'email', value: SECRETS[1] }), c = g.cell({ type: 'email', value: 'someone.else@example.org' }), p = g.cell({ type: 'phone', value: SECRETS[2] });
  assert.equal(a, b); assert.notEqual(a, c); assert.ok(p.startsWith('phone-') && a.startsWith('email-'), 'a stand-in says what kind of thing, not who');
  for (const out of [a, c, p]) for (const s of SECRETS) assert.ok(!out.includes(s));
  for (const type of ['text', 'longtext', 'single', 'multi', 'formula', 'a-type-nobody-has-heard-of']) assert.equal(g.cell({ type, value: SECRETS[0] }), WITHHELD, `${type}: free text stays home`);
  assert.equal(g.cell({ type: 'text', value: 'Biscuit', open: g.isOpen('People.Nickname') }), 'Biscuit', 'the owner said this field names nobody');
  assert.equal(g.cell({ type: 'text', value: 'Biscuit', open: g.isOpen('People.Name') }), WITHHELD);
  assert.equal(g.cell({ type: 'email', value: '' }), '', 'an empty cell names nobody'); assert.equal(g.cell({ type: 'number', value: { odd: 1 } }), WITHHELD, 'a value of an unexpected shape fails closed');
  assert.equal(kindOf('link'), 'pii'); assert.equal(kindOf('geo'), 'pii');
});

test('free text is opened only by the reader: a well-formed answer redacts, anything else withholds, and no reader means it stays home (a typed gap, not a pattern)', () => {
  const text = `Call ${SECRETS[0]} about the order, cc ${SECRETS[5]}.`;
  const spans = (t) => ['Margarete Okonkwo-Brandt', 'José Ñandú'].map((n) => ({ start: t.indexOf(n), end: t.indexOf(n) + n.length, kind: 'person' })).filter((s) => s.start >= 0).sort((a, b) => a.start - b.start);   // a stand-in for the reader
  const g = makeGate(lease(), { referentsOf: spans }), out = g.cell({ type: 'text', value: text });
  assert.equal(out, 'Call person-1 about the order, cc person-2.'); for (const s of SECRETS) assert.ok(!out.includes(s));
  assert.equal(g.cell({ type: 'text', value: text }), out, 'and the same names get the same stand-ins again');
  for (const bad of [() => [{ start: 5, end: 3, kind: 'p' }], () => [{ start: 0, end: 999, kind: 'p' }], () => 'nope', () => [{ start: 0, end: 4, kind: 'p' }, { start: 2, end: 6, kind: 'p' }]]) assert.equal(makeGate(lease(), { referentsOf: bad }).cell({ type: 'text', value: text }), WITHHELD, 'a span list that is not well formed withholds the whole text');
  assert.equal(makeGate(lease()).cell({ type: 'text', value: text }), WITHHELD, 'with no reader there is nothing to say where the names are');
});

test('reveal puts the real words back for the owner, longest stand-in first, and never needs to be sent anywhere', () => {
  const g = makeGate(lease()), many = Array.from({ length: 12 }, (_, i) => `person${i}@example.org`), stands = many.map((v) => g.cell({ type: 'email', value: v }));
  const t = g.handle('table', { ws: 'w', name: 'Orders' });
  assert.equal(g.reveal(`${t}: ${stands[0]} and ${stands[10]}`), `Orders: person0@example.org and person10@example.org`.replace('Orders', JSON.stringify({ ws: 'w', name: 'Orders' })), 'email-1 is not read inside email-10');
});

test('every call leaves one audit row that says how much went out and names no value', async () => {
  const rows = [], g = makeGate(lease(), { audit: (r) => rows.push(r), now: () => NOW });
  await g.run('query', async () => { g.cell({ type: 'number', value: 1 }); g.cell({ type: 'email', value: SECRETS[1] }); g.cell({ type: 'text', value: SECRETS[0] }); });
  assert.deepEqual(rows.map(({ at, tool, mode, released, standIn, redacted, withheld }) => ({ at, tool, mode, released, standIn, redacted, withheld })), [{ at: NOW, tool: 'query', mode: 'gated', released: 1, standIn: 1, redacted: 0, withheld: 1 }]);
  for (const s of SECRETS) assert.ok(!JSON.stringify(rows).includes(s));
});

test('the agent loop under a lease: what is already in the workspace is named by handles and read only where the owner opened it; what it writes passes; the loop ends with the lease', async () => {
  const files = new Map([['notes/' + SECRETS[0] + '.txt', 'private about ' + SECRETS[1]], ['public.txt', 'hello']]);
  const real = { list: async (at) => [...files.keys()].filter((k) => (at ? k.startsWith(at + '/') : true)).map((k) => ({ name: at ? k.slice(at.length + 1) : k, size: files.get(k).length })), read: async (p) => files.get(p), write: async (p, t) => files.set(p, t) };
  const seen = []; let call = 0;
  const reply = (message) => ({ ok: true, json: async () => ({ choices: [{ message }] }) });
  const fetchImpl = async (_url, init) => {
    seen.push(init.body); call++;
    if (call === 1) return reply({ content: null, tool_calls: [{ id: 'a', type: 'function', function: { name: 'list_files', arguments: '{}' } }] });
    if (call === 2) { const h = JSON.parse(init.body).messages.at(-1).content.split('\n')[0].split('  ')[0]; return reply({ content: null, tool_calls: [{ id: 'b', type: 'function', function: { name: 'read_file', arguments: JSON.stringify({ path: h }) } }] }); }
    if (call === 3) return reply({ content: null, tool_calls: [{ id: 'c', type: 'function', function: { name: 'write_file', arguments: JSON.stringify({ path: 'summary.txt', content: 'done' }) } }] });
    return reply({ content: 'finished' });
  };
  const l = lease('gated'), out = await run({ provider: { url: 'https://models.example/v1', model: 'm' }, fs: real, task: 'look around', lease: l, fetchImpl });
  assert.equal(out.stopped, 'answered'); assert.equal(files.get('summary.txt'), 'done', 'what the agent writes is its own');
  for (const body of seen) for (const s of SECRETS) assert.ok(!body.includes(s), `${s} reached the model`);
  assert.ok(seen.some((b) => b.includes(WITHHELD)), 'it was told the file is not given to it');
  const ended = await run({ provider: { url: 'https://models.example/v1', model: 'm' }, fs: real, task: 'again', lease: l, revoked: [revoke(l)], fetchImpl });
  assert.equal(ended.stopped, 'lease'); assert.match(ended.why, /ended by the owner/);
  const open = gateFs(real, makeGate(lease('gated', { open: { files: ['public.txt'] } })), lease('gated', { open: { files: ['public.txt'] } }));
  assert.equal(await open.read('public.txt'), 'hello'); const sealedFs = gateFs(real, makeGate(lease('sealed', { open: { files: ['public.txt'] } })), lease('sealed', { open: { files: ['public.txt'] } }));
  assert.equal(await sealedFs.read('public.txt'), WITHHELD, 'sealed beats open');
});

test('over MCP: an assistant on a lease can read only overview and query; a name, an email or a note never reaches it, in either mode; the owner ends the lease and the next call is refused', async () => {
  const home = path.join(tmp, 'home'); fs.mkdirSync(home);
  const dir = path.join(tmp, 'space');
  const maker = mcpClient(home, { FOLDBASE_DIR: dir, FOLDBASE_WRITE: '1' });
  await maker.open(); await maker.call('create_space', { name: 'Shop' });
  await maker.call('create_table', { name: 'Customers', fields: [{ name: 'Name', type: 'text' }, { name: 'Email', type: 'email' }, { name: 'Phone', type: 'phone' }, { name: 'Web', type: 'url' }, { name: 'Notes', type: 'longtext' }, { name: 'Spent', type: 'number' }, { name: 'Since', type: 'date' }, { name: 'Tier', type: 'single' }, { name: 'Nickname', type: 'text' }] });
  await maker.call('add_rows', { table: 'Customers', rows: [
    { Name: SECRETS[0], Email: SECRETS[1], Phone: SECRETS[2], Web: SECRETS[3], Notes: `lives at ${SECRETS[4]}`, Spent: 120.5, Since: '2024-03-01', Tier: SECRETS[5], Nickname: 'Biscuit' },
    { Name: SECRETS[6], Email: SECRETS[1], Phone: '+81 3 1234 5678', Web: 'https://example.org/u/other', Notes: 'prefers mornings', Spent: 80, Since: '2025-01-09', Tier: 'gold', Nickname: 'Mochi' }] });
  await maker.call('write_document', { title: SECRETS[0], content: `A note about ${SECRETS[5]}` });
  await maker.close();

  const file = path.join(tmp, 'lease.jsonl');
  const start = (mode, open) => { fs.writeFileSync(file, JSON.stringify(grant(want({ agent: 'outside-model', purpose: 'count customers', mode }), { expires: Date.now() + hour, open })) + '\n'); return mcpClient(home, { FOLDBASE_DIR: dir, FOLDBASE_WRITE: '1', FOLDBASE_LEASE: file }); };
  const everything = [];
  const seenBy = async (c, name, args) => { const r = await c.call(name, args); everything.push(JSON.stringify(r)); return r; };

  const gated = start('gated', { fields: ['Customers.Nickname'] }); await gated.open();
  assert.deepEqual((await gated.tools()).sort(), [...READ_TOOLS].sort(), 'a connection on a lease is offered nothing else, whatever FOLDBASE_WRITE says');
  const ov = await seenBy(gated, 'space_overview');
  const table = shape(ov).tables[0], fields = table.fields.map((f) => f.name);
  assert.ok(table.name.startsWith('table-') && fields.every((f) => f.startsWith('field-')), 'names go out as handles'); assert.equal(table.rows, 2);
  assert.deepEqual(table.fields.map((f) => f.type), ['text', 'email', 'phone', 'url', 'longtext', 'number', 'date', 'single', 'text']);
  const q = await seenBy(gated, 'query', { table: table.name });
  assert.equal(q.mode, 'gated'); assert.equal(q.total, 2); const col = (n) => shape(q).rows.map((r) => r.v[fields[n]]);
  assert.deepEqual(col(0), [WITHHELD, WITHHELD], 'a text field holds names: it stays home'); assert.equal(col(1)[0], col(1)[1], 'the same email is the same stand-in in both rows'); assert.match(col(1)[0], /^email-/);
  assert.deepEqual(col(5), [120.5, 80]); assert.deepEqual(col(6), ['2024-03-01', '2025-01-09']); assert.deepEqual(col(7), [WITHHELD, WITHHELD], 'a choice is a label the owner typed: free text');
  assert.deepEqual(col(8), [WITHHELD, WITHHELD], 'an older lease opened Nickname: it is not opened any more');
  assert.match(await gated.refused('query', { sql: 'SELECT * FROM Customers' }), /cannot rewrite/); assert.match(await gated.refused('query', { table: 'Customers' }), /no table with that handle/);
  for (const t of ['search', 'list_documents', 'read_document', 'list_files', 'read_file', 'get_link', 'add_rows', 'create_space', 'shred']) assert.match(await gated.refused(t, { text: 'x', document: 'x', file: 'x', table: 'x' }), /lease allows|free text|no tool|this lease/, t);

  // the owner ends it: one more line, and the very next call is refused (the file is read again at each call)
  fs.appendFileSync(file, JSON.stringify(revoke(fromLines(fs.readFileSync(file, 'utf8')).lease, { why: 'enough' })) + '\n');
  assert.match(await gated.refused('space_overview'), /ended by the owner/); await gated.close();

  const sealed = start('sealed'); await sealed.open();
  const so = await seenBy(sealed, 'space_overview'); const said = shape(so).lines; assert.deepEqual(said.map((l) => l.ref).sort(), ['documents', 'files', 'forms', 'notes', 'rows', 'spreadsheets', 'tables']); assert.equal(said.find((l) => l.ref === 'rows').value, 2);
  assert.match(await sealed.refused('query', { table: 'table-1' }), /no table with that handle/, 'a sealed lease never issued a handle');
  await sealed.close();
  fs.rmSync(file); const gone = mcpClient(home, { FOLDBASE_DIR: dir, FOLDBASE_LEASE: file }); await gone.open();
  assert.match(await gone.refused('space_overview'), /gone or unreadable/); await gone.close();
  fs.writeFileSync(file, JSON.stringify({ ...grant(want({ agent: 'late', purpose: 'p' }), { expires: Date.now() + hour }), expires: Date.now() - 1 }) + '\n');   // grant refuses a past end, so the line is made by hand
  const late = mcpClient(home, { FOLDBASE_DIR: dir, FOLDBASE_LEASE: file }); await late.open();
  assert.match(await late.refused('space_overview'), /has ended/); await late.close();
  for (const s of SECRETS) assert.ok(!everything.join('\n').includes(s), `${s} left the space in a lease answer`);
  assert.ok(everything.length >= 3, 'control: the answers that were searched');
});
