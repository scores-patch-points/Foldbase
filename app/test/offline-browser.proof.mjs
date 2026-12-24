// offline-browser.proof.mjs: offline.html, sender to receiver, through headless Chrome's FAKE camera and FAKE microphone. SIMULATED: no screen, lens, speaker or
// room is involved, so it shows the code path and the pages work, and says nothing about real speeds or range. Run by hand:  node app/test/offline-browser.proof.mjs
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const app = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'offline-proof-'));
const hits = [];
const server = http.createServer((q, res) => {
  const p = path.normalize(path.join(app, new URL(q.url, 'http://x').pathname)); hits.push(q.url);
  fs.readFile(p, (e, d) => { if (e || !p.startsWith(app)) { res.writeHead(404); return res.end(); } res.writeHead(200, { 'content-type': { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript' }[path.extname(p)] || 'application/octet-stream' }); res.end(d); });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}/offline.html`;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function chrome(extra, url) {
  const profile = fs.mkdtempSync(path.join(tmp, 'p-'));
  const child = spawn(CHROME, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required', '--no-sandbox', '--disable-features=AudioServiceOutOfProcess,AudioServiceSandbox', ...extra, 'about:blank'], { stdio: 'ignore' });
  let port; for (let i = 0; i < 200 && !port; i++) { await wait(100); try { port = fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]; } catch { /* not yet */ } }
  const target = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === 'page');
  const ws = new WebSocket(target.webSocketDebuggerUrl); await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0; const waiting = new Map(), errors = [];
  ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id) { waiting.get(m.id)?.(m); waiting.delete(m.id); } else if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text); };
  const send = (method, params = {}) => new Promise((r) => { waiting.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
  await send('Runtime.enable'); await send('Page.enable');
  await send('Page.addScriptToEvaluateOnNewDocument', { source: 'window.__blobs=[];const o=URL.createObjectURL;URL.createObjectURL=(b)=>{__blobs.push(b);return o(b)};window.__sound=[];const s=AudioBufferSourceNode.prototype.start;AudioBufferSourceNode.prototype.start=function(...a){__sound.push(this.buffer.getChannelData(0).slice());__rate=this.buffer.sampleRate;return s.apply(this,a)};' });
  await send('Page.navigate', { url }); await wait(1500);
  const run = async (expression) => { const m = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); if (m.result.exceptionDetails) throw new Error(m.result.exceptionDetails.exception?.description); return m.result.result.value; };
  return { run, errors, close: async () => { const gone = new Promise((r) => child.once('exit', r)); child.kill(); await gone; } };
}

const NOTE = `Foldbase offline proof. ${'the quick brown fox jumps over the lazy dog. '.repeat(Number(process.env.REPEAT || 12))}`;
const typeNote = `(()=>{const n=document.getElementById('note');n.value=${JSON.stringify(NOTE)};n.dispatchEvent(new Event('input'));})()`;
const bytes = Buffer.from(NOTE);

function y4m(file, frames, side) {
  const out = [Buffer.from(`YUV4MPEG2 W${side} H${side} F10:1 Ip A1:1 C420jpeg\n`)];
  for (const f of frames) out.push(Buffer.from('FRAME\n'), Buffer.from(f, 'base64'), Buffer.alloc(side * side / 2, 128));
  fs.writeFileSync(file, Buffer.concat(out));
}
function wav(file, samples, rate) {
  const b = Buffer.alloc(44 + samples.length * 2);
  b.write('RIFF', 0); b.writeUInt32LE(b.length - 8, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(samples.length * 2, 40);
  samples.forEach((v, i) => b.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(v * 32767))), 44 + i * 2));
  fs.writeFileSync(file, b);
}

/** press the sender's own button and keep what it actually drew or played */
async function record(how) {
  const c = await chrome([], how === 'ultra' ? `${base}?check=off` : base);
  await c.run(typeNote);
  const key = await c.run(`location.hash.slice(3)`);
  await c.run(`(()=>{document.getElementById('how').value='${how}';document.getElementById('send').click();})()`);
  let got;
  if (how === 'qr') {
    got = await c.run(`new Promise((done)=>{const src=document.getElementById('out'),small=document.createElement('canvas');small.width=small.height=720;const g=small.getContext('2d',{willReadFrequently:true});const frames=[];let last='';const t=setInterval(()=>{if(src.hidden)return;g.drawImage(src,0,0,720,720);const d=g.getImageData(0,0,720,720).data;let s='';for(let i=0;i<d.length;i+=4)s+=String.fromCharCode(d[i]);if(s!==last){last=s;frames.push(btoa(s));}const need=Number((document.getElementById('sendsay').textContent.match(/(\\d+) needed/)||[0,99999])[1]);if(frames.length>=need+6){clearInterval(t);done(frames);}},20);})`);
  } else {
    await wait(how === 'ultra' ? 45000 : 12000);
    got = await c.run(`({rate:window.__rate,pieces:__sound.map((x)=>Array.from(x,(v)=>Math.round(v*32767)/32767)),say:document.getElementById('sendsay').textContent})`);
  }
  await c.run(`document.getElementById('stop').click()`);
  assert.deepEqual(c.errors, []);
  await c.close();
  return { key, got };
}

async function receive(label, key, button, flags, query = '') {
  const c = await chrome(flags, `${base}${query}#k=${key}`);
  const before = hits.length;
  const quiet = await c.run(`document.getElementById('net').textContent`);
  assert.match(quiet, /since this page loaded: 0\./);
  await c.run(`document.getElementById('${button}').click()`);
  let code = null; for (let i = 0; i < 1800 && !code; i++) { await wait(100); code = await c.run(`document.body.dataset.received||null`); }
  if (!code) { console.log(label, 'NOT RECEIVED:', await c.run(`document.getElementById('recvsay').textContent+' | heard '+document.body.dataset.heard`), c.errors); await c.close(); process.exitCode = 1; return; }
  const b64 = await c.run(`__blobs.at(-1).arrayBuffer().then((a)=>btoa(String.fromCharCode(...new Uint8Array(a))))`);
  const secs = Number(await c.run(`document.body.dataset.secs`));
  assert.match(await c.run(`document.getElementById('net').textContent`), /since this page loaded: 0\./, 'none while receiving');
  await c.run(`document.querySelector('#net button').click()`);
  await wait(2500);
  const netSays = await c.run(`document.getElementById('net').textContent`);
  assert.deepEqual(Buffer.from(b64, 'base64'), bytes);
  assert.equal(hits.length, before, 'no request reached the server while receiving');
  console.log(`${label}: ${bytes.length} bytes identical, code ${code}, ${secs.toFixed(2)} s after the first part (SIMULATED). Network requests while receiving: 0; an attempted one: ${netSays.includes('Refused by the browser') ? 'refused' : 'NOT refused'}`);
  await c.close();
}

try {
  if (!process.env.ONLY || process.env.ONLY === 'qr') {
    const { key, got } = await record('qr'); const file = path.join(tmp, 'codes.y4m'); y4m(file, got, 720);
    await receive('codes, native reader', key, 'see', [`--use-file-for-fake-video-capture=${file}`]);
    await receive('codes, jsQR (the iPhone path)', key, 'see', [`--use-file-for-fake-video-capture=${file}`], '?decoder=jsqr');
  }
  for (const how of ['audible', 'ultra']) {
    if (process.env.ONLY && process.env.ONLY !== how) continue;
    const { key, got } = await record(how);
    console.log('sender said:', got.say);
    const file = path.join(tmp, `${how}.wav`); wav(file, got.pieces.flat(), got.rate);
    await receive(`sound, ${how}`, key, 'hear', [`--use-file-for-fake-audio-capture=${file}`]);
  }
} finally { server.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
