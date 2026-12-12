// browser-agent.mjs — end to end, in a real browser: the real app, the real chat, the real panel.
//
//   node app/e2e/browser-agent.mjs
//
// It starts serve.mjs, starts Chrome headless with a fresh profile, and drives the page over the DevTools protocol (Node's own
// WebSocket; no Playwright, no dependency). A small OpenAI-shaped server stands in for the model and answers with SSE, so what is
// proven is the whole path: with no space made first, a person presses the Agent chip, gives it an address, asks a question,
// watches the answer land visibly in the chat, and finds the file it wrote in this browser's workspace — then puts the change back.
//
// Chrome is found at CHROME, /Applications/Google Chrome.app, or on PATH as chromium / google-chrome / chrome. With none, it says
// so and exits 0: this is an e2e, not part of "node --test".
import http from 'node:http';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const say = (...a) => console.log(...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const which = (names) => names.find((p) => existsSync(p));

const CHROME = process.env.CHROME || which([
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
  '/snap/bin/chromium',
]);
if (!CHROME) { say('skipped: no Chrome found. Set CHROME=/path/to/chrome to run this.'); process.exit(0); }

const freePort = () => new Promise((res, rej) => {
  const s = net.createServer();
  s.once('error', rej);
  s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); });
});

// ---------- the fake model: OpenAI-shaped, streaming, CORS ----------
const seen = [];
let modelHits = 0;
const model = http.createServer((req, res) => {
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type, authorization', 'access-control-allow-methods': 'POST, OPTIONS' };
  if (req.method === 'OPTIONS') { res.writeHead(204, cors); res.end(); return; }
  let body = ''; req.on('data', (c) => (body += c));
  req.on('end', () => {
    let json = {}; try { json = JSON.parse(body); } catch {}
    seen.push({ url: req.url, auth: req.headers.authorization || null, body: json });
    modelHits++;
    const hadTool = (json.messages || []).some((m) => m.role === 'tool');
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', ...cors });
    const ev = (o) => res.write('data: ' + JSON.stringify(o) + '\n\n');
    if (!hadTool) {
      ev({ choices: [{ delta: { content: 'I will create ' } }] });
      ev({ choices: [{ delta: { content: 'it.\n' } }] });
      ev({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'c1', type: 'function', function: { name: 'write_file', arguments: '{"path":"hello.txt","content":"written by the agent in a browser"}' } }] } }] });
    } else {
      ev({ choices: [{ delta: { content: 'Done: I wrote hello.txt.' } }] });
    }
    res.write('data: [DONE]\n\n'); res.end();
  });
});

// ---------- a tiny CDP client ----------
class CDP {
  constructor(ws) {
    this.ws = ws; this.id = 0; this.pending = new Map(); this.notes = []; this.logs = [];
    ws.addEventListener('message', (e) => {
      const m = JSON.parse(e.data);
      if (m.id && this.pending.has(m.id)) {
        const { resolve, reject } = this.pending.get(m.id); this.pending.delete(m.id);
        m.error ? reject(new Error('CDP ' + JSON.stringify(m.error))) : resolve(m.result);
      } else if (m.method === 'Runtime.exceptionThrown') this.notes.push('EXCEPTION: ' + (m.params.exceptionDetails?.exception?.description || m.params.exceptionDetails?.text));
      else if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') this.logs.push({ text: m.params.entry.text, url: m.params.entry.url || '' });
    });
  }
  send(method, params = {}, sessionId) {
    const id = ++this.id;
    this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    return new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }));
  }
}

async function waitFor(fn, ms = 30000, every = 200) {
  const end = Date.now() + ms; let last;
  while (Date.now() < end) {
    try { const v = await fn(); if (v) return v; last = v; } catch (e) { last = e.message; }
    await sleep(every);
  }
  throw new Error('timed out waiting for ' + JSON.stringify(last));
}

const dir = await mkdtemp(path.join(tmpdir(), 'e2e-browser-agent-'));
const results = [];
const ok = (name, pass, detail = '') => { results.push({ name, pass, detail }); say((pass ? 'PASS ' : 'FAIL ') + name + (detail ? ' — ' + detail : '')); };

