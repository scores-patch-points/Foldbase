// cloud-claim-desktop.mjs: the setup as the desktop app does it, on stand-ins: one press on "My cloud", then only what is the person's.
//
//   node app/e2e/cloud-claim-desktop.mjs            SHOTS=<folder> to keep pictures of the screens
//
// The real code runs: the app's page with cloud-ui.js and cloud-claim-ui.mjs, desktop/preload.cjs, desktop/claim-run.cjs, the flow and the Worker.
// Only main.cjs is not (it is replaced by cloud-claim-desktop-app.cjs, which opens the window hidden and plays the person). The stand-ins are
// test/claim-standin.mjs and test/cloudflare-standin.mjs. NOT Cloudflare and no real mail. Electron is found at ELECTRON or desktop/node_modules; with none it says so and exits 0.
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, rm, readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { claimStandin } from '../test/claim-standin.mjs';
import { cloudflare } from '../test/cloudflare-standin.mjs';
import { server } from '../serve.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const dist = path.join(here, '..', '..', 'desktop', 'node_modules', 'electron', 'dist');
const ELECTRON = process.env.ELECTRON || [path.join(dist, 'Electron.app', 'Contents', 'MacOS', 'Electron'), path.join(dist, 'electron'), path.join(dist, 'electron.exe')].find((p) => existsSync(p));
if (!ELECTRON) { console.log('skipped: no Electron found. cd desktop && npm install, or set ELECTRON=/path/to/electron.'); process.exit(0); }

await new Promise((r) => server.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${server.address().port}`;
const EMAIL = 'someone@example.test';
let failed = 0;
const must = (what, ok) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failed++; };

async function run(name, { readsMail }) {
  console.log(`\n${name}`);
  const site = await claimStandin(), cf = await cloudflare({ claim: site.claim });
  const dir = await mkdtemp(path.join(tmpdir(), 'claim-desktop-'));
  const password = `p-${crypto.randomBytes(9).toString('base64url')}`, file = path.join(dir, 'report.json');
  const shots = process.env.SHOTS && readsMail ? path.resolve(process.env.SHOTS) : '';
  if (shots) await mkdir(shots, { recursive: true });
  const cfg = {
    origin, email: EMAIL, password, report: file, shots, userData: path.join(dir, 'profile'),
    dash: site.dash.url, check: `http://${site.rules.checkHosts[0]}`, mail: site.webmail.url,
    standin: { api: cf.api, inboxUrl: cf.workerUrl, rules: site.rules, ...(readsMail ? { provider: { ...site.provider, search: `${site.webmail.url}/search?from={sender}` } } : {}) },
  };
  try {
    const child = spawn(ELECTRON, [path.join(here, 'cloud-claim-desktop-app.cjs')], { env: { ...process.env, CLAIM_E2E: JSON.stringify(cfg), ELECTRON_RUN_AS_NODE: '' }, stdio: ['ignore', 'inherit', 'ignore'] });
    const code = await new Promise((r) => { const timer = setTimeout(() => child.kill(), 120_000); child.once('exit', (c) => { clearTimeout(timer); r(c); }); });
    const report = JSON.parse(await readFile(file, 'utf8').catch(() => '{"error":"the app gave no report","turns":[],"asked":[],"boxes":[]}'));
    if (report.error || code !== 0) console.log(`  stopped: ${report.error || `exit ${code}`}`);
    const record = site.record, b = report.boxes[0];
    must('My cloud had one button: no command to run, no code to paste', report.noCommand === true);
    must('the account was claimed', report.stage === 'done' && record.claimed[0] === EMAIL);
    must('Foldbase is connected to the new inbox', report.connected?.[0] === cf.workerUrl);
    must('the page was laid over its box, inside the window', !!b && Math.abs(b.view.x - b.box.x) <= 2 && Math.abs(b.view.width - b.box.width) <= 2 && b.view.x + b.view.width <= b.inside[0] + 1 && b.view.y + b.view.height <= b.inside[1] + 1);
    must('both pages were taken down afterwards', report.viewsLeft === 0);
    must('reading the terms part way went to their own browser, and the form was kept', report.formKept === true && report.outside.length === 1);
    must('the password that arrived is exactly what the person typed', record.signUps.length === 1 && record.signUps[0].password === password);
    must('the human check was done once', record.checksSolved.length === 1);
    must('the address was confirmed', record.verified.length === 1);
    if (readsMail) {
      must('the person was asked before the link was opened', report.asked.length === 1);
      must('mail was searched only for Cloudflare, and no one else’s message was opened', record.searches.length > 0 && record.searches.every((s) => s === 'cloudflare.com') && !record.opened.some((s) => s.startsWith('Private') || s.startsWith('Lookalike') || s.startsWith('Old')));
    } else {
      must('no mail was read by the app: no search, and only the message the person opened', record.searches.length === 0 && record.opened.join() === 'Verify your email address' && report.asked.length === 0);
    }
    must('no claim link, confirmation link or password in what the page was told, kept or logged', !!report.kept && !report.kept.includes('claimToken') && !report.kept.includes('email-verification?token') && !report.kept.includes(password));
  } finally { await cf.close(); await site.close(); await rm(dir, { recursive: true, force: true, maxRetries: 5 }).catch(() => {}); }
}

await run('with a mail page it knows (a stand-in): the agent finds and opens the confirmation', { readsMail: true });
await run('as it is today, knowing no mail page: the person opens the message, nothing is read', { readsMail: false });
console.log(failed ? `\n${failed} failed` : '\nall passed');
server.close(); server.closeAllConnections();
process.exit(failed ? 1 : 0);
