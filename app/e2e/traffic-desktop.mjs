// traffic-desktop.mjs: Heimdall's Network list in the real desktop app: its own page, a tab, a private tab, and a small window with a session of its own. Nothing outside this computer resolves, and the window cannot be seen.
//   [ELECTRON=...] [SHOTS=<folder>] node app/e2e/traffic-desktop.mjs
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url)), dist = path.join(here, '..', '..', 'desktop', 'node_modules', 'electron', 'dist');
const ELECTRON = process.env.ELECTRON || [path.join(dist, 'Electron.app', 'Contents', 'MacOS', 'Electron'), path.join(dist, 'electron')].find((p) => fs.existsSync(p)); if (!ELECTRON) { console.log('skipped: no Electron'); process.exit(0); }
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-traffic-')), port = await new Promise((r) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); }); if (process.env.SHOTS) fs.mkdirSync(process.env.SHOTS, { recursive: true });
const app = spawn(ELECTRON, [path.join(here, 'traffic-desktop-app.cjs')], { env: { ...process.env, HOME: data, E2E_DATA: data, FOLDBASE_PORT: String(port), EODB_BRIDGE_TOKEN: 'e2e-bridge' }, stdio: ['ignore', 'pipe', 'pipe'] }); let out = '';
for (const s of [app.stdout, app.stderr]) s.on('data', (d) => { out += d; for (const l of String(d).split('\n')) if (/^(PASS|FAIL)/.test(l)) console.log(l); });   // regex-ok: this run's own words
const late = setTimeout(() => app.kill('SIGKILL'), 150_000), code = await new Promise((r) => app.on('exit', r)); clearTimeout(late); if (code !== 0 && !out.includes('FAIL') || !out.includes('DONE')) console.log('FAIL the app did not finish:\n' + out.slice(-2500));
fs.rmSync(data, { recursive: true, force: true, maxRetries: 5 }); console.log(code === 0 && out.includes('DONE') ? 'all passed' : 'failed'); process.exit(code === 0 && out.includes('DONE') ? 0 : 1);
