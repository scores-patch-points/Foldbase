// native-elinor.mjs: her own chat door (chat.mjs --turns), parts and dictionary door, unchanged, in the workers of a phone-sized headless Chrome; the eight everyday sayings held against the same install under Node.
// INSTANCE=<a COPY of an installed Elinor, started once> node app/e2e/native-elinor.mjs     (no INSTANCE: says so and exits 0)
import http from 'node:http'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { fileURLToPath, pathToFileURL } from 'node:url'; import { execSync, spawn } from 'node:child_process'; import { createInterface } from 'node:readline'; import assert from 'node:assert';
import { CHROME, launch, connect, openTab } from './chrome.mjs';
import { EVERYDAY } from '../native/sayings.mjs';
const INST = process.env.INSTANCE && fs.realpathSync(process.env.INSTANCE), APP = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
if (!INST || !CHROME) { console.log('native-elinor: no INSTANCE or no Chrome, not run'); process.exit(0); }
assert(!/\/nexus\/elinor-whole$/.test(INST), 'give a copy, not the install');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'native-elinor-')), PORT = '11476', door = `http://127.0.0.1:${PORT}`;
const env0 = JSON.parse(fs.readFileSync(path.join(INST, 'run/env.json'), 'utf8')); assert(env0.PANINI_HOME.startsWith(INST), 'run/env.json names another folder: start the copy first');
const hubDir = () => { fs.rmSync(path.join(INST, 'run/hub'), { recursive: true, force: true }); fs.mkdirSync(path.join(INST, 'run/hub/chatter'), { recursive: true }); };

// 1. under Node
async function underNode() {
  hubDir(); const env = { PATH: process.env.PATH, HOME: path.join(INST, 'home'), TMPDIR: process.env.TMPDIR, ELINOR_DOOR: door, INSTANCE_ROOT: INST, KHORA_COMPILED_DIR: path.join(INST, 'home/.khora/compiled') }; // what is compiled from the files is made once, here, and comes with them
  const d = spawn('node', [path.join(INST, 'parts/janus/native/organs/hyperlexicon/door.mjs'), '--bin', path.join(INST, 'data/hyperlexicon'), '--layer', path.join(INST, 'wiktionary/layer.jsonl'), '--port', PORT], { env, stdio: 'ignore' });
  for (let i = 0; i < 100 && !(await fetch(door + '/v1/hyperlexicon').then((r) => r.ok).catch(() => false)); i++) await new Promise((r) => setTimeout(r, 100));
  const c = spawn('node', [path.join(INST, 'chat.mjs'), '--turns'], { env, stdio: ['pipe', 'pipe', 'inherit'] }), replies = []; let i = 0, cur = [];
  for await (const l of createInterface({ input: c.stdout })) { const x = JSON.parse(l); if (x.ready || x.end) { if (x.end) { replies.push(cur); cur = []; } if (i < EVERYDAY.length) c.stdin.write(JSON.stringify({ id: 'm', text: EVERYDAY[i++] }) + '\n'); else c.stdin.end(); } else if (!x.looking && !x.reading) cur.push(x); }
  d.kill(); return replies;
}

