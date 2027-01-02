// native-elinor.mjs: her own chat door (chat.mjs --turns), parts and dictionary door, unchanged, fetched from a download place into a phone-sized headless Chrome and run there; the eight everyday sayings held against the same
// install under Node, and after a reload a question about what she was told. INSTANCE=<a COPY of an installed Elinor, started once> node app/e2e/native-elinor.mjs     (no INSTANCE: says so and exits 0)
import http from 'node:http'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { fileURLToPath } from 'node:url'; import { execSync, spawn } from 'node:child_process'; import { createInterface } from 'node:readline'; import assert from 'node:assert';
import { CHROME, launch, connect, openTab } from './chrome.mjs';
import { READY } from './offline-lib.mjs';
import { EVERYDAY } from '../native/sayings.mjs';
import { pack } from '../native/pack.mjs';
// PLACE=<a folder pack.mjs made> uses it instead of packing again; NOTICE=<NOTICE.md of priors-v1> goes into a new one
const INST = process.env.INSTANCE && fs.realpathSync(process.env.INSTANCE), APP = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
if (!INST || !CHROME) { console.log('native-elinor: no INSTANCE or no Chrome, not run'); process.exit(0); }
assert(!/\/nexus\/elinor-whole$/.test(INST), 'give a copy, not the install');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'native-elinor-')), PORT = '11476', door = `http://127.0.0.1:${PORT}`, AGAIN = 'Is Mia a baker?';
let place = false; const asked = [];
const hubDir = () => { fs.rmSync(path.join(INST, 'run/hub'), { recursive: true, force: true }); fs.mkdirSync(path.join(INST, 'run/hub/chatter'), { recursive: true }); };

// 1. under Node: the sayings, then a new chat on the same log
async function underNode() {
  hubDir(); const env = { PATH: process.env.PATH, HOME: path.join(INST, 'home'), TMPDIR: process.env.TMPDIR, ELINOR_DOOR: door, INSTANCE_ROOT: INST, KHORA_COMPILED_DIR: path.join(INST, 'home/.khora/compiled') };   // what is compiled from the files is made here, once, and comes with them
  const d = spawn('node', [path.join(INST, 'parts/janus/native/organs/hyperlexicon/door.mjs'), '--bin', path.join(INST, 'data/hyperlexicon'), '--layer', path.join(INST, 'wiktionary/layer.jsonl'), '--port', PORT], { env, stdio: 'ignore' });
  for (let i = 0; i < 100 && !(await fetch(door + '/v1/hyperlexicon').then((r) => r.ok).catch(() => false)); i++) await new Promise((r) => setTimeout(r, 100));
  const talk = async (sayings) => {
    const c = spawn('node', [path.join(INST, 'chat.mjs'), '--turns'], { env, stdio: ['pipe', 'pipe', 'ignore'] }), replies = []; let i = 0, cur = [];
    for await (const l of createInterface({ input: c.stdout })) { const x = JSON.parse(l); if (x.ready || x.end) { if (x.end) { replies.push(cur); cur = []; } if (i < sayings.length) c.stdin.write(JSON.stringify({ id: 'm', text: sayings[i++] }) + '\n'); else c.stdin.end(); } else if (!x.looking && !x.reading) cur.push(x); }
    return replies;
  };
  const first = await talk(EVERYDAY), again = await talk([AGAIN]); d.kill(); return { first, again };
}

