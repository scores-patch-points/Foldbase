// work-net.mjs over a real relay, with real spaces. What would show it wrong: work done one after another; a device gone and its work with it; anything of it in the log, or left at the relay; anybody but the person's own heard.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import { joinWork, MARK } from '../work-net.mjs';
import { holds } from '../work-run.mjs';

const shut = await holds();   // '' or why commands are not run on this machine
const cells = JSON.parse(fs.readFileSync(new URL('../vendor/pharos/cells.json', import.meta.url), 'utf8')), ends = []; test.after(async () => { for (const f of ends.reverse()) await f(); });
const wait = (ms, signal) => new Promise((ok, no) => { const t = setTimeout(ok, ms); signal?.addEventListener('abort', () => { clearTimeout(t); no(new Error('called off')); }); });
const net = { busy: 60, calm: 300, together: 10 }, times = { beat: 200, quiet: 1200 };
async function home(n) {
  const relay = await startRelay({ port: 0 }); ends.push(() => relay.close()); const R = [`relay:${relay.url}`];
  const open = async (o = {}) => { const s = await openSpace({ name: 'home', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, ...o }); ends.push(() => s.close()); return s; };
  const first = await open(); await first.share({ routes: R }); await first.settle(); await first.syncOnce(); const all = [first];
  for (let i = 1; i < n; i++) { const s = await open({ join: await first.deviceLink({ routes: R, name: `Device ${i}` }) }); await s.settle(); await s.syncOnce(); all.push(s); }
  for (let k = 0; k < 2; k++) for (const s of all) await s.syncOnce(); return { relay, R, open, all };
}
const kindOf = (who, ran, ms = 300) => ({ name: 'double', v: 1, async run(n, { saved, save, signal }) { ran.push([who, n, saved]); for (let i = saved || 0; i < 4; i++) { await wait(ms / 4, signal); save(i + 1); } return n * 2; } });
const join = async (s, who, ran, o = {}) => { const w = await joinWork(s, { kinds: [kindOf(who, ran, o.ms)], net, times, ...o }); ends.push(() => w.close()); return w; };
const left = (relay) => [...relay.boxes.values()].flatMap((m) => [...m.keys()]).filter((n) => n.startsWith('key/w-') && n !== MARK);

test('three devices share a job at once, nothing of it is in the log, and nothing is left at the relay', async () => {
  const { relay, all } = await home(3), ran = [], ws = []; for (const [i, s] of all.entries()) ws.push(await join(s, i, ran, { ms: 1200 })); const before = all.map((s) => s.view().length);
  const got = await ws[0].put('double@1', [...Array(12).keys()]); assert.deepEqual(got.map((p) => p.out), [...Array(12).keys()].map((n) => n * 2));
  assert.equal(new Set(ran.map((r) => r[0])).size, 3, 'all three did some'); for (const s of all) await s.syncOnce(); assert.deepEqual(all.map((s) => s.view().length), before);
  for (let i = 0; i < 60 && (left(relay).length || ws.some((w) => w.state().under.length)); i++) await wait(100); assert.deepEqual(left(relay), []); assert.deepEqual(ws.map((w) => w.state()), ws.map(() => ({ keeping: [], under: [], doing: [], data: 0 })));
});
test('THE POINT: the device at work is switched off in the middle, and another goes on from where it was', async () => {
  const { all } = await home(3), ran = [], a = await join(all[0], 0, ran, { room: () => 0 }), b = await join(all[1], 1, ran, { ms: 4000 }), p = a.put('double@1', [21]);
  for (let i = 0; i < 100 && a.state().keeping[0]?.understudy === null || !ran.length; i++) await wait(50); await wait(2300); b.close(); const cut = Date.now(); await join(all[2], 2, ran, { ms: 400 });
  assert.deepEqual((await p).map((x) => x.out), [42]); assert.ok(Date.now() - cut < 15_000); assert.equal(ran.at(-1)[0], 2); assert.ok(ran.at(-1)[2] >= 1, `from ${ran.at(-1)[2]}`);
});
test('once somebody else is in the Foldbase nothing is passed on, and what they send is not heard', async () => {
  const { relay, R, open, all } = await home(2), ran = [], a = await join(all[0], 0, ran), b = await join(all[1], 1, ran);
  const friend = await open({ join: await all[0].share({ routes: R }) }); await friend.settle(); await friend.syncOnce(); for (const s of all) await s.syncOnce(); assert.equal(all[0].ownDevices().others.length, 1);
  await wait(400); const had = left(relay).length; ran.length = 0; assert.deepEqual((await a.put('double@1', [1, 2])).map((x) => x.out), [2, 4]); assert.ok(ran.every((r) => r[0] === 0), 'all of it here'); assert.ok(left(relay).length <= had);
  const f = await joinWork(friend, { kinds: [], net, times }); ends.push(() => f.close()); ran.length = 0; const p = f.put('double@1', [5]); p.catch(() => {}); await wait(1500); assert.deepEqual(ran, []);
});

