// reach-door.mjs: the one part of the app that strangers can speak to, and so a program of its own, started by reach.mjs inside a sandbox the operating system keeps (reach-box.mjs). It is a blind relay in memory.
//
// WHAT IS IN HERE: sealed bytes, and the names of the boxes it takes. No key, no file of the person's, no address of another device. It is given no environment. So whoever breaks in here gets what any relay's host
// has, the locked log, and is still inside: it can open no file, start no program and reach no network, this computer's own ports included.
// IT PROVES THAT EACH TIME, before it answers anyone: it tries each of those things and says what happened. reach.mjs goes no further unless every one was refused.
//   node reach-door.mjs <socket> <a file it must not read> <a port of this computer it must not reach>
// It is told things as lines on its input ({"boxes":[...]}) and says things as lines. When its input ends, because the app has gone in any way at all, so does it.
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { startRelay } from './relay.mjs';

const MB = 1024 * 1024, [, , socket, canary, port] = process.argv, say = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);
// typed gaps: hand-set
const LIMITS = { boxBytes: 64 * MB, boxObjects: 20_000, boxes: 20, totalBytes: 128 * MB, pairs: 0, idleMs: 0 }, CONNECTIONS = 128, PER_SECOND = 100, BURST = 400;

// Only a refusal counts: a try that failed for another reason proves nothing. And every one of TRIES must be refused: with a way left open on purpose, one try alone was answered EPERM once in 24 (2026-12-24, why is not known).
const TRIES = 6, refused = async (f) => { for (let i = 0; i < TRIES; i++) { try { await f(); return false; } catch (e) { if (!['EPERM', 'EACCES', 'ERR_ACCESS_DENIED'].includes(e.code)) return false; } } return true; };
const reach = (o) => new Promise((ok, no) => { const s = net.connect(o, () => { s.destroy(); ok(); }); s.setTimeout(3000, () => { s.destroy(); no(new Error('no answer')); }); s.on('error', no); });
const listen = () => new Promise((ok, no) => { const s = net.createServer(); s.on('error', no); s.listen(0, '127.0.0.1', () => { s.close(); ok(); }); });
const proof = {
  read: await refused(() => fs.readFileSync(canary)), write: await refused(() => fs.writeFileSync(path.join(path.dirname(canary), `door-${process.pid}`), 'x')),
  run: await refused(() => { const r = spawnSync('/usr/bin/true'); if (r.error) throw r.error; }), local: await refused(() => reach({ host: '127.0.0.1', port: Number(port) })), out: await refused(() => reach({ host: '1.1.1.1', port: 443 })), listen: await refused(listen),
};
if (!Object.values(proof).every(Boolean)) { say({ proof }); process.exit(3); }

const boxes = new Set(), r = await startRelay({ socket, limits: LIMITS, pull: false, onlyBoxes: boxes, claimsFile: '' });
r.server.maxConnections = CONNECTIONS; r.server.headersTimeout = 10_000; r.server.requestTimeout = 120_000; r.server.keepAliveTimeout = 10_000;
let left = BURST, at = Date.now();
const [answer] = r.server.listeners('request'); r.server.removeAllListeners('request');
r.server.on('request', (req, res) => {
  const now = Date.now(); left = Math.min(BURST, left + (now - at) * PER_SECOND / 1000); at = now; if (left < 1) { res.writeHead(429, { 'retry-after': '2', 'access-control-allow-origin': '*' }); res.end(); req.destroy(); return; } left--;
  const n = /^\/health\?here=([0-9a-f]{32})$/.exec(req.url || ''); if (n) say({ here: n[1] });   // regex-ok: path
  try { answer(req, res); } catch { try { res.writeHead(400); res.end(); } catch { res.destroy(); } }   // an address that is no address
});
let had = ''; process.stdin.setEncoding('utf8');
process.stdin.on('data', (t) => { const L = (had + t).split('\n'); had = L.pop(); for (const l of L) { try { const m = JSON.parse(l); if (Array.isArray(m.boxes)) { boxes.clear(); for (const b of m.boxes) boxes.add(b); } } catch { /* not a line of ours */ } } });
process.stdin.on('end', () => process.exit(0)); process.stdin.on('error', () => process.exit(0));
say({ proof, up: true });
