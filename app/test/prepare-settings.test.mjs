// the owner's choices about preparing: one small file, written whole, changes recorded as lines never erased, a file that cannot be read is never taken as "on"
import { test } from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { readSettings, writeSettings, setSkipped, isSkipped, fileKey, settingsFile } from '../prepare-settings.mjs';
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'fb-settings-')), SHA = 'ab'.repeat(32);
test('with no file: on, no tools folder, nothing left out; and reading writes nothing', () => {
  const home = tmp(); assert.deepEqual(readSettings(home), { ingest: true, tools: null, skipped: {} }); assert.deepEqual(fs.readdirSync(home), []);
});
test('a choice is saved whole and private, over what was there, and a line says when and what', () => {
  const home = tmp(); writeSettings(home, { ingest: false }); assert.deepEqual(readSettings(home), { ingest: false, tools: null, skipped: {} }); assert.equal(fs.statSync(settingsFile(home)).mode & 0o777, 0o600);
  writeSettings(home, { tools: '/some/bin' }); const s = readSettings(home); assert.deepEqual([s.ingest, s.tools], [false, '/some/bin'], 'one choice does not undo another'); writeSettings(home, { ingest: true, tools: null }); assert.deepEqual(readSettings(home), { ingest: true, tools: null, skipped: {} });
  const lines = fs.readFileSync(path.join(home, 'prepare-settings.log'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)); assert.equal(lines.length, 3, 'every change is a line; none is rewritten'); assert.deepEqual(lines.map((l) => l.ingest), [false, undefined, true]); assert.ok(lines.every((l) => l.at));
  assert.deepEqual(fs.readdirSync(home).filter((f) => f.endsWith('.tmp')), [], 'no half-written file is left');
});
test('videos are left out and taken back in by sha256 or by name|size|mtime, each remembered with when', () => {
  const home = tmp(), key = fileKey('a b.mp4', 12, 1700000000000); assert.equal(key, 'a b.mp4|12|1700000000000'); const s = setSkipped(home, [key, SHA], true); assert.deepEqual(Object.keys(s.skipped).sort(), [key, SHA].sort()); assert.match(s.skipped[SHA], /^\d{4}-\d\d-\d\dT/);
  const r = readSettings(home); assert.equal(isSkipped(r, { sha256: SHA }), true); assert.equal(isSkipped(r, { key }), true); assert.equal(isSkipped(r, { sha256: 'cd'.repeat(32), key: 'other|1|1' }), false); assert.equal(isSkipped(r, {}), false); assert.equal(isSkipped(r, { sha256: undefined, key: undefined }), false);
  const first = r.skipped[SHA]; setSkipped(home, [SHA], true); assert.equal(readSettings(home).skipped[SHA], first, 'leaving it out twice keeps the first time'); setSkipped(home, [SHA], false); assert.equal(isSkipped(readSettings(home), { sha256: SHA }), false); assert.equal(isSkipped(readSettings(home), { key }), true, 'the other name for it is separate');
});
test('a file that cannot be read is off, says why, is kept aside (never overwritten) when the next choice is saved, and the choice is not lost', () => {
  const home = tmp(); fs.writeFileSync(settingsFile(home), '{"ingest": tru'); const r = readSettings(home); assert.equal(r.ingest, false); assert.match(r.damaged, /not readable/);
  for (const bad of ['[]', 'null', '7']) { fs.writeFileSync(settingsFile(home), bad); assert.equal(readSettings(home).ingest, false, `${bad} is not a settings file`); }
  fs.writeFileSync(settingsFile(home), '{"ingest": tru'); writeSettings(home, { ingest: true }); assert.deepEqual(readSettings(home), { ingest: true, tools: null, skipped: {} }); const aside = fs.readdirSync(home).filter((f) => f.includes('.damaged-')); assert.equal(aside.length, 1); assert.equal(fs.readFileSync(path.join(home, aside[0]), 'utf8'), '{"ingest": tru');
});
test('odd values are not believed: only false turns it off, a tools folder is a non-empty string, left-out is an object', () => {
  const home = tmp(); fs.writeFileSync(settingsFile(home), JSON.stringify({ ingest: 0, tools: 5, skipped: [1] })); assert.deepEqual(readSettings(home), { ingest: true, tools: null, skipped: {} });
});
