// The command line's route commands, on the real engine and real relays. EXPLORATORY: one machine, loopback.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { run } from '../connect/cli.mjs';
import { ask } from './_words.mjs';
import { startRelay } from '../relay.mjs';

const relays = [], dir = fs.mkdtempSync(path.join(os.tmpdir(), 'places-'));
after(async () => { for (const r of relays) await r.close().catch(() => {}); fs.rmSync(dir, { recursive: true, force: true }); });
const cli = async (...argv) => { let got; await run([...argv, '--dir', dir], { env: {}, ask, out: (v) => { got = v; } }); return got; };
const routes = (v) => v.places.map((p) => p.route);

test('add a second place, see both answer, lose the first, drop it, and never drop the last', async () => {
  const one = await startRelay({ port: 0 }), two = await startRelay({ port: 0 }); relays.push(one, two);
  const u1 = `relay:${one.url}`, u2 = `relay:${two.url}`;
  await cli('create', '--name', 'p', '--relay', one.url, '--write');
  const both = await cli('add-place', u2, '--write');
  assert.ok(routes(both).includes(u1) && routes(both).includes(u2));
  await one.close();
  const after1 = await cli('places');
  assert.equal(after1.places.find((p) => p.route === u1).answered, false);
  assert.equal(after1.places.find((p) => p.route === u2).answered, true);
  assert.ok(!routes(await cli('drop-place', u1, '--write')).includes(u1));
  await assert.rejects(cli('drop-place', u2, '--write'), /only route/);
});

test('adding a place without --write is refused', async () => {
  await assert.rejects(cli('add-place', 'relay:https://relay.example.org'));
});

test('add-place refuses what is not a place, drop-place one it does not have, and places prints no token', async () => {
  const one = await startRelay({ port: 0 }); relays.push(one);
  const d = fs.mkdtempSync(path.join(dir, 'p2-')), c = async (...argv) => { let got; await run([...argv, '--dir', d], { env: {}, ask, out: (v) => { got = v; } }); return got; };
  await c('create', '--name', 'p', '--relay', one.url, '--write');
  await assert.rejects(c('add-place', 'garbage', '--write'), /not a place/);
  await assert.rejects(c('add-place', 'relay:notaurl', '--write'), /not a place/);
  assert.deepEqual(routes(await c('places')), [`relay:${one.url}`], 'nothing was kept');
  await assert.rejects(c('drop-place', 'relay:https://never.example', '--write'), /no place/);
  const added = await c('add-place', 'http://127.0.0.1:1', '--write');
  assert.ok(routes(added).includes('relay:http://127.0.0.1:1'), 'a bare address is taken as a relay');
  const boxed = await c('add-place', 'mailbox:http://127.0.0.1:2#made-up-token-0123456789abcdef', '--write');
  assert.ok(!JSON.stringify(boxed).includes('#') && !JSON.stringify(await c('places')).includes('#'), 'no token is printed');
  assert.ok(!routes(await c('drop-place', 'mailbox:http://127.0.0.1:2', '--write')).includes('mailbox:http://127.0.0.1:2'), 'dropped by the name places shows');
});
