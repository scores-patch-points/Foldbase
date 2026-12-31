// running.mjs, running-ask.mjs, running-ui.mjs. What would show them wrong: a password in what is shown or sent; "unusual" said with too little known; a program said to be fine flagged again; a job that keeps failing not
// noticed, or one that works noticed; a number used again by another program stopped; the system's own parts or this program stopped; anybody but the person's own devices answered.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { makeRunning, gapOf, programOf, normalOf, judge, unusual, rowsOf, between, pause, HOUR } from '../running.mjs';
import { runningKind, runningOn, askRunning, mayAsk } from '../running-ask.mjs';
import { screenHtml, orderFor, COPY } from '../running-ui.mjs';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import { recordAsks, ask } from '../infer.mjs';
import { makeOwnShare } from '../own-share.mjs';

recordAsks(async () => {});
const ends = []; test.after(async () => { for (const f of ends.reverse()) await f(); });
const temp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'running-')); ends.push(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
const row = (o) => ({ pid: 50, ppid: 2, uid: 7, program: 'thing', system: false, elapsed: 100, cpu: 1, memory: 1e6, now: 0.1, started: 1000, ...o });
const hours = (n, program, cpu = 0.2, memory = 2e6) => Array.from({ length: n }, (_, i) => ({ t: i * HOUR, seen: { [program]: [cpu, memory] } }));
const whys = (rows, jobs, log, o = {}) => { const j = judge(rows, jobs, normalOf(log), { uid: 7, offers: new Set(), ...o }); return [Object.fromEntries(j.programs.map((p) => [p.program, p.why])), j.jobs.map((x) => x.job)]; };

test('a program is named without the words after it', () => {
  assert.equal(programOf('/opt/homebrew/bin/node --token=hunter2 /x/y/door.mjs --password hunter2'), 'node door.mjs');
  assert.equal(programOf('python3 -c print("hunter2.py")'), 'python3');
  assert.equal(programOf('curl --header hunter2 https://example.org'), 'curl');
  assert.equal(programOf('/Applications/Brave Browser.app/Contents/Frameworks/X.app/Contents/MacOS/X --key hunter2'), 'Brave Browser');
  assert.equal(rowsOf('  12  1  501  01:00  0:30.00  2048 /usr/bin/thing --secret x\nnot a line')[0].memory, 2048 * 1024);
});

test('unusual is more than ever, and only once enough is known; what the person keeps is never flagged', () => {
  assert.equal(unusual({ n: 18, cpu: 0.2, memory: 1 }, 5, 'cpu'), false); assert.equal(unusual({ n: 19, cpu: 0.2, memory: 1 }, 5, 'cpu'), true); assert.equal(unusual({ n: 19, cpu: 0.2, memory: 1 }, 0.2, 'cpu'), false);
  const loud = [row({ now: 0.9 })];
  assert.equal(whys(loud, [], hours(3, 'thing'))[0].thing, 'new'); assert.equal(whys(loud, [], hours(30, 'thing'))[0].thing, 'unusual'); assert.equal(whys([row({})], [], hours(30, 'thing'))[0].thing, '');
  assert.equal(whys(loud, [], [...hours(30, 'thing'), { t: 31 * HOUR, say: 'keep', of: 'thing' }])[0].thing, 'kept');
});

test('left behind: no parent, no job that holds it, and it offers nothing to anyone', () => {
  const r = [row({ ppid: 1, program: 'node old.mjs' })];
  assert.equal(whys(r, [], [])[0]['node old.mjs'], 'left');
  assert.equal(whys(r, [{ job: 'j', pid: 50, tries: 1, failed: false }], [])[0]['node old.mjs'], 'new');
  assert.equal(whys(r, [], [], { offers: new Set([50]) })[0]['node old.mjs'], 'new');
  assert.equal(whys(r, [], [], { offers: null })[0]['node old.mjs'], 'new', 'it could not be told: nothing is said');
});

test('a bare interpreter is told apart by what runs it, so one stop ends no stranger', () => {
  const rows = [row({ pid: 10, program: 'A' }), row({ pid: 11, program: 'B' }), row({ pid: 20, ppid: 10, program: 'node' }), row({ pid: 21, ppid: 11, program: 'node' })];
  assert.deepEqual(Object.keys(whys(rows, [], [])[0]).sort(), ['A', 'B', 'node (A)', 'node (B)']);
});

test('THE POINT: a job started 34,688 times without once working startles; one that works, or that the person keeps, does not', () => {
  const j = (o) => ({ job: 'x', pid: 0, tries: 34688, failed: true, ...o });
  assert.deepEqual(whys([], [j({})], [])[1], ['x']);
  assert.deepEqual(whys([], [j({ failed: false })], [])[1], []); assert.deepEqual(whys([], [j({ tries: 1 })], [])[1], []);
  assert.deepEqual(whys([], [j({})], [{ t: 1, say: 'keep', of: 'x' }])[1], []);
  // it has needed 40 tries before and then worked: 30 more is nothing new for it, 50 is
  const log = [{ t: 1, jobs: { x: [10, 1] } }, { t: 2, jobs: { x: [40, 0] } }];
  assert.deepEqual(whys([], [j({ tries: 70 })], log)[1], []); assert.deepEqual(whys([], [j({ tries: 90 })], log)[1], ['x']);
});

test('what was stopped and is here again is said to be back', () => {
  const log = [...hours(2, 'thing'), { t: 2 * HOUR, say: 'stop', of: 'thing' }];
  assert.equal(whys([row({})], [], log)[0].thing, 'new'); assert.equal(whys([row({})], [], [...log, { t: 4 * HOUR, seen: { thing: [0.1, 1] } }])[0].thing, 'back');
});

test('an odd hour is not learned while it lasts, nor when the person had to stop it; it is once the program came down by itself', () => {
  const log = hours(30, 'thing'), loud = [row({ now: 0.9 })], at = (i, o) => ({ t: (30 + i) * HOUR, ...o }), odd = (i) => at(i, { seen: { thing: [0.2, 1e6] }, odd: { thing: [0.9, 1e6] } }), calm = (i) => at(i, { seen: { thing: [0.1, 1e6] } });
  const stuck = [...log, ...Array.from({ length: 100 }, (_, i) => odd(i))];
  assert.equal(whys(loud, [], stuck)[0].thing, 'unusual', 'a hundred hours of it do not make it normal');
  assert.equal(whys(loud, [], [...stuck, calm(100)])[0].thing, '');
  assert.equal(normalOf([...stuck, at(100, { say: 'stop', of: 'thing' }), calm(101)]).programs.get('thing').cpu, 0.2);
});

test('the watcher writes what is unusual apart from what is normal', async () => {
  const dir = temp(); fs.writeFileSync(path.join(dir, 'running.jsonl'), hours(30, 'thing').map((e) => `${JSON.stringify(e)}\n`).join('')); let t = 40 * HOUR, cpu = 0;
  const w = makeRunning({ dir, lookMs: 0, uid: 7, now: () => t, see: () => ({ at: t, rows: [{ ...row({}), cpu }] }), jobsOf: async () => [], offersOf: async () => new Set() });
  for (let i = 0; i < 62; i++) { t += 60_000; cpu += 54; await w.pass(); }
  assert.deepEqual(w.entries().at(-1).odd.thing[0], 0.9); assert.equal(w.entries().at(-1).seen.thing[0], 0.2);
});

test('only while the computer is crowded: scripts give way, and one left behind is paused longer each time; what serves, is held by a job, or is said to be fine is not touched', async () => {
  let t = 0, cpu = 0, crowd = 2; const did = [], rows = () => [row({ pid: 1, ppid: 0, program: 'init', system: true }), row({ pid: 10, ppid: 1, program: 'Editor' }), row({ pid: 50, ppid: 1, program: 'node old.mjs' }), row({ pid: 51, ppid: 10, program: 'node work.mjs' }), row({ pid: 52, ppid: 1, program: 'node door.mjs' }), row({ pid: 53, ppid: 1, program: 'node held.mjs' }), row({ pid: 54, ppid: 1, program: 'node fine.mjs' })].map((r) => ({ ...r, cpu }));
  const w = makeRunning({ dir: temp(), lookMs: 0, uid: 7, now: () => t, see: () => ({ at: t, rows: rows() }), load: () => crowd, lower: (p) => did.push(p), hold: (p, s) => did.push([p, s]), jobsOf: async () => [{ job: 'j', pid: 53, tries: 1, failed: false }], offersOf: async () => new Set([52]) });
  await w.ask({ do: 'keep', of: 'node fine.mjs' }); const look = async () => { did.length = 0; t += 60_000; cpu += 30; await w.tick(); return did.slice(); };
  await look(); crowd = 0.5; assert.deepEqual(await look(), []); crowd = 2;
  await look(); const next = await look(); assert.deepEqual(next.map((x) => x[0]), [50], 'only the one left behind is paused'); assert.ok(!next.some((x) => typeof x === 'number'));
});

test('only as many give way as make up what is too much, the largest first; a shell somebody types in never does', async () => {
  let t = 0, cpu = 0; const did = [], cores = os.cpus().length, use = { 50: 60, 51: 30, 52: 6, 53: 60 };
  const w = makeRunning({ dir: temp(), lookMs: 0, uid: 7, now: () => t, see: () => ({ at: t, rows: [row({ pid: 10, ppid: 2, program: 'Terminal' }), row({ pid: 50, ppid: 10, program: 'node a.mjs' }), row({ pid: 51, ppid: 10, program: 'node b.mjs' }), row({ pid: 52, ppid: 10, program: 'node c.mjs' }), row({ pid: 53, ppid: 10, program: 'zsh' })].map((r) => ({ ...r, cpu: cpu * (use[r.pid] || 0) })) }), load: () => 1 + 1.2 / cores, lower: (p) => did.push(p), hold: () => assert.fail(), jobsOf: async () => [], offersOf: async () => new Set() });
  for (let i = 0; i < 3; i++) { t += 60_000; cpu += 1; await w.tick(); } assert.deepEqual(did, [50, 51]);
});

test('a pause doubles up to most of the time between looks, and is let go again when there is room', async () => {
  let t = 0, cpu = 0, crowd = 2; const secs = [], w = makeRunning({ dir: temp(), lookMs: 60_000, uid: 7, now: () => t, see: () => { t += 60_000; cpu += 30; return { at: t, rows: [{ ...row({ ppid: 1, program: 'node old.mjs' }), cpu }] }; }, load: () => crowd, lower: () => {}, hold: (p, s) => secs.push(s), jobsOf: async () => [], offersOf: async () => new Set() }); ends.push(() => w.stop());
  for (let i = 0; i < 11; i++) await w.tick(); assert.deepEqual(secs.slice(0, 8), [1, 2, 4, 8, 16, 32, 54, 54]);
  crowd = 0.5; const had = secs.length; for (let i = 0; i < 20; i++) await w.tick(); assert.equal(secs.length, had); crowd = 2; await w.tick(); assert.equal(secs.at(-1), 1);
});

test('a paused program really waits, goes on by itself, and one still paused can be stopped', async () => {
  const f = path.join(temp(), 'count.mjs'); fs.writeFileSync(f, 'let n = 0; setInterval(() => process.stdout.write(`${++n}\\n`), 50)'); const c = spawn(process.execPath, [f]); ends.push(() => c.kill('SIGKILL'));
  let n = 0; c.stdout.on('data', () => { n++; }); const wait = (ms) => new Promise((r) => setTimeout(r, ms)); while (!n) await wait(50);
  pause(c.pid, 2); await wait(300); const at = n; await wait(700); assert.equal(n, at, 'it waits'); for (let i = 0; i < 100 && n === at; i++) await wait(100); assert.ok(n > at, 'it goes on');
  const end = new Promise((r) => c.on('exit', (_, s) => r(s))); pause(c.pid, 30); const { stop } = await import('../running.mjs'); await stop([{ pid: c.pid }], { graceMs: 5000 }); assert.equal(await end, 'SIGTERM', 'asked, not killed');
});

test('a program a job starts again can be turned off where it is said to be back', () => {
  const log = [...hours(2, 'thing'), { t: 2 * HOUR, say: 'stop', of: 'thing' }, { t: 4 * HOUR, seen: { thing: [0.1, 1] } }], j = judge([row({})], [{ job: 'com.x', pid: 50, tries: 2, failed: false }], normalOf(log), { uid: 7, offers: new Set() });
  const h = screenHtml({ devices: [{ id: 'here', name: 'x' }], at: 'here', answer: { cores: 8, load: 0, hours: 30, ...j } }, { esc: String, ic: () => '' });
  assert.ok(h.includes('data-do="quiet" data-name="com.x"')); assert.ok(!h.includes('data-do="stop"'));
});

test('the log is kept, an hour is one line, and nothing it was told is in it', async () => {
  const dir = temp(); let t = 0, cpu = 0; const see = () => ({ at: t, rows: [{ ...row({ uid: 7 }), cpu }] }), o = { dir, lookMs: 0, uid: 7, now: () => t, see, jobsOf: async () => [], offersOf: async () => new Set() };
  const w = makeRunning(o); for (let i = 0; i < 180; i++) { t += 60_000; cpu += 6; await w.pass(); }
  const seen = w.entries().filter((e) => e.seen); assert.ok(seen.length >= 2 && seen.length <= 3); assert.equal(seen[0].seen.thing[0], 0.1);
  await w.ask({ do: 'keep', of: 'thing' }); assert.equal((await makeRunning(o).ask({ do: 'list' })).programs[0].why, 'kept', 'a restart remembers');
});

test('a job is turned off and on again, and only one this computer listed', async () => {
  const did = [], w = makeRunning({ dir: temp(), lookMs: 0, uid: 7, see: () => ({ at: Date.now(), rows: [] }), jobsOf: async () => (did.at(-1)?.[1] ? [] : [{ job: 'x', pid: 0, tries: 99, failed: true }]), offersOf: async () => null, switchJob: async (...a) => { did.push(a); return true; } });
  await w.pass(); assert.deepEqual((await w.ask({ do: 'list' })).jobs.map((j) => j.job), ['x']);
  assert.equal((await w.ask({ do: 'quiet', job: 'other; rm -rf' })).error, 'not-this'); assert.equal((await w.ask({ do: 'wake', job: 'x' })).error, 'not-this');
  await w.ask({ do: 'quiet', job: 'x' }); const l = await w.ask({ do: 'list' }); assert.deepEqual([l.jobs, l.off], [[], ['x']]);
  await w.ask({ do: 'wake', job: 'x' }); assert.deepEqual(did, [['x', true], ['x', false]]); assert.deepEqual((await w.ask({ do: 'list' })).off, []);
});

/** a real program of this test alone, and a watcher that sees only it and what `more` adds */
async function real(more = []) {
  const f = path.join(temp(), 'napper.mjs'); fs.writeFileSync(f, 'setInterval(() => {}, 1000)'); const c = spawn(process.execPath, [f], { stdio: 'ignore' }); ends.push(() => c.kill('SIGKILL'));
  const born = Date.now(), end = new Promise((r) => c.on('exit', r)), uid = process.getuid();
  const see = () => ({ at: Date.now(), rows: [...(c.exitCode === null && c.signalCode === null ? [row({ pid: c.pid, uid, program: 'node napper.mjs', elapsed: (Date.now() - born) / 1000 })] : []), ...more] });
  return { c, end, watcher: makeRunning({ dir: temp(), lookMs: 0, see, jobsOf: async () => [], offersOf: async () => new Set() }) };
}
test('a stop ends that program and no other: a number used again, the system\'s parts and this program itself are left', async () => {
  const uid = process.getuid(), { c, end, watcher } = await real([row({ pid: process.pid, uid, program: 'me' }), row({ pid: 999999, uid, program: 'part', system: true })]);
  await watcher.pass(); const a = await watcher.ask({ do: 'list' }), p = a.programs.find((x) => x.program === 'node napper.mjs');
  for (const program of ['me', 'part']) assert.equal((await watcher.ask({ do: 'stop', program, parts: a.programs.find((x) => x.program === program).parts })).error, 'not-this');
  assert.deepEqual(await watcher.ask({ do: 'stop', program: p.program, parts: [{ pid: c.pid, started: p.parts[0].started - 60_000 }] }), { stopped: 0, left: 0 }); assert.equal(c.exitCode, null);
  assert.deepEqual(await watcher.ask(orderFor(a, 'stop', p.program)), { stopped: 1, left: 0 }); await end;
  assert.deepEqual(await watcher.ask(orderFor(a, 'stop', p.program)), { stopped: 0, left: 0 }, 'asked twice, nothing more happens');
});

const cells = JSON.parse(fs.readFileSync(new URL('../vendor/pharos/cells.json', import.meta.url), 'utf8')), how = { pollMs: 40, waitMs: 20_000 };
test('across devices: the person\'s phone sees and stops it on the desktop; once anybody else is there, nobody is answered', async () => {
  const relay = await startRelay({ port: 0 }); ends.push(() => relay.close()); const R = [`relay:${relay.url}`];
  const open = async (o = {}) => { const s = await openSpace({ name: 'home', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, ...o }); ends.push(() => s.close()); return s; };
  const desk = await open(); await desk.share({ routes: R }); await desk.settle(); await desk.syncOnce();
  const phone = await open({ join: await desk.deviceLink({ routes: R, name: 'My phone' }) }); await phone.settle(); await phone.syncOnce(); await desk.syncOnce();
  const { end, watcher } = await real(); await watcher.pass(); const asked = [], seen = { ask: (q) => { asked.push(q.do); return watcher.ask(q); } }, kept = new Map();
  const mine = makeOwnShare(desk, { full: true, serveMs: 40, settings: { get: (k) => kept.get(k) ?? null, set: (k, v) => (v == null ? kept.delete(k) : kept.set(k, v)) }, generate: { models: async () => [], generate: async () => { throw new Error('no model'); } }, work: [runningKind(desk, seen)] }); ends.push(() => mine.close());
  assert.equal((await mine.pass()).why, 'on'); for (let i = 0; i < 100 && !runningOn(phone).length; i++) { await new Promise((r) => setTimeout(r, 50)); await phone.syncOnce(); }
  const [at] = runningOn(phone); assert.ok(at, 'the phone finds the desktop');
  await assert.rejects(ask(phone, { prompt: 'hi', ...how }), (e) => e.code === 'NO_NODE', 'it is not taken for a model');
  const a = await askRunning(phone, at, { do: 'list' }, how); assert.equal(a.programs[0].program, 'node napper.mjs');
  assert.equal((await askRunning(phone, at, orderFor(a, 'stop', 'node napper.mjs'), how)).stopped, 1); await end;
  const e = desk.view().filter((x) => x.op === 'infer+').at(-1); assert.equal(mayAsk(desk, e.id), true);
  // a friend joins by the ordinary link
  const friend = await open({ join: await desk.share({ routes: R }) }); await friend.settle(); await friend.syncOnce(); await desk.syncOnce();
  assert.equal(desk.ownDevices().others.length, 1); assert.equal(mayAsk(desk, e.id), false); const n = asked.length;
  friend.trustsDevice = () => true;   // a changed program would say so
  await assert.rejects(askRunning(friend, at, { do: 'list' }, { pollMs: 40, waitMs: 1500 })); assert.equal(asked.length, n, 'nothing was looked at for them');
});

test('the screen says what was found, and names are never taken for markup', () => {
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])), o = { esc, ic: () => '' };   // regex-ok: markup
  const answer = { cores: 8, load: 1.4, hours: 30, off: ['old'], jobs: [{ job: 'com.fold.mouth', tries: 34688, why: 'fails' }], programs: [{ program: '<img src=x>', now: 4, memory: 2e9, usual: { hours: 30, cpu: 1, memory: 1e9 }, why: 'unusual', by: '', fixed: false, parts: [{ pid: 1, started: 1 }] }] };
  const h = screenHtml({ devices: [{ id: 'here', name: 'This device' }], at: 'here', answer }, o);
  for (const w of ['34,688', '50%', COPY.busy, COPY.why.unusual, COPY.quiet, COPY.wake]) assert.ok(h.includes(w), w); assert.ok(!h.includes('<img'));
  assert.ok(screenHtml({ devices: [], at: '', answer: null }, o).includes(COPY.none));
});