let chrome, server, failed = false;
try {
  const node = await underNode(); console.log(`node: ${node.first.length} sayings answered`);
  hubDir(); const PLACE = process.env.PLACE ? fs.realpathSync(process.env.PLACE) : path.join(tmp, 'place'); if (!process.env.PLACE) pack(INST, PLACE, { level: 1, priorsNotice: process.env.NOTICE || null });
  const made = JSON.parse(fs.readFileSync(path.join(PLACE, 'manifest.json'), 'utf8')); console.log(`download: ${(made.packed / 1e6).toFixed(0)} MB to fetch, ${(made.bytes / 1e6).toFixed(0)} MB on the device`);
  // the app's own files as they are, and the download place beside them: no special headers
  server = http.createServer((req, res) => {
    const p = path.normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname));
    if (p === '/config.js') return res.writeHead(200, { 'content-type': 'text/javascript' }).end('');
    if (p.startsWith('/elinor-files/') && !place) return res.writeHead(404).end();
    if (p.startsWith('/elinor-files/')) asked.push(p);
    if (p === '/') return res.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><meta name="viewport" content="width=device-width">');
    const file = p.startsWith('/elinor-files/') ? path.join(PLACE, p.slice(14)) : path.join(APP, p);
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return res.writeHead(404).end();
    res.writeHead(200, { 'content-type': (!p.startsWith('/elinor-files/') && { js: 'text/javascript', mjs: 'text/javascript', cjs: 'text/javascript', html: 'text/html; charset=utf-8', css: 'text/css', svg: 'image/svg+xml', json: 'application/json', wasm: 'application/wasm', png: 'image/png' }[p.split('.').pop()]) || 'application/octet-stream', 'content-length': fs.statSync(file).size, 'cache-control': 'no-store' }); fs.createReadStream(file).pipe(res);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const at = `http://127.0.0.1:${server.address().port}/`;
  chrome = await launch(path.join(tmp, 'profile'));
  const cdp = await connect(chrome.version.webSocketDebuggerUrl), tab = await openTab(cdp);
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 3, mobile: true }, tab);
  const js = async (expression) => { const r = await cdp.send('Runtime.evaluate', { awaitPromise: true, returnByValue: true, expression }, tab); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text); return r.result.value; };
  const open = async () => { await cdp.send('Page.navigate', { url: 'about:blank' }, tab); await new Promise((r) => setTimeout(r, 1500)); await cdp.send('Page.navigate', { url: at }, tab); await new Promise((r) => setTimeout(r, 800)); };
  let peak = 0; const watch = setInterval(() => { for (const l of execSync('ps -axo rss=,command=', { encoding: 'utf8', maxBuffer: 1 << 26 }).split('\n')) if (l.includes(tmp) && l.includes('--type=renderer')) peak = Math.max(peak, parseInt(l, 10) / 1024); }, 250);
  await open(); let t = Date.now();
  place = true; await js(`import('/native/install.mjs').then((m) => m.install(new URL('/elinor-files/', location.href)))`); place = false;
  console.log(`on the device in ${((Date.now() - t) / 1000).toFixed(1)} s (from this computer)`);
  const say = async (text) => { const t = Date.now(), r = await js(`window.E.ask(${JSON.stringify(text)}, {}, 'm')`); const lines = (r.lines ?? [{ failed: r.text }]).filter((x) => !x.looking && !x.reading); console.log(`  [peak ${peak.toFixed(0)}] ${((Date.now() - t) / 1000).toFixed(1)} s  ${text}  ${JSON.stringify(lines[0] ?? null).slice(0, 100)}`); return lines; };
  const start = async () => { await open(); peak = 0; await js(`import('/native/client.mjs').then((m) => { window.E = m.makeNativeElinor(); return true; })`); };
  await start(); const first = []; for (const text of EVERYDAY) first.push(await say(text));
  console.log(`first start: renderer peak ${peak.toFixed(0)} MB`);
  if (process.env.READ) console.log(await js(`(async()=>{const d=await (await navigator.storage.getDirectory()).getDirectoryHandle('elinor'); return performance.getEntriesByType('resource').length})()`));
  await start(); const again = [await say(AGAIN)];
  console.log(`after a reload: renderer peak ${peak.toFixed(0)} MB`);
  // 3. the app itself, as a phone opens it: no computer's Elinor answers here, so AI Chat offers hers, fetches her, and asks her
  await cdp.send('Page.navigate', { url: 'about:blank' }, tab); await new Promise((r) => setTimeout(r, 1500)); await cdp.send('Storage.clearDataForOrigin', { origin: at.slice(0, -1), storageTypes: 'all' }, tab);
  const until = async (expr, ms = 120000) => { for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 300))) if (await js(`!!(${expr})`).catch(() => false)) return true; return false; };
  const app = async () => { await cdp.send('Page.navigate', { url: at + 'index.html?new=1' }, tab); await new Promise((r) => setTimeout(r, 800)); if (!(await until(READY, 90000))) throw new Error('the app did not open: ' + await js(`(async () => [typeof D, !!window.ENGINE, typeof window.READER, document.body.innerText.slice(0,600), await import('/elinor-here.mjs').then(()=>'ok',e=>String(e))].join(' | '))()`)); await js(`(U.sel='chat',render(),1)`); };
  await app(); await new Promise((r) => setTimeout(r, 2000));
  assert.equal(await js(`!!document.getElementById('getelinor')`), false, 'no download place: nothing is shown');
  const line = () => js(`document.getElementById('getelinor')?.textContent ?? ''`), pieces = () => asked.filter((p) => p.includes('/p/')).length;
  // too little room is said in plain words, and nothing is fetched
  place = true; await cdp.send('Storage.overrideQuotaForOrigin', { origin: at.slice(0, -1), quotaSize: 2e8 }, tab); asked.length = 0; await app(); await until(`document.querySelector('#getelinor button')`, 60000); assert.equal(pieces(), 0, 'nothing is fetched before the press'); await js(`(document.querySelector('#getelinor button').click(),1)`); 
  assert(await until(`/room/.test(document.getElementById('getelinor')?.textContent ?? '')`, 60000), `room: ${await line()}`); console.log(`with little room: ${await line()}`); await cdp.send('Storage.overrideQuotaForOrigin', { origin: at.slice(0, -1) }, tab);
  // after one press, and going on by itself after the tab is closed part way
  await cdp.send('Page.navigate', { url: 'about:blank' }, tab); await new Promise((r) => setTimeout(r, 1500)); await cdp.send('Storage.clearDataForOrigin', { origin: at.slice(0, -1), storageTypes: 'all' }, tab);
  t = Date.now(); asked.length = 0; await app(); await until(`document.querySelector('#getelinor button')`, 60000); assert.equal(pieces(), 0, 'nothing is fetched before the press'); await js(`(document.querySelector('#getelinor button').click(),1)`); assert(await until(`/: [3-9][0-9]%/.test(document.getElementById('getelinor')?.textContent ?? '')`, 600000), `part way: ${await line()}`);
  console.log(`after the press: ${await line()}, ${pieces()} pieces asked; the tab is closed`);
  await cdp.send('Page.navigate', { url: 'about:blank' }, tab); await new Promise((r) => setTimeout(r, 1500)); asked.length = 0;
  await app(); for (const end = Date.now() + 900000; !(await js(`import('/native/store.mjs').then((m) => m.installed()).then(Boolean)`)); await new Promise((r) => setTimeout(r, 1000))) assert(Date.now() < end, `fetched: ${await line()}`);
  await new Promise((r) => setTimeout(r, 1500)); assert.equal(await line(), '');
  const total = new Set(Object.values(made.files).flatMap((f) => f.pieces)).size; console.log(`opened again: ${pieces()} of ${total} pieces asked; all of it here ${((Date.now() - t) / 1000).toFixed(0)} s after it first began`); assert(pieces() < total * 0.8, 'what was whole is not fetched again');
  peak = 0;
  for (const [q, want] of [['Mia is a baker.', 'You told me'], ['Is Mia a baker?', 'Yes. It follows']]) {
    await js(`(()=>{const t=document.getElementById('cq');t.value=${JSON.stringify(q)};t.dispatchEvent(new Event('input'));askSend();return 1})()`);
    assert(await until(`document.getElementById('cmsgs').textContent.includes(${JSON.stringify(want)})`, 200000), `${q}: ${await js(`document.getElementById('cmsgs').textContent.slice(-400)`)}`);
    await until(`!document.getElementById('csend')||!asking`, 30000);
    console.log(`  in AI Chat: ${q} -> ${want}…`);
  }
  console.log(`in the app: renderer peak ${peak.toFixed(0)} MB`);
  if (process.env.SHOT) fs.writeFileSync(process.env.SHOT, Buffer.from((await cdp.send('Page.captureScreenshot', { format: 'png' }, tab)).data, 'base64'));
  clearInterval(watch);
  const differ = (mine, theirs, asked) => asked.filter((q, i) => { const same = JSON.stringify(mine[i]) === JSON.stringify(theirs[i]); if (!same) console.log(' differs:', q, JSON.stringify(mine[i]).slice(0, 400), '\n   node:', JSON.stringify(theirs[i]).slice(0, 400)); return !same; }).length;
  const d1 = differ(first, node.first, EVERYDAY), d2 = differ(again, node.again, [AGAIN]);
  console.log(`same as Node: ${EVERYDAY.length - d1}/${EVERYDAY.length}, after a reload ${1 - d2}/1`);
  assert.equal(d1 + d2, 0);
} catch (e) { failed = true; console.error(String(e.stack ?? e).slice(0, 2500)); }
finally { chrome?.process.kill(); server?.close(); await new Promise((r) => setTimeout(r, 500)); fs.rmSync(tmp, { recursive: true, force: true }); }
process.exit(failed ? 1 : 0);
