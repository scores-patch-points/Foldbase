// tools/seal-drive.mjs: round trip, hidden names, wrong passphrase, tampering, a missing part, resume.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { backup, verify, restore } from './tools/seal-drive.mjs';

const opts = { chunk: 1000, part: 3000, rounds: 1000 };   // small, so one file spans parts and the test runs fast
const make = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'cask-')), src = path.join(d, 'src');
  fs.mkdirSync(path.join(src, 'secret-folder', 'empty'), { recursive: true });
  fs.mkdirSync(path.join(src, '.Trashes'));
  fs.writeFileSync(path.join(src, 'secret-folder', 'big.bin'), crypto.randomBytes(10500));
  fs.writeFileSync(path.join(src, 'secret-folder', 'none'), '');
  fs.writeFileSync(path.join(src, 'note.txt'), 'very secret words');
  fs.symlinkSync('note.txt', path.join(src, 'link'));
  return { d, src, out: path.join(d, 'out'), back: path.join(d, 'back') };
};
const bytesOf = (dir) => Buffer.concat(fs.readdirSync(dir).map((f) => Buffer.concat([Buffer.from(f), fs.readFileSync(path.join(dir, f))])));

test('seals, verifies and restores; names and contents are not readable', async () => {
  const { src, out, back } = make();
  assert.deepEqual((await backup(src, out, 'a long passphrase', opts)).errors, []);
  assert.ok(fs.readdirSync(out).filter((f) => f.endsWith('.bin')).length > 2);
  for (const word of ['secret-folder', 'note.txt', 'very secret words']) assert.equal(bytesOf(out).includes(word), false);
  assert.deepEqual(await verify(src, out, 'a long passphrase'), { checked: 6, errors: [] });
  await restore(out, back, 'a long passphrase');
  for (const f of ['secret-folder/big.bin', 'secret-folder/none', 'note.txt']) assert.deepEqual(fs.readFileSync(path.join(back, f)), fs.readFileSync(path.join(src, f)));
  assert.equal(fs.readlinkSync(path.join(back, 'link')), 'note.txt');
  assert.ok(fs.statSync(path.join(back, 'secret-folder', 'empty')).isDirectory());
  await assert.rejects(restore(out, back, 'a long passphrase'), /empty folder/);
});

test('a wrong passphrase, a changed byte and a missing part are refused', async () => {
  const { src, out, back } = make();
  await backup(src, out, 'a long passphrase', opts);
  await assert.rejects(restore(out, back, 'another passphrase'), /wrong passphrase/);
  const bin = path.join(out, 'part-000001.bin'), was = fs.readFileSync(bin), bad = Buffer.from(was);
  bad[50] ^= 1; fs.writeFileSync(bin, bad);
  await assert.rejects(verify(src, out, 'a long passphrase'));
  fs.writeFileSync(bin, was);
  fs.rmSync(path.join(out, 'part-000002.idx'));
  await assert.rejects(verify(src, out, 'a long passphrase'), /missing/);
});

test('a changed source is caught, and a second run resumes and catches up', async () => {
  const { src, out, back } = make();
  await backup(src, out, 'a long passphrase', opts);
  const last = fs.readdirSync(out).filter((f) => f.endsWith('.idx')).sort().at(-1);
  fs.rmSync(path.join(out, last)); fs.rmSync(path.join(out, 'done'));   // as if stopped before the last part was noted
  await assert.rejects(verify(src, out, 'a long passphrase'), /did not finish/);
  fs.writeFileSync(path.join(src, 'note.txt'), 'changed');
  await backup(src, out, 'a long passphrase', opts);
  assert.deepEqual((await verify(src, out, 'a long passphrase')).errors, []);
  fs.writeFileSync(path.join(src, 'note.txt'), 'CHANGED');
  assert.equal((await verify(src, out, 'a long passphrase')).errors.length, 1);
  await restore(out, back, 'a long passphrase');
  assert.equal(fs.readFileSync(path.join(back, 'note.txt'), 'utf8'), 'changed');
});
