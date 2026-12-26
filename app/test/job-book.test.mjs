// What a device remembers of work it was asked to do (hyphae/job-book.mjs).
// What would show it wrong: one job run twice, whatever is replayed, restarted, forgotten or done to the clock; "not known" where it is known, or the other way; answers that fill the disk.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { jobBook } from '../hyphae/job-book.mjs';
import { diskJournals } from '../hyphae/pass-disk.mjs';

const id = () => crypto.randomBytes(16).toString('hex'), HOUR = 3_600_000;
const folder = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'jb-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return () => diskJournals(d).of('jobs'); };

test('a job runs once; asked again, the same answer', async (t) => {
  const at = folder(t), b = jobBook({ journal: at(), now: () => 1000 }), j = id();
  assert.deepEqual(await b.say(j), { state: 'not-known' });
  const both = await Promise.all([b.take(j, 1000 + HOUR), b.take(j, 1000 + HOUR)]); assert.deepEqual(both.map((x) => x.run), [true, false], 'asked twice at once');
  assert.equal((await b.say(j)).state, 'taken'); await b.started(j); assert.equal((await b.say(j)).state, 'started');
  const out = new TextEncoder().encode('answer'); await b.finished(j, out);
  const again = await b.take(j, 1000 + HOUR); assert.equal(again.run, false); assert.equal(again.state, 'finished'); assert.equal(again.sha, crypto.createHash('sha256').update(out).digest('hex')); assert.deepEqual(await b.answer(j), out);
  await b.release(j); assert.equal(await b.answer(j), null); assert.equal((await b.take(j, 1000 + HOUR)).run, false, 'let go, and still never again');
});

test('the program stopped: before the start it may run, after it never again, and it says which', async (t) => {
  const at = folder(t), a = jobBook({ journal: at(), now: () => 1 }), x = id(), y = id();
  await a.take(x, HOUR); await a.take(y, HOUR); await a.started(y);
  const b = jobBook({ journal: at(), now: () => 1 }); assert.equal((await b.say(y)).state, 'broken-off'); assert.equal((await b.take(y, HOUR)).run, false);
  assert.equal((await b.take(x, HOUR)).run, true); assert.equal((await b.take(x, HOUR)).run, false);
});

test('a job with no end, a past one, or a far one is refused; a forgotten one is not run again even if the clock goes back', async (t) => {
  let now = 1000; const at = folder(t), b = jobBook({ journal: at(), now: () => now }), j = id();
  for (const until of [undefined, NaN, 1000, 1000 + 30 * 24 * HOUR]) assert.equal((await b.take(id(), until)).run, false, String(until));
  await b.take(j, 2000); await b.started(j); await b.finished(j, new Uint8Array(3)); now = 2001; await b.sweep();
  assert.deepEqual(await b.say(j), { state: 'not-known' }); assert.equal(await b.answer(j), null);
  now = 1500; assert.deepEqual(await b.take(j, 2000), { run: false, state: 'expired' }); assert.equal((await jobBook({ journal: at(), now: () => now }).take(j, 2000)).run, false, 'nor after a restart');
  assert.equal((await b.take(id(), 2500)).run, true);
});

test('answers stop at their limit: what does not fit is said to be not kept', async (t) => {
  const b = jobBook({ journal: folder(t)(), now: () => 1, keepBytes: 100 }), j = [id(), id(), id()];
  for (const k of j) { await b.take(k, HOUR); await b.started(k); }
  await b.finished(j[0], new Uint8Array(80)); await b.finished(j[1], new Uint8Array(30));
  assert.equal((await b.say(j[0])).kept, true); assert.equal((await b.say(j[1])).kept, false); assert.equal((await b.say(j[1])).state, 'finished'); assert.equal(await b.answer(j[1]), null);
  await b.release(j[0]); await b.finished(j[2], new Uint8Array(30)); assert.equal((await b.say(j[2])).kept, true);
});

test('a name that is not one, or steps out of order, change nothing', async (t) => {
  const b = jobBook({ journal: folder(t)(), now: () => 1 }), j = id();
  await assert.rejects(b.take('../x', HOUR)); await assert.rejects(b.started(j)); await assert.rejects(b.finished(j, new Uint8Array(1)));
  await b.take(j, HOUR); await b.started(j); await assert.rejects(b.started(j), 'started once'); await b.finished(j, new Uint8Array(1)); await assert.rejects(b.finished(j, new Uint8Array(2)));
});
