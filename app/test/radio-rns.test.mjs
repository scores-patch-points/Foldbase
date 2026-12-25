// Radio over REAL Reticulum, no radio: a home node and a person's other device, two Reticulum instances on this machine joined by loopback TCP.
// The link is a PipeInterface through pace-link.mjs, held to BITRATE each way: a stand-in for LoRa airtime. (rns 1.6.2's force_shared_instance_bitrate
// cannot stand in: below 62,500 bit/s it leaves the interface's MTU unset and the first packet in kills the client, seen 2026-12-25.)
// The device asks its home node to read a page; the words come back in numbered LXMF pieces. Skips `lxmf-absent` without rns and lxmf.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startRadio } from '../reticulum/radio.mjs';
import { startLxmfBot } from '../lxmf-bot.mjs';
import { openSpace } from '../engine.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const py = process.env.EODB_RNS_PYTHON || 'python3';
const skip = spawnSync(py, ['-c', 'import RNS, LXMF']).status === 0 ? false : 'lxmf-absent: set EODB_RNS_PYTHON to a Python with rns and lxmf';
const BITRATE = 2000;   // bits per second: between LoRa SF7 and SF8 at 125 kHz
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'eodb-radio-rns-'));
const stops = [], logs = { home: '', dev: '' };
const keep = (n) => (t) => { logs[n] = (logs[n] + t).slice(-6000); };
test.after(async () => { for (const s of stops) await s().catch(() => {}); fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); });
const freePort = () => new Promise((res) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
function cfg(name, head, iface) { const d = path.join(tmp, name); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'config'), `[reticulum]\n  enable_transport = No\n  respond_to_probes = No\n${head}[interfaces]\n  [[link]]\n    enabled = yes\n${iface}\n`); return d; }

test('a page read by the home node arrives at the device over a slow Reticulum link, in pieces, and the status says through what', { skip, timeout: 900000 }, async () => {
  try { await body(); } catch (e) { console.error(`--- home ---\n${logs.home}\n--- device ---\n${logs.dev}`); throw e; }
});
async function body() {
  const wire = await freePort();
  const page = `<html><head><title>Notice</title></head><body><p>${'The well on the hill is dry until spring. '.repeat(20)}</p></body></html>`;
  const web = http.createServer((q, a) => { a.writeHead(200, { 'content-type': 'text/html' }); a.end(page); }); await new Promise((r) => web.listen(0, '127.0.0.1', r)); stops.push(async () => web.close());

  const pace = path.join(here, 'pace-link.mjs'), counted = path.join(tmp, 'carried.json');
  const pipe = (how) => `    type = PipeInterface\n    command = ${process.execPath} ${pace} ${how} ${wire} ${BITRATE}${how === 'connect' ? ` ${counted}` : ''}\n    respawn_delay = 2`;
  const homeCfg = cfg('home-rns', '  share_instance = No\n', pipe('listen'));
  const home = await startRadio({ dir: path.join(tmp, 'home'), python: py, rnsConfig: homeCfg, args: ['--verbose'], onLog: keep('home') }); stops.push(home.stop);
  const devCfg = cfg('dev-rns', '  share_instance = No\n', pipe('connect'));
  const dev = await startRadio({ dir: path.join(tmp, 'dev'), python: py, rnsConfig: devCfg, args: ['--verbose'], onLog: keep('dev') }); stops.push(dev.stop);

  const space = await openSpace({ name: 'eodb', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells: JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8')), autosync: false });
  stops.push(async () => space.close());
  const bot = await startLxmfBot(space, { bridge: home.bridge, readFor: [dev.address], read: { allowPrivate: true } }); stops.push(async () => bot.close());

  const t0 = Date.now(); let got;
  for (let tries = 0; tries < 3; tries++) { got = await dev.ask(home.address, `http://127.0.0.1:${web.address().port}/`, { waitMs: 120000 }); if (got.of && got.pieces === got.of) break; }
  const secs = (Date.now() - t0) / 1000;
  if (got.pieces !== got.of || !got.of) console.error(`--- home ---\n${logs.home}\n--- device ---\n${logs.dev}`);
  assert.equal(got.pieces, got.of, `all pieces (${got.pieces}/${got.of}) ${got.said}`);
  assert.ok(got.text.startsWith('Notice\nThe well on the hill'), got.text.slice(0, 60));
  const st = await dev.status();
  assert.equal(st.address, dev.address); assert.ok(st.interfaces.length >= 1); assert.ok(st.interfaces.some((i) => i.rx > 0 && i.tx > 0)); assert.ok(st.heard > 0);
  console.log(JSON.stringify({ bitrate: BITRATE, carried: JSON.parse(fs.readFileSync(counted, 'utf8')), pieces: got.of, bytes: Buffer.byteLength(got.text), secs, interfaces: st.interfaces.map((i) => ({ name: i.name, rx: i.rx, tx: i.tx })) }));
}
