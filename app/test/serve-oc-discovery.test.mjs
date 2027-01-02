// serve.mjs uses the OpenCode it starts itself, in the box, and no other: not one already running here, not one named by address.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { canBox } from '../project-box.mjs';
import { fakeOpencode } from './_opencode.mjs';

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'foldbase-oc-own-'));
process.env.HOME = process.env.USERPROFILE = home;
for (const k of Object.keys(process.env)) if (k.startsWith('EODB_') || k.startsWith('FOLDBASE_')) delete process.env[k];
const closers = [];
after(async () => { for (const c of closers) await c(); fs.rmSync(home, { recursive: true, force: true }); });
const listen = (s) => new Promise((r) => s.listen(0, '127.0.0.1', () => { closers.push(() => { s.closeAllConnections(); return new Promise((done) => s.close(done)); }); r(s.address().port); }));

test('a server the person started is never asked, however it is offered', { skip: canBox() ? false : 'no box on this system' }, async () => {
  let asked = 0;
  const theirs = await listen(http.createServer((q, r) => { asked++; r.end('{"who":"theirs"}'); })), at = `http://127.0.0.1:${theirs}`;
  const up = await listen(http.createServer((q, r) => r.end('{"who":"ours"}')));
  for (const d of [path.join('.foldbase', 'opencode'), path.join('.local', 'state', 'opencode')]) { fs.mkdirSync(path.join(home, d), { recursive: true }); fs.writeFileSync(path.join(home, d, 'service.json'), JSON.stringify({ url: at, password: 'pw' })); }
  Object.assign(process.env, { EODB_OPENCODE_URL: at, EODB_OPENCODE_POCKET: at, EODB_OPENCODE_SERVICE: path.join(home, '.foldbase', 'opencode', 'service.json'), EODB_OPENCODE_BIN: fakeOpencode(home, { up: `http://127.0.0.1:${up}` }), EODB_BRIDGE_TOKEN: 'the-key', EODB_TERMINAL: '1' });
  const port = await listen((await import('../serve.mjs')).server), headers = { authorization: 'Bearer the-key' };
  const who = async () => (await (await fetch(`http://127.0.0.1:${port}/oc/api/who`, { headers })).json()).who;
  const ready = await (await fetch(`http://127.0.0.1:${port}/term/status`, { headers })).json();
  assert.deepEqual(ready.opencode, { url: '/oc', source: 'own' }, 'the terminal panel says there is one, without an address of its own');
  assert.deepEqual(await Promise.all([who(), who(), who()]), ['ours', 'ours', 'ours'], 'asked at once, one is started and answers');
  assert.equal(asked, 0);
});
