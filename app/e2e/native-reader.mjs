// native-reader.mjs: the real Panini reader in a web worker of a phone-sized headless Chrome, its reading held against the same reader under Node.
// INSTANCE=<a COPY of an installed Elinor, started once> node app/e2e/native-reader.mjs     (no INSTANCE: says so and exits 0)
import http from 'node:http'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { fileURLToPath, pathToFileURL } from 'node:url'; import { execFileSync, execSync } from 'node:child_process'; import assert from 'node:assert';
import { CHROME, launch, connect, openTab } from './chrome.mjs';

const INST = process.env.INSTANCE && fs.realpathSync(process.env.INSTANCE), APP = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
if (!INST || !CHROME) { console.log('native-reader: no INSTANCE or no Chrome, not run'); process.exit(0); }
const TEXTS = ['Mia is a baker.', 'Who built the old temple near the river?', 'Buck whined softly.'];
const env = JSON.parse(fs.readFileSync(path.join(INST, 'run/env.json'), 'utf8')); delete env.HL_DOOR;
assert(env.PANINI_HOME.startsWith(INST), 'run/env.json names another folder: start the copy first');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'native-reader-'));

// 1. under Node: the reading to match, and which files it opens (that list is all the worker is given)
const node = path.join(tmp, 'node.mjs');
fs.writeFileSync(node, `import fs from 'node:fs'; import { syncBuiltinESMExports, registerHooks } from 'node:module'; import { pathToFileURL, fileURLToPath } from 'node:url';
const seen = new Set(), take = (p) => { if (typeof p === 'string' || p instanceof URL) seen.add(p instanceof URL ? fileURLToPath(p) : p); };
for (const n of ['readFileSync', 'openSync', 'existsSync', 'statSync']) { const o = fs[n]; fs[n] = (p, ...a) => { take(p); return o(p, ...a); }; } syncBuiltinESMExports();
registerHooks({ load(u, c, next) { if (u.startsWith('file:')) seen.add(fileURLToPath(u)); return next(u, c); } });
const R = await import(pathToFileURL(process.env.PANINI_HOME + '/reader/reading.js').href), r = await R.rowsOfFor('eng', { reader: 'ours' });
const rows = ${JSON.stringify(TEXTS)}.map((t) => r.rowsOf(t));
process.stdout.write('\\n@@' + JSON.stringify({ rows, seen: [...seen], rss: process.resourceUsage().maxRSS }));`);
const out = execFileSync(process.execPath, [node], { env: { PATH: process.env.PATH, HOME: process.env.HOME, ...env, PHAROS: path.join(tmp, 'hub') }, encoding: 'utf8', maxBuffer: 1 << 27 });
const native = JSON.parse(out.slice(out.lastIndexOf('\n@@') + 3));
const opened = [...new Set(native.seen)].filter((p) => p.startsWith(INST + '/') && fs.existsSync(p) && fs.statSync(p).isFile());
const virt = (p) => '/inst' + p.slice(INST.length), BIG = 50e6;
const big = opened.filter((p) => fs.statSync(p).size > BIG).map((p) => [virt(p), fs.statSync(p).size]);
const files = opened.filter((p) => fs.statSync(p).size <= BIG).map(virt);
const bytes = opened.reduce((s, p) => s + fs.statSync(p).size, 0);
const wenv = Object.fromEntries(Object.entries(env).map(([k, v]) => [k, v.replaceAll(pathToFileURL(INST).href, '/inst').replaceAll(INST, '/inst')]));
wenv.PHAROS = '/inst/run/hub';
console.log(`node: ${opened.length} files, ${(bytes / 1e6).toFixed(0)} MB, peak ${(native.rss / 1024).toFixed(0)} MB`);