let app, chrome, cdp, ev, appLog = '', speech = null;
try {
  await new Promise((r) => model.listen(0, '127.0.0.1', r));
  const modelPort = model.address().port;
  // a fake Speechify: asserts the key and shape, answers a short real wav
  const seenSpeech = [];
  let speechHits = 0;
  const wavBytes = (seconds = 0.2, rate = 8000) => {
    const n = Math.floor(seconds * rate), data = new Uint8Array(44 + n * 2);
    const v = new DataView(data.buffer);
    const ws = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
    ws(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); ws(8, 'WAVE'); ws(12, 'fmt ');
    v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
    ws(36, 'data'); v.setUint32(40, n * 2, true);
    for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, Math.round(Math.sin((i / rate) * 440 * 2 * Math.PI) * 12000), true);
    return data;
  };
  speech = http.createServer((req, res) => {
    let body = ''; req.on('data', (c) => (body += c));
    req.on('end', () => {
      let json = {}; try { json = JSON.parse(body); } catch {}
      seenSpeech.push({ url: req.url, auth: req.headers.authorization || null, body: json });
      speechHits++;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ audio_data: Buffer.from(wavBytes()).toString('base64'), billing: { characters: (json.input || '').length } }));
    });
  });
  await new Promise((r) => speech.listen(0, '127.0.0.1', r));
  const speechPort = speech.address().port;
  const appPort = await freePort();
  const origin = 'http://127.0.0.1:' + appPort;

  app = spawn(process.execPath, ['app/serve.mjs', String(appPort)], { cwd: APP, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, EODB_BRIDGE_TOKEN: 'e2e-bridge', EODB_SPEECHIFY_KEY: 'e2e-speech', EODB_SPEECHIFY_API: 'http://127.0.0.1:' + speechPort } });
  app.stdout.on('data', (d) => (appLog += d)); app.stderr.on('data', (d) => (appLog += d));
  await waitFor(async () => (await fetch(origin + '/')).ok, 30000);
  ok('the app server answers', true, origin);

  chrome = spawn(CHROME, [
    '--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + dir,
    '--no-first-run', '--no-default-browser-check', '--disable-background-networking',
    '--disable-component-update', '--disable-sync', 'about:blank',
  ], { stdio: 'ignore' });

  // with port 0 Chrome writes the port it chose into DevToolsActivePort
  const devPort = await waitFor(async () => {
    const t = await readFile(path.join(dir, 'DevToolsActivePort'), 'utf8').catch(() => '');
    return t.split('\n')[0].trim() || false;
  }, 20000);
  const ver = await waitFor(async () => (await fetch('http://127.0.0.1:' + devPort + '/json/version')).json(), 15000);
  const ws = new WebSocket(ver.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej); });
  cdp = new CDP(ws);
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const session = (await cdp.send('Target.attachToTarget', { targetId, flatten: true })).sessionId;
  await cdp.send('Runtime.enable', {}, session);
  await cdp.send('Log.enable', {}, session);
  await cdp.send('Page.enable', {}, session);

  ev = async (expr) => {
    const r = await cdp.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true }, session);
    if (r.exceptionDetails) throw new Error('page error: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
    return r.result?.value;
  };

  await cdp.send('Page.navigate', { url: origin + '/' }, session);
  await waitFor(() => ev('document.readyState === "complete"'), 30000);
  await waitFor(() => ev('typeof askSend === "function" && typeof Agent === "object"'), 30000);
  // the functions exist once the scripts parse, long before boot opens anything: wait for the engine, or the first render races it
  await waitFor(() => ev('typeof ENGINE !== "undefined" && !!ENGINE && typeof D !== "undefined" && !!D && typeof curChat === "function"'), 30000);
  ok('the app boots with the agent module loaded', true, 'agent v' + (await ev('Agent.VERSION')));
  const man = await (await fetch(origin + '/manifest.webmanifest')).json().catch(() => null);
  ok('the app is installable from here: manifest with icons', !!man && man.display === 'standalone' && (man.icons || []).length >= 2, man ? man.display + ' ' + (man.icons || []).length + ' icons' : 'no manifest');
  const stamp = await (await fetch(origin + '/version.json')).json().catch(() => null);
  ok('the app names the commit it updates from', !!stamp && /^[0-9a-f]{40}$/.test(stamp.sha || ''), stamp ? String(stamp.sha).slice(0, 7) : 'no version');
  await ev('window.__err="";addEventListener("unhandledrejection",e=>{window.__err=String(e.reason&&e.reason.stack||e.reason)});true');

  // no space is made first: the first ask happens the way a new person's would, with nothing kept yet.
  // Storing it makes the space itself (the app's own rule for any change), mid-send — which used to leave the answer stored but invisible.
  await waitFor(() => ev('typeof UNSAVED !== "undefined" && typeof curChat === "function" && !!ENGINE'), 30000);
  ok('a fresh browser starts with no space yet', (await ev('UNSAVED')) === true);

  // into the chat the way a person gets there
  await ev('U.sel="chat";render();');
  await waitFor(() => ev('!!document.getElementById("cq")'), 15000);
  ok('the Agent chip is in the chat header', await ev('!!document.querySelector(".chead .chipb")'));

  // the chip opens the panel
  await ev('(()=>{const b=[...document.querySelectorAll(".chead button")].find(x=>/Agent/.test(x.textContent));if(!b)return "no chip";b.click();return true;})()');
  await waitFor(() => ev('!!document.getElementById("agurl")'), 10000);
  ok('the chip opens the agent panel', true);

  // the rule, in the panel: a plain address on another machine is refused and not saved
  await ev('(()=>{document.getElementById("agurl").value="http://10.0.0.5:11434/v1";document.getElementById("agmodel").value="m";document.getElementById("agkey").value="k";return true;})()');
  await ev('agentSave()');
  const refused = String(await ev('U.agentSays'));
  ok('the panel refuses a plain address off this computer', /not encrypted/.test(refused) && (await ev('U.chatBackend')) !== 'agent', JSON.stringify(refused.slice(0, 110)));

  // fill it in properly and use it
  await ev('(()=>{document.getElementById("agurl").value="http://127.0.0.1:' + modelPort + '/v1";document.getElementById("agmodel").value="fake";document.getElementById("agkey").value="e2e-key";document.getElementById("agroot").value="e2e";return true;})()');
  await ev('agentSave()');
  await waitFor(() => ev('!document.getElementById("modal").classList.contains("on")'), 5000);
  ok('the panel saves it and switches the chat to the agent', (await ev('U.chatBackend')) === 'agent');
  const head = String(await ev('document.querySelector(".chead").textContent'));
  ok('the chip now says it is on', /Agent\s*·\s*on/.test(head), JSON.stringify(head.trim()));
  ok('the choice is stored for this device', /"model":"fake"/.test(String(await ev('localStorage.getItem("eodb-agent")'))));

  // ask: type and send in one go, the way a keystroke and a click are
  const sent = await ev('(()=>{const e=document.getElementById("cq");e.value="make a hello.txt in the workspace";e.dispatchEvent(new Event("input",{bubbles:true}));const b=document.getElementById("csend");const wasDisabled=b.disabled;b.click();return {wasDisabled,asking:typeof asking!=="undefined"?asking:"?"};})()');
  ok('the send button accepted the question', !!sent && sent.wasDisabled === false && sent.asking === true, JSON.stringify(sent));
  await waitFor(() => ev('(document.getElementById("cmsgs").textContent||"").includes("Done: I wrote hello.txt.")'), 60000);
  ok('the agent answered in the chat', true);
  ok('asking made the space the answer is kept in', (await ev('UNSAVED')) === false);

  const msgs = String(await ev('document.getElementById("cmsgs").textContent'));
  ok('the tools it ran are shown as activity', /activity \(1\)/.test(msgs) && /write_file hello\.txt/.test(msgs), JSON.stringify(msgs.replace(/\s+/g, ' ').slice(-200)));

  const fileText = await ev('agentSealedFs("e2e").then(f=>f.read("hello.txt"))');
  ok("the file opens through the seal in this browser's workspace", fileText === 'written by the agent in a browser', JSON.stringify(fileText));
  const rawBytes = await ev('AgentFs.opfsFs("e2e").then(f=>f.read("hello.txt"))');
  ok('what rests in OPFS is ciphertext, not the text', typeof rawBytes === 'string' && !rawBytes.includes('written by the agent'), JSON.stringify(String(rawBytes).slice(0, 60)));

  ok('the model was called twice (task, then tool result)', modelHits === 2, 'hits=' + modelHits);
  ok('the request is an OpenAI chat-completions one with tools', seen[0]?.url === '/v1/chat/completions' && seen[0]?.body?.model === 'fake' && (seen[0]?.body?.tools || []).length === 5, 'url=' + seen[0]?.url + ' tools=' + (seen[0]?.body?.tools || []).length);
  ok('the key went as a Bearer header', seen[0]?.auth === 'Bearer e2e-key', String(seen[0]?.auth));
  const toolMsg = (seen[1]?.body?.messages || []).find((m) => m.role === 'tool');
  ok('the tool result went back to the model', !!toolMsg && /wrote hello\.txt/.test(toolMsg.content || ''), JSON.stringify(toolMsg?.content));

  // keep it in the space: adopted as a versioned file, like any other
  await ev('(()=>{const b=[...document.querySelectorAll(".chead button")].find(x=>/Agent/.test(x.textContent));b.click();return true;})()');
  await waitFor(() => ev('!!document.getElementById("agurl")'), 10000);
  const keepLabel = String(await ev('(()=>{const b=[...document.querySelectorAll("#sheet button")].find(x=>/Keep in the space/.test(x.textContent));return b?b.textContent.trim():"none";})()'));
  ok('the panel offers to keep the workspace in the space', /Keep in the space/.test(keepLabel), JSON.stringify(keepLabel));
  await ev('(()=>{const b=[...document.querySelectorAll("#sheet button")].find(x=>/Keep in the space/.test(x.textContent));b.click();return true;})()');
  await waitFor(() => ev('(()=>{try{return !!D.files.find(x=>x.name==="hello.txt");}catch{return false;}})()'), 15000);
  const keptText = await ev('(()=>{const f=D.files.find(x=>x.name==="hello.txt");return f?fileText(f.hash):null;})()');
  ok('the file is adopted into the space with its text', keptText === 'written by the agent in a browser', JSON.stringify(keptText));

  // a password claim re-keys: fresh key, everything re-sealed. The run invokes the same re-key directly —
  // the space here was made silently, so there is no password form in this run.
  await ev('agentRekeyAll()');
  const rawRekeyed = await ev('AgentFs.opfsFs("e2e").then(f=>f.read("hello.txt"))');
  ok('the re-key sealed the workspace under a fresh key', rawRekeyed !== rawBytes && !String(rawRekeyed).includes('written by the agent'), JSON.stringify(String(rawRekeyed).slice(0, 40)));
  const afterRekey = await ev('agentSealedFs("e2e").then(f=>f.read("hello.txt"))');
  ok('the workspace still opens after the re-key', afterRekey === 'written by the agent in a browser', JSON.stringify(afterRekey));

  // put it back from the panel's own button
  await ev('(()=>{const b=[...document.querySelectorAll(".chead button")].find(x=>/Agent/.test(x.textContent));b.click();return true;})()');
  await waitFor(() => ev('!!document.getElementById("agurl")'), 10000);
  const undoLabel = String(await ev('(()=>{const b=[...document.querySelectorAll("#sheet button")].find(x=>/Put back/.test(x.textContent));return b?b.textContent.trim():"none";})()'));
  ok('the panel offers to put the change back', /Put back the last change \(1\)/.test(undoLabel), JSON.stringify(undoLabel));
  await ev('(()=>{const b=[...document.querySelectorAll("#sheet button")].find(x=>/Put back/.test(x.textContent));b.click();return true;})()');
  await waitFor(async () => { try { await ev('AgentFs.opfsFs("e2e").then(f=>f.read("hello.txt"))'); return false; } catch { return true; } }, 10000);
  ok('the file is gone after putting it back', true, JSON.stringify(await ev('U.agentSays')));
  const keptAfterUndo = await ev('(()=>{const f=D.files.find(x=>x.name==="hello.txt");return f?fileText(f.hash):null;})()');
  ok('the adopted copy in the space survives the undo', keptAfterUndo === 'written by the agent in a browser', JSON.stringify(keptAfterUndo));

  // the voice: a play button on the answer, through the server's /tts, key held server-side
  await ev('(()=>{const b=document.querySelector(".voicechip");if(!b)return "no chip";b.click();return true;})()');
  await waitFor(() => ev('!!document.getElementById("vprov")'), 10000);
  ok('the voice panel opens from the chat header', true);
  await ev('fetch("/pair/bridge",{method:"POST",headers:{authorization:"Bearer e2e-bridge"}}).then(r=>r.status)');
  ok('pairing this browser opens the bridges', (await ev('fetch("/pair/bridge",{method:"POST",headers:{authorization:"Bearer e2e-bridge"}}).then(r=>r.status)')) === 204);
  await ev('(()=>{document.getElementById("vprov").value="speechify";document.getElementById("vvoice").value="george";document.getElementById("vurl").value="' + origin + '/tts";document.getElementById("vkey").value="";return true;})()');
  await ev('voiceSave()');
  await ev('voiceTest()');
  ok('paired same-origin speech needs no page key: the server holds it', (await ev('U.voiceSays')) === '' && speechHits === 1, JSON.stringify(String(await ev('U.voiceSays')).slice(0, 80)));
  await ev('(()=>{document.getElementById("vkey").value="e2e-bridge";return true;})()');
  await ev('voiceSave()');
  await waitFor(() => ev('!document.getElementById("modal").classList.contains("on")'), 5000);
  ok('the voice is chosen and kept for this device', /"provider":"speechify"/.test(String(await ev('localStorage.getItem("eodb-voice")'))));
  const testedHits = speechHits;
  await ev('(()=>{const b=document.querySelector(".voiceplay");b.click();return true;})()');
  await waitFor(() => ev('AgentFs.opfsFs("audio").then(f=>f.list("")).then(l=>l.length>1)'), 25000);
  ok('playing the answer fetches speech once and keeps the audio', speechHits === testedHits + 1, 'hits=' + speechHits);
  ok('the speechify key went only to speechify', seenSpeech[seenSpeech.length - 1]?.auth === 'Bearer e2e-speech' && seenSpeech[seenSpeech.length - 1]?.body.voice_id === 'george' && seenSpeech[seenSpeech.length - 1]?.body.audio_format === 'mp3', JSON.stringify(seenSpeech[seenSpeech.length - 1]?.body));
  await sleep(1500);
  await ev('(()=>{const b=document.querySelector(".voiceplay");b.click();return true;})()');
  await sleep(500);
  ok('replaying comes from the cache, not the network', speechHits === testedHits + 1, 'hits=' + speechHits);
  ok('the button is idle when nothing plays', (await ev('!document.querySelector(".voiceplay.on")')) === true);

  // and the loop's own refusal, before a request is made
  const before = modelHits;
  const said = String(await ev('(async()=>{try{await Agent.run({provider:{url:"http://10.0.0.5:11434/v1",model:"m"},fs:await AgentFs.opfsFs("e2e"),task:"x"});return "NOT REFUSED";}catch(e){return "refused: "+e.message;}})()'));
  ok('a plain remote model is refused before a request', modelHits === before && /refused: .*not encrypted/.test(said), JSON.stringify(said.slice(0, 120)));

  // 404s are the app asking for optional things this server does not have; an exception is a fault
  ok('no page exceptions during any of it', cdp.notes.length === 0, cdp.notes.slice(0, 3).join(' | '));
  ok('no server errors', cdp.logs.every((l) => !/ 5\d\d /.test(l.text)), cdp.logs.map((l) => l.url.replace(origin, '')).filter(Boolean).slice(0, 4).join(' '));
} catch (e) {
  ok('the run', false, e.message);
  try {
    if (ev) say('--- page state ---\n' + await ev('JSON.stringify({msgs:(document.getElementById("cmsgs")||{}).textContent||"",backend:U.chatBackend,says:U.agentSays||"",err:window.__err||"",unsaved:typeof UNSAVED!=="undefined"?UNSAVED:"?"})'));
  } catch { /* the page is gone */ }
  if (cdp?.notes.length) say('--- page exceptions ---\n' + cdp.notes.slice(0, 5).join('\n'));
  if (appLog) say('--- app log ---\n' + appLog.slice(0, 1500));
} finally {
  try { if (cdp) await cdp.send('Browser.close'); } catch {}
  for (const p of [chrome, app]) { try { p?.kill('SIGTERM'); } catch {} }
  await sleep(500);
  for (const p of [chrome, app]) { try { p?.kill('SIGKILL'); } catch {} }
  try { model.close(); } catch {}
  try { speech.close(); } catch {}
  await rm(dir, { recursive: true, force: true }).catch(() => {});
}

const pass = results.filter((r) => r.pass).length;
say('\n' + pass + '/' + results.length + ' passed');
process.exit(pass === results.length ? 0 : 1);
