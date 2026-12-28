// frontier-agent.mjs — end to end, in a real browser: the coding agent in the page with a frontier model (off this computer) and a
// local model (on this computer). A stand-in frontier server (https, at a hostname that is not loopback) and a stand-in local server
// (http://127.0.0.1) stand in for the models; each records exactly what was sent.
//
//   node app/e2e/frontier-agent.mjs            headless Chrome, stand-in models
//   SHOTS=<folder> node app/e2e/frontier-agent.mjs      keep screenshots
//
// Proves: the frontier model gets folded, Gary-read, SEALED content (a secret, an email and a name never leave; code identifiers
// arrive intact; the agent's edit lands on the real bytes; the reply's stand-ins are put back here); the local model gets the real
// content, folded and Gary-read; each prompt stays bounded across steps while the transcript grows; both run in the browser window.
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtemp, rm, writeFile, mkdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CHROME, launch, connect, openTab } from './chrome.mjs';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const say = (...a) => console.log(...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
if (!CHROME) { say('skipped: no Chrome found. Set CHROME=/path/to/chrome to run this.'); process.exit(0); }
const SHOTS = process.env.SHOTS || '';
const HOST = 'api.frontier.test';
const AKIA = 'AKIA' + 'ABCDEFGHIJKLMNOP';
const CODE = ['export function add(a, b) {', '  return a - b;', '}', '// maintainer contact: <ada@example.com>, key ' + AKIA].join('\n');
const LOCAL_CODE = ['export const answer = 21 + 21;', '// maintainer: Ada <ada@example.com>'].join('\n');

const freePort = () => new Promise((res, rej) => { const s = net.createServer(); s.once('error', rej); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
async function waitFor(fn, ms = 60_000, every = 200) { const end = Date.now() + ms; let last; while (Date.now() < end) { try { const v = await fn(); if (v) return v; last = v; } catch (e) { last = e.message; } await sleep(every); } throw new Error('timed out waiting for ' + JSON.stringify(last)); }

const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type, authorization', 'access-control-allow-methods': 'POST, OPTIONS' };
/** reads the folded prompt and answers the way a strict coding model would; `bad` says what was wrong with the prompt, if anything */
function modelReply(j, { frontier }) {
  const messages = Array.isArray(j.messages) ? j.messages : [];
  const all = messages.map((m) => (typeof m.content === 'string' ? m.content : '')).join('\n');
  const problems = [];
  if (j.tools !== undefined) problems.push('native tools field sent');
  if (!j.response_format || j.response_format.type !== 'json_schema') problems.push('no json schema in response_format');
  if (messages.some((m) => !['system', 'user', 'assistant'].includes(m.role))) problems.push('a role other than system/user/assistant');
  const hasRead = frontier ? /Result of read_file math\.js:/.test(all) : /Result of read_file local\.js:/.test(all);
  const hasEdit = frontier ? /Result of edit_file math\.js:/.test(all) : /Result of edit_file local\.js:/.test(all);
  if (hasRead && !hasEdit) {
    if (frontier) {
      if (!all.includes('export function add(a, b)') || !all.includes('return a - b;')) problems.push('code identifiers not intact');
      if (all.includes('ada@example.com') || all.includes(AKIA)) problems.push('a secret or email was not sealed');
      if (!/⟦email\.[0-9a-f]{8}⟧/.test(all) || !/⟦apikey\.[0-9a-f]{8}⟧/.test(all)) problems.push('sealed stand-ins missing');
    } else {
      if (!all.includes('export const answer = 21 + 21;')) problems.push('local code not intact');
      if (!all.includes('ada@example.com')) problems.push('local model did not get the real content');
      if (/⟦email\.[0-9a-f]{8}⟧/.test(all)) problems.push('local prompt was sealed when it should be real');
    }
  }
  if (hasEdit && frontier && !/return a \+ b;/.test(all)) problems.push('the edited file is not in view');
  if (problems.length) return { content: JSON.stringify({ tool: 'reply', text: 'REFUSED: ' + problems.join('; ') }), problems };
  if (!hasRead) return { content: JSON.stringify({ tool: 'read_file', arguments: { path: frontier ? 'math.js' : 'local.js' } }), problems };
  if (!hasEdit) return { content: JSON.stringify(frontier ? { tool: 'edit_file', arguments: { path: 'math.js', find: 'a - b', replace: 'a + b' } } : { tool: 'edit_file', arguments: { path: 'local.js', find: '21 + 21', replace: '42' } }), problems };
  const tok = /⟦email\.[0-9a-f]{8}⟧/.exec(all)?.[0] || '';
  return { content: JSON.stringify({ tool: 'reply', text: frontier ? `Fixed add in math.js for ${tok}.` : 'Changed answer in local.js to 42.' }), problems };
}

const frontierSeen = [], localSeen = [];
const standIn = (seen, frontier) => (req, res) => {
  if (req.method === 'OPTIONS') { res.writeHead(204, CORS); return res.end(); }
  let body = ''; req.on('data', (c) => (body += c));
  req.on('end', () => {
    let j = {}; try { j = JSON.parse(body); } catch { /* empty */ }
    const said = modelReply(j, { frontier });
    seen.push({ url: req.url, auth: req.headers.authorization || null, body: j, problems: said.problems });
    res.writeHead(200, { ...CORS, 'content-type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: said.content } }], usage: { prompt_tokens: 100, completion_tokens: 20 } }));
  });
};

const dir = await mkdtemp(path.join(tmpdir(), 'e2e-frontier-'));
const results = [], notes = [], procs = [];
const ok = (name, pass, detail = '') => { results.push(!!pass); say((pass ? 'PASS ' : 'FAIL ') + name + (detail ? ' — ' + detail : '')); };
let ws, ev, appLog = '';
try {
  // a self-signed certificate for the stand-in frontier host (Chrome is started with --ignore-certificate-errors)
  const keyFile = path.join(dir, 'frontier.key'), certFile = path.join(dir, 'frontier.crt');
  const gen = spawnSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', keyFile, '-out', certFile, '-days', '1', '-subj', `/CN=${HOST}`], { encoding: 'utf8' });
  if (gen.status !== 0) throw new Error('openssl could not make a test certificate: ' + (gen.stderr || gen.stdout));
  const certs = { key: await readFile(keyFile), cert: await readFile(certFile) };
  const frontier = https.createServer(certs, standIn(frontierSeen, true));
  const localServer = http.createServer(standIn(localSeen, false));
  await new Promise((r) => frontier.listen(0, '127.0.0.1', r));
  await new Promise((r) => localServer.listen(0, '127.0.0.1', r));
  const fPort = frontier.address().port, lPort = localServer.address().port;

  const appPort = await freePort(), origin = `http://127.0.0.1:${appPort}`;
  const app = spawn(process.execPath, ['app/serve.mjs', String(appPort)], { cwd: APP, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, EODB_NO_BRIDGES: '1' } });
  procs.push(app); app.stdout.on('data', (d) => { appLog += d; }); app.stderr.on('data', (d) => { appLog += d; });
  await waitFor(async () => (await fetch(origin + '/')).ok);

  const chrome = await launch(path.join(dir, 'chrome'), { headless: !process.env.HEADED, args: ['--ignore-certificate-errors', `--host-resolver-rules=MAP ${HOST} 127.0.0.1`, '--disable-features=LocalNetworkAccessChecks,PrivateNetworkAccessRespectPreflightResults,PrivateNetworkAccessSendPreflights', '--disable-background-networking', '--disable-component-update', '--disable-sync'] });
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
  await waitFor(() => ev('typeof window.AgentFrontier === "object" && typeof window.AgentFrontier.frontierFetch === "function" && typeof window.Agent === "object"'), 30_000);
  ok('the app boots with the frontier agent door loaded', true);

  // ---- 1. frontier: an https address off this computer ------------------------------------------------
  await ev('U.sel="chat";render();openCodePanel();');
  await shot('1-code-panel');
  ok('the Code panel says what a frontier address is sent', await ev('/sealed.*stand-ins|stand-ins.*never sent/i.test(document.getElementById("sheet").textContent)'));
  await ev(`(()=>{document.getElementById("agurl").value=${JSON.stringify(`https://${HOST}:${fPort}/v1`)};document.getElementById("agmodel").value="frontier-test";document.getElementById("agkey").value="frontier-key";document.getElementById("agroot").value="frontier";return true;})()`);
  await shot('1b-frontier-filled');
  await ev('codeSave()');
  await waitFor(() => ev('!document.getElementById("modal").classList.contains("on")'), 10_000);
  ok('the frontier address is saved and Code is on', await ev('U.chatBackend === "code" && JSON.parse(localStorage.getItem("eodb-agent")).url.startsWith("https://")'));
  await ev(`(async()=>{const fs=await agentSealedFs("frontier");await fs.write("math.js",${JSON.stringify(CODE)});return true;})()`);

  await ev('(()=>{const e=document.getElementById("cq");e.value="Fix add in math.js so it adds a and b.";e.dispatchEvent(new Event("input",{bubbles:true}));document.getElementById("csend").click();return true;})()');
  await waitFor(() => ev('typeof asking !== "undefined" && asking === false && /Fixed add in math\.js for/.test(document.getElementById("cmsgs").textContent)'), 90_000);
  await shot('2-frontier-answer');
  const fChat = String(await ev('document.getElementById("cmsgs").textContent')).replace(/\s+/g, ' ');   // regex-ok: tidying what the page shows
  const fFile = await ev('agentSealedFs("frontier").then(f => f.read("math.js"))');
  ok('the frontier agent edited the real file in the browser workspace', fFile.includes('return a + b;') && fFile.includes('ada@example.com') && fFile.includes(AKIA), JSON.stringify(fFile.slice(0, 60)));
  ok('the stand-in in the model\'s answer was put back on this computer', fChat.includes('Fixed add in math.js for ada@example.com'), JSON.stringify(fChat.slice(-160)));
  ok('the frontier model was called three times (ask, read, edit, answer folded)', frontierSeen.length === 3, 'calls=' + frontierSeen.length);
  ok('the frontier stand-in saw no problem with any prompt', frontierSeen.every((s) => s.problems.length === 0), JSON.stringify(frontierSeen.map((s) => s.problems)));
  ok('the frontier key went as a Bearer header, and no native tools field was sent', frontierSeen.every((s) => s.auth === 'Bearer frontier-key') && frontierSeen.every((s) => s.body.tools === undefined && s.body.response_format?.type === 'json_schema'));
  const fAll = frontierSeen.map((s) => (s.body.messages || []).map((m) => m.content || '').join('\n')).join('\n');
  ok('no secret, email or name ever reached the frontier stand-in', !fAll.includes('ada@example.com') && !fAll.includes(AKIA) && !/\bAda\b/.test(fAll));
  ok('the frontier stand-in got folded prompts, not the transcript', frontierSeen.every((s) => s.body.messages.every((m) => ['system', 'user', 'assistant'].includes(m.role))));
  const fSizes = frontierSeen.map((s) => (s.body.messages || []).reduce((n, m) => n + (m.content || '').length, 0));
  ok('the prompt stayed bounded across the steps (non-context-growing)', Math.max(...fSizes) < 6000 && Math.max(...fSizes) < 2 * Math.min(...fSizes) + 2500, fSizes.join(' -> '));
  ok('the frontier saw the code identifiers and the edited file', frontierSeen[1].body.messages.some((m) => /export function add\(a, b\)/.test(m.content)) && frontierSeen[2].body.messages.some((m) => /return a \+ b;/.test(m.content)));

  // ---- 2. local: an address on this computer ----------------------------------------------------------
  await ev('openCodePanel();');
  await ev(`(()=>{document.getElementById("agurl").value=${JSON.stringify(`http://127.0.0.1:${lPort}/v1`)};document.getElementById("agmodel").value="local-test";document.getElementById("agkey").value="";document.getElementById("agroot").value="local";return true;})()`);
  await ev('codeSave()');
  await waitFor(() => ev('!document.getElementById("modal").classList.contains("on")'), 10_000);
  await ev(`(async()=>{const fs=await agentSealedFs("local");await fs.write("local.js",${JSON.stringify(LOCAL_CODE)});return true;})()`);
  await ev('(()=>{const e=document.getElementById("cq");e.value="Change answer in local.js to 42.";e.dispatchEvent(new Event("input",{bubbles:true}));document.getElementById("csend").click();return true;})()');
  await waitFor(() => ev('typeof asking !== "undefined" && asking === false && /Changed answer in local\.js to 42/.test(document.getElementById("cmsgs").textContent)'), 90_000);
  await shot('3-local-answer');
  const lFile = await ev('agentSealedFs("local").then(f => f.read("local.js"))');
  ok('the local agent edited the real file in the browser workspace', lFile.includes('export const answer = 42;'), JSON.stringify(lFile));
  ok('the local model was called three times and saw no problem', localSeen.length === 3 && localSeen.every((s) => s.problems.length === 0), JSON.stringify(localSeen.map((s) => s.problems)));
  const lAll = localSeen.map((s) => (s.body.messages || []).map((m) => m.content || '').join('\n')).join('\n');
  ok('the local model got the real content (not sealed) and the code identifiers', lAll.includes('ada@example.com') && lAll.includes('export const answer = 21 + 21;') && !/⟦email\./.test(lAll));
  const lSizes = localSeen.map((s) => (s.body.messages || []).reduce((n, m) => n + (m.content || '').length, 0));
  ok('the local prompt was folded too (bounded, no native tools)', Math.max(...lSizes) < 6000 && localSeen.every((s) => s.body.tools === undefined && s.body.response_format?.type === 'json_schema'), lSizes.join(' -> '));
  ok('the reply from the local model was shown in the chat', /Changed answer in local\.js to 42/.test(String(await ev('document.getElementById("cmsgs").textContent'))));

  await shot('4-both-answers');
  ok('no page exceptions', notes.length === 0, notes.slice(0, 3).join(' | '));
  frontier.close(); localServer.close();
} catch (e) {
  ok('the run', false, e.message);
  try { if (ev) say('page: ' + await ev('JSON.stringify({sel:U.sel,backend:U.chatBackend,says:U.codeSays||U.agentSays||"",msgs:(document.getElementById("cmsgs")||{}).textContent||"",err:window.__err||""})')); } catch { /* gone */ }
  if (notes.length) say('page exceptions: ' + notes.slice(0, 3).join(' | '));
  if (appLog) say('app log: ' + appLog.slice(-800));
} finally {
  try { ws?.close(); } catch { /* gone */ }
  for (const p of procs) { try { p.kill('SIGTERM'); } catch { /* gone */ } }
  await sleep(600);
  for (const p of procs) { try { p.kill('SIGKILL'); } catch { /* gone */ } }
  await rm(dir, { recursive: true, force: true }).catch(() => {});
}
say(`\n${results.filter(Boolean).length}/${results.length} passed`);
process.exit(results.every(Boolean) ? 0 : 1);
