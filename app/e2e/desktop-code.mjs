// desktop-code.mjs: how long "Add a device" takes to show its code in the real desktop app, freshly installed (a data folder of its own; the installed app and the keychain are not touched). It took 112 to 118 s on 26 Dec 2026.
//
//   node app/e2e/desktop-code.mjs            with nothing outside this computer reachable
//   REAL=1 node app/e2e/desktop-code.mjs     with the real relays: an empty, made-up link is left at them, and nothing else
//
// Electron is found at ELECTRON or desktop/node_modules; with none it says so and exits 0. SHOTS=<folder> keeps a screenshot.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm, mkdir } from 'node:fs/promises';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url)), dist = path.join(here, '..', '..', 'desktop', 'node_modules', 'electron', 'dist');
const ELECTRON = process.env.ELECTRON || [path.join(dist, 'Electron.app', 'Contents', 'MacOS', 'Electron'), path.join(dist, 'electron'), path.join(dist, 'electron.exe')].find((p) => existsSync(p));
if (!ELECTRON) { console.log('skipped: no Electron found. cd desktop && npm install, or set ELECTRON=/path/to/electron.'); process.exit(0); }
const port = await new Promise((res) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); }), data = await mkdtemp(path.join(tmpdir(), 'e2e-desk-code-'));
if (process.env.SHOTS) await mkdir(process.env.SHOTS, { recursive: true });
const app = spawn(ELECTRON, [path.join(here, 'desktop-code-app.cjs')], { env: { ...process.env, HOME: data, E2E_DATA: data, FOLDBASE_PORT: String(port), FOLDBASE_CALLBACK_PORT: String(port), FOLDBASE_QUIET: '1', EODB_BRIDGE_TOKEN: 'e2e-bridge' }, stdio: ['ignore', 'pipe', 'pipe'] });
let out = ''; for (const s of [app.stdout, app.stderr]) s.on('data', (d) => { out += d; }); const timer = setTimeout(() => app.kill(), 600000);
const code = await new Promise((r) => app.on('exit', r)); clearTimeout(timer);
console.log(out.split('\n').filter((l) => /^(PASS|FAIL|all passed|\d+ failed)/.test(l)).join('\n')); if (code !== 0 && !/^FAIL/m.test(out)) console.log('the app did not finish:\n' + out.slice(-2000));
await rm(data, { recursive: true, force: true, maxRetries: 5 }).catch(() => {}); process.exit(code === 0 ? 0 : 1);
