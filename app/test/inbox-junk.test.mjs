// junk left at a public form must not hide the answers that came after it (the person's own cloud, over a SQLite stand-in for D1)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../inbox-worker.mjs';
import { newInbox, inboxClient, addressSource } from '../inbox/client.mjs';
import * as F from '../forms.mjs';

const sqlite = await import('node:sqlite').catch(() => null);
const skip = sqlite ? false : 'node:sqlite is not in this Node';

function d1() {
  const db = new sqlite.DatabaseSync(':memory:');
  const statement = (sql, args = []) => ({
    bind: (...a) => statement(sql, a.map((v) => (v instanceof ArrayBuffer ? new Uint8Array(v) : v))),
    run: async () => { db.prepare(sql).run(...args); return {}; },
    first: async () => db.prepare(sql).get(...args) || null,
    all: async () => ({ results: db.prepare(sql).all(...args) }),
  });
  return { prepare: (sql) => statement(sql), batch: async (list) => { for (const s of list) await s.run(); }, db };
}

test('200 unreadable posts do not stop a later real answer being collected, and none are deleted', { skip }, async () => {
  const DB = d1(), env = { DB, OPERATOR_TOKEN: 'operator' }, server = 'http://127.0.0.1';
  const fetcher = (url, init) => worker.fetch(new Request(url, init), env);
  const account = await newInbox({ server, operatorToken: 'operator', fetcher }), c = inboxClient(account, fetcher), k = await F.newInboxKey(), form = 'f'.repeat(32);
  await c.on(form);
  // the junk is put straight in: posting it would take seven addresses to get past the flood limit
  for (let i = 0; i < 200; i++) {
    const name = `${form}.${i.toString(16).padStart(24, '0')}`;
    DB.db.prepare('INSERT INTO items (name, inbox, address, size, at) VALUES (?, ?, ?, 4, ?)').run(name, account.id, form, Date.now() - 3_600_000 + i);
    DB.db.prepare('INSERT INTO pieces (owner, n, data) VALUES (?, 0, ?)').run(name, new TextEncoder().encode('junk'));
  }
  const sealed = await F.sealWith(k.pub, form, { sid: 'c'.repeat(24), answers: { q1: 'real answer' }, at: Date.now() });
  assert.equal((await fetcher(`${server}/in/${form}`, { method: 'POST', headers: { 'Content-Type': 'application/x-foldbase-sealed' }, body: sealed })).status, 201);
  const kept = [], conf = { def: { pages: [{ elements: [{ type: 'text', name: 'q1' }] }] } }, table = { f: [{ id: 'q1', n: 'Q', t: 'text' }], r: [] };
  const out = await F.collect({ server: addressSource(account, form, fetcher), id: form, privateKey: k.priv, table, conf, keep: async (row) => kept.push(row) });
  assert.deepEqual([kept.length, out.unreadable], [1, 200]);
  assert.equal((await c.items()).length, 200, 'the junk is left for the owner to decide about');
});
