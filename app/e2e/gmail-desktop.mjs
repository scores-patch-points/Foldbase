// gmail-desktop.mjs: Gmail in Mail in the real desktop app, against the stand-in on this computer (test/google-standin.mjs). Nothing reaches Google.
//
//   node app/e2e/gmail-desktop.mjs            (SHOTS=<folder> keeps screenshots)
//
// Runs desktop/main.cjs itself (gmail-desktop-app.cjs) with a data folder of its own, so the installed app is not touched. Electron is found at ELECTRON or
// desktop/node_modules; with none it says so and exits 0.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm, mkdir, writeFile } from 'node:fs/promises';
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
const data = await mkdtemp(path.join(tmpdir(), 'e2e-gmail-desk-'));
// a gcloud that is signed in and does nothing: the computer's own is never run
const gcloud = path.join(data, 'gcloud');
await writeFile(gcloud, '#!/bin/sh\n[ "$1 $2" = "auth list" ] && echo me@example.org\nexit 0\n', { mode: 0o755 });
if (process.env.SHOTS) await mkdir(process.env.SHOTS, { recursive: true });
const app = spawn(ELECTRON, [path.join(here, 'gmail-desktop-app.cjs')], { env: { ...process.env, HOME: data, E2E_DATA: data, FOLDBASE_PORT: String(port), FOLDBASE_CALLBACK_PORT: String(port), FOLDBASE_GOOGLE_STANDIN: google.url, FOLDBASE_GCLOUD: gcloud, EODB_BRIDGE_TOKEN: 'e2e-bridge' }, stdio: ['ignore', 'pipe', 'pipe'] });
let out = '', said = 0;   // each check is printed as it happens
const take = (d) => { out += d; const lines = out.split('\n').slice(0, -1); for (const l of lines.slice(said)) if (/^(PASS|FAIL|all passed|\d+ failed)/.test(l)) console.log(l); said = lines.length; };
app.stdout.on('data', take); app.stderr.on('data', take);
const timer = setTimeout(() => app.kill(), process.env.WATCH ? 1200000 : 600000);   // long enough for a busy machine
const code = await new Promise((res) => app.on('exit', res));
clearTimeout(timer);
if (code !== 0 && !/^FAIL/m.test(out)) console.log('the app did not finish:\n' + out.slice(-2000));
await google.close();
await rm(data, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
process.exit(code === 0 ? 0 : 1);
