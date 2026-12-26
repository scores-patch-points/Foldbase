// serve.mjs: make this machine reachable over Reticulum as an eodb store (the Reticulum counterpart of relay.mjs).
//   node app/reticulum/serve.mjs [--rns-config DIR] [--identity FILE] [--allow HEX]...
//   node app/reticulum/serve.mjs --radio --dir DIR [--reticulum-licence yes] ...   Reticulum fetched into DIR after a yes (radio.mjs); else $EODB_RNS_PYTHON
// It starts a create-only store on loopback and the bridge in `serve` mode piping each Link into it, then prints the route to put in a share
// link: reticulum:<destination hash>. The store holds only sealed bytes (as any relay does) and is in memory: a restart empties it.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { tcpServer } from '../tcp.mjs';
import { directServer } from '../direct.mjs';

const all = process.argv.slice(2), take = (f, v) => { const i = all.indexOf(f); if (i < 0) return null; const x = v ? all[i + 1] : true; all.splice(i, v ? 2 : 1); return x; };
const radio = take('--radio'), dir = take('--dir', true), yes = take('--reticulum-licence', true) === 'yes';
let py = process.env.EODB_RNS_PYTHON || 'python3', env = process.env;
if (radio) {
  const R = await import('./radio.mjs');
  if (!dir) { console.error('--radio needs --dir, the folder Reticulum is fetched into'); process.exit(2); }
  if (!yes && !fs.existsSync(path.join(R.homeOf(dir), 'licence.json'))) { console.error([R.LICENCE.short, ...R.LICENCE.conditions.map((c) => `  - ${c}`), `  (${R.LICENCE.source})`, 'To fetch it, add --reticulum-licence yes. Nothing was fetched.'].join('\n')); process.exit(2); }
  try { py = await R.getRns(dir, { yes: true, lxmf: false, say: (t) => process.stderr.write(`radio: ${t}\n`) }); } catch (e) { console.error(`radio: ${e.message}`); process.exit(2); }
  if (!all.includes('--rns-config')) { const c = R.ensureConfig(dir); all.push('--rns-config', c.folder); if (c.here && !all.includes('--require-shared')) all.push('--require-shared'); }   // never ~/.reticulum
  env = R.cleanEnv();
}
const argv = all;
const store = new Map();
const server = await tcpServer({ port: 0 }, (ch) => directServer(ch, store));
const bridge = path.join(path.dirname(fileURLToPath(import.meta.url)), 'bridge.py');
const child = spawn(py, [bridge, 'serve', '--target', `127.0.0.1:${server.port}`, ...argv], { stdio: ['ignore', 'pipe', 'inherit'], env });
child.stdout.on('data', (d) => { const h = String(d).trim(); process.stdout.write(JSON.stringify({ route: `reticulum:${h}` }) + '\n'); });
child.on('exit', (code) => { server.close(); process.exit(code ?? 1); });
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => child.kill());
