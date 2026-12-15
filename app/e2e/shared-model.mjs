// shared-model.mjs: end to end, in a real browser. A headless node of a space holds the models; the app opens its link, shows them where a model is chosen,
// and the coding agent in the page runs on one of them, on the other device.
//
//   node app/e2e/shared-model.mjs                                    a stand-in Ollama: the path, deterministic
//   MODEL=qwen2.5-coder:1.5b node app/e2e/shared-model.mjs           this computer's Ollama
//   SHOTS=<folder> ...                                               keep screenshots
//
// It starts serve.mjs (bridges closed), a headless node that founds a space over that server's relay, and Chrome headless with a fresh profile, driven over
// the DevTools protocol (chrome.mjs; no dependency). Not part of "node --test": with no Chrome it says so and exits 0.
import http from 'node:http';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CHROME, launch, connect, openTab } from './chrome.mjs';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const say = (...a) => console.log(...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
if (!CHROME) { say('skipped: no Chrome found. Set CHROME=/path/to/chrome to run this.'); process.exit(0); }
const REAL = process.env.MODEL || '', SHOTS = process.env.SHOTS || '';
const MODEL = REAL || 'stand-in:1b';

const freePort = () => new Promise((res, rej) => { const s = net.createServer(); s.once('error', rej); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
async function waitFor(fn, ms = 60_000, every = 250) {
  const end = Date.now() + ms; let last;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; last = v; } catch (e) { last = e.message; } await sleep(every); }
  throw new Error('timed out waiting for ' + JSON.stringify(last));
}

// a stand-in Ollama: writes a file on the first step, says so on the next
const given = [];
const stub = http.createServer((req, res) => {
  let body = ''; req.on('data', (c) => { body += c; });
  req.on('end', () => {
    res.setHeader('content-type', 'application/json');
    if (req.url === '/api/tags') return res.end(JSON.stringify({ models: [{ name: MODEL, digest: 'a' }] }));
    if (req.url === '/api/show') return res.end(JSON.stringify({ capabilities: ['completion'], model_info: { 'x.context_length': 32768 } }));
    const j = JSON.parse(body || '{}'); given.push(j);
    const last = j.messages?.at(-1)?.content || '';
    const content = last.startsWith('Result of write_file') ? { tool: 'reply', text: 'Done: I wrote hello.txt.' } : { tool: 'write_file', arguments: { path: 'hello.txt', content: 'written on another device' } };
    res.end(JSON.stringify({ message: { role: 'assistant', content: JSON.stringify(content) }, prompt_eval_count: 100, eval_count: 10 }));
  });
});

const dir = await mkdtemp(path.join(tmpdir(), 'e2e-shared-'));
const results = [], notes = [], procs = [];
const ok = (name, pass, detail = '') => { results.push(pass); say((pass ? 'PASS ' : 'FAIL ') + name + (detail ? ' — ' + detail : '')); };
let ws, ev, nodeLog = '';
try {
  await new Promise((r) => stub.listen(0, '127.0.0.1', r));
  const appPort = await freePort(), origin = `http://127.0.0.1:${appPort}`;
  const app = spawn(process.execPath, ['app/serve.mjs', String(appPort)], { cwd: APP, stdio: 'ignore', env: { ...process.env, EODB_NO_BRIDGES: '1' } }); procs.push(app);
  await waitFor(async () => (await fetch(origin + '/')).ok);

  const node = spawn(process.execPath, ['app/headless.mjs', '--dir', path.join(dir, 'node'), '--routes', `relay:${origin}`, '--infer', '--infer-model', MODEL, ...(REAL ? [] : ['--infer-url', `http://127.0.0.1:${stub.address().port}`]), '--infer-ms', '300', '--syncMs', '500'],
    { cwd: APP, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, EODB_PASSPHRASE: 'e2e-only' } });
  procs.push(node); node.stdout.on('data', (d) => { nodeLog += d; }); node.stderr.on('data', (d) => { nodeLog += d; });
  const link = await waitFor(() => /"link":"([^"]+)"/.exec(nodeLog)?.[1]);   // regex-ok: a field of the node's own JSON line
  await waitFor(() => nodeLog.includes('"advertised":true'), 120_000);
  ok('a headless node holds the models and says so', true, MODEL);

  const chrome = await launch(path.join(dir, 'chrome'), { args: ['--disable-background-networking', '--disable-component-update', '--disable-sync'] });
  procs.push(chrome.process);
  ws = await connect(chrome.version.webSocketDebuggerUrl);
  ws.on((m) => { if (m.method === 'Runtime.exceptionThrown') notes.push(m.params.exceptionDetails?.exception?.description || m.params.exceptionDetails?.text); });
  const { send } = ws;
  const session = await openTab(ws);
  await send('Runtime.enable', {}, session); await send('Page.enable', {}, session);
  const size = (width, height) => send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 }, session);
  await size(1100, 800);
  ev = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true }, session);
    if (r.exceptionDetails) throw new Error('page: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
    return r.result?.value;
  };
  const shot = async (name) => { if (!SHOTS) return; await mkdir(SHOTS, { recursive: true }); await sleep(400); const r = await send('Page.captureScreenshot', { format: 'png' }, session); await writeFile(path.join(SHOTS, name + '.png'), Buffer.from(r.data, 'base64')); };

  await send('Page.navigate', { url: `${origin}/#join=${encodeURIComponent(link)}` }, session);
  await waitFor(() => ev('typeof ENGINE !== "undefined" && !!ENGINE && ENGINE.role === "guest" && !!D'), 120_000);
  ok('the app opens the node\'s link', true);
  await waitFor(() => ev('sharedModelList().some(m => m.model === ' + JSON.stringify(MODEL) + ')'), 120_000);
  ok('it knows what the other device serves', true, await ev('sharedModelList().map(sharedLabel).join(" | ")'));

  await ev('U.sel="chat";render();openCodePanel();');
  await shot('1-code-panel');
  ok('the Code panel offers the shared model', await ev(`[...document.getElementById("agfrom").options].some(o => o.value === ${JSON.stringify(MODEL)})`));
  await ev(`(()=>{const s=document.getElementById("agfrom");s.value=${JSON.stringify(MODEL)};s.dispatchEvent(new Event("change"));return true;})()`);
  await shot('2-code-panel-shared');
  ok('chosen: no address or key to type, and a tick that says what is kept', await ev('!document.getElementById("agurl") && !document.getElementById("agkey") && /sealed to the device running the model/.test(document.getElementById("sheet").textContent)'));
  const press = () => ev('(()=>{[...document.querySelectorAll("#sheet button")].find(b=>/Use it/.test(b.textContent)).click();return true;})()');
  await press();
  ok('not used until ticked', await ev('/Tick the box/.test(U.codeSays) && document.getElementById("modal").classList.contains("on")'));
  await ev('(()=>{document.getElementById("agroot").value="e2e";document.getElementById("agkeep").checked=true;return true;})()');
  await press();
  await waitFor(() => ev('!document.getElementById("modal").classList.contains("on")'), 10_000);
  ok('ticked: used', await ev('agentCfg().space === true && U.chatBackend === "code"'));

  await ev('U.sel="chat";render();');
  await waitFor(() => ev('!!document.getElementById("cq")'), 15_000);
  await ev('(()=>{const e=document.getElementById("cq");e.value="Create a file hello.txt that says hello.";e.dispatchEvent(new Event("input",{bubbles:true}));document.getElementById("csend").click();return true;})()');
  await waitFor(() => ev('typeof asking !== "undefined" && asking === false && /model from the space|did not answer|no device/i.test(document.getElementById("cmsgs").textContent)'), 240_000);
  await shot('3-chat-answer');
  const shown = String(await ev('document.getElementById("cmsgs").textContent')).replace(/\s+/g, ' ');   // regex-ok: tidying what the page shows
  const file = await ev('agentSealedFs("e2e").then(f => f.read("hello.txt")).catch(e => "no file: " + e.message)');
  if (REAL) ok('the agent in the page ran on the other device\'s model', /model from the space/.test(shown), `file: ${JSON.stringify(String(file).slice(0, 80))}; chat: ${shown.slice(-200)}`);
  else {
    ok('the agent in the page ran on the other device\'s model and wrote the file', file === 'written on another device' && shown.includes('Done: I wrote hello.txt.'), JSON.stringify(file));
    ok('the model was given a folded step, not the tool protocol', given.length === 2 && given[1].messages.every((m) => ['system', 'user', 'assistant'].includes(m.role)), `${given.length} calls`);
  }

  await ev('U.sel="auto";render();');
  await waitFor(() => ev('!!document.getElementById("auto-canv")'), 15_000);
  await ev('autoAdd("model")');
  await waitFor(() => ev('!!document.querySelector("#auto-canv select[data-k=model]")'), 10_000);
  await shot('4-automation-step');
  ok('an automation\'s model step offers it too', await ev(`[...document.querySelector("#auto-canv select[data-k=model]").options].some(o => o.value === ${JSON.stringify(MODEL)})`));

  await size(375, 812);
  await ev('U.sel="chat";render();U.codeFrom=null;openCodePanel();');
  await shot('5-phone-code-panel');
  const wide = await ev('(()=>{const s=document.getElementById("sheet");return {page:document.documentElement.scrollWidth,view:innerWidth,sheet:s.scrollWidth,box:s.clientWidth};})()');
  ok('on a phone nothing scrolls sideways', wide.page <= wide.view && wide.sheet <= wide.box, JSON.stringify(wide));
  ok('no page exceptions', notes.length === 0, notes.slice(0, 3).join(' | '));
} catch (e) {
  ok('the run', false, e.message);
  try { if (ev) say('page: ' + await ev('JSON.stringify({sel:U.sel,backend:U.chatBackend,says:U.codeSays||"",body:document.body.innerText.slice(0,400)})')); } catch { /* gone */ }
  if (notes.length) say('page exceptions: ' + notes.slice(0, 3).join(' | '));
  say('node: ' + nodeLog.split('\n').filter((l) => !l.includes('"routes"')).slice(-8).join('\n'));
} finally {
  try { ws?.close(); } catch { /* gone */ }
  for (const p of procs) { try { p.kill('SIGTERM'); } catch { /* gone */ } }
  await sleep(700);
  for (const p of procs) { try { p.kill('SIGKILL'); } catch { /* gone */ } }
  stub.closeAllConnections(); stub.close();
  await rm(dir, { recursive: true, force: true }).catch(() => {});
}
say(`\n${results.filter(Boolean).length}/${results.length} passed`);
process.exit(results.every(Boolean) ? 0 : 1);
