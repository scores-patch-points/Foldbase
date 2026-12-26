// the desktop app's own port: the page's data is kept per address, so once something is kept it opens on that port or says another program holds it, never an empty Foldbase one port up
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { keptPort, keepPort, portOfData, hasPageData, pickPort } = require('../../desktop/server-port.cjs');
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
  assert.ok(main.includes('await pickPort({ given, kept: keptPort(fs, path, dir) || portOfData(fs, path, dir), fallback: PORT, hasData: hasPageData(fs, path, dir), listen, ask })'));
  assert.ok(main.includes("buttons: ['Try again', 'Quit']") && main.includes('if (port && !given) keepPort(fs, path, dir, port);') && main.includes('if (!port) { app.quit(); return; }'));
  assert.ok(!main.includes('port < PORT + 10'), 'no silent move to the next port');
});

test('an install from before the port was saved, whose data the old code put one port up, opens on that port and not on an empty 8893', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fbport-'));
  try {
    assert.equal(portOfData(fs, path, dir), 0, 'nothing kept: no port');
    fs.mkdirSync(path.join(dir, 'IndexedDB', 'http_127.0.0.1_8894.indexeddb.leveldb'), { recursive: true });
    assert.equal(portOfData(fs, path, dir), 8894);
    const t = taken(8893);
    assert.equal(await pickPort({ kept: keptPort(fs, path, dir) || portOfData(fs, path, dir), fallback: 8893, hasData: hasPageData(fs, path, dir), listen: t.listen, ask: async () => assert.fail('8894 is free') }), 8894);
    assert.deepEqual(t.tried, [8894], 'the port its data is under, not the usual one');
    const old = path.join(dir, 'IndexedDB', 'http_127.0.0.1_8893.indexeddb.leveldb'); fs.mkdirSync(old); fs.utimesSync(old, new Date(2020, 1, 1), new Date(2020, 1, 1));
    assert.equal(portOfData(fs, path, dir), 8894, 'with two, the one written last');
    keepPort(fs, path, dir, 8893); assert.equal(keptPort(fs, path, dir) || portOfData(fs, path, dir), 8893, 'a saved port comes first');
    const ls = fs.mkdtempSync(path.join(os.tmpdir(), 'fbport-')); fs.mkdirSync(path.join(ls, 'Local Storage', 'leveldb'), { recursive: true });
    fs.writeFileSync(path.join(ls, 'Local Storage', 'leveldb', '000003.log'), Buffer.from('\x00META:http://127.0.0.1:8895\x00_http://127.0.0.1:8895\x00\x01eodb', 'latin1'));
    assert.equal(portOfData(fs, path, ls), 8895, 'Local Storage alone names it too'); fs.rmSync(ls, { recursive: true, force: true });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a new install: the empty Local Storage that Chromium makes as it starts is not data, so a taken port moves up; an origin in it, or a table, is', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fbport-')), db = path.join(dir, 'Local Storage', 'leveldb');
  try {
    fs.mkdirSync(db, { recursive: true }); fs.writeFileSync(path.join(db, '000003.log'), Buffer.from('\x00\x01VERSION\x011', 'latin1')); fs.writeFileSync(path.join(db, 'CURRENT'), 'MANIFEST-000001\n');
    assert.equal(hasPageData(fs, path, dir), false);
    const t = taken(8893); assert.equal(await pickPort({ kept: 0, fallback: 8893, hasData: hasPageData(fs, path, dir), listen: t.listen, ask: async () => assert.fail('nothing is kept under 8893') }), 8894);
    fs.writeFileSync(path.join(db, '000003.log'), Buffer.from('\x00META:http://127.0.0.1:8893', 'latin1')); assert.equal(hasPageData(fs, path, dir), true, 'the page wrote something');
    fs.writeFileSync(path.join(db, '000003.log'), ''); fs.writeFileSync(path.join(db, '000005.ldb'), 'x'); assert.equal(hasPageData(fs, path, dir), true, 'a table may be compressed: never taken for empty');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
