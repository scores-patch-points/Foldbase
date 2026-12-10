#!/usr/bin/env node
// mailbox-bridge.mjs: let the web app (a browser) sync over Reticulum.
//
// A browser cannot open a Reticulum link: that needs raw sockets and Python's `rns`. So this program runs on THIS computer, takes the link for the browser, and speaks to the
// browser in the one language it already has for a place that keeps sealed objects: the mailbox calls (app/carrier-http.mjs). From the app's side it is an ordinary route,
//
//     mailbox:http://127.0.0.1:8854#<token>
//
// and the app needs no Reticulum code. Everything is sealed by the app before it gets here, so neither this program nor anyone on the radio path sees contents (they see object names,
// sizes and timing, as any relay does).
//
//   node app/reticulum/mailbox-bridge.mjs --dest <32-hex hash of the store> --spawn --cors https://your-app-address
//
//   --dest <hash>        the Reticulum address of the store, printed by `node app/reticulum/serve.mjs` on the machine that holds it
//   --spawn              start the Python side too (python3 app/reticulum/bridge.py connect); without it, start that yourself and name it with --bridge
//   --bridge host:port   where the Python side listens (default 127.0.0.1:7770)
//   --port 8854 --host 127.0.0.1 --cors <page address>[,<page address>]   the page's address must be named, or the browser will not let it call this
//   --rns-config DIR --identity FILE --identify --require-shared         passed to the Python side (see bridge.py)
//   RETICULUM_BRIDGE_TOKEN=<secret>   else a token is made and printed once
//
// Needs: Python with `pip install rns` beside Node. It runs on a computer, not a phone (there is no Python or Reticulum on a phone's browser). A page on https can reach 127.0.0.1 in
// Chrome and Firefox; Safari may refuse (mixed content): there, run the app itself from this computer (`node app/serve.mjs`).
//
// Deleting is not offered: the store a Reticulum link reaches is create-only. What it holds is whatever the serving side holds; nothing is kept here.
//
// Tested here with a stand-in for the Python side (app/test/reticulum-mailbox.test.mjs): the real adapter, the real carrier and the app's own mailbox client. The same path over real
// Reticulum is in app/test/reticulum.test.mjs and needs `rns`.
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { serveCarrier } from '../carrier-http.mjs';
import { reticulumAdapter } from '../tcp.mjs';

const HEX32 = /^[0-9a-f]{32}$/;   // regex-ok: a hash, not language
const here = path.dirname(fileURLToPath(import.meta.url));
const RETRY_MS = 3_000;   // typed gap: how long to wait before dialing the store again after a dial failed
const READY_MS = 60_000;   // typed gap: how long the Python side may take to start Reticulum and say it is listening

