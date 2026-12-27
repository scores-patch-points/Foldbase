// word-panel-desktop.mjs: a page in the desktop app's Browser, read by the real Elinor, and words clicked in it. The page is made up and served from this computer.
//
//   ELINOR_HOME=<an Elinor folder whose dictionary answers> ELECTRON=<Electron> node app/e2e/word-panel-desktop.mjs            (SHOTS=<folder> keeps screenshots)
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url)), dist = path.join(here, '..', '..', 'desktop', 'node_modules', 'electron', 'dist');
const ELECTRON = process.env.ELECTRON || [path.join(dist, 'Electron.app', 'Contents', 'MacOS', 'Electron'), path.join(dist, 'electron')].find((p) => fs.existsSync(p));
if (!ELECTRON || !process.env.ELINOR_HOME) { console.log(`skipped: ${ELECTRON ? 'set ELINOR_HOME' : 'no Electron found'}`); process.exit(0); }
const PAGE = `<!doctype html><title>The Harbour House Trust</title><h1>The Harbour House Trust</h1><p>Ines Calloway founded the Harbour House Trust in 1974 with her brother Tomas. She had been a ferry pilot, and she knew every boat on the river. The Trust bought an old customs house on Pell Street.</p>
<p>Today the Harbour House Trust teaches forty students a year. Its oldest boat, the Marigold, still carries passengers across the river on Sundays.</p><p>&lt;img src=x onerror="window.__pwned=1"&gt;</p><script>window.__pwned=1</script>`;
const site = http.createServer((q, r) => { r.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); r.end(PAGE); }); await new Promise((r) => site.listen(0, '127.0.0.1', r));
const port = await new Promise((r) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); }), data = fs.mkdtempSync(path.join(os.tmpdir(), 'word-panel-desk-'));
if (process.env.SHOTS) fs.mkdirSync(process.env.SHOTS, { recursive: true });
const env = { ...process.env, HOME: data, E2E_DATA: data, FOLDBASE_PORT: String(port), EODB_BRIDGE_TOKEN: 'e2e-bridge', FOLDBASE_ELINOR_DIR: path.join(data, 'elinor'), PAGE: `http://127.0.0.1:${site.address().port}/trust` }; delete env.PHAROS_MEMBERS; delete env.PHAROS;
const app = spawn(ELECTRON, [path.join(here, 'word-panel-desktop-app.cjs')], { env, stdio: ['ignore', 'pipe', 'pipe'] }); let out = '';
app.stdout.on('data', (d) => { out += d; process.stdout.write(String(d).split('\n').filter((l) => /^(PASS|FAIL|CARD|read in|all passed|\d+ failed)/.test(l)).map((l) => l + '\n').join('')); }); app.stderr.on('data', (d) => { out += d; });   // regex-ok: this run's own lines
const timer = setTimeout(() => app.kill(), 900000), code = await new Promise((r) => app.on('exit', r)); clearTimeout(timer);
if (code !== 0 && !out.includes('FAIL')) console.log('the app did not finish:\n' + out.slice(-2000));
site.close(); fs.rmSync(data, { recursive: true, force: true, maxRetries: 5 }); process.exit(code === 0 ? 0 : 1);
