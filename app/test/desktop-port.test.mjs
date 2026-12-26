// the desktop app's own port: the page's data is kept per address, so once something is kept it opens on that port or says another program holds it, never an empty Foldbase one port up
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { keptPort, keepPort, hasPageData, pickPort } = require('../../desktop/server-port.cjs');
const taken = (...ports) => { const tried = []; return { tried, listen: async (p) => { tried.push(p); return !ports.includes(p); } }; };

test('nothing kept yet: the first free port from the usual one', async () => {
  const t = taken(8893); assert.equal(await pickPort({ kept: 0, fallback: 8893, hasData: false, listen: t.listen, ask: async () => assert.fail('nothing to ask') }), 8894);
});

test('something kept: only its port, asking while another program has it; Quit gives 0, Try again tries the same port', async () => {
  let asked = 0; const t = taken(8893);
  assert.equal(await pickPort({ kept: 8893, fallback: 8893, hasData: true, listen: t.listen, ask: async (p) => { asked++; assert.equal(p, 8893); return false; } }), 0);
  assert.equal(asked, 1); assert.deepEqual(t.tried, [8893], 'never one port up');
  let free = false; const l = async (p) => p === 8893 && free;
  assert.equal(await pickPort({ kept: 0, fallback: 8893, hasData: true, listen: l, ask: async () => { free = true; return true; } }), 8893, 'data from before the port was kept: the usual port');
  assert.equal(await pickPort({ kept: 8894, fallback: 8893, hasData: true, listen: async (p) => p === 8894, ask: async () => false }), 8894, 'the kept port, not the usual one');
});

test('the port is kept in the data folder, and page storage there means data was kept', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fbport-'));
  try {
    assert.equal(keptPort(fs, path, dir), 0); assert.equal(hasPageData(fs, path, dir), false);
    keepPort(fs, path, dir, 8894); assert.equal(keptPort(fs, path, dir), 8894);
    fs.mkdirSync(path.join(dir, 'IndexedDB')); assert.equal(hasPageData(fs, path, dir), true);
    fs.writeFileSync(path.join(dir, 'server-port.json'), '{"port":"x"}'); assert.equal(keptPort(fs, path, dir), 0);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('main.cjs serves on the port pickPort gives, keeps it, says so with Try again and Quit, and quits on Quit', () => {
  const main = fs.readFileSync(new URL('../../desktop/main.cjs', import.meta.url), 'utf8');
  assert.ok(main.includes('await pickPort({ given, kept: keptPort(fs, path, dir), fallback: PORT, hasData: hasPageData(fs, path, dir), listen, ask })'));
  assert.ok(main.includes("buttons: ['Try again', 'Quit']") && main.includes('if (port && !given) keepPort(fs, path, dir, port);') && main.includes('if (!port) { app.quit(); return; }'));
  assert.ok(!main.includes('port < PORT + 10'), 'no silent move to the next port');
});
