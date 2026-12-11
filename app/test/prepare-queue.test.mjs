// what triggers preparing: a watcher over the folders the owner names, one video at a time, only once a file has stopped growing, never twice, a failure does not stop the rest
import { test } from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { spawnSync } from 'node:child_process';
import { PrepareQueue, canPrepare, videoDirs, scanDir, pauseFile, sha256File } from '../prepare-queue.mjs'; import { preparedDir, toolPaths } from '../prepare.mjs'; import { writeSettings, setSkipped } from '../prepare-settings.mjs';
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'fb-queue-'));
const mk = (dir, name, bytes = 100) => { const f = path.join(dir, name); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, Buffer.alloc(bytes, name.length)); return f; };
const q = (env, extra = {}) => { const calls = [], ev = []; const queue = new PrepareQueue({ env, settleMs: 30, rescanMs: 60000, onEvent: (e) => ev.push(e), prepare: async (a) => { calls.push(a); await new Promise((r) => setTimeout(r, 40)); return { state: 'x' }; }, ...extra }); return { queue, calls, ev }; };
test('"if it can": off, no folders, or a missing tool starts nothing and says why', () => {
  const home = tmp(), base = { FOLDBASE_HOME: home }; assert.match(canPrepare({ ...base, FOLDBASE_PREPARE: '0' }).why, /FOLDBASE_PREPARE=0/); assert.match(canPrepare(base).why, /FOLDBASE_VIDEO_DIRS/);
  writeSettings(home, { ingest: false }); assert.equal(canPrepare({ ...base, FOLDBASE_VIDEO_DIRS: tmp() }).off, true); assert.match(canPrepare(base).why, /turned off in Settings/); writeSettings(home, { ingest: true });
  const c = canPrepare({ ...base, FOLDBASE_VIDEO_DIRS: tmp(), PATH: '' }); assert.equal(c.ok, false); assert.match(c.why, /missing ffmpeg/); assert.match(c.why, /FOLDBASE_PREPARE_TOOLS/);
  assert.deepEqual(new PrepareQueue({ env: { ...base, PATH: '' } }).start().started, false);
});
test('it finds videos by extension, skips hidden folders and other files, and takes several folders', () => {
  const d = tmp(); mk(d, 'a.mp4'); mk(d, 'sub/b.MOV'); mk(d, 'sub/deep/c.mkv'); mk(d, '.hidden/x.mp4'); mk(d, 'notes.txt'); mk(d, '.dot.mp4');
  assert.deepEqual(scanDir(d).map((f) => path.relative(d, f)).sort(), ['a.mp4', 'sub/b.MOV', 'sub/deep/c.mkv']); const e = tmp(); assert.deepEqual(videoDirs({ FOLDBASE_VIDEO_DIRS: `${d}${path.delimiter}${e}` }), [path.resolve(d), path.resolve(e)]);
});
test('a video that arrives is prepared once, one at a time, and a file that has not changed is never prepared again', async () => {
  const d = tmp(), env = { FOLDBASE_HOME: tmp(), FOLDBASE_VIDEO_DIRS: d }; mk(d, 'one.mp4', 100); mk(d, 'two.mp4', 200); const { queue, calls, ev } = q(env);
  let running = 0, peak = 0; queue.prepareFn = async (a) => { running++; peak = Math.max(peak, running); calls.push(a); await new Promise((r) => setTimeout(r, 40)); running--; return { state: 'x' }; };
  queue.scanAll(); queue.scanAll(); await queue.idle(); assert.equal(calls.length, 2, 'two videos, each once'); assert.equal(peak, 1, 'one at a time'); assert.ok(calls.every((c) => /^[0-9a-f]{64}$/.test(c.sha256))); assert.equal(calls[0].pauseFile, pauseFile(env));
  queue.scanAll(); await queue.idle(); assert.equal(calls.length, 2, 'unchanged files are not prepared again'); assert.deepEqual(ev.filter((e) => e.type === 'result').map((e) => e.state), ['prepared', 'prepared']);
  fs.appendFileSync(path.join(d, 'one.mp4'), 'more'); queue.scanAll(); await queue.idle(); assert.equal(calls.length, 3, 'a changed file is a new thing'); queue.stop();
});
test('a file that is still being copied is left alone until it stops growing', async () => {
  const d = tmp(), env = { FOLDBASE_HOME: tmp(), FOLDBASE_VIDEO_DIRS: d }, f = mk(d, 'copying.mp4', 10); const { queue, calls } = q(env); queue.settleMs = 80; queue.scanAll();
  for (let i = 0; i < 4; i++) { await new Promise((r) => setTimeout(r, 40)); fs.appendFileSync(f, Buffer.alloc(10)); } assert.equal(calls.length, 0, 'still growing: not touched');
  await queue.idle(); assert.equal(calls.length, 1); assert.equal(fs.statSync(f).size, 50); queue.stop();
});
test('a video this device already holds ready for this process version is skipped, and one that fails does not stop the others', async () => {
  const d = tmp(), env = { FOLDBASE_HOME: tmp(), FOLDBASE_VIDEO_DIRS: d }, done = mk(d, 'done.mp4', 111), bad = mk(d, 'bad.mp4', 222), good = mk(d, 'good.mp4', 333);
  const sha = await sha256File(done); fs.mkdirSync(preparedDir(sha, { env }), { recursive: true }); fs.writeFileSync(path.join(preparedDir(sha, { env }), 'manifest.json'), JSON.stringify({ process: 'x', complete: true, ready_segments: 1, segments: [{}] }));
  const { queue, calls, ev } = q(env); const badSha = await sha256File(bad); queue.prepareFn = async (a) => { calls.push(a); if (a.sha256 === badSha) throw Object.assign(new Error('the encoder failed'), { code: 'encode' }); return { state: 'x' }; };
  queue.scanAll(); await queue.idle(); const by = Object.fromEntries(ev.filter((e) => e.type === 'result').map((e) => [path.basename(e.file), e])); assert.equal(by['done.mp4'].state, 'skipped'); assert.equal(by['bad.mp4'].state, 'failed'); assert.match(by['bad.mp4'].error, /encode: the encoder failed/); assert.equal(by['good.mp4'].state, 'prepared');
  assert.deepEqual(calls.map((c) => path.basename(c.file)).sort(), ['bad.mp4', 'good.mp4']); queue.scanAll(); await queue.idle(); assert.equal(calls.length, 2, 'the failed file is retried only if it changes'); assert.equal(queue.summary().failed, 1); queue.stop();
});
test('it hashes a file once, however many times it is scanned', async () => {
  const d = tmp(), env = { FOLDBASE_HOME: tmp(), FOLDBASE_VIDEO_DIRS: d }; mk(d, 'a.mp4'); let hashes = 0; const { queue } = q(env, { hash: async (f) => { hashes++; return sha256File(f); } }); queue.scanAll(); await queue.idle(); queue.scanAll(); queue.scanAll(); await queue.idle(); assert.equal(hashes, 1); queue.stop();
});
const t = toolPaths({ ...process.env }); const have = process.env.FOLDBASE_PREPARE_TOOLS && t.ffmpeg && t.faces && t.roienc;
test('with the tools here, a video dropped into a watched folder is prepared by itself and the original is untouched', { skip: have ? false : 'set FOLDBASE_PREPARE_TOOLS to a Slate bin folder', timeout: 300000 }, async () => {
  const d = tmp(), home = tmp(), env = { ...process.env, FOLDBASE_PREPARE: '1', FOLDBASE_HOME: home, FOLDBASE_VIDEO_DIRS: d }; const queue = new PrepareQueue({ env, settleMs: 200 }); assert.equal(queue.start().started, true);
  const src = path.join(d, 'arrives.mp4'); assert.equal(spawnSync(t.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=24', '-t', '3', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-y', src]).status, 0);
  const before = fs.readFileSync(src); for (let i = 0; i < 400 && !queue.results.length; i++) await new Promise((r) => setTimeout(r, 250)); await queue.idle(); queue.stop();
  assert.equal(queue.results[0]?.state, 'prepared', JSON.stringify(queue.results)); const sha = queue.results[0].sha256; const m = JSON.parse(fs.readFileSync(path.join(preparedDir(sha, { env }), 'manifest.json'), 'utf8')); assert.ok(m.complete); assert.deepEqual(fs.readFileSync(src), before);
});
test('a video that failed is remembered by its hash: a copy of it is not tried again (and is deleted), until it is forgotten; a missing tool is not held against the video', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fb-verdict-')), env = { FOLDBASE_PREPARE: '1', FOLDBASE_HOME: path.join(dir, 'home') }, calls = []; let mode = 'bad';
  const queue = new PrepareQueue({ env, settleMs: 5, prepare: async (a) => { calls.push(a.sha256); if (mode === 'bad') throw Object.assign(new Error('not a video'), { code: 'encode' }); if (mode === 'tools') throw Object.assign(new Error('no ffmpeg'), { code: 'tools-missing' }); return { state: 'ready' }; } });
  const copy = (n) => { const f = path.join(dir, n); fs.writeFileSync(f, 'the same bytes'); return f; }, h = 'ab'.repeat(32);
  assert.equal(queue.enqueue(copy('a.mp4'), { sha256: h, temp: true }), true); await queue.idle(); assert.deepEqual(queue.verdictOf(h), { state: 'failed', error: 'encode: not a video' }); assert.equal(fs.existsSync(path.join(dir, 'a.mp4')), false, 'the copy is deleted');
  const again = copy('b.mp4'); assert.equal(queue.enqueue(again, { sha256: h, temp: true }), false); await queue.idle(); assert.equal(calls.length, 1, 'not tried again'); assert.equal(fs.existsSync(again), false, 'and its copy is deleted too');
  queue.forget(h); assert.equal(queue.verdictOf(h), null); mode = 'good'; assert.equal(queue.enqueue(copy('c.mp4'), { sha256: h, temp: true }), true); await queue.idle(); assert.equal(calls.length, 2, 'forgotten: tried again'); assert.equal(queue.verdictOf(h), null, 'and a success leaves no verdict');
  const h2 = 'cd'.repeat(32); mode = 'tools'; queue.enqueue(copy('d.mp4'), { sha256: h2, temp: true }); await queue.idle(); assert.equal(queue.verdictOf(h2), null, 'a missing tool says nothing about the video'); mode = 'good'; assert.equal(queue.enqueue(copy('e.mp4'), { sha256: h2, temp: true }), true); await queue.idle(); assert.equal(calls.length, 4);
});
test('turned off: what waits is dropped (a temporary copy with it), nothing new is taken from a folder, and what is prepared stays', async () => {
  const home = tmp(), dir = tmp(), env = { FOLDBASE_HOME: home, FOLDBASE_VIDEO_DIRS: dir }, calls = [];
  const queue = new PrepareQueue({ env, settleMs: 5, prepare: async (a) => { calls.push(a.sha256); await new Promise((r) => setTimeout(r, 60)); return { state: 'x' }; } }), copy = (n) => { const f = path.join(dir, n); fs.writeFileSync(f, n); return f; };
  queue.enqueue(copy('a.mp4'), { sha256: 'aa'.repeat(32) }); queue.enqueue(copy('b.mp4'), { sha256: 'bb'.repeat(32), temp: true }); queue.enqueue(copy('c.mp4'), { sha256: 'cc'.repeat(32), temp: true });
  await new Promise((r) => setTimeout(r, 25)); writeSettings(home, { ingest: false }); await queue.idle(); assert.deepEqual(calls, ['aa'.repeat(32)], 'the one running finished its segment-less work; the others never started');
  assert.equal(fs.existsSync(path.join(dir, 'b.mp4')), false, 'a temporary copy that will not be prepared is not left'); assert.equal(fs.existsSync(path.join(dir, 'a.mp4')), true, 'a kept copy is never deleted by this');
  fs.writeFileSync(path.join(dir, 'new.mp4'), 'new'); queue.scanAll(); await queue.idle(); assert.equal(calls.length, 1, 'a folder is not looked at while it is off'); assert.equal(queue.queue.length, 0);
  writeSettings(home, { ingest: true }); queue.scanAll(); await queue.idle(); assert.ok(calls.length >= 2, 'on again: what is in the folder is prepared');
});
test('a video left out is never taken: not by hash, not when a folder file turns out to be it, and not when it is the one running', async () => {
  const home = tmp(), dir = tmp(), env = { FOLDBASE_HOME: home, FOLDBASE_VIDEO_DIRS: dir }, calls = [], ev = []; let release;
  const queue = new PrepareQueue({ env, settleMs: 5, onEvent: (e) => ev.push(e), prepare: async (a) => { calls.push(a.sha256); await new Promise((r) => { release = r; setTimeout(r, 4000); a.signal.addEventListener('abort', () => r(), { once: true }); }); if (a.signal.aborted) throw Object.assign(new Error('aborted'), { code: 'aborted' }); return { state: 'x' }; } });
  const copy = (n, c = n) => { const f = path.join(dir, n); fs.writeFileSync(f, c); return f; }; const left = 'ee'.repeat(32);
  setSkipped(home, [left], true); const f1 = copy('left.mp4'); assert.equal(queue.enqueue(f1, { sha256: left, temp: true }), false); assert.equal(fs.existsSync(f1), false, 'its temporary copy goes at once'); assert.equal(calls.length, 0);
  const f2 = copy('same-bytes.mp4'); const { sha256File } = await import('../prepare-queue.mjs'); const h2 = await sha256File(f2); setSkipped(home, [h2], true); queue.enqueue(f2); await queue.idle(); assert.equal(calls.length, 0); assert.deepEqual(ev.filter((e) => e.type === 'result').map((e) => [e.state, e.why]), [['skipped', 'left out for this video']]);
  setSkipped(home, [h2], false); const f3 = copy('running.mp4'); queue.enqueue(f3); await new Promise((r) => setTimeout(r, 120)); assert.equal(calls.length, 1, 'it started'); const sha3 = calls[0];
  setSkipped(home, [sha3], true); queue.cancel(sha3); await queue.idle(); const r3 = ev.filter((e) => e.type === 'result').pop(); assert.equal(r3.state, 'cancelled', 'stopped, and that is not a failure'); assert.equal(queue.verdictOf(sha3), null, 'nothing is held against it');
  setSkipped(home, [sha3], false); queue.enqueue(f3); await new Promise((r) => setTimeout(r, 120)); assert.equal(calls.length, 2, 'taken back in: it is tried again'); release?.(); await queue.idle();
});
test('a setting changed in ANOTHER process stops the running video at its next sign of life (the watcher and the server do not share memory)', async () => {
  const home = tmp(), dir = tmp(), env = { FOLDBASE_HOME: home, FOLDBASE_VIDEO_DIRS: dir }, ev = [];
  const queue = new PrepareQueue({ env, settleMs: 5, onEvent: (e) => ev.push(e), prepare: async (a) => { for (let i = 0; i < 20; i++) { a.onProgress({ type: 'segment', segment: i, of: 20 }); await new Promise((r) => setTimeout(r, 25)); if (a.signal.aborted) throw Object.assign(new Error('aborted'), { code: 'aborted' }); if (i === 2) writeSettings(home, { ingest: false }); } return { state: 'x' }; } });
  const f = path.join(dir, 'a.mp4'); fs.writeFileSync(f, 'a'); queue.enqueue(f); await queue.idle(); const r = ev.filter((e) => e.type === 'result').pop(); assert.equal(r.state, 'cancelled'); assert.ok(ev.filter((e) => e.type === 'segment').length < 10, 'it did not run to the end');
});
test('stopAll stops the one running and drops those waiting; cancel(sha) takes one out of the line', async () => {
  const home = tmp(), dir = tmp(), env = { FOLDBASE_HOME: home }, calls = []; const queue = new PrepareQueue({ env, settleMs: 5, prepare: async (a) => { calls.push(a.sha256); await new Promise((r) => { setTimeout(r, 3000); a.signal.addEventListener('abort', r, { once: true }); }); if (a.signal.aborted) throw Object.assign(new Error('aborted'), { code: 'aborted' }); return {}; } });
  const copy = (n) => { const f = path.join(dir, n); fs.writeFileSync(f, n); return f; }, h = (c) => c.repeat(64);
  queue.enqueue(copy('1.mp4'), { sha256: h('1') }); queue.enqueue(copy('2.mp4'), { sha256: h('2'), temp: true }); queue.enqueue(copy('3.mp4'), { sha256: h('3') }); await new Promise((r) => setTimeout(r, 80));
  queue.cancel(h('3')); assert.equal(queue.queue.length, 1); assert.equal(queue.has(h('3')), false); queue.stopAll(); await queue.idle(); assert.deepEqual(calls, [h('1')], 'only the first ever ran'); assert.equal(fs.existsSync(path.join(dir, '2.mp4')), false); assert.equal(queue.has(h('2')), false);
});
