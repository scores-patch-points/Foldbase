// node-updates.mjs: the real programs that are left running (headless.mjs, `foldbase serve`, and serve.mjs in an installed folder) move to a newer version by themselves, against a stand-in for
// GitHub on this computer.  node app/e2e/node-updates.mjs [headless|cli|serve]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { startGithub, fakeSha } from '../test/github-standin.mjs';

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..'), only = process.argv[2];
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'fb-node-e2e-')), running = [];
let failed = 0;
const ok = (name, yes, more = '') => { console.log(`${yes ? 'ok  ' : 'FAIL'} ${name}${yes || !more ? '' : `: ${more}`}`); if (!yes) failed++; };
const until = async (f, ms = 100000) => { for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 300))) if (await Promise.resolve().then(f).catch(() => false)) return true; return false; };
const freePort = () => new Promise((r) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => r(port)); }); });
const files = execFileSync('git', ['-C', REPO, 'ls-files', '-co', '--exclude-standard', 'app', 'extension', 'package.json'], { encoding: 'utf8' }).trim().split('\n').filter((f) => !/^app\/(test|e2e)\/|\.wasm$/.test(f) && fs.existsSync(path.join(REPO, f)));   // regex-ok: paths
const g = await startGithub(), sha = fakeSha('two'), top = `Foldbase-${sha}`;
g.state.head = sha;
const copy = (name) => { const root = path.join(work, name); for (const f of files) { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.copyFileSync(path.join(REPO, f), path.join(root, f)); } return root; };
copy(top); g.state.archives.set(sha, execFileSync('tar', ['-czf', '-', '-C', work, top], { env: { ...process.env, COPYFILE_DISABLE: '1' }, maxBuffer: 1 << 29 }));   // as GitHub sends it
function start(script, args, more = {}) { const c = spawn(process.execPath, [script, ...args], { env: { ...process.env, ...g.env, HOME: work, ...more }, stdio: ['ignore', 'pipe', 'pipe'] }); running.push(c); c.said = ''; for (const s of [c.stdout, c.stderr]) s.on('data', (d) => { c.said += d; }); return c; }
const ended = (c) => new Promise((r) => { if (c.exitCode !== null) r(c.exitCode); else c.once('exit', r); c.kill('SIGTERM'); });
const now = `now on version ${sha.slice(0, 7)}`;
try {
  if (!only || only === 'headless') {
    const dir = path.join(work, 'node'), c = start(path.join(copy('a'), 'app', 'headless.mjs'), ['--dir', dir, '--passphrase', 'stand-in', '--note', 'kept over an update']);
    ok('headless: moves to the new version', await until(() => c.said.includes(now)), c.said.slice(-600));
    ok('headless: and runs from it', await until(() => c.said.split(now)[1]?.includes('"entries"') || c.said.split(now)[1]?.includes('{')), c.said.slice(-600));
    const { openSpace } = await import('../engine.mjs'), { fsBackend } = await import('../fs-backend.mjs');
    ok('headless: and stays on it', !c.said.includes('did not start'), c.said.slice(-600));
    ok('headless: ends cleanly', await ended(c) === 0, c.said.slice(-300));
    const read = (f) => JSON.parse(fs.readFileSync(path.join(REPO, 'app', 'vendor', f), 'utf8'));
    const space = await openSpace({ name: 'eodb', backend: fsBackend(path.join(dir, 'store')), blobBackend: fsBackend(path.join(dir, 'blobs')), cells: read('pharos/cells.json'), names: read('node-names.json'), passphrase: 'stand-in' });
    ok('headless: what it held is there, once', space.view().filter((e) => e.op === 'ws+' && e.body.name === 'kept over an update').length === 1, JSON.stringify([space.view().length, space.role, c.said.slice(0, 900)])); space.close();
  }
  if (!only || only === 'cli') {
    const port = await freePort(), dir = path.join(work, 'cli'), c = start(path.join(copy('b'), 'app', 'connect', 'cli.mjs'), ['serve', '--dir', dir, '--port', String(port), '--write']);
    const at = `http://127.0.0.1:${port}/openapi.json`;
    ok('foldbase serve: answers', await until(async () => (await fetch(at)).status < 500), c.said.slice(-600));
    ok('foldbase serve: moves to the new version', await until(() => c.said.includes(now)), c.said.slice(-600));
    ok('foldbase serve: and answers again', await until(async () => c.said.split('"listening"').length === 3 && (await fetch(at)).status < 500), c.said.slice(-600));
    ok('foldbase serve: its folder is its own', (fs.statSync(dir).mode & 0o077) === 0);
    ok('foldbase serve: ends cleanly', await ended(c) === 0);
  }
  if (!only || only === 'serve') {
    const root = copy('c'), port = await freePort(); fs.writeFileSync(path.join(root, 'VERSION'), `${fakeSha('one')}\n`); fs.copyFileSync(path.join(root, 'app', 'local', 'update.mjs'), path.join(root, 'update.mjs'));
    const c = start(path.join(root, 'app', 'serve.mjs'), [String(port)]), version = async () => (await (await fetch(`http://127.0.0.1:${port}/version.json`)).json());
    // something only the relay in it holds: a space shared through it, whose maker is then gone
    const { openSpace } = await import('../engine.mjs'), B = await import('../vendor/pharos/browser-store.mjs'), cells = JSON.parse(fs.readFileSync(path.join(REPO, 'app', 'vendor', 'pharos', 'cells.json'), 'utf8'));
    const open = (o) => openSpace({ name: 'eodb', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, extend: [], ...o });
    await until(async () => (await version()).sha); const maker = await open({}), link = await maker.share({ routes: [`relay:http://127.0.0.1:${port}`] }); maker.append('ws+', { id: 'w1', name: 'held only by the relay' }); await maker.settle(); await maker.syncOnce(); maker.close();
    ok('installed serve.mjs: (it was still the old one when the relay was given something)', (await version()).sha === fakeSha('one'));
    ok('installed serve.mjs: moves to the new version, and says which', await until(async () => { const v = await version(); return v.sha === sha && v.installed; }), `${JSON.stringify(await version().catch((e) => e.message))} VERSION ${fs.readFileSync(path.join(root, 'VERSION'), 'utf8').trim()}, asked ${g.state.asks}, fetched ${g.state.downloads}, ${c.exitCode} ${c.said.slice(0, 900)}`);
    const joined = await open({ join: link }); ok('installed serve.mjs: what its relay held is there after the update', await until(async () => { await joined.syncOnce(); return joined.view().some((e) => e.body?.name === 'held only by the relay'); }, 20000)); joined.close();
    await ended(c); ok('installed serve.mjs: stopped for good, nothing of it stays on the disk', !fs.existsSync(path.join(root, '.hold')));
  }
} catch (e) { ok('ran', false, e.stack); }
finally { for (const c of running) if (c.exitCode === null) c.kill('SIGTERM'); await g.close(); fs.rmSync(work, { recursive: true, force: true, maxRetries: 5 }); }
console.log(failed ? `${failed} failed` : 'all passed'); process.exit(failed ? 1 : 0);
