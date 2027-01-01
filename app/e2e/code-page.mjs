// code-page.mjs: coding from the page, end to end, in a real Chrome at a phone's width: serve.mjs with coding on, a new project, an ask, Audrey first
// (really run, in her sandbox), the coder's edits, the diff, Undo. The project's own tests decide, run here and not read from the page.
//   node app/e2e/code-page.mjs [--real] [folder for pictures]
// `claude` is a stand-in unless --real, which asks the one signed in on this computer (it costs a few calls). Everything else is the real thing.
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { CHROME, launch, connect, openTab } from './chrome.mjs';

if (!CHROME || process.platform !== 'darwin') { console.log('needs Chrome, and macOS for Audrey\'s sandbox'); process.exit(0); }
const app = path.join(import.meta.dirname, '..'), dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'code-e2e-')));
const real = process.argv.includes('--real'), pics = process.argv.slice(2).find((a) => !a.startsWith('--'));
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms)), key = randomBytes(16).toString('hex');
const port = await new Promise((ok) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });

const BASKET = `export const total = (items) => items.reduce((sum, i) => sum + i.price * i.count, 0);
export function shipping(items) {
  return total(items) > 50 ? 0 : 5;
}
`, TEST = `import { test } from 'node:test';
import assert from 'node:assert/strict';
import { total, shipping } from '../basket.mjs';
test('total', () => assert.equal(total([{ price: 2, count: 3 }]), 6));
test('free shipping from 50 up', () => {
  assert.equal(shipping([{ price: 50, count: 1 }]), 0);
  assert.equal(shipping([{ price: 49, count: 1 }]), 5);
});
`;
const ASK = 'Add an exported function gift(items) to basket.mjs: true when the total is 100 or more, else false. Add a test for it to test/basket.test.mjs.';
const standIn = path.join(dir, 'claude');
fs.writeFileSync(standIn, `#!${process.execPath}
const fs = require('node:fs'), n = ${JSON.stringify(path.join(dir, 'n'))}, first = !fs.existsSync(n); fs.writeFileSync(n, '');
fs.appendFileSync(${JSON.stringify(path.join(dir, 'prompts'))}, fs.readFileSync(0, 'utf8'));
const out = first ? { say: '', calls: [
  { tool: 'edit_file', input: { path: 'basket.mjs', old: 'export function shipping', new: 'export const gift = (items) => total(items) >= 100;\\nexport function shipping' } },
  { tool: 'edit_file', input: { path: 'test/basket.test.mjs', old: "import { total, shipping } from '../basket.mjs';", new: "import { total, shipping, gift } from '../basket.mjs';\\ntest('gift', () => assert.equal(gift([{ price: 100, count: 1 }]), true));" } },
] } : { say: 'gift is in basket.mjs, with a test.', calls: [] };
console.log(JSON.stringify({ type: 'result', structured_output: out }));
`, { mode: 0o755 });

