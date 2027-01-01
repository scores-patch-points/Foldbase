// own-way-desktop.mjs: a page that cannot be reached from this computer, opened through the person's other computer, in the real desktop app and over two real IPFS programs.
//
//   IPFS_BIN=<kubo-vX/ipfs> [ELECTRON=...] [SHOTS=<folder>] node app/e2e/own-way-desktop.mjs        (needs the internet: the other computer opens https://example.com)
//
// The other computer is this script (desktop/own-way.cjs with an IPFS program of its own). The app is desktop/main.cjs with no name resolving, as on a network that is cut off. Without IPFS_BIN or Electron it says so and exits 0.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import { usePure, generateKey, signBytes } from '../vendor/pharos/identity-pure.mjs';
import { startKubo } from '../kubo.mjs';
import { speak } from '../ipfs-carrier.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)), dist = path.join(here, '..', '..', 'desktop', 'node_modules', 'electron', 'dist');
const ELECTRON = process.env.ELECTRON || [path.join(dist, 'Electron.app', 'Contents', 'MacOS', 'Electron'), path.join(dist, 'electron')].find((p) => fs.existsSync(p)), BIN = process.env.IPFS_BIN;
if (!ELECTRON || !BIN) { console.log(`skipped: no ${ELECTRON ? 'IPFS_BIN' : 'Electron'}`); process.exit(0); }
usePure();
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-own-way-')), person = () => { const k = generateKey(); return { pub: k.pub, priv: k.priv, sign: async (t) => signBytes(k.priv, new TextEncoder().encode(t)) }; };
const home = person(), laptop = person(), acct = 'c'.repeat(64), own = [home.pub, laptop.pub], port = await new Promise((r) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
let node = null, way = null, code = 1, only = []; const word = 'e'.repeat(64);
try {
  way = createRequire(import.meta.url)('../../desktop/own-way.cjs').createOwnWay({ ipfs: async () => (node ||= await startKubo(path.join(data, 'home'), BIN, { only, word })), load: (f) => import(`../${f}`), log: (t) => console.log('home:', t) });
  const { peer, error } = await way.set({ acct, me: home.pub, own, serve: true, via: '', peer: '', sign: home.sign }); if (!peer) throw new Error(error);
  console.log('PASS the other computer waits over IPFS');
  const at = JSON.parse((await speak(node.api, node.word)('id')).toString()).Addresses;
  /** this computer lets that one in once it has said who it is, as the app does (desktop/reach.cjs) */
  const letIn = async (who) => { only = [who]; const n = node; node = null; await n.stop(); await way.again(); };
  const app = spawn(ELECTRON, [path.join(here, 'own-way-desktop-app.cjs')], { env: { ...process.env, HOME: data, E2E_DATA: data, E2E_KUBO: path.dirname(BIN), FOLDBASE_PORT: String(port), E2E_WAY: JSON.stringify({ acct, me: laptop.pub, priv: laptop.priv, own, via: home.pub, peer, at }) } });
  let out = ''; for (const s of [app.stdout, app.stderr]) s.on('data', (d) => { out += d; for (const l of String(d).split('\n')) { if (/^(PASS|FAIL|NOTE)/.test(l)) console.log(l); if (l.startsWith('PEER ')) letIn(l.slice(5).trim()).then(() => console.log('NOTE the other computer knows this one'), (e) => console.log('FAIL ' + e.message)); } });   // regex-ok: this trial's own words
  const late = setTimeout(() => app.kill('SIGKILL'), 240_000); code = await new Promise((r) => app.on('exit', r)); clearTimeout(late);
  if (!out.includes('NOTE every step was taken')) code ||= 1;   // an app that quit early also ends with 0
  if (process.env.LOUD || code !== 0 && !out.includes('FAIL')) console.log('FAIL the app did not finish:\n' + out.slice(-3000));
} finally { way?.end(); node?.stop();
  // the app's own IPFS program, where the app ended without stopping it: it would go on running, and on the network
  for (const f of fs.readdirSync(data, { recursive: true }).filter((n) => path.basename(n) === 'pid' && n.includes('ipfs'))) { try { const pid = Number(fs.readFileSync(path.join(data, f), 'utf8')); if (pid > 1) process.kill(pid, 'SIGTERM'); } catch { /* it has stopped */ } }
  await new Promise((r) => setTimeout(r, 1500)); fs.rmSync(data, { recursive: true, force: true, maxRetries: 5 }); }
console.log(code === 0 ? 'all passed' : 'failed'); process.exit(code === 0 ? 0 : 1);
