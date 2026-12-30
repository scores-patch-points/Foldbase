// load.mjs: what would show it wrong: everything starting at once; a line that never moves; someone let in before their turn; more started when the person already feels it; a dead program holding a place; a command's words kept.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { makeLoad, noticed, gapOf, whatOf, LEARNED } from '../load.mjs';

const ends = []; test.after(() => { for (const d of ends) fs.rmSync(d, { recursive: true, force: true }); });
const temp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'load-')); ends.push(d); return d; }, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), wait = () => sleep(5);
const usual = (dir, l) => { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'usual.json'), JSON.stringify(l)); }, calm = Array.from({ length: 40 }, (_, i) => 30 + i / 10);
test('a difference is what is slower than this device is by itself, and not known before it was timed', () => { assert.equal(noticed(99, calm.slice(0, LEARNED - 1)), null); assert.equal(noticed(33, calm), false); assert.equal(noticed(45, calm), true); });
test('it looks seldom when turns are long, often when they are short, and at little cost', () => { assert.ok(gapOf({ cost: 1, usual: 600_000 }) > gapOf({ cost: 1, usual: 10_000 })); assert.equal(gapOf({ cost: 50, usual: 1 }), 5000); });
test('more start while nobody would notice, none when they would, one always; and in order', async () => {
  const dir = temp(); usual(dir, calm); let feel = 31, on = 0, most = 0; const began = [];
  const one = async (i) => { const l = makeLoad({ dir, sense: async () => feel, cores: 8, wait }), done = await l.turn(`job ${i}`); began.push(i); on++; most = Math.max(most, on); if (on >= 3) feel = 60; await sleep(120); on--; if (on < 3) feel = 31; done(); };
  const all = []; for (let i = 0; i < 9; i++) { all.push(one(i)); await sleep(3); } await Promise.all(all); assert.equal(most, 3); assert.deepEqual(began, [...Array(9).keys()]);
  feel = 99; const l = makeLoad({ dir, sense: async () => feel, cores: 8, wait }); (await l.turn('x'))(); assert.deepEqual(l.show(), { running: [], line: [] });
});
test('before the device is known, a quarter of its processors', async () => {
  const dir = temp(); let on = 0, most = 0; await Promise.all(Array.from({ length: 6 }, async (_, i) => { await sleep(i * 3); const done = await makeLoad({ dir, sense: async () => 30, cores: 8, wait, calm: () => true }).turn('x'); on++; most = Math.max(most, on); await sleep(60); on--; done(); })); assert.equal(most, 2);
});
test('a program that is gone holds no place, and only the program and its file are kept of a command', async () => {
  const dir = temp(), dead = new Set([7]), l = (pid) => makeLoad({ dir, pid, sense: async () => 30, cores: 1, wait, live: (p) => !dead.has(p) }); dead.clear(); await l(7).turn('node a.mjs --password hunter2'); const files = fs.readdirSync(path.join(dir, 'running')); assert.equal(fs.readFileSync(path.join(dir, 'running', files[0]), 'utf8').includes('hunter2'), false);
  let got = false; const p = l(8).turn('y').then((d) => { got = true; return d; }); await sleep(60); assert.equal(got, false); dead.add(7); (await p)();
});
test('real programs: four at once on a quarter of this device, each ends as its command did, and one inside another does not wait for itself', async () => {
  const dir = temp(), log = path.join(dir, 'log'), me = fileURLToPath(new URL('../load.mjs', import.meta.url)), run = (cmd) => new Promise((r) => { const c = spawn(process.execPath, [me, '--', cmd], { env: { ...process.env, HYPHAE_LOAD_DIR: dir, HYPHAE_TURN: '' }, stdio: 'ignore' }); c.on('close', r); });
  const codes = await Promise.all([0, 3, 0, 5].map((c) => run(`echo + >> ${log}; sleep 0.5; echo - >> ${log}; exit ${c}`))); assert.deepEqual(codes, [0, 3, 0, 5]); let n = 0, most = 0; for (const x of fs.readFileSync(log, 'utf8').trim().split('\n')) { n += x === '+' ? 1 : -1; most = Math.max(most, n); } assert.ok(most <= Math.max(1, Math.floor(os.cpus().length / 4)), `${most}`);
  assert.equal(await run(`${process.execPath} ${me} -- 'exit 4'`), 4);
});
test('a crowded hour is not learned as usual, and one at a time runs in it while the device is not known', async () => {
  const dir = temp(), l = (calm) => makeLoad({ dir, sense: async () => 90, cores: 8, wait, calm: () => calm }); (await l(false).turn('x'))(); assert.equal(fs.existsSync(path.join(dir, 'usual.json')), false); assert.equal(await l(false).room(1), false); assert.equal(await l(false).room(0), true);
  (await l(true).turn('x'))(); assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'usual.json'), 'utf8')), [90]); assert.equal(await l(true).room(1), true); assert.equal(await l(true).room(2), false);
});
test('no word of a command that could be a password is kept', () => {
  for (const [c, w] of [['mysql -psecret db', 'mysql'], ['KEY=secret node --test a/b.test.mjs secret', 'node b.test.mjs'], ['cd /secret && npm test', 'npm'], ['"/my secret/x" y', 'a command'], ["sh -c 'secret.sh'", 'sh'], ['/usr/bin/python3 -m pytest secret', 'python3']]) assert.equal(whatOf(c), w);
});
test('for work that waits elsewhere: room for one more while nobody would notice, none while somebody waits in the line here or the device is crowded, and what runs holds a place all can see', async () => {
  const dir = temp(); usual(dir, calm); let feel = 31, still = true; const o = { dir, sense: async () => feel, cores: 8, wait, calm: () => still }, l = makeLoad(o), look = async () => { l.spare(); await sleep(20); return l.spare(); };
  assert.equal(l.spare(), 0, 'nothing before it has looked'); await sleep(20); assert.equal(l.spare(), 1); let end; const run = l.placed({ name: 'run', v: 1, run: () => new Promise((r) => { end = r; }) }).run({}); assert.equal(l.spare() - 1, 0, 'one began: no more until it has looked again');
  assert.deepEqual(makeLoad(o).show().running.map((x) => x.what), ['run (from a device)']); assert.equal(await look(), 2); feel = 90; end('ok'); assert.equal(await run, 'ok'); assert.equal(makeLoad(o).show().running.length, 0);
  still = false; assert.equal(await look(), 0, 'crowded, though nothing of the line runs'); still = true; const other = l.begin('x'); assert.equal(await look(), 1, 'the person would notice another'); other();
  feel = 31; const held = await makeLoad({ ...o, cores: 1 }).turn('a'), waits = makeLoad({ ...o, cores: 1 }).turn('b'); await sleep(20); assert.equal(await look(), 0, 'the line here goes first'); held(); (await waits)();
});
