// guards.test.mjs: each thing the review of the assistant connection (the MCP server and HTTP API) found, kept from coming back.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { startRelay } from '../relay.mjs';
import { openSpace } from '../engine.mjs';
import { select } from '../relational.mjs';
import * as D from '../connect/data.mjs';
import { definition, TOOLS } from '../connect/tools.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import { mcpClient, children } from './mcp-client.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'foldbase-guards-'));
const closers = [];
after(async () => {
  for (const c of children) c.kill('SIGKILL');
  for (const close of closers) await close();
  fs.rmSync(tmp, { recursive: true, force: true });
});
const at = (...p) => path.join(tmp, ...p);
const client = async (env) => { const c = mcpClient(tmp, env); await c.open(); return c; };
const relayHere = async () => { const r = await startRelay({ port: 0 }); closers.push(() => r.close()); return r; };

/** a server that records whatever reaches it */
async function stranger() {
  const seen = [];
  const server = http.createServer((q, r) => { seen.push({ url: q.url, headers: q.headers }); r.writeHead(404); r.end(); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  closers.push(() => new Promise((r) => { server.closeAllConnections(); server.close(r); }));
  return { url: `http://127.0.0.1:${server.address().port}`, seen };
}

test('an assistant cannot choose the server a space goes to, so a stranger never gets the relay key', async () => {
  const relay = await relayHere(), other = await stranger();
  const settings = { FOLDBASE_WRITE: '1', FOLDBASE_RELAY: relay.url, FOLDBASE_RELAY_KEY: 'an-owner-key-for-this-test' };
  const a = await client({ FOLDBASE_DIR: at('choose-a'), ...settings });
  await a.refused('create_space', { name: 'A', relay: other.url });
  const maker = await client({ FOLDBASE_DIR: at('choose-b'), FOLDBASE_WRITE: '1' });
  await maker.call('create_space', { name: 'B' }); await maker.close();   // made, and not shared yet
  const b = await client({ FOLDBASE_DIR: at('choose-b'), ...settings });
  await b.refused('get_link', { relay: other.url });
  assert.ok((await b.call('get_link')).link, 'the relay in the settings still works');
  assert.deepEqual(other.seen, []);
});

test('a hostile search pattern answers instead of hanging the connection', async () => {
  const c = await client({ FOLDBASE_DIR: at('like'), FOLDBASE_WRITE: '1' });
  await c.call('create_space', { name: 'L' });
  await c.call('create_table', { name: 'T', fields: [{ name: 'Word' }] });
  await c.call('add_rows', { table: 'T', rows: [{ Word: 'a'.repeat(200) }] });
  assert.equal((await c.call('query', { sql: "SELECT Word FROM T WHERE Word LIKE '%a%a%a%a%a%a%a%a%a%a%b'" }, 20000)).total, 0);
  assert.equal((await c.call('query', { sql: "SELECT Word FROM T WHERE Word LIKE 'A_a%'" })).total, 1, 'LIKE still matches, case aside');
  const db = { tables: [{ name: 'T', columns: [{ id: 'w', name: 'Word' }], rows: [{ id: 'r', v: { w: 'a'.repeat(500) } }] }] };
  assert.throws(() => select(db, "SELECT Word FROM T WHERE Word LIKE '%aaaaaaaaab'", { budget: 1000 }), /too much matching/);   // regex-ok: our own error text
});

test('copies starting at the same moment on a new folder leave one that still opens', async () => {
  const relay = await relayHere();
  const owner = await client({ FOLDBASE_DIR: at('owner'), FOLDBASE_WRITE: '1', FOLDBASE_RELAY: relay.url });
  await owner.call('create_space', { name: 'Shared' });
  const { link } = await owner.call('get_link');
  for (let round = 0; round < 5; round++) {
    const env = { FOLDBASE_DIR: at(`together-${round}`), FOLDBASE_LINK: link };
    const copies = [1, 2, 3].map(() => mcpClient(tmp, env));
    await Promise.all(copies.map(async (c) => { await c.open(); await c.call('space_overview'); }));
    await Promise.all(copies.map((c) => c.close()));
    const later = await client(env);
    await later.call('space_overview'); await later.close();
  }
});

test('columns of one name in a join keep each table\'s own value, also joined to itself and with ON either way round', () => {
  const table = (name, cols, rows) => ({ name, columns: cols.map((c) => ({ id: `${name}.${c}`, name: c })), rows: rows.map((r, i) => ({ id: `${name}${i}`, v: Object.fromEntries(cols.map((c, j) => [`${name}.${c}`, r[j]])) })) });
  const db = { tables: [table('orders', ['id', 'name', 'customer'], [['o1', 'first order', 'k1']]), table('customers', ['id', 'name'], [['k1', 'Ada']]), table('people', ['id', 'name', 'boss'], [['p1', 'Grace', ''], ['p2', 'Lin', 'p1']])] };
  const [row] = select(db, 'SELECT * FROM orders JOIN customers ON orders.customer = customers.id').rows;
  assert.deepEqual([row['orders.id'], row['orders.name'], row['customers.id'], row['customers.name'], row.customer], ['o1', 'first order', 'k1', 'Ada', 'k1']);
  assert.equal(select(db, 'SELECT * FROM orders JOIN customers ON customers.id = orders.customer').rows.length, 1);
  assert.deepEqual(select(db, 'SELECT w.name, b.name FROM people w JOIN people b ON w.boss = b.id').rows, [{ 'w.name': 'Lin', 'b.name': 'Grace' }]);
});

test('a file whose extracted text has not arrived is not reported as having none', async () => {
  const space = await openSpace({ name: 'eodb', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false });
  closers.push(() => space.close());
  const bytes = new TextEncoder().encode('%PDF stands in for a scan');
  await D.addFile(space, { name: 'scan.pdf', bytes });
  space.append('read', { hash: space.sha(bytes), textHash: 'f'.repeat(64) });   // read on another device; the text has not come over
  assert.equal(D.listFiles(space).files[0].text, true);
  assert.equal(D.search(space, { text: 'nowhere' }).files_searched_by_name_only, 1);
});

test('changing a value and replacing a form are marked as destructive; adding is not', () => {
  const says = (name) => definition(TOOLS.find((t) => t.name === name)).annotations.destructiveHint;
  assert.deepEqual([says('update_row'), says('publish_form'), says('add_rows')], [true, true, false]);
});

test('add_file never reads Foldbase\'s own folders, and says the same of everything it may not read', async () => {
  const home = at('home'); fs.mkdirSync(path.join(home, 'shared'), { recursive: true });
  fs.writeFileSync(path.join(home, 'shared', 'fine.txt'), 'fine'); fs.writeFileSync(at('outside.txt'), 'outside');
  const c = await client({ FOLDBASE_DIR: path.join(home, 'keep'), FOLDBASE_WRITE: '1', FOLDBASE_FILES_DIR: home });
  await c.call('create_space', { name: 'F' });
  assert.ok(fs.existsSync(path.join(home, 'keep', 'passphrase.locked')), 'the folder holds a key to take');
  await c.refused('add_file', { name: 'p.txt', path: 'keep/passphrase.locked' });
  await c.call('add_file', { name: 'fine.txt', path: 'shared/fine.txt' });
  const answer = async (p) => (await c.refused('add_file', { name: 'x.txt', path: p })).split(p).join('<path>');
  assert.equal(await answer('../outside.txt'), await answer('../not-there.txt'));
});

test('a field type every object happens to have, and a LIMIT that is not a number, are refused', async () => {
  const c = await client({ FOLDBASE_DIR: at('odd'), FOLDBASE_WRITE: '1' });
  await c.call('create_space', { name: 'O' });
  await c.refused('create_table', { name: 'U', fields: [{ name: 'a', type: 'constructor' }] });
  await c.call('create_table', { name: 'T', fields: [{ name: 'a' }] });
  assert.ok((await c.refused('query', { sql: 'SELECT a FROM T LIMIT x' })).includes('whole number'));
});

test('foldbase serve takes a webhook only when started with --write', async () => {
  const dir = at('serve');
  const maker = await client({ FOLDBASE_DIR: dir, FOLDBASE_WRITE: '1' });
  await maker.call('create_space', { name: 'S' }); await maker.close();
  const post = async (...extra) => {
    const child = spawn(process.execPath, [path.join(here, '_typed.mjs'), 'cli', 'serve', '--dir', dir, '--port', '0', ...extra], { env: { PATH: process.env.PATH, HOME: tmp }, stdio: ['ignore', 'pipe', 'pipe'] });
    children.push(child);
    const address = await new Promise((resolve, reject) => {
      let said = ''; const t = setTimeout(() => reject(new Error(`did not start: ${said}`)), 30000);
      child.stdout.on('data', (d) => { said += d; const from = said.indexOf('http://127.0.0.1:'); const to = said.indexOf('"', from); if (from >= 0 && to > from) { clearTimeout(t); resolve(said.slice(from, to)); } });
    });
    const status = (await fetch(`${address}/webhook/some-path`, { method: 'POST', body: '{}' })).status;
    child.kill('SIGKILL');
    return status;
  };
  assert.equal(await post(), 403);
  assert.notEqual(await post('--write'), 403);
});
