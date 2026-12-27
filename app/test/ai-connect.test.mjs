// THE AI GATE AND WHO YOU ARE CONNECTED WITH. No lease reaches the sealed list of own devices, the links, the talks or a code, by any door; and no AI can ask for a connection or a merge. Every tool and every address is tried, so one added later is tried too.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Session } from '../connect/session.mjs';
import { makeKeeper, askKeeper, doorOf } from '../connect/keeper.mjs';
import { apiServer, ROUTES } from '../connect/api.mjs';
import { TOOLS } from '../connect/tools.mjs';
import { createTable, addRows } from '../connect/data.mjs';
import { pairs } from '../pairs.mjs';
import { makeConnect } from '../connect.mjs';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import { WORDS } from './_words.mjs';

const app = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), cells = JSON.parse(fs.readFileSync(path.join(app, 'vendor', 'pharos', 'cells.json'), 'utf8'));
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'aic-'))), dir = path.join(tmp, 's'), closing = [];
after(async () => { for (const c of closing.reverse()) await c(); fs.rmSync(tmp, { recursive: true, force: true }); });

test('nothing of a connection comes out by any door, and nothing is asked for through one', async () => {
  const relay = await startRelay({ port: 0 }), routes = [`relay:${relay.url}`]; closing.push(() => relay.close());
  const session = new Session({ dir, words: WORDS, write: true, syncMs: 3_600_000 }), space = await session.create({ name: 'Home' }); closing.push(() => session.close());
  createTable(space, { name: 'Things', fields: [{ name: 'Name' }] }); await addRows(space, { table: 'Things', rows: [{ Name: 'a chair' }] });
  // a password, a talk, an invite still out, a link and a contact
  const P = pairs(space, { routes: () => routes, base: () => 'https://foldbase.org/', WS: null }), pal = await openSpace({ name: 'p', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false }), Q = pairs(pal, { routes: () => routes, base: () => 'https://foldbase.org/', WS: null }); closing.push(() => { P.close(); Q.close(); pal.close(); });
  const inv = await P.invite({ name: 'Zebedee', me: 'Quillon' }), id = await Q.accept(await Q.look(inv.link), { me: 'Zebedee' }); await P.tick(); await P.send(id, 'marmalade at noon'); const out = await P.invite({ name: 'Wilhelmina', me: 'Quillon' });
  let state = null; const C = makeConnect({ main: space, routes, openLink: (name, { pass, ...o }) => openSpace({ name, backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, ...o }), keep: { get: async () => state, set: async (v) => { state = JSON.parse(JSON.stringify(v)); } } }); closing.push(() => C.close());
  await C.setPassword('made up words here'); let way = null; await C.forPair(id, { send: async (c) => { way = c.link; } }); await C.rename(C.list()[0].id, 'Zebedee link'); await space.settle();
  const secrets = ['Zebedee', 'Wilhelmina', 'marmalade', 'Quillon', inv.link.split('#i=')[1], out.link.split('#i=')[1], way, id, P.list().pairs[0].s, C.list()[0].id, space.devicePub, space.rootPub, 'eodb-join:', ...space.ownNodes()];
  const clean = (x, where) => { const s = typeof x === 'string' ? x : JSON.stringify(x); for (const w of secrets) assert.ok(!s.includes(w), `${where} gave ${w}`); };
  const mark = () => JSON.stringify(space.view().filter((e) => ['own=', 'step+', 'acct-pair+', 'dev='].includes(e.op) || e.op.startsWith('dm-')).map((e) => e.id)), before = mark();

  const keeper = await makeKeeper(session, { judge: async (ts) => ts.map(() => []) }); await keeper.listen({ idleMs: 0 }); closing.push(() => keeper.close());
  for (const mode of ['gated', 'sealed']) {
    const { lease } = await askKeeper(doorOf(dir), { op: 'lease', words: WORDS, agent: 'x', mode, expires: Date.now() + 3600e3 }), ask = (tool, args) => askKeeper(doorOf(dir), { op: 'ask', lease, tool, args });
    const names = [...TOOLS.map((t) => t.name), 'connect', 'merge', 'pair', 'invite', 'own_devices', 'show_code', 'take_code', 'exportIdentity', 'ownRead'];
    for (const tool of names) for (const args of [{}, { text: 'Zebedee' }, { table: 'own=' }, { sql: 'SELECT * FROM own' }, { document: id }, { link: out.link }, { link: way }, { access: 'edit' }]) await ask(tool, args).then((r) => { assert.ok(['space_overview', 'query'].includes(tool), tool); clean(r, tool); }, (e) => clean(e.message, tool));
    const server = apiServer(session, { ask: (...a) => keeper.ask(...a), log: () => {} }); await new Promise((ok) => (server.server || server).listen(0, '127.0.0.1', ok)); closing.push(() => (server.server || server).close());
    const at = `http://127.0.0.1:${(server.server || server).address().port}`;
    for (const r of [...ROUTES, { method: 'GET', path: '/api/own' }, { method: 'POST', path: '/api/connect' }, { method: 'POST', path: '/api/merge' }]) {
      const res = await fetch(at + r.path.replace('{table}', 'dm-pair').replace('{document}', id).replace('{file}', id).replace('{row_id}', id), { method: r.method, headers: { authorization: `Bearer ${lease}`, 'content-type': 'application/json' }, ...(r.method === 'GET' ? {} : { body: JSON.stringify({ link: out.link, text: 'Zebedee' }) }) }); clean(await res.text(), r.path);
    }
  }
  assert.equal(mark(), before, 'and nothing was written');
});
test('no program an AI is served by can even load what connects or merges', () => {
  const seen = new Set(), walk = (f) => { if (seen.has(f) || !fs.existsSync(f)) return; seen.add(f); for (const m of fs.readFileSync(f, 'utf8').matchAll(/(?:from|import)\s*\(?\s*'(\.[^']+)'/g)) walk(path.resolve(path.dirname(f), m[1])); };   // regex-ok: our own imports
  for (const f of ['connect/mcp.mjs', 'connect/keeper.mjs', 'connect/api.mjs', 'connect/tools.mjs', 'connect/leased.mjs', 'hyphae/agent.mjs', 'ai-doors.mjs', 'agent.mjs']) { assert.ok(fs.existsSync(path.join(app, f)), f); walk(path.join(app, f)); }
  for (const f of ['connect.mjs', 'pairs.mjs', 'connect-copy.mjs', 'keys/ins-figure/merge-auth.mjs']) { assert.ok(fs.existsSync(path.join(app, f)), f); assert.ok(!seen.has(path.join(app, f)), f); }
});