const server = spawn(process.execPath, [path.join(app, 'serve.mjs'), String(port)], { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, EODB_CODE: '1', EODB_CODE_DIR: path.join(dir, 'code'), EODB_CODE_ENGINE: 'cli', EODB_CODE_AUDREY: '', EODB_CODE_ELINOR: '', EODB_CODE_LOCAL: '', EODB_NO_BRIDGES: '', EODB_BRIDGE_TOKEN: key, FOLDBASE_DIR: path.join(dir, 'fb'), ...(real ? {} : { EODB_CODE_CLAUDE: standIn }) } });
let said = ''; for (const s of [server.stdout, server.stderr]) s.on('data', (d) => { said += d; });
const site = `http://127.0.0.1:${port}`, repo = path.join(dir, 'code/projects/shop'), basket = path.join(repo, 'basket.mjs');
const passes = () => spawnSync(process.execPath, ['--test'], { cwd: repo, encoding: 'utf8' }).status === 0;
let browser = null;
try {
  for (let i = 0; i < 100 && !(await fetch(site + '/code.html').then((r) => r.ok).catch(() => false)); i++) await wait(100);
  assert.equal((await fetch(site + '/code/projects')).status, 401);
  browser = await launch(path.join(dir, 'profile'), { args: ['--window-size=390,800'] });
  const cdp = await connect(browser.version.webSocketDebuggerUrl), tab = await openTab(cdp), send = (m, p) => cdp.send(m, p, tab), errors = [];
  cdp.on((e) => {
    if (e.method === 'Runtime.exceptionThrown') errors.push(e.params.exceptionDetails.exception?.description || e.params.exceptionDetails.text);
    if (e.method === 'Page.javascriptDialogOpening') send('Page.handleJavaScriptDialog', { accept: true, promptText: 'shop' });
  });
  await send('Page.enable'); await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 800, deviceScaleFactor: 2, mobile: true });
  const ev = async (code) => { const r = await send('Runtime.evaluate', { expression: code, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; };
  const until = async (code, what, s = 20) => { for (let i = 0; i < s * 5; i++) { if (await ev(code).catch(() => false)) return; await wait(200); } throw new Error(`${what}: ${await ev('document.body.innerText').catch(() => '')} ${errors.join(' | ')} ${said.slice(-500)}`); };
  const picture = async (name) => { if (pics) { fs.mkdirSync(pics, { recursive: true }); fs.writeFileSync(path.join(pics, `${name}.png`), Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64')); } };

  await send('Page.navigate', { url: site + '/pair/bridge' }); await until(`location.pathname === '/pair/bridge' && document.readyState === 'complete'`, 'no pairing page');
  assert.equal(await ev(`fetch('/pair/bridge', { method: 'POST', headers: { authorization: 'Bearer ${key}' } }).then((r) => r.status)`), 204);
  await send('Page.navigate', { url: site + '/code.html' }); await until(`document.getElementById('log')?.innerText.includes('Tap +')`, 'no coding page');
  await ev(`document.getElementById('add').click()`); await until(`document.getElementById('project').value === 'shop'`, 'no project');
  fs.mkdirSync(path.join(repo, 'test'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'package.json'), '{ "name": "shop", "type": "module", "scripts": { "test": "node --test" } }\n');
  fs.writeFileSync(basket, BASKET); fs.writeFileSync(path.join(repo, 'test/basket.test.mjs'), TEST);
  assert.equal(passes(), false); console.log('paired, and a project made from the page; its tests fail');

  const t = Date.now();
  await ev(`(document.getElementById('text').value = ${JSON.stringify(ASK)}, document.getElementById('go').click())`);
  await until(`document.getElementById('log').innerText.includes('Audrey changed basket.mjs')`, 'Audrey did not go first', 70);
  assert.ok(fs.readFileSync(basket, 'utf8').includes('>= 50')); await picture('1-audrey'); console.log(`Audrey mended the failing test first (${Math.round((Date.now() - t) / 1000)}s)`);
  // a command asks first: the project's tests may run, nothing else
  for (let i = 0; i < 1500 && (await ev('busy') || !(await ev(`!!document.querySelector('.changes')`))); i++) {
    await ev(`document.querySelectorAll('.ask').forEach((d) => { const b = [...d.querySelectorAll('button')]; if (b.length) b[['node --test', 'npm test', 'node --test test/', 'node --test test/basket.test.mjs'].includes(d.querySelector('code').textContent.trim()) ? 0 : 2].click(); })`); await wait(200);
  }
  const shown = await ev(`document.getElementById('log').innerText`); await picture('2-done');
  assert.ok(fs.readFileSync(basket, 'utf8').includes('gift'), shown); assert.ok(fs.readFileSync(basket, 'utf8').includes('>= 50'));
  assert.ok(fs.readFileSync(path.join(repo, 'test/basket.test.mjs'), 'utf8').includes('gift'), shown); assert.equal(passes(), true);
  if (!real) assert.ok(fs.readFileSync(path.join(dir, 'prompts'), 'utf8').includes('Audrey changed basket.mjs'));
  console.log(`${real ? 'Claude' : 'the stand-in for Claude'} added gift and its test; every test passes (${Math.round((Date.now() - t) / 1000)}s)`); if (real) console.log(shown);

  await ev(`[...document.querySelectorAll('.changes button')].find((b) => b.textContent.startsWith('basket.mjs')).click()`);
  await until(`document.getElementById('diff').innerText.includes('gift')`, 'no diff'); await picture('3-diff'); console.log('the diff opens');
  await ev(`document.querySelector('.changes .undo').click()`); await until(`document.querySelector('.changes .undo').textContent === 'Undone'`, 'not undone');
  assert.equal(fs.readFileSync(basket, 'utf8'), BASKET); assert.equal(fs.readFileSync(path.join(repo, 'test/basket.test.mjs'), 'utf8'), TEST); console.log('Undo puts back Audrey\'s change and the coder\'s'); assert.deepEqual(errors, []);
} finally { browser?.process.kill(); server.kill(); await wait(500); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); }
