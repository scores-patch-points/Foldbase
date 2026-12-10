#!/usr/bin/env node
// engine-pacing.mjs: pacing.mjs measured on the REAL engine with real relays (not the model), at a tenth of real time so five minutes take thirty seconds.
//   node tools/netsim/engine-pacing.mjs [--scale 10] [--seconds 300]
// Two devices share a space through a counting relay. One scenario is paced (the engine's default) and one is at a fixed rate (`pace: false`), each in its own space on its own relay.
// pacing.mjs counts in PASSES, so the only things scaled are the length of a pass (syncMs 2500 / scale) and the half-life used until five gaps are known. "Real time" below is wall
// time times the scale. A write is made by device A, and "arrival" is how long until device B can see it.
// Split: EXPLORATORY (one machine, a local relay, no network delay, one run of each).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../../app/engine.mjs';
import { startRelay } from '../../app/relay.mjs';
import * as B from '../../app/vendor/pharos/browser-store.mjs';
import { PACE } from '../../app/pacing.mjs';

const args = Object.fromEntries(process.argv.slice(2).reduce((a, x, i, all) => (x.startsWith('--') ? [...a, [x.slice(2), all[i + 1] && !all[i + 1].startsWith('--') ? all[i + 1] : true]] : a), []));
const scale = Number(args.scale || 10), real = Number(args.seconds || 300), syncMs = Math.round(2500 / scale), wall = (realS) => (realS * 1000) / scale;   // real seconds -> wall ms
const cells = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'app', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const mk = () => ({ backend: B.memoryBackend(), blobBackend: B.memoryBackend() });
const nap = (ms) => new Promise((r) => setTimeout(r, ms));
const names = (d) => d.view().filter((e) => e.op === 'ws+').map((e) => e.body.name);

async function scenario(title, paced, writeEveryRealS) {
  const R = await startRelay({ port: 0 }); let n = 0; R.server.on('request', () => { n++; });
  const open = (x = {}) => openSpace({ name: 'eodb', ...mk(), cells, autosync: true, syncMs, pace: paced ? { halfLifeStart: PACE.halfLifeStart / scale } : false, ...x });
  const A = await open(); A.append('ws+', { id: 'w0', name: 'start' });
  const link = await A.share({ routes: [`relay:${R.url}`] }); await A.settle();
  const Bd = await open({ join: link });
  while (!names(Bd).includes('start')) await nap(10);
  const t0 = Date.now(), n0 = n, lat = [], windows = [], win = wall(60), every = writeEveryRealS ? wall(writeEveryRealS) : Infinity;
  let k = 0, nextWrite = t0 + every, nextWin = t0 + win, lastN = n0;
  while (Date.now() - t0 < wall(real)) {
    const now = Date.now();
    if (now >= nextWrite) { const id = `x${k++}`, t = Date.now(); A.append('ws+', { id, name: id }); (async () => { while (!names(Bd).includes(id)) await nap(3); lat.push(Math.round((Date.now() - t) * scale)); })(); nextWrite += every; }
    if (now >= nextWin) { windows.push(((n - lastN) / 60).toFixed(2)); lastN = n; nextWin += win; }
    await nap(5);
  }
  await nap(syncMs * 8);   // let the last write land
  const out = { title, perSecond: (n - n0) / real, windows, arrived: `${lat.length} of ${k}`, lat: lat.sort((a, b) => a - b) };
  A.close(); Bd.close(); await R.close();
  return out;
}

console.log(`engine-pacing: a pass every ${syncMs} ms (2500 ms at 1/${scale} of real time); ${real} s of real time per scenario (${(wall(real) / 1000).toFixed(0)} s on the wall). Numbers are in real time.`);
const rows = [];
for (const [title, paced, every] of [['silent space, fixed rate', false, 0], ['silent space, paced', true, 0], ['one write every 120 s, fixed', false, 120], ['one write every 120 s, paced', true, 120], ['one write every 30 s, fixed', false, 30], ['one write every 30 s, paced', true, 30]]) rows.push(await scenario(title, paced, every));
console.log(`\n| scenario | relay requests / second | each minute | writes that arrived | arrival at the other device, ms |\n|---|---|---|---|---|`);
for (const r of rows) console.log(`| ${r.title} | ${r.perSecond.toFixed(2)} | ${r.windows.join(', ')} | ${r.arrived} | ${r.lat.length ? `median ${r.lat[r.lat.length >> 1]}, max ${r.lat.at(-1)}` : '-'} |`);
process.exit(0);