// 2. a server of the files as they are; only the names of Node's own modules are pointed at app/native/node
const served = new Set([...files, ...big.map((b) => b[0])]);
const NODE = /(\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(["'])(?:node:)?(fs|path|url|os|crypto|zlib|child_process)\2/g;
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x'), p = decodeURIComponent(u.pathname);
  const head = { 'cross-origin-opener-policy': 'same-origin', 'cross-origin-embedder-policy': 'require-corp', 'cache-control': 'no-store' };
  if (p === '/') return res.writeHead(200, { ...head, 'content-type': 'text/html' }).end('<!doctype html><meta name="viewport" content="width=device-width">');
  const file = p.startsWith('/native/') ? path.join(APP, path.normalize(p)) : served.has(p) ? INST + p.slice(5) : null;
  if (!file || !fs.existsSync(file)) return res.writeHead(404, head).end();
  const type = /\.[cm]?js$/.test(p) ? 'text/javascript' : 'application/octet-stream';
  res.writeHead(200, { ...head, 'content-type': type });
  if (type === 'text/javascript' && !u.searchParams.has('raw')) return res.end(fs.readFileSync(file, 'utf8').replace(/^#![^\n]*/, '').replace(NODE, (_, a, q, m) => `${a}${q}/native/node/${m}.mjs${q}`));
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));

// 3. the phone-sized browser, twice on one profile: the second start finds the pack already kept
let chrome, failed = false;
try {
  chrome = await launch(path.join(tmp, 'profile'));
  const cdp = await connect(chrome.version.webSocketDebuggerUrl);
  for (const turn of ['first start', 'second start']) {
    const tab = await openTab(cdp);
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 3, mobile: true }, tab);
    await cdp.send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/` }, tab);
    await new Promise((r) => setTimeout(r, 500));
    let peak = 0; const watch = setInterval(() => { const rows = execSync('ps -axo pid=,ppid=,rss=,command=', { encoding: 'utf8', maxBuffer: 1 << 26 }).split('\n').filter((l) => l.includes(tmp) && l.includes('--type=renderer')); for (const l of rows) peak = Math.max(peak, +l.trim().split(/\s+/)[2]); }, 250);
    const t = Date.now();
    const got = await cdp.send('Runtime.evaluate', { awaitPromise: true, returnByValue: true, expression: `new Promise((ok) => { const w = new Worker('/native/reader-worker.mjs', { type: 'module' }), all = [];
      w.onmessage = (e) => { all.push(e.data); if (e.data.step === 'done' || e.data.step === 'error') { w.terminate(); ok(all); } }; w.onerror = (e) => ok([...all, { step: 'error', why: e.message + ' ' + e.filename + ':' + e.lineno }]);
      w.postMessage(${JSON.stringify({ files, big, env: wenv, texts: TEXTS })}); })` }, tab);
    clearInterval(watch);
    const steps = got.result.value, err = steps.find((s) => s.step === 'error');
    console.log(`${turn}: ${((Date.now() - t) / 1000).toFixed(1)} s, renderer peak ${(peak / 1024).toFixed(0)} MB;`, steps.filter((s) => s.s !== undefined).map((s) => `${s.step} ${s.s}s`).join(', '));
    assert(!err, err?.why);
    // a file the install has and the worker asked for, but was not given, would change the reading without a word
    const lacked = steps.at(-1).missed.filter((m) => m.startsWith('/inst/') && fs.existsSync(INST + m.slice(5)) && fs.statSync(INST + m.slice(5)).isFile() && !served.has(m));
    if (process.env.MISSED) console.log('asked-for', JSON.stringify(steps.at(-1).missed));
    assert.deepStrictEqual(lacked, [], 'files she asked for were not given');
    const reads = steps.filter((s) => s.step === 'read');
    reads.forEach((r, i) => assert.deepStrictEqual(r.rows, native.rows[i], `"${r.text}" read differently from Node`));
    console.log(`  ${reads.length} sentences read the same as under Node`);
    await cdp.send('Page.navigate', { url: 'about:blank' }, tab);
  }
  cdp.close();
} catch (e) { failed = true; console.error(String(e.message ?? e).slice(0, 1500)); }
finally { chrome?.process.kill(); server.close(); await new Promise((r) => setTimeout(r, 500)); fs.rmSync(tmp, { recursive: true, force: true }); }
process.exit(failed ? 1 : 0);
