// Heimdall: the rows say only what the records hold, a refused question is never counted as a look, and the key its screen holds can read the record and end a pass, and nothing else.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { today, openPasses, shown, startOfDay } from '../heimdall.mjs';
import { aiRow } from '../hyphae/ai-journal.mjs';
import { Session } from '../connect/session.mjs';
import { makeKeeper, askKeeper, doorOf } from '../connect/keeper.mjs';
import { createTable, addRows } from '../connect/data.mjs';
import { WORDS } from './_words.mjs';

const now = new Date(2026, 11, 31, 15, 0).getTime(), min = 60_000;
const row = (ago, o) => aiRow({ at: now - ago * min, ...o });

test('looks, refusals and doors', () => {
  const T = today({ now, ai: [row(5, { id: 'a', agent: 'gemma', door: 'chat', tool: 'ask', released: 1 }), row(400, { id: 'b', agent: 'far', door: 'chat-external', tool: 'ask', released: 1 }), row(60 * 30, { id: 'old', agent: 'gemma', door: 'chat', tool: 'ask' })],
    kept: [{ ...row(5, { agent: 'gemma', door: 'app: chat', tool: 'ask', released: 1 }), id: 'a' }, row(50, { agent: 'Claude', lease: 'L1', door: 'mcp', tool: 'query', released: 100, standIn: 150, kinds: { email: 3 } }),
      row(200, { agent: 'Claude', lease: 'L1', door: 'mcp', tool: 'unknown', refused: 'not allowed' }), row(300, { agent: 'no lease', door: 'http', tool: 'unknown', refused: 'no lease' })] });
  assert.equal(T.looks, 3, 'the app\'s row told to both records is one, yesterday\'s is none, a refused one is no look'); assert.equal(T.stopped, 2);
  assert.deepEqual(T.rows.map((r) => [r.who, r.door, r.status]), [['gemma', 'In app', 'Plain'], ['Claude', 'MCP', 'Sealed'], ['Claude', 'MCP', 'Refused'], ['Unknown program', 'API', 'Refused'], ['far', 'In app', 'Sealed']]);
  assert.deepEqual(T.rows[1].facts, [['Sent as written', 100], ['Sent as stand-ins', 150], ['Held back', 0], ['Stand-ins for', '3 email']]);
  assert.equal(shown(T.rows, 'AI').length, 4, 'an AI that was stopped is under AI too; a program nobody knows is not'); assert.equal(shown(T.rows, 'Stopped').length, 2);
});
test('something asked again within the hour is one row, and its numbers add up; the next hour is another row', () => {
  const q = (ago) => row(ago, { agent: 'Claude', lease: 'L1', door: 'mcp', tool: 'query', released: 2, standIn: 1 });
  const T = today({ now: now + 50 * min, kept: [q(-1), q(-10), q(-20), q(90)] });
  assert.deepEqual(T.rows.map((r) => [r.count, r.facts[0][1]]), [[3, 6], [1, 2]]); assert.equal(T.looks, 4);
});
test('other devices and webhooks come from the log; this device\'s own writing is not traffic', () => {
  const e = (ago, writer, op = 'row+', body = {}) => ({ id: `${ago}${writer}`, ts: now - ago * min, writer, op, body });
  const T = today({ now, me: 'aaaaaaaa', nameOf: (d) => ({ bbbbbbbb: 'My phone' })[d], log: [e(1, 'aaaaaaaa.x'), e(61, 'guest.bbbbbbbb.y'), e(62, 'guest.bbbbbbbb.z'), e(300, 'cccccccc.x'), e(130, 'aaaaaaaa.x', 'auto-event+', { path: 'orders' }), e(-600, 'cccccccc.x'), e(60 * 40, 'cccccccc.x')] });
  assert.deepEqual(T.rows.map((r) => [r.g, r.who, r.what]), [['Sync', 'My phone', '2 changes'], ['Apps', 'Another app', 'Sent something to orders'], ['Sync', 'Another device', '1 change']]);
  assert.equal(T.looks, 0); assert.equal(startOfDay(now), new Date(2026, 11, 31).getTime());
});

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'heim-'))), dir = path.join(tmp, 's'), closing = [];
after(async () => { for (const c of closing.reverse()) await c(); fs.rmSync(tmp, { recursive: true, force: true }); });
test('the key to look: only for the words, reads and ends, opens nothing else, and is gone when that Foldbase locks', async () => {
  const session = new Session({ dir, words: WORDS, write: true, syncMs: 3_600_000 }), space = await session.create({ name: 'Quillon' });
  createTable(space, { name: 'Patients', fields: [{ name: 'Mail', type: 'email' }] }); await addRows(space, { table: 'Patients', rows: [{ Mail: 'ada@made-up.example' }] }); await space.settle();
  const open = async () => { const k = await makeKeeper(session, { judge: async (ts) => ts.map(() => []) }); await k.listen({ idleMs: 0 }); return k; };
  let keeper = await open(); closing.push(() => session.close(), () => keeper.close()); const at = doorOf(dir), say = (m) => askKeeper(at, m);
  await assert.rejects(say({ op: 'watch', words: 'wrong words here' }), /not the words/); await assert.rejects(say({ op: 'look' }), /not the words/);
  await assert.rejects(say({ op: 'look', view: 'fbv_guess' }), (e) => e.status === 410);
  const { lease, id } = await say({ op: 'lease', words: WORDS, agent: 'Claude', expires: Date.now() + 3600e3 });
  await say({ op: 'ask', lease, tool: 'space_overview', args: {} });
  await assert.rejects(say({ op: 'look', view: lease }), (e) => e.status === 410, 'an AI\'s own lease is no key to look');
  const { view } = await say({ op: 'watch', words: WORDS }), seen = await say({ op: 'look', view, since: 0 });
  assert.equal(seen.problem, ''); assert.equal(seen.rows.length, 1); assert.equal(openPasses(seen.leases).length, 1); assert.ok(!/ada@|Patients|Quillon|fbl_/.test(JSON.stringify(seen)), 'no name, no word and no lease comes with it');
  for (const op of ['lease', 'leases', 'watch', 'app2']) await assert.rejects(say({ op, view, agent: 'x', expires: Date.now() + 1e6 }), /unknown request/);
  await assert.rejects(say({ op: 'ask', lease: view, tool: 'space_overview', args: {} }), /nothing without a lease/);
  assert.deepEqual(await say({ op: 'end', view, which: id }), [id]);
  await assert.rejects(say({ op: 'ask', lease, tool: 'space_overview', args: {} }), /ended by the owner/);
  const later = await say({ op: 'look', view, since: 0 }); assert.equal(openPasses(later.leases).length, 0); assert.equal(today({ kept: later.rows }).stopped, 2);
  keeper.close(); keeper = await open(); await assert.rejects(say({ op: 'look', view }), (e) => e.status === 410, 'a key from before it locked');
});