test('THE POINT, with real programs: two headless nodes with --work; one is killed outright in the middle, and the other finishes what it had', async () => {
  const { R, all: [me] } = await home(1), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'work-')); ends.push(() => fs.rmSync(dir, { recursive: true, force: true })); const said = path.join(dir, 'said');
  fs.writeFileSync(path.join(dir, 'kinds.mjs'), `import fs from 'node:fs'; export const kinds = [{ name: 'double', v: 1, async run(n, { saved, save }) { for (let i = saved || 0; i < 12; i++) { fs.appendFileSync(${JSON.stringify(said)}, process.pid + ' ' + n + ' ' + i + '\\n'); await new Promise((r) => setTimeout(r, 700)); save(i + 1); } return n * 2; } }];`);
  const node = async (i) => { const link = await me.deviceLink({ routes: R, name: `Node ${i}` }), c = spawn(process.execPath, [fileURLToPath(new URL('../headless.mjs', import.meta.url)), '--dir', path.join(dir, `n${i}`), '--passphrase', 'test', '--join', link, '--work', path.join(dir, 'kinds.mjs'), '--work-at-once', '1', '--no-update', '--syncMs', '500'], { stdio: 'ignore' }); ends.push(() => c.kill('SIGKILL')); return c; };
  const nodes = [await node(1), await node(2)], w = await join(me, 'me', [], { room: () => 0, times: {}, net: {} }); const own = async (n) => { for (let i = 0; i < 200 && me.ownDevices().own.length < n; i++) { await me.syncOnce(); await wait(100); } }; await own(2); assert.equal(me.ownDevices().own.length, 2);
  const lines = () => (fs.existsSync(said) ? fs.readFileSync(said, 'utf8').trim().split('\n').map((l) => l.split(' ').map(Number)) : []), p = w.put('double@1', [21]); for (let i = 0; i < 600 && lines().length < 9; i++) await wait(100);
  const first = lines()[0][0], cut = Date.now(); nodes.find((c) => c.pid === first).kill('SIGKILL'); assert.deepEqual((await p).map((x) => x.out), [42]);
  const then = lines().find((l) => l[0] !== first); assert.ok(then, 'the other did it'); assert.ok(then[2] >= 3, `it went on from ${then[2]}`); assert.ok(Date.now() - cut < 45_000, `${Date.now() - cut} ms`); console.log(`gone on from step ${then[2]} of 12; done ${Date.now() - cut} ms after the kill`);
});

test('THE POINT, for commands: put in from the command line, run side by side on two nodes with the files they need; one node is killed outright and every run still comes back', { skip: shut || false }, async () => {
  const { R, all: [me] } = await home(1), dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'runs-'))), kids = []; ends.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  const node = async (i) => { const link = await me.deviceLink({ routes: R, name: `Node ${i}` }), at = path.join(dir, `n${i}`), c = spawn(process.execPath, [fileURLToPath(new URL('../headless.mjs', import.meta.url)), '--dir', at, '--passphrase', 'test', '--join', link, '--work-run', '--work-at-once', '2', '--no-update', '--syncMs', '500'], { stdio: ['ignore', 'pipe', 'inherit'] }); let said = ''; c.stdout.on('data', (b) => { said += b; }); ends.push(() => c.kill('SIGKILL')); kids.push(c); for (let k = 0; k < 200 && !said.includes('workRun'); k++) { await me.syncOnce(); await wait(100); } assert.match(said, /"here":true/); return at; };
  const one = await node(1); await node(2); for (let i = 0; i < 100 && me.ownDevices().own.length < 3; i++) { await me.syncOnce(); await wait(100); } await wait(2500);
  const src = path.join(dir, 'src'); fs.mkdirSync(path.join(src, 't'), { recursive: true }); fs.writeFileSync(path.join(src, 'big'), Buffer.alloc(400_000, 'ab')); for (let i = 1; i <= 6; i++) fs.writeFileSync(path.join(src, `t/${i}.mjs`), `import fs from 'node:fs'; const n = fs.readFileSync('big').length; setTimeout(() => console.log(${i} * n), 4000);`);
  const t = Date.now(), c = spawn(process.execPath, [fileURLToPath(new URL('../work-put.mjs', import.meta.url)), '--dir', one, '--files', 't,big', '--each', 't/*.mjs', '--', 'node {}'], { cwd: src, stdio: ['ignore', 'pipe', 'inherit'] }); let out = ''; c.stdout.on('data', (b) => { out += b; });
  setTimeout(() => kids[1].kill('SIGKILL'), 5500); const code = await new Promise((r) => c.on('close', r)); assert.equal(code, 0, out); assert.match(out, /6 of 6 well/); for (let i = 1; i <= 6; i++) assert.ok(out.includes(`\n${i * 400_000}\n`), out); console.log(`6 runs of 4 s, one node killed after 5.5 s: ${Date.now() - t} ms`);
});
