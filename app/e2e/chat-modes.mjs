// chat-modes.mjs — end to end, in a real browser: AI Chat has three modes (Elinor, Local model, External model) with a dropdown of
// options inside the last two. A stand-in external model (http://127.0.0.1:<port>/v1) answers; the local mode talks to this computer's
// Ollama (its real chat models are listed). Notes sent to an external model are sealed first and put back here in the reply.
//
//   node app/e2e/chat-modes.mjs                  headless Chrome
//   HEADED=1 node app/e2e/chat-modes.mjs         a visible Chrome window
//   SHOTS=<folder> node app/e2e/chat-modes.mjs   keep screenshots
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
const SHOTS = process.env.SHOTS || '';
const AKIA = 'AKIA' + 'ABCDEFGHIJKLMNOP';
const NOTE = 'Contact <ada@example.com>, key ' + AKIA;

const freePort = () => new Promise((res, rej) => { const s = net.createServer(); s.once('error', rej); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
async function waitFor(fn, ms = 60_000, every = 200) { const end = Date.now() + ms; let last; while (Date.now() < end) { try { const v = await fn(); if (v) return v; last = v; } catch (e) { last = e.message; } await sleep(every); } throw new Error('timed out waiting for ' + JSON.stringify(last)); }

const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type, authorization', 'access-control-allow-methods': 'POST, OPTIONS' };
const extSeen = [];
const extServer = http.createServer((req, res) => {
  if (req.method === 'OPTIONS') { res.writeHead(204, CORS); return res.end(); }
  let body = ''; req.on('data', (c) => (body += c));
  req.on('end', () => {
    let j = {}; try { j = JSON.parse(body); } catch { /* empty */ }
    const content = String(j.messages?.[0]?.content || '');
    extSeen.push({ model: j.model, auth: req.headers.authorization || '', content });
    let text;
    if (content.startsWith('Notes:')) {
      const tok = /⟦email\.[0-9a-f]{8}⟧/.exec(content)?.[0] || '';
      text = 'Contact is ' + tok;
    } else text = 'External ' + j.model + ' says: ' + content.slice(0, 60);
    res.writeHead(200, { ...CORS, 'content-type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: text } }] }));
  });
});

const dir = await mkdtemp(path.join(tmpdir(), 'e2e-chat-modes-'));
const results = [], notes = [], procs = [];
const ok = (name, pass, detail = '') => { results.push(!!pass); say((pass ? 'PASS ' : 'FAIL ') + name + (detail ? ' — ' + detail : '')); };
let ws, ev, appLog = '';
try {
  await new Promise((r) => extServer.listen(0, '127.0.0.1', r));
  const extPort = extServer.address().port;
  const appPort = await freePort(), origin = `http://127.0.0.1:${appPort}`;
  const app = spawn(process.execPath, ['app/serve.mjs', String(appPort)], { cwd: APP, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, EODB_NO_BRIDGES: '1' } });
  procs.push(app); app.stdout.on('data', (d) => { appLog += d; }); app.stderr.on('data', (d) => { appLog += d; });
  await waitFor(async () => (await fetch(origin + '/')).ok);

  const chrome = await launch(path.join(dir, 'chrome'), { headless: !process.env.HEADED, args: ['--disable-background-networking', '--disable-component-update', '--disable-sync'] });
  procs.push(chrome.process);
  ws = await connect(chrome.version.webSocketDebuggerUrl);
  ws.on((m) => { if (m.method === 'Runtime.exceptionThrown') notes.push(m.params.exceptionDetails?.exception?.description || m.params.exceptionDetails?.text); });
  const { send } = ws;
  const session = await openTab(ws);
  await send('Runtime.enable', {}, session); await send('Page.enable', {}, session);
  await send('Emulation.setDeviceMetricsOverride', { width: 1100, height: 850, deviceScaleFactor: 1, mobile: false }, session);
  ev = async (expression) => { const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true }, session); if (r.exceptionDetails) throw new Error('page: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text)); return r.result?.value; };
  const shot = async (name) => { if (!SHOTS) return; await mkdir(SHOTS, { recursive: true }); await sleep(350); const r = await send('Page.captureScreenshot', { format: 'png' }, session); await writeFile(path.join(SHOTS, name + '.png'), Buffer.from(r.data, 'base64')); };

  await send('Page.navigate', { url: origin + '/' }, session);
  await waitFor(() => ev('typeof ENGINE !== "undefined" && !!ENGINE && typeof D !== "undefined" && !!D && typeof curChat === "function"'), 60_000);
  await waitFor(() => ev('typeof window.EODB_OWN === "object" && typeof chatModesHtml === "function"'), 30_000);
  await ev('U.sel="chat";render();');
  await waitFor(() => ev('!!document.getElementById("cmode")'), 15_000);

  // ---- the three modes ----
  const modes = await ev('[...document.querySelectorAll("#cmode option")].map(o=>[o.value,o.textContent])');
  ok('the chat has three modes: Elinor, Local model, External model', JSON.stringify(modes) === JSON.stringify([['elinor', 'Elinor'], ['local', 'Local model'], ['external', 'External model']]), JSON.stringify(modes));
  ok('Elinor is the first mode and has no options dropdown', (await ev('!!document.getElementById("cmode") && !document.getElementById("copt")')) === true);
  await shot('1-modes-elinor');

  // ---- Local model: real Ollama chat models, then ask one ----
  await ev('(()=>{const s=document.getElementById("cmode");s.value="local";s.dispatchEvent(new Event("change"));return true;})()');
  await waitFor(() => ev('!!document.getElementById("copt") && [...document.querySelectorAll("#copt option")].some(o=>o.value.startsWith("ollama:"))'), 20_000);
  const locals = await ev('[...document.querySelectorAll("#copt option")].map(o=>[o.value,o.textContent])');
  ok('Local model shows a dropdown of chat models on this computer (embedders left out)', locals.length > 0 && locals.every(([v]) => v.startsWith('ollama:') || v.startsWith('device:')) && !locals.some(([v]) => /embed|bge/.test(v)), JSON.stringify(locals));
  await shot('2-local-options');
  const pick = await ev('(()=>{const opts=[...document.querySelectorAll("#copt option")].map(o=>o.value);const keep=opts.find(v=>/1\\.5b/.test(v)&&!/embed|bge/.test(v))||opts.find(v=>!/embed|bge/.test(v));const s=document.getElementById("copt");s.value=keep;s.dispatchEvent(new Event("change"));return keep;})()');
  ok('a local model can be chosen from the dropdown', !!pick && String(await ev('localStorage.getItem("eodb-chat-local")')) === pick, pick);
  await ev('(()=>{const e=document.getElementById("cq");e.value="Say hello in one word.";e.dispatchEvent(new Event("input",{bubbles:true}));document.getElementById("csend").click();return true;})()');
  await waitFor(() => ev('typeof asking!=="undefined" && asking===false && document.querySelectorAll("#cmsgs .cmsg.cs").length >= 1 && /[A-Za-z]/.test(document.querySelector("#cmsgs .cmsg.cs").textContent||"")'), 120_000);
  const localAnswer = String(await ev('[...document.querySelectorAll("#cmsgs .cmsg.cs")].map(n=>n.textContent).join(" ")')).replace(/\s+/g, ' ');   // regex-ok: tidying what the page shows
  ok('the local model answered in the chat (a real model on this computer)', !/did not answer|not running|Choose a local/.test(localAnswer) && JSON.parse(String(await ev('localStorage.getItem("foldbase-ai-rows")||"[]"'))).some((r) => r.door === 'chat-local'), localAnswer.slice(-120));
  await shot('3-local-answer');

  // ---- External model: add two, pick from the dropdown, notes sealed ----
  await ev('chatModePick("external")');
  await waitFor(() => ev('!!document.getElementById("copt")'), 10_000);
  ok('External model shows a dropdown with "Add an external model…" when none is kept', (await ev('[...document.querySelectorAll("#copt option")].map(o=>o.value)')).join() === '__add');
  await ev('chatOptPick("__add")');
  await waitFor(() => ev('!!document.getElementById("exturl")'), 10_000);
  const addOne = `(()=>{document.getElementById("exturl").value=${JSON.stringify(`http://127.0.0.1:${extPort}/v1`)};document.getElementById("extmodel").value="ext-one";document.getElementById("extkey").value="k-one";return true;})()`;
  await ev(addOne); await ev('externalSave()');
  await waitFor(() => ev('!document.getElementById("modal").classList.contains("on") && [...document.querySelectorAll("#copt option")].some(o=>o.textContent.startsWith("ext-one"))'), 10_000);
  await ev('externalAddSheet()'); await waitFor(() => ev('!!document.getElementById("exturl")'), 10_000);
  await ev(`(()=>{document.getElementById("exturl").value=${JSON.stringify(`http://127.0.0.1:${extPort}/v1`)};document.getElementById("extmodel").value="ext-two";document.getElementById("extkey").value="k-two";return true;})()`);
  await ev('externalSave()');
  await waitFor(() => ev('[...document.querySelectorAll("#copt option")].filter(o=>o.value!=="__add").length === 2'), 10_000);
  const exts = await ev('[...document.querySelectorAll("#copt option")].map(o=>[o.value,o.textContent])');
  ok('External model lists both saved models and an add choice', exts.some(([, t]) => t.startsWith('ext-one')) && exts.some(([, t]) => t.startsWith('ext-two')) && exts.some(([v]) => v === '__add'), JSON.stringify(exts));
  const stored = String(await ev('localStorage.getItem("eodb-own-models") || ""'));
  ok('external keys are sealed where they are kept (not plaintext)', stored.includes('ext-one') && stored.includes('ext-two') && !stored.includes('k-one') && !stored.includes('k-two'));
  await shot('4-external-options');

  // a note in the space with a name, an email and a secret; notes ticked -> sealed before they leave, put back in the reply
  await ev(`(async()=>{await newDoc('note','Contact',${JSON.stringify(NOTE)});D=fold();U.sel='chat';render();return D.docs.length;})()`);
  await waitFor(() => ev('D.docs.some(d=>d.kind==="note" && (d.title||"").includes("Contact"))'), 15_000);
  await ev('(()=>{const c=document.getElementById("cnotes");c.checked=true;c.dispatchEvent(new Event("change"));return true;})()');
  const extOne = exts.find(([, t]) => t.startsWith('ext-one'))[0];
  await ev(`(()=>{const s=document.getElementById("copt");s.value=${JSON.stringify(extOne)};s.dispatchEvent(new Event("change"));return true;})()`);
  await ev('(()=>{const e=document.getElementById("cq");e.value="What is the contact?";e.dispatchEvent(new Event("input",{bubbles:true}));document.getElementById("csend").click();return true;})()');
  await waitFor(() => ev('typeof asking!=="undefined" && asking===false && /Contact is/.test(document.getElementById("cmsgs").textContent)'), 60_000);
  const noteAsk = extSeen.find((s) => s.content.startsWith('Notes:'));
  ok('the external model got the question and the note', !!noteAsk && noteAsk.model === 'ext-one' && noteAsk.auth === 'Bearer k-one' && /What is the contact/.test(noteAsk.content), noteAsk ? noteAsk.content.slice(0, 100) : 'no request');
  ok('the note went sealed: no email and no secret reached the external model (stand-ins did)', !!noteAsk && !/ada@example\.com/.test(noteAsk.content) && !noteAsk.content.includes(AKIA) && /⟦email\.[0-9a-f]{8}⟧/.test(noteAsk.content) && /⟦apikey\.[0-9a-f]{8}⟧/.test(noteAsk.content), noteAsk ? noteAsk.content.slice(0, 120) : '');
  const extChat = String(await ev('document.getElementById("cmsgs").textContent')).replace(/\s+/g, ' ');   // regex-ok: tidying what the page shows
  ok('the reply\'s stand-in was put back here (the real email is shown in the chat)', /Contact is ada@example\.com/.test(extChat), extChat.slice(-160));
  ok('the external question by key was written down first', JSON.parse(String(await ev('localStorage.getItem("foldbase-ai-rows")||"[]"'))).some((r) => r.door === 'chat-external'));
  await shot('5-external-sealed-answer');

  // switch to the second external model from the dropdown; notes off -> only the question leaves
  await ev('(()=>{const c=document.getElementById("cnotes");c.checked=false;c.dispatchEvent(new Event("change"));return true;})()');
  const extTwo = exts.find(([, t]) => t.startsWith('ext-two'))[0];
  await ev(`(()=>{const s=document.getElementById("copt");s.value=${JSON.stringify(extTwo)};s.dispatchEvent(new Event("change"));return true;})()`);
  await ev('(()=>{const e=document.getElementById("cq");e.value="Just the question.";e.dispatchEvent(new Event("input",{bubbles:true}));document.getElementById("csend").click();return true;})()');
  await waitFor(() => ev('typeof asking!=="undefined" && asking===false && /External ext-two says: Just the question\\./.test(document.getElementById("cmsgs").textContent)'), 60_000);
  const two = extSeen.find((s) => s.model === 'ext-two');
  ok('choosing the other option in the dropdown uses that model (and without notes only the question leaves)', !!two && two.content === 'Just the question.' && two.auth === 'Bearer k-two', JSON.stringify(two && { model: two.model, content: two.content }));
  await shot('6-external-two');

  // back to Elinor: options dropdown is gone
  await ev('chatModePick("elinor")');
  ok('choosing Elinor takes the options dropdown away', (await ev('!document.getElementById("copt") && document.getElementById("cmode").value === "elinor"')) === true);

  ok('no page exceptions', notes.length === 0, notes.slice(0, 3).join(' | '));
} catch (e) {
  ok('the run', false, e.message);
  try { if (ev) say('page: ' + await ev('JSON.stringify({sel:U.sel,backend:U.chatBackend,mode:typeof chatMode==="function"?chatMode():"?",cmode:(document.getElementById("cmode")||{}).value||"",copt:(document.getElementById("copt")||{}).value||"",msgs:(document.getElementById("cmsgs")||{}).textContent||"",err:window.__err||""})')); } catch { /* gone */ }
  if (notes.length) say('page exceptions: ' + notes.slice(0, 3).join(' | '));
  if (appLog) say('app log: ' + appLog.slice(-800));
} finally {
  try { ws?.close(); } catch { /* gone */ }
  for (const p of procs) { try { p.kill('SIGTERM'); } catch { /* gone */ } }
  await sleep(600);
  for (const p of procs) { try { p.kill('SIGKILL'); } catch { /* gone */ } }
  try { extServer.closeAllConnections(); extServer.close(); } catch { /* gone */ }
  await rm(dir, { recursive: true, force: true }).catch(() => {});
}
say(`\n${results.filter(Boolean).length}/${results.length} passed`);
process.exit(results.every(Boolean) ? 0 : 1);