/** start the Python side (`bridge.py connect`) and resolve once it has printed that it is listening. { child, close } */
export function startPython({ bridge = '127.0.0.1:7770', python = process.env.EODB_RNS_PYTHON || 'python3', script = path.join(here, 'bridge.py'), rnsConfig, identity, identify = false, requireShared = false, log = () => {}, readyMs = READY_MS } = {}) {
  const args = [script, 'connect', '--listen', bridge, ...(rnsConfig ? ['--rns-config', rnsConfig] : []), ...(identity ? ['--identity', identity] : []), ...(identify ? ['--identify'] : []), ...(requireShared ? ['--require-shared'] : [])];
  return new Promise((resolve, reject) => {
    const child = spawn(python, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let done = false, err = '';
    const finish = (fn, v) => { if (done) return; done = true; clearTimeout(timer); fn(v); };
    const timer = setTimeout(() => { child.kill(); finish(reject, new Error(`the Python side did not say it was listening within ${readyMs / 1000} s. ${err.trim().split('\n').pop() || ''}`.trim())); }, readyMs);
    child.stdout.once('data', () => finish(resolve, { child, close: () => child.kill() }));   // its one line: the port it listens on
    child.stderr.on('data', (d) => { const s = String(d); err = (err + s).slice(-2000); for (const line of s.split('\n')) if (line.trim()) log(line.trim()); });
    child.on('error', (e) => finish(reject, new Error(`could not start ${python}: ${e.message}. Install Python and run: pip install rns`)));
    child.on('exit', (code) => finish(reject, new Error(`the Python side stopped (${code}). ${err.trim().split('\n').pop() || 'Is `pip install rns` done?'}`)));
  });
}

/** serve the Reticulum store at `dest` as a mailbox on this computer. `adapter` is how a Reticulum route becomes a carrier (tests hand in another). Resolves what serveCarrier does, plus `route`. */
export async function startReticulumBridge({ dest, bridge = '127.0.0.1:7770', adapter = reticulumAdapter, spawnPython = null, token = '', port = 0, host = '127.0.0.1', cors = [], maxObject, log = () => {} } = {}) {
  if (!HEX32.test(String(dest))) throw new Error('--dest must be the 32-hex Reticulum address of the store (what serve.mjs prints after reticulum:)');
  const python = spawnPython ? await startPython({ bridge, log, ...spawnPython }) : null;
  const uri = `reticulum:${dest}?bridge=${bridge}`;
  // A first dial over a real mesh takes tens of seconds (the path to the store has to be found), and the page gives up on a call after about five. Measured over real Reticulum: the first dial took
  // about 30 s. So the bridge dials NOW and keeps trying, and a call that comes before the link is up is told at once to try again (503), not held until the page has hung up on it.
  let up = null, dialing = null, closed = false, warming = false, lastError = null, lastSaid = '';
  const waiters = [];
  const dial = () => (dialing ||= adapter(uri).then((c) => { up = c; lastError = null; lastSaid = ''; log('reticulum: connected to the store'); for (const w of waiters.splice(0)) w(); },
    (e) => { lastError = e; const m = String(e && e.message || e); if (m !== lastSaid) { lastSaid = m; log(`reticulum: not connected yet: ${m}`); } }).finally(() => { dialing = null; }));
  const keepWarm = async () => { if (warming) return; warming = true; try { while (!closed && !up) { await dial(); if (!up && !closed) await new Promise((r) => setTimeout(r, RETRY_MS)); } } finally { warming = false; } };
  const call = async (fn) => {
    const c = up;
    if (!c) { keepWarm(); throw Object.assign(new Error(lastError ? `not connected yet: ${lastError.message}` : 'still connecting'), { httpStatus: 503, say: 'connecting over Reticulum: try again in a moment' }); }
    try { return await fn(c); }
    catch (e) { if (up === c && !(e && e.code === 'EXISTS')) { up = null; log(`reticulum: the link failed (${e && e.message}); dialing again`); keepWarm(); } throw e; }
  };
  const carrier = {
    list: () => call((c) => c.list()),
    get: (name) => call((c) => c.get(name)),
    async put(name, bytes) {
      try { await call((c) => c.putNew(name, new Uint8Array(bytes))); return 'created'; }
      catch (e) { if (e && e.code === 'EXISTS') return 'exists'; throw e; }
    },
    // no del: the store at the other end is create-only
  };
  keepWarm();
  const waitUp = (ms = 60_000) => (up ? Promise.resolve(true) : new Promise((res) => { const t = setTimeout(() => res(false), ms); waiters.push(() => { clearTimeout(t); res(true); }); }));
  try { return { ...(await serveCarrier({ carrier, name: 'reticulum', token, port, host, cors, ...(maxObject ? { maxObject } : {}), log, onClose: () => { closed = true; return python && python.close(); } })), python, waitUp, connected: () => !!up }; }
  catch (e) { closed = true; if (python) python.close(); throw e; }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const a = process.argv.slice(2), opt = (k) => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : undefined; }, flag = (k) => a.includes(k);
  if (!opt('--dest') || flag('--help')) { console.error('usage: node app/reticulum/mailbox-bridge.mjs --dest <32-hex> [--spawn] [--bridge 127.0.0.1:7770] [--port 8854] [--host 127.0.0.1] --cors <page address>[,...] [--rns-config DIR] [--identity FILE] [--identify] [--require-shared]'); process.exit(opt('--dest') ? 0 : 1); }
  const bridge = opt('--bridge') || '127.0.0.1:7770', envToken = process.env.RETICULUM_BRIDGE_TOKEN || '';
  try {
    const b = await startReticulumBridge({
      dest: opt('--dest'), bridge, token: opt('--token') || envToken, port: Number(opt('--port') || 8854), host: opt('--host') || '127.0.0.1', cors: (opt('--cors') || '').split(','),
      spawnPython: flag('--spawn') ? { rnsConfig: opt('--rns-config'), identity: opt('--identity'), identify: flag('--identify'), requireShared: flag('--require-shared') } : null,
      log: (m) => console.error(m),
    });
    console.log(`Reticulum mailbox bridge on ${b.url} for ${opt('--dest')}`);
    console.log(opt('--token') || envToken ? `route: mailbox:${b.url}#<your token>` : `route (keep it private; shown once): ${b.route}`);
    if (!(opt('--cors') || '').trim()) console.log('note: no --cors, so a browser will refuse to call this. Name the address the app is opened from.');
    const stop = () => b.close().then(() => process.exit(0)); process.on('SIGINT', stop); process.on('SIGTERM', stop);
  } catch (e) { console.error(String(e && e.message || e)); process.exit(1); }
}
