// Storage of one's own, connected the way a person would, in a real Chrome: the Storage page, a bucket, Azure, and the real rclone (RCLONE=<path>; that part is skipped without one). The bucket and Azure are stand-ins on this
// computer that let a page in only as the setup commands say, and hold what arrives, so that what the one who runs them could read can be looked at.
//   node app/e2e/own-storage.mjs        (SHOTS=<folder> keeps pictures; CHROME=<path>; skips without one)
import http from 'node:http';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, rm, writeFile, readdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CHROME, launch, connect, openTab } from './chrome.mjs';
import { startRelay } from '../relay.mjs';
import { signV4 } from '../inbox-storage.mjs';

if (!CHROME) { console.log('skipped: no Chrome found. Set CHROME=/path/to/chrome to run this.'); process.exit(0); }
const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..'), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((res, rej) => { const s = net.createServer(); s.once('error', rej); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
async function waitFor(fn, what, ms = 40_000) { const end = Date.now() + ms; let last; while (Date.now() < end) { try { last = await fn(); if (last) return last; } catch (e) { last = e.message; } await sleep(150); } throw new Error(`waited for ${what}: ${last}`); }
let failed = 0; const ok = (name, pass, detail = '') => { if (!pass) failed++; console.log(`${pass ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`); };

const dir = await mkdtemp(path.join(tmpdir(), 'e2e-own-')), shots = process.env.SHOTS, closers = []; let seen;
try {
  const port = await freePort(), origin = `http://localhost:${port}`;
  const serve = (held, handler, allowed) => new Promise((ok2) => { const s = http.createServer(async (req, res) => {
    const c = []; for await (const x of req) c.push(x); const u = new URL(req.url, 'http://x'), from = req.headers.origin === held.letIn;
    const say = (code, b = '') => { res.writeHead(code, from ? { 'access-control-allow-origin': held.letIn } : {}); res.end(b); };
    if (req.method === 'OPTIONS') { if (!from) return say(403); res.writeHead(200, { 'access-control-allow-origin': held.letIn, 'access-control-allow-methods': 'GET, PUT, DELETE', 'access-control-allow-headers': allowed }); return res.end(); }
    handler(req, u, Buffer.concat(c), say);
  }); s.listen(0, '127.0.0.1', () => { closers.push(() => s.close()); ok2(`http://127.0.0.1:${s.address().port}`); }); });
  const bucket = { files: new Map(), letIn: null }, box = { files: new Map(), letIn: origin };
  const s3 = await serve(bucket, async (req, u, body, say) => {
    const at = req.headers['x-amz-date'], d = at && new Date(at.replace(/^(....)(..)(..T..)(..)(.*)$/, '$1-$2-$3:$4:$5'));   // regex-ok: date format
    const want = d && (await signV4({ method: req.method, url: `http://${req.headers.host}${req.url}`, headers: { 'x-amz-content-sha256': req.headers['x-amz-content-sha256'] }, accessKey: 'KEYID', secretKey: 'right-secret', region: 'eu-1', service: 's3', date: d })).authorization;
    if (!want || want !== req.headers.authorization) return say(403);
    if (u.searchParams.has('list-type')) return say(200, [...bucket.files.keys()].filter((k) => k.startsWith(u.searchParams.get('prefix'))).map((k) => `<Key>${k}</Key>`).join(''));
    const k = u.pathname.slice('/box/'.length); if (req.method === 'PUT') { bucket.files.set(k, body); return say(200); } if (req.method === 'DELETE') { bucket.files.delete(k); return say(204); } return bucket.files.has(k) ? say(200, bucket.files.get(k)) : say(404);
  }, 'authorization, content-type, x-amz-content-sha256, x-amz-date');
  const az = await serve(box, (req, u, body, say) => {
    if (u.searchParams.get('sig') !== 'good') return say(403); if (u.searchParams.get('comp') === 'list') return say(200, [...box.files.keys()].filter((k) => k.startsWith(u.searchParams.get('prefix'))).map((k) => `<Name>${k}</Name>`).join(''));
    const k = u.pathname.slice('/box/'.length); if (req.method === 'PUT') { box.files.set(k, body); return say(201); } if (req.method === 'DELETE') return say(box.files.delete(k) ? 202 : 404); return box.files.has(k) ? say(200, box.files.get(k)) : say(404);
  }, '*');
  const relay = await startRelay({ port: 0, limits: { poolBytes: 3e6 } }); closers.push(() => relay.close());
  const app = spawn(process.execPath, ['app/serve.mjs', String(port)], { cwd: APP, stdio: 'ignore', env: { ...process.env, EODB_NO_BRIDGES: '1' } }); closers.push(() => app.kill());
  await waitFor(async () => (await fetch(`${origin}/`)).ok, 'the app server');
  const c = await launch(dir); closers.push(() => c.process.kill()); const cdp = await connect(c.version.webSocketDebuggerUrl), tab = await openTab(cdp), errors = [];
  cdp.on((m) => { if (m.method === 'Page.javascriptDialogOpening') { console.log('a box opened:', m.params.message); void cdp.send('Page.handleJavaScriptDialog', { accept: true }, tab); } if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails?.exception?.description || m.params.exceptionDetails?.text); });
  await cdp.send('Runtime.enable', {}, tab); await cdp.send('Page.enable', {}, tab);
  const size = (width, height, mobile) => cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile }, tab); await size(390, 800, true);
  const run = async (expression) => { const r = await Promise.race([cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true }, tab), sleep(30_000).then(() => { throw new Error('the page did not answer: ' + expression.slice(0, 90)); })]); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; };
  const text = () => run('document.body.innerText'), shot = async (n) => { if (!shots) return; await mkdir(shots, { recursive: true }); await writeFile(path.join(shots, n), Buffer.from((await cdp.send('Page.captureScreenshot', { format: 'png' }, tab)).data, 'base64')); };
  seen = async () => { await shot('own-failed.png'); console.log((await text()).slice(-700), errors); };
  const press = (sel) => run(`document.querySelector(${JSON.stringify(sel)}).click()`), fill = (o) => run(`(() => { const f = [...document.querySelectorAll('form.sheet')].pop(), v = ${JSON.stringify(o)}; for (const k in v) f.elements[k].value = v[k]; f.dispatchEvent(new Event('input')); f.requestSubmit(); })()`);
  const said = () => run(`[...document.querySelectorAll('[data-say]')].pop()?.textContent || ''`);
  await cdp.send('Page.navigate', { url: `${origin}/` }, tab);
  await waitFor(() => run('typeof ENGINE !== "undefined" && !!ENGINE && !!ENGINE.big && typeof D !== "undefined" && !!D && !!window.EODB_BIG'), 'the app');
  await run('(async () => { if (UNSAVED) await keepNow(); })()'); await sleep(800); await waitFor(() => run('!UNSAVED && !!ENGINE'), 'a saved space');
  await run(`(async () => { await ENGINE.addRoute('relay:${relay.url}', []); await poolKeep(); await ENGINE.syncOnce(); await poolAsk(); })()`);
  await run('closeM(); openStorage(); 1'); await waitFor(async () => /WHERE FILES GO/i.test(await text()), 'the Storage page');
  await waitFor(async () => /all your devices/.test(await text()), 'what is used'); ok('the Storage page says how much of the shared space is used, all devices together', /of 2\.9 MB/.test(await text()), (await text()).match(/[\d.]+ \w+ of 2\.9 MB/)?.[0]); await shot('own-1-storage.png');

  // a bucket: refused while it lets no page in, then with a wrong key, then connected
  await run('void cloudAdd()'); await waitFor(async () => /Where should files go/.test(await text()), 'the question'); await shot('own-2-where.png'); await press('.whover [data-kind="cloud"]');
  await waitFor(async () => /Cloudflare R2/.test(await text()), 'the services'); await shot('own-3-services.png');
  const wide = () => run('document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll(".whover .sheet")].every((s) => s.scrollWidth <= s.clientWidth + 1)'); ok('nothing scrolls sideways on a phone', await wide());
  ok('every service can be pressed with a thumb', await run('[...document.querySelectorAll("[data-service]")].every((b) => b.getBoundingClientRect().height >= 44)'));
  await press('[data-service="aws"]'); await run(`(() => { const f = [...document.querySelectorAll('form.sheet')].pop(); f.elements.region.value = 'eu-central-1'; f.elements.bucket.value = 'my-foldbase'; f.elements.secretKey.value = 'hush'; f.dispatchEvent(new Event('input')); f.querySelector('details').open = true; })()`);
  const cmd = await run(`document.querySelector('form.sheet pre').textContent`); ok('AWS: commands that make a bucket and a key for it alone, without what is secret', cmd.includes('arn:aws:s3:::my-foldbase/foldbase-big/*') && cmd.includes(origin) && !cmd.includes('hush')); ok('and they fit the screen', await wide()); await shot('own-4-aws.png');
  await run(`[...document.querySelectorAll('form.sheet [data-no]')].pop().click()`); await press('[data-service="s3"]');
  const good = { endpoint: s3, region: 'eu-1', bucket: 'box', accessKey: 'KEYID', secretKey: 'right-secret' };
  await fill(good); await waitFor(async () => /lets this page in/.test(await said()), 'the refusal'); ok('a bucket that does not let the page in: said, and what was typed stays', await run(`[...document.querySelectorAll('form.sheet')].pop().elements.bucket.value`) === 'box'); await shot('own-5-refused.png');
  bucket.letIn = origin; await fill({ ...good, secretKey: 'wrong' }); await waitFor(async () => /refused/.test(await said()), 'the wrong key'); ok('a wrong key: said', true, await said());
  await fill(good); await waitFor(() => run(`!document.querySelector('.whover') && ENGINE.big.places().some((p) => p.kind === 's3')`), 'the bucket'); ok('connected, and the try left nothing behind', bucket.files.size === 0);

  // what goes there
  const secret = 'the fox is under the third stone. ';
  await run(`(async () => { goSection('files'); await addFiles([new File([${JSON.stringify(secret)}.repeat(900000)], 'where-the-fox-is.txt', { type: 'text/plain' })]); })()`);
  await waitFor(() => run('ENGINE.big.files().length === 1 && ENGINE.big.files()[0].places.size === 1'), 'the file to be stored', 60_000);
  const all = (m) => Buffer.concat([...m].flatMap(([k, b]) => [Buffer.from(`${k}\n`), b])).toString('latin1'), readable = (t) => ['the fox is', 'third stone', 'where-the-fox', 'text/plain'].some((x) => t.includes(x));   // whole phrases: three letters turn up by chance in this many random bytes
  ok('(the search finds them where they are not locked)', readable(secret) && readable('where-the-fox-is.txt'));
  ok('a large file is in the bucket, and whoever runs it can read neither the file nor its name', bucket.files.size > 0 && !readable(all(bucket.files)), `${bucket.files.size} pieces`);
  ok('and it opens here', await run(`(async () => { const f = await ENGINE.big.open(ENGINE.big.files()[0].hash); return new TextDecoder().decode(await f.read(0, 34)); })()`) === secret);
  // a file the shared space has no room for, far under the size of a large one
  await run('poolAsk()'); await run(`(async () => { const b = new Uint8Array(1.6e6); for (let i = 0; i < b.length; i += 65536) crypto.getRandomValues(b.subarray(i, i + 65536)); await addFiles([new File([b], 'no-room.bin')]); })()`);
  await waitFor(() => run(`ENGINE.big.files().some((f) => f.name === 'no-room.bin' && f.places.size === 1)`), 'the one with no room'); ok('what the shared space has no room for goes to one\u2019s own, unasked', true);

  await run(`void chooseCloud('azure')`); await waitFor(() => run(`!!document.querySelector('form.sheet')`), 'Azure'); await fill({ link: `${az}/box?sp=racwdl&sig=good` }); await waitFor(() => run(`ENGINE.big.places().some((p) => p.kind === 'azure')`), 'Azure to be kept');
  await run(`(async () => { const to = ENGINE.big.places().find((p) => p.kind === 'azure').id; await ENGINE.big.copy(ENGINE.big.files().find((f) => f.name !== 'no-room.bin').hash, to); })()`);
  await waitFor(() => run(`ENGINE.big.files().some((f) => f.places.size === 2)`), 'the copy'); ok('a second copy at Azure: locked as well', box.files.size > 0 && !readable(all(box.files)), `${box.files.size} pieces`);

  if (process.env.RCLONE) {
    const held = path.join(dir, 'remote'), at = await freePort(); await mkdir(held); const r = spawn(process.env.RCLONE, ['serve', 'webdav', held, '--config', '/dev/null', '--addr', `127.0.0.1:${at}`, '--user', 'foldbase', '--pass', 'pw', '--allow-origin', origin], { stdio: 'ignore' }); closers.push(() => r.kill());
    await waitFor(async () => (await fetch(`http://127.0.0.1:${at}/`)).status === 401, 'rclone');
    await run(`void chooseCloud(null)`); await waitFor(() => run(`!!document.querySelector('[data-service="rclone"]')`), 'the services'); await press('[data-service="rclone"]'); await fill({ url: `http://127.0.0.1:${at}/`, user: 'foldbase', password: 'pw' });
    await waitFor(() => run(`ENGINE.big.places().some((p) => p.kind === 'webdav')`), 'rclone to be kept'); await run(`(async () => { const to = ENGINE.big.places().find((p) => p.kind === 'webdav').id; await ENGINE.big.copy(ENGINE.big.files().find((f) => f.name === 'no-room.bin' ? false : true).hash, to); })()`);
    await waitFor(() => run(`ENGINE.big.files().some((f) => f.places.size === 3)`), 'the copy through rclone'); const files = (await readdir(held, { recursive: true, withFileTypes: true })).filter((f) => f.isFile()), m = new Map(); for (const f of files) m.set(f.name, await readFile(path.join(f.parentPath || f.path, f.name)));
    ok('through the real rclone, from a page: stored, and locked', m.size > 0 && !readable(all(m)), `${m.size} pieces`);
  } else console.log('skipped: rclone (set RCLONE=/path/to/rclone)');
  // one press says where files go
  await run('openStorage(); 1'); await waitFor(() => run(`document.querySelectorAll('#poolcard [data-place]').length >= 4`), 'the places'); const bucketId = await run(`ENGINE.big.places().find((p) => p.kind === 's3').id`);
  ok('one is marked, the last one added', await run(`[...document.querySelectorAll('#poolcard [aria-checked="true"]')].length`) === 1); ok('each can be pressed with a thumb', await run(`[...document.querySelectorAll('#poolcard [data-place]')].every((b) => b.getBoundingClientRect().height >= 44)`));
  await press(`#poolcard [data-place="${bucketId}"]`); await run(`document.querySelector('#poolcard input[type="checkbox"]').click()`); await shot('own-8-choose.png'); const n = bucket.files.size;
  await run(`addFiles([new File(['a small note'], 'small.txt', { type: 'text/plain' })])`); await waitFor(() => run(`ENGINE.big.files().some((f) => f.name === 'small.txt' && f.places.has('${bucketId}'))`), 'the small file'); ok('small files too: a small one goes to the place chosen', bucket.files.size > n && !readable(all(bucket.files)));
  await press('#poolcard [data-place=""]'); await run(`void addFiles([new File(['another note'], 'here.txt', { type: 'text/plain' })]).then(() => 1), 1`); await waitFor(() => run(`!!document.querySelector('.sheet.where [data-ok]')`), 'the ordinary question'); await press('.sheet.where [data-ok]'); await sleep(1500); ok('back to Foldbase: the next small one goes the ordinary way', await run(`!ENGINE.big.files().some((f) => f.name === 'here.txt') && fold().files.some((f) => f.name === 'here.txt')`));
  ok('the keys are not in the log', !/right-secret|sig=good/.test(await run('JSON.stringify(ENGINE.viewAll())')));
  await run('openStorage(); 1'); await sleep(600); await shot('own-6-connected.png'); await size(1100, 800, false); await sleep(300); await shot('own-7-wide.png');
  ok('no errors on the page', !errors.length, errors.join(' | ').slice(0, 300));
} catch (e) { failed++; console.log('FAIL', e.message); if (seen) await seen().catch(() => {}); }
finally { for (const f of closers.reverse()) try { await f(); } catch { /* gone */ } await sleep(300); await rm(dir, { recursive: true, force: true }).catch(() => {}); }
console.log(failed ? `${failed} failed` : 'all passed'); process.exit(failed ? 1 : 0);
