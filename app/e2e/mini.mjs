// mini.mjs: a person's mini site in a real Chrome: built by mini/build.mjs, opened by its short link, answered, then opened and answered again with the
// site and the network gone, and sent when they are back. Google is a stand-in: nothing leaves this computer. node app/e2e/mini.mjs [folder for pictures]
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { CHROME, launch, connect, openTab } from './chrome.mjs';
import * as L from '../mini/links.mjs';
import { googleSource } from '../forms-google.mjs';
import { newInboxKey, defaultForm, openSealed } from '../forms.mjs';

if (!CHROME) { console.log('no Chrome here'); process.exit(0); }
const app = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mini-e2e-')), pics = process.argv[2];
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms)), TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
execFileSync(process.execPath, [path.join(app, 'mini/build.mjs'), path.join(dir, 'site'), 'my-project']);
const pub = path.join(dir, 'site/public');
const server = http.createServer((q, r) => {   // as firebase.json says: /f/<code> is the form page
  const p = new URL(q.url, 'http://x').pathname, f = path.join(pub, p.startsWith('/f/') ? 'form.html' : p === '/' ? 'index.html' : p);
  if (!f.startsWith(pub) || !fs.existsSync(f)) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream', 'cache-control': 'no-cache' }); r.end(fs.readFileSync(f));
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const site = `http://localhost:${server.address().port}`, action = 'https://docs.google.com/forms/d/e/abc_-1/formResponse', key = await newInboxKey();
const table = { id: 't1', name: 'People', f: [{ id: 'name', n: 'Name', t: 'text' }], r: [] }, conf = defaultForm(table);
let record = null, network = true, browser = null; const posted = [];
const link = await L.publishShort({ token: 't', site, project: 'my-project', short: L.newShort(), form: { id: 'form1', def: conf.def, look: conf.look, pub: key.pub, action, entry: '255' }, fetcher: async (_u, o) => { record = o.body; return new Response(''); } });
try {
  browser = await launch(path.join(dir, 'profile'), { args: ['--window-size=390,800'] });
  const cdp = await connect(browser.version.webSocketDebuggerUrl), tab = await openTab(cdp), send = (m, p) => cdp.send(m, p, tab), errors = [];
  cdp.on((e) => {
    if (e.method === 'Runtime.exceptionThrown') errors.push(e.params.exceptionDetails.exception?.description || e.params.exceptionDetails.text);
    if (e.method !== 'Fetch.requestPaused') return;
    const { requestId, request } = e.params, answer = (body) => cdp.send('Fetch.fulfillRequest', { requestId, responseCode: 200, responseHeaders: [{ name: 'access-control-allow-origin', value: '*' }, { name: 'content-type', value: 'application/json' }], body: Buffer.from(body).toString('base64') }, e.sessionId);
    if (!network) return cdp.send('Fetch.failRequest', { requestId, errorReason: 'InternetDisconnected' }, e.sessionId);
    if (request.url === action) { posted.push(new URLSearchParams(request.postData).get('entry.255')); return answer(''); }
    if (request.url.startsWith('https://firestore.googleapis.com/')) return answer(record);
    return cdp.send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }, e.sessionId);
  });
  await send('Page.enable'); await send('Runtime.enable'); await send('Fetch.enable', { patterns: [{ urlPattern: 'https://*' }] });
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 800, deviceScaleFactor: 1, mobile: true });
  const ev = async (code) => { const r = await send('Runtime.evaluate', { expression: code, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; };
  const until = async (code, what) => { for (let i = 0; i < 100; i++) { if (await ev(code).catch(() => false)) return; await wait(200); } throw new Error(`${what}: ${await ev('document.body.innerText').catch(() => '')} ${errors.join(' | ')}`); };
  const picture = async (name) => { if (pics) { fs.mkdirSync(pics, { recursive: true }); fs.writeFileSync(path.join(pics, `${name}.png`), Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64')); } };
  const fill = async (name) => { await until(`!!document.querySelector('input[type=text],input:not([type]),textarea')`, 'no question'); await ev(`document.querySelector('input[type=text],input:not([type]),textarea').focus()`); await send('Input.insertText', { text: name }); await wait(300); await ev(`(document.activeElement.blur(), [...document.querySelectorAll('input[type=button],button')].at(-1).click())`); };
  const names = async () => { const out = []; for (const text of posted) { const got = googleSource({ formId: 'F', token: 't', taken: new Set(), fetcher: async () => new Response(JSON.stringify({ responses: [{ responseId: 'r', createTime: '2026-12-31T00:00:00Z', answers: { ff: { textAnswers: { answers: [{ value: text }] } } } }] })) }); await got.status(); out.push(Object.values((await openSealed(key.priv, 'form1', await got.get('F', 'r'))).answers)[0]); } return out; };

  await send('Page.navigate', { url: link }); await fill('Ada'); await picture('1-form'); await until(`document.body.innerText.toLowerCase().includes('thank')`, 'not sent'); await picture('2-sent');
  assert.deepEqual(await names(), ['Ada']); assert.ok(!posted[0].includes('Ada')); console.log('opened by its short link, answered, and only the owner’s key opens it');

  await until(`navigator.serviceWorker.ready.then(() => caches.keys()).then((k) => k.length > 0)`, 'the page was not kept');
  network = false; await new Promise((ok) => { server.close(ok); server.closeAllConnections(); });
  await send('Page.navigate', { url: 'about:blank' }); await send('Page.navigate', { url: link }); await fill('Grace'); await until(`document.body.innerText.includes('Saved on this device')`, 'not kept'); await picture('3-offline');
  assert.equal(posted.length, 1); assert.ok(!(await ev(`localStorage.getItem('foldbase-outbox')`)).includes('Grace')); console.log('opens with no network, and keeps the answer sealed');

  network = true; await ev(`dispatchEvent(new Event('online'))`); for (let i = 0; i < 50 && posted.length < 2; i++) await wait(100);
  assert.deepEqual(await names(), ['Ada', 'Grace']); assert.equal(await ev(`localStorage.getItem('foldbase-outbox')`), '[]'); console.log('sent when the network is back'); assert.deepEqual(errors, []);
} finally { browser?.process.kill(); server.close(); await wait(500); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); }
process.exit(0);
