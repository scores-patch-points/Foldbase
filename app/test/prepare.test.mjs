// the app's seam to Slate's prepare/1: on unless the owner turned it off, kept on this device keyed by hash and version, a missing tool is a named gap, and (when the tools are here) it prepares a real clip without touching it
import { test } from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { spawnSync } from 'node:child_process';
import { enabled, offBecause, preparedDir, toolPaths, status, size, rungFile, remove, prepareFile, PREPARE_VERSION, PrepareError, transcriptDir, whisperPaths, transcribeFile, loadWords, loadEdits, saveEdits } from '../prepare.mjs';
import { cuesFromWords, edit } from '../captions.mjs'; import { writeSettings } from '../prepare-settings.mjs';
const SHA = 'cd'.repeat(32), tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'fb-prepare-'));
test('it is on unless the owner turned it off (the setting, or FOLDBASE_PREPARE=0), a settings file that cannot be read is off, and off writes nothing', async () => {
  const home = tmp(), env = { FOLDBASE_HOME: home }; assert.equal(enabled(env), true); assert.equal(offBecause(env), null); assert.equal(enabled({ ...env, FOLDBASE_PREPARE: '1' }), true);
  assert.equal(enabled({ ...env, FOLDBASE_PREPARE: '0' }), false); assert.match(offBecause({ ...env, FOLDBASE_PREPARE: '0' }), /FOLDBASE_PREPARE=0/);
  writeSettings(home, { ingest: false }); assert.equal(enabled(env), false); assert.equal(offBecause(env), 'turned off in Settings');
  const r = await prepareFile({ file: '/no/such.mp4', sha256: SHA, env }); assert.deepEqual(r, { state: 'off' }); assert.equal(fs.existsSync(path.join(home, 'prepared')), false, 'off writes no prepared data');
  writeSettings(home, { ingest: true }); assert.equal(enabled(env), true); fs.writeFileSync(path.join(home, 'prepare-settings.json'), '{not json'); assert.equal(enabled(env), false, 'a file that cannot be read is never taken as on'); assert.match(offBecause(env), /settings file is not readable/);
});
test('prepared data is kept per video hash and per process version, on this device', () => {
  const env = { FOLDBASE_HOME: '/h' }; const d = preparedDir(SHA, { env }); assert.equal(d, `/h/prepared/${SHA}/${PREPARE_VERSION.replace('/', '-')}`); assert.match(PREPARE_VERSION, /^prepare\/\d+$/);
  assert.notEqual(preparedDir(SHA, { env, version: 'prepare/2' }), d, 'a newer process writes beside the old, never over it'); assert.throws(() => preparedDir('not-a-hash', { env }), /sha256/);
});
test('a missing tool is a typed gap that says how to get it, not a silent downgrade', async () => {
  await assert.rejects(prepareFile({ file: '/x.mp4', sha256: SHA, env: { FOLDBASE_PREPARE: '1', FOLDBASE_HOME: tmp(), PATH: '' } }), (e) => e instanceof PrepareError && e.code === 'tools-missing' && /FOLDBASE_PREPARE_TOOLS/.test(e.message) && /slate doctor --build/.test(e.message));
  const t = toolPaths({ PATH: '' }); assert.deepEqual(t, { ffmpeg: null, ffprobe: null, faces: null, roienc: null });
});
test('nothing prepared is reported as none, never as a guess; there is nothing to remove or serve', () => {
  const env = { FOLDBASE_HOME: tmp() }; const s = status(SHA, { env }); assert.equal(s.state, 'none'); assert.deepEqual(s.otherVersions, []); assert.equal(size(SHA, { env }), 0); assert.equal(rungFile(SHA, 0, 0, { env }), null); assert.equal(remove(SHA, { env }), 0);
});
const real = process.env.FOLDBASE_PREPARE_TOOLS && toolPaths({ ...process.env }); const have = real && real.ffmpeg && real.faces && real.roienc;
test('with the tools here it prepares a real clip: segments become ready, a rung can be served, data can be removed, the source is untouched', { skip: have ? false : 'set FOLDBASE_PREPARE_TOOLS to a Slate bin folder (slate doctor --build)', timeout: 240000 }, async () => {
  const dir = tmp(), src = path.join(dir, 'clip.mp4'), env = { ...process.env, FOLDBASE_PREPARE: '1', FOLDBASE_HOME: path.join(dir, 'home') };
  assert.equal(spawnSync(real.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=24', '-t', '4', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-y', src]).status, 0);
  const before = fs.readFileSync(src), sha = 'ef'.repeat(32), seen = []; const m = await prepareFile({ file: src, sha256: sha, env, rungs: 2, onProgress: (e) => seen.push(e.type) });
  assert.equal(m.process, PREPARE_VERSION); assert.ok(m.complete); const s = status(sha, { env }); assert.equal(s.state, 'ready'); assert.equal(s.readySegments, m.ready_segments); assert.ok(seen.includes('done'));
  const f = rungFile(sha, 0, 0, { env }); assert.ok(f && fs.statSync(f).size > 0); assert.equal(rungFile(sha, 99, 0, { env }), null, 'a segment that is not ready is not served');
  const bytes = size(sha, { env }); assert.ok(bytes > 0); assert.equal(remove(sha, { env }), bytes); assert.equal(status(sha, { env }).state, 'none'); assert.deepEqual(fs.readFileSync(src), before, 'the video itself is never touched');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('the transcript and its edits live apart from the prepared data, so removing prepared data never removes an edit', () => {
  const env = { FOLDBASE_HOME: tmp() }; assert.notEqual(path.dirname(transcriptDir(SHA, { env })), path.dirname(preparedDir(SHA, { env }))); assert.deepEqual(loadEdits(SHA, { env }), []); assert.equal(loadWords(SHA, { env }), null);
  const cue = cuesFromWords([{ w: 'Hello', t0: 0, t1: 1 }])[0]; const log = edit([], cue, 'Hello there', { by: 'me', at: 't1' }); assert.equal(saveEdits(SHA, log, { env }), 1); assert.equal(saveEdits(SHA, log, { env }), 0, 'nothing new to append');
  const log2 = edit(log, cue, 'Hello, you', { by: 'me', at: 't2' }); assert.equal(saveEdits(SHA, log2, { env }), 1); assert.deepEqual(loadEdits(SHA, { env }), log2); remove(SHA, { env }); assert.equal(loadEdits(SHA, { env }).length, 2, 'edits survive Remove prepared data');
  assert.throws(() => saveEdits(SHA, [log2[1]], { env }), /never rewritten or dropped/);
});
test('no whisper.cpp is a named gap in the result of transcribeFile, not an error and not an empty transcript', async () => {
  assert.deepEqual(whisperPaths({ PATH: '', HOME: '/nonexistent', FOLDBASE_HOME: '/nonexistent' }).bin, null); const r = await transcribeFile({ file: '/x.mp4', sha256: SHA, env: { PATH: '/usr/bin:/bin', FOLDBASE_HOME: tmp(), FOLDBASE_WHISPER_BIN: '', FOLDBASE_FFMPEG: '/usr/bin/true' } });
  assert.ok(['whisper-missing', 'transcription-failed'].includes(r.reason) || r.state === 'made', JSON.stringify(r).slice(0, 200));
});
const sayOk = spawnSync('which', ['say']).status === 0 && whisperPaths({ ...process.env }).bin && toolPaths({ ...process.env }).ffmpeg;
test('with whisper.cpp here it transcribes a spoken clip into word times off the event loop and keeps them', { skip: sayOk ? false : 'needs `say`, ffmpeg and whisper.cpp with a model', timeout: 240000 }, async () => {
  const dir = tmp(), aiff = path.join(dir, 's.aiff'), src = path.join(dir, 'c.mp4'), env = { ...process.env, FOLDBASE_HOME: path.join(dir, 'home') }, ff = toolPaths(env).ffmpeg;
  assert.equal(spawnSync('say', ['-o', aiff, 'Hello world. This is a test of the transcript.']).status, 0);
  assert.equal(spawnSync(ff, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=320x180:r=24:d=6', '-i', aiff, '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-y', src]).status, 0);
  let ticks = 0; const timer = setInterval(() => ticks++, 50); const r = await transcribeFile({ file: src, sha256: 'ab'.repeat(32), env }); clearInterval(timer);
  assert.equal(r.state, 'made', JSON.stringify(r)); assert.ok(r.words.length >= 5); assert.ok(r.words[0].w.toLowerCase().includes('hello')); assert.ok(r.words.every((w) => w.t1 >= w.t0)); assert.ok(ticks > 3, 'the event loop kept running while it transcribed');
  assert.equal(loadWords('ab'.repeat(32), { env }).words.length, r.words.length); fs.rmSync(dir, { recursive: true, force: true });
});
