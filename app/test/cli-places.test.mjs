// The command line's route commands, on the real engine and real relays. EXPLORATORY: one machine, loopback.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { run } from '../connect/cli.mjs';
import { startRelay } from '../relay.mjs';

const relays = [], dir = fs.mkdtempSync(path.join(os.tmpdir(), 'places-'));
after(async () => { for (const r of relays) await r.close().catch(() => {}); fs.rmSync(dir, { recursive: true, force: true }); });
const cli = async (...argv) => { let got; await run([...argv, '--dir', dir], { env: {}, out: (v) => { got = v; } }); return got; };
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