// 2. the files, served as they are but for the names a browser cannot follow
const manifest = {}, times = {};
const walk = (d) => { for (const e of fs.readdirSync(path.join(INST, d), { withFileTypes: true })) { const p = d ? `${d}/${e.name}` : e.name; if (e.name === '.git' || /^(parts\/Zenodotus\/\d\d-|data\/library-index|data\/reads|run\/hub|was|next)/.test(p)) continue; if (e.isDirectory()) walk(p); else if (e.isFile()) { const st = fs.statSync(path.join(INST, p)); manifest['/inst/' + p] = st.size; times['/inst/' + p] = st.mtimeMs; } } };
const NODE = { 'dns/promises': 'dns', fs: 'rfs', 'fs/promises': 'fsp', worker_threads: 'worker_threads', util: 'util', perf_hooks: 'perf_hooks', net: 'net', path: 'path', url: 'url', os: 'os', crypto: 'crypto', zlib: 'rzlib', child_process: 'rchild', readline: 'readline', http: 'http', module: 'module', events: 'events' };
const rewrite = (src, p) => src.replace(/^#![^\n]*/, '')
  .replace(/(\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(["'])(?:node:)?(dns\/promises|fs\/promises|fs|path|url|os|crypto|zlib|child_process|readline|http|module|events|worker_threads|util|perf_hooks|net)\2/g, (_, a, q, m) => `${a}${q}/native/node/${NODE[m]}.mjs${q}`)
  .replace(/\bimport\.meta\.url\b/g, JSON.stringify('file://' + p))
  .replace(/(?<![.\w])import\s*\(/g, '__import(') + '\nfunction __import(x) { return import(String(x).replace(/^file:\\/\\//, "")); }\n';
const serve = (req, res) => {
  const u = new URL(req.url, 'http://x'), p = decodeURIComponent(u.pathname), head = { 'cross-origin-opener-policy': 'same-origin', 'cross-origin-embedder-policy': 'require-corp', 'cache-control': 'no-store' };
  if (p === '/') return res.writeHead(200, { ...head, 'content-type': 'text/html' }).end('<!doctype html><meta name="viewport" content="width=device-width">');
  if (p === '/times.json') return res.writeHead(200, { ...head, 'content-type': 'application/json' }).end(JSON.stringify(times));
  if (p === '/manifest.json') return res.writeHead(200, { ...head, 'content-type': 'application/json' }).end(JSON.stringify(manifest));
  const ours = p.startsWith('/native/') || p.startsWith('/vendor/'), file = ours ? path.join(APP, path.normalize(p)) : p in manifest ? INST + p.slice(5) : null;
  if (!file || !fs.existsSync(file)) { if (process.env.DEBUG) console.error('404', p); return res.writeHead(404, head).end(); }
  const code = /\.[cm]?js$/.test(p) && !u.searchParams.has('raw');
  res.writeHead(200, { ...head, 'content-type': code ? 'text/javascript' : 'application/octet-stream' });
  if (!code) return fs.createReadStream(file).pipe(res);
  const src = fs.readFileSync(file, 'utf8'); res.end(ours ? src : rewrite(src, p));
};

let chrome, server, failed = false;
try {
  const native = await underNode(); console.log(`node: ${native.length} sayings answered`);
  hubDir(); walk('');
  server = http.createServer(serve); await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const venv = Object.fromEntries(Object.entries(env0).map(([k, v]) => [k, v.replaceAll(pathToFileURL(INST).href, 'file:///inst').replaceAll(INST, '/inst').replace(/http:\/\/127\.0\.0\.1:\d+/, door)]));
  manifest['/inst/run/env.json'] = 0; const envText = JSON.stringify(venv);
  const inner = server.listeners('request')[0]; server.removeAllListeners('request');
  server.on('request', (req, res) => (req.url.startsWith('/inst/run/env.json') ? res.writeHead(200, { 'cross-origin-resource-policy': 'same-origin' }).end(envText) : inner(req, res)));
  manifest['/inst/run/env.json'] = Buffer.byteLength(envText);
  chrome = await launch(path.join(tmp, 'profile'));
  const cdp = await connect(chrome.version.webSocketDebuggerUrl), tab = await openTab(cdp);
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 3, mobile: true }, tab);
  // twice: the first start also fetches what it reads, the second finds it on the device
  let peak = 0, replies; const js = (expression) => cdp.send('Runtime.evaluate', { awaitPromise: true, returnByValue: true, expression }, tab).then((r) => r.result.value);
  for (const which of ['first', 'second']) {
  peak = 0; replies = [];
  await cdp.send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/` }, tab);
  await new Promise((r) => setTimeout(r, 500));
  const watch = setInterval(() => { for (const l of execSync('ps -axo rss=,command=', { encoding: 'utf8', maxBuffer: 1 << 26 }).split('\n')) if (l.includes(tmp) && l.includes('--type=renderer')) { const mb = parseInt(l, 10) / 1024; peak = Math.max(peak, mb); if (process.env.TIMELINE) process.stderr.write(`rss ${mb.toFixed(0)}\n`); } }, 250);
  const t0 = Date.now();
  await js(`(async () => {
    const manifest = await (await fetch('/manifest.json')).json();
    const kernel = new Worker('/native/kernel.mjs', { type: 'module' }); kernel.postMessage({ manifest, times: await (await fetch('/times.json')).json() });
    globalThis.lines = []; globalThis.errs = []; let buf = '';
    const start = (argv, env) => { const ch = new MessageChannel(), w = new Worker('/native/boot.mjs', { type: 'module' }); kernel.postMessage({ port: ch.port1 }, [ch.port1]); w.postMessage({ port: ch.port2, env, argv }, [ch.port2]);
      w.onmessage = ({ data: m }) => { if (m.t === 'out') { buf += m.s; for (let i; (i = buf.indexOf('\\n')) >= 0; buf = buf.slice(i + 1)) lines.push(buf.slice(0, i)); } else if (m.t === 'err') errs.push(m.s); else if (m.t === 'crash') errs.push('CRASH ' + m.why); else if (m.t === 'exit') errs.push('EXIT ' + m.code); }; w.onerror = (e) => errs.push('CRASH ' + e.message); return w; };
    const env = { PATH: '/bin', HOME: '/inst/home', ELINOR_DOOR: '${door}', INSTANCE_ROOT: '/inst', KHORA_COMPILED_DIR: '/inst/home/.khora/compiled' };
    globalThis.door = start(['node', '/inst/parts/janus/native/organs/hyperlexicon/door.mjs', '--bin', '/inst/data/hyperlexicon', '--layer', '/inst/wiktionary/layer.jsonl', '--port', '${PORT}'].map(String), env);
    globalThis.startChat = () => (globalThis.chat = start(['node', '/inst/chat.mjs', '--turns'], env));
  })()`);
  const wait = async (pred, ms, what) => { for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) { const s = await js(`({ lines, errs })`); const got = pred(s); if (got !== undefined) return got; const bad = s.errs.find((e) => e.startsWith('CRASH') || e.startsWith('EXIT')); if (bad) throw new Error(`${what}: ${s.errs.join('').slice(-1500)}`); } const s = await js(`({ lines, errs })`); throw new Error(`${what} did not come: ${s.errs.join('').slice(-1500)}`); };
  await new Promise((r) => setTimeout(r, 3000)); await js('startChat(), 1');
  await wait((s) => (s.lines.some((l) => l.includes('"ready"')) ? true : undefined), 90000, 'ready');
  console.log(`ready in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  for (const text of EVERYDAY) {
    const from = await js('lines.length'), t = Date.now();
    await js(`chat.postMessage({ t: 'in', s: ${JSON.stringify(JSON.stringify({ id: 'm', text }) + '\n')} }), 1`);
    const got = await wait((s) => (s.lines.slice(from).some((l) => l === '{"end":true}') ? s.lines.slice(from).map((l) => JSON.parse(l)).filter((x) => !x.end && !x.looking && !x.reading) : undefined), 150000, text);
    replies.push(got); console.log(`  [peak ${peak.toFixed(0)}] ${((Date.now() - t) / 1000).toFixed(1)} s  ${text}  ${JSON.stringify(got[0] ?? null).slice(0, 110)}`);
  }
  if (process.env.MEMORY) console.log(await js(`performance.measureUserAgentSpecificMemory().then((m) => m.breakdown.filter((b) => b.bytes > 5e6).map((b) => (b.bytes / 1e6).toFixed(0) + ' MB ' + b.types.join('+') + ' ' + b.attribution.map((a) => a.url.replace(location.origin, '') + ' ' + (a.scope ?? '')).join()).join('\\n') + '\\ntotal ' + (m.bytes / 1e6).toFixed(0), (e) => String(e))`));
  if (process.env.DEBUG) console.log((await js('errs.join("")')).slice(0, 4000));
  clearInterval(watch); console.log(`${which} start: renderer peak ${peak.toFixed(0)} MB`); hubDir(); await cdp.send('Page.navigate', { url: 'about:blank' }, tab); await new Promise((r) => setTimeout(r, 1500));
  }
  const same = replies.filter((r, i) => JSON.stringify(r) === JSON.stringify(native[i])).length;
  console.log(`same as Node: ${same}/${EVERYDAY.length}, renderer peak ${peak.toFixed(0)} MB`);
  replies.forEach((r, i) => { if (JSON.stringify(r) !== JSON.stringify(native[i])) console.log(' differs:', EVERYDAY[i], JSON.stringify(r).slice(0, 400), '\n   node:', JSON.stringify(native[i]).slice(0, 400)); });
  assert.equal(same, EVERYDAY.length);
} catch (e) { failed = true; console.error(String(e.message ?? e).slice(0, 2500)); }
finally { chrome?.process.kill(); server?.close(); await new Promise((r) => setTimeout(r, 500)); fs.rmSync(tmp, { recursive: true, force: true }); }
process.exit(failed ? 1 : 0);
