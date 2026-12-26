// gdrive-desktop.mjs: Google Drive as a place to keep a space, in the real desktop app, against the stand-in on this computer (test/google-standin.mjs). Nothing reaches Google.
//
//   node app/e2e/gdrive-desktop.mjs            (SHOTS=<folder> keeps screenshots)
//
// Runs desktop/main.cjs itself twice (gdrive-desktop-app.cjs), with one data folder of its own, so the installed app is not touched: first signing in and adding the place, then,
// after the app has quit and started again, writing something and seeing it reach Drive with no sign-in. Electron is found at ELECTRON or desktop/node_modules; with none it says so and exits 0.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm, mkdir } from 'node:fs/promises';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startStandin } from '../test/google-standin.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const dist = path.join(here, '..', '..', 'desktop', 'node_modules', 'electron', 'dist');
const ELECTRON = process.env.ELECTRON || [path.join(dist, 'Electron.app', 'Contents', 'MacOS', 'Electron'), path.join(dist, 'electron'), path.join(dist, 'electron.exe')].find((p) => existsSync(p));
if (!ELECTRON) { console.log('skipped: no Electron found. cd desktop && npm install, or set ELECTRON=/path/to/electron.'); process.exit(0); }

const google = await startStandin();
const port = await new Promise((res) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
const data = await mkdtemp(path.join(tmpdir(), 'e2e-gdrive-desk-'));
if (process.env.SHOTS) await mkdir(process.env.SHOTS, { recursive: true });
/** one launch of the app, to its end; true if every check in it passed */
async function launch(run) {
  const app = spawn(ELECTRON, [path.join(here, 'gdrive-desktop-app.cjs')], { env: { ...process.env, HOME: data, E2E_DATA: data, E2E_RUN: run, FOLDBASE_PORT: String(port), FOLDBASE_CALLBACK_PORT: String(port), FOLDBASE_GOOGLE_STANDIN: google.url, EODB_BRIDGE_TOKEN: 'e2e-bridge' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '', said = 0;   // each check is printed as it happens
  const take = (d) => { out += d; const lines = out.split('\n').slice(0, -1); for (const l of lines.slice(said)) if (['PASS', 'FAIL'].includes(l.slice(0, 4))) console.log(l); said = lines.length; };
  app.stdout.on('data', take); app.stderr.on('data', take);
  const timer = setTimeout(() => app.kill(), 600000);   // long enough for a busy machine
  const code = await new Promise((res) => app.on('exit', res));
  clearTimeout(timer);
  if (code !== 0 && !out.split('\n').some((l) => l.startsWith('FAIL'))) console.log('FAIL the app did not finish:\n' + out.slice(-2000));
  return code === 0;
}
let ok = false;
try { ok = await launch('first') && await launch('again'); } finally {
  await google.close();
  await rm(data, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
}
console.log(ok ? 'all passed' : 'failed');
process.exit(ok ? 0 : 1);
