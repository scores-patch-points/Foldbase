// the app's seam to Slate's prepare/1: off by default, kept on this device keyed by hash and version, a missing tool is a named gap, and (when the tools are here) it prepares a real clip without touching it
import { test } from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { spawnSync } from 'node:child_process';
import { enabled, preparedDir, toolPaths, status, size, rungFile, remove, prepareFile, PREPARE_VERSION, PrepareError } from '../prepare.mjs';
const SHA = 'cd'.repeat(32), tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'fb-prepare-'));
test('it is off unless FOLDBASE_PREPARE=1, and off writes nothing', async () => {
  assert.equal(enabled({}), false); assert.equal(enabled({ FOLDBASE_PREPARE: '0' }), false); assert.equal(enabled({ FOLDBASE_PREPARE: '1' }), true);
  const home = tmp(); const r = await prepareFile({ file: '/no/such.mp4', sha256: SHA, env: { FOLDBASE_HOME: home } }); assert.deepEqual(r, { state: 'off' }); assert.deepEqual(fs.readdirSync(home), []);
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