test('how often it looks is worked out: seldom when nothing happens, soon when something does, and never at a cost of its own that counts', () => {
  const H = 3600_000, at = (o) => gapOf({ cost: 100, finds: [], from: 0, now: H, ...o }); const hour = at({}), day = at({ now: 24 * H }), busy = at({ finds: Array.from({ length: 8 }, (_, i) => H - (8 - i) * 60_000) });
  assert.ok(day > hour && hour > busy, `${day} ${hour} ${busy}`); assert.ok(Math.abs(hour - Math.sqrt(2 * 100 * H)) < 1); assert.equal(at({ finds: Array(8).fill(H - 1) }), 100 / 0.01, 'at most a hundredth of a processor'); assert.ok(at({ cost: 5000, now: 1e12 }) <= H);
});
test('the line of heavy work is shown, with what runs and what waits; an older device that says nothing of it shows none; and the line itself is not made to give way', async () => {
  const { makeLoad } = await import('../hyphae/load.mjs'), line = temp(), done = await makeLoad({ dir: line, sense: async () => 1 }).turn('node --test a.test.mjs --key secret'); let t = 0, cpu = 0; const did = [];
  const w = makeRunning({ dir: temp(), line, lookMs: 0, uid: 7, now: () => t, see: () => { t += 60_000; cpu += 60; return { at: t, rows: [row({ pid: process.pid, ppid: 1, program: 'node load.mjs', cpu }), row({ pid: 51, ppid: 1, program: 'node b.mjs', cpu })] }; }, load: () => 9, lower: (p) => did.push(p), hold: (p) => did.push(p), jobsOf: async () => [], offersOf: async () => new Set() });
  const a = await w.ask({ do: 'list' }); assert.deepEqual([a.line.running.map((x) => x.what), a.line.waiting], [['node a.test.mjs'], []]); await w.tick(); await w.tick(); assert.deepEqual(did, [51, 51]); w.stop();
  const html = (x) => screenHtml({ devices: [{ id: 'a', name: 'A' }], at: 'a', answer: x }, { esc: String, ic: () => '' }); assert.ok(html(a).includes(COPY.LINE)); const { line: _, ...old } = a; assert.equal(html(old).includes(COPY.LINE), false); done();
});

test('the jobs of the queue are on the screen: how far, and where; gone when over', async () => {
  const dir = temp(), line = path.join(dir, 'line'), { makeLoad } = await import('../hyphae/load.mjs'), l = makeLoad({ dir: line }), w = makeRunning({ dir: path.join(dir, 'log'), line, lookMs: 0, see: () => ({ at: 1, rows: [] }), jobsOf: async () => [], offersOf: async () => new Set() });
  l.jobs([{ id: 'x', mine: true, what: 'node <b>', parts: 16, done: 12, here: 2, away: 1 }]); const a = await w.ask({ do: 'list' }); assert.equal(a.line.jobs.length, 1);
  const html = screenHtml({ devices: [{ id: 'here', name: 'Me' }], at: 'here', answer: a }, { esc: (s) => String(s).replaceAll('<', '&lt;'), ic: () => '' }); assert.ok(html.includes(COPY.JOBS)); assert.match(html, /12 of 16 done · 2 running on this device · 1 on others/); assert.ok(!html.includes('<b>node <b>'));
  l.jobs([]); assert.deepEqual((await w.ask({ do: 'list' })).line.jobs, []);
});
