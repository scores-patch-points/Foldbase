// The name reader's installer (local/ai-reader.mjs), with no download: what it would run, from where, and when it counts as here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LOCK, steps, installReader, removeReader, readerPython, readerDir } from '../local/ai-reader.mjs';
import { judgeFrom } from '../connect/keeper.mjs';

const home = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'fb-reader-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return { HOME: d }; };
const fake = async (file, args) => { if (args.includes('venv')) { const d = args.at(-1); fs.mkdirSync(path.join(d, 'bin'), { recursive: true }); fs.writeFileSync(path.join(d, 'pyvenv.cfg'), ''); fs.writeFileSync(path.join(d, 'bin', 'python'), ''); } };

test('every file is named by version and sha256, and comes from pypi.org or spaCy\'s releases', () => {
  const rows = fs.readFileSync(LOCK, 'utf8').split('\n').filter((l) => l && !l.startsWith('#')); assert.ok(rows.length > 40);
  for (const r of rows) {
    const [name, ...rest] = r.split(' '), url = rest[0] === '@';
    if (url) { assert.equal(name, 'en_core_web_lg'); assert.ok(rest[1].startsWith('https://github.com/explosion/spacy-models/releases/download/')); } else assert.match(name, /^[\w.-]+==[\w.]+$/);
    const hashes = rest.slice(url ? 2 : 0); assert.ok(hashes.length); for (const h of hashes) assert.match(h, /^--hash=sha256:[0-9a-f]{64}$/);
  }
  const pip = steps('/x/python3.12', '/y')[1][1].join(' ');
  for (const must of ['--isolated', '--index-url https://pypi.org/simple', '--only-binary :all:', '--require-hashes', '--no-deps']) assert.ok(pip.includes(must), must);
});
test('it counts as here only after it found a made-up name, and only for this list', async (t) => {
  const env = home(t), at = path.join(readerDir(env), 'bin', 'python');
  assert.equal(readerPython(env), null); assert.equal(judgeFrom(env), null);
  await assert.rejects(installReader({ env, python: '/x', run: fake, attempt: async () => false }), /not used/); assert.equal(readerPython(env), null);
  await assert.rejects(installReader({ env, python: '/x', run: async () => { throw new Error('THESE PACKAGES DO NOT MATCH THE HASHES'); }, attempt: async () => true }), /HASHES/); assert.equal(readerPython(env), null);
  await installReader({ env, python: '/x', run: fake, attempt: async () => true }); assert.equal(readerPython(env), at);
  assert.equal(judgeFrom({ ...env, FOLDBASE_JUDGE: 'off' }), null);
  fs.writeFileSync(path.join(readerDir(env), 'ready.json'), '{"list":"another"}'); assert.equal(readerPython(env), null);
  assert.equal(removeReader({ env }).removed, readerDir(env)); assert.ok(!fs.existsSync(readerDir(env)));
});
test('a folder that holds something else is left alone', async (t) => {
  const env = home(t), d = readerDir(env); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'mine'), 'x');
  await assert.rejects(installReader({ env, python: '/x', run: fake, attempt: async () => true }), /something else/); assert.throws(() => removeReader({ env }), /something else/);
  assert.ok(fs.existsSync(path.join(d, 'mine')));
});
test('no Python it can use: one sentence saying what to do', async (t) => { await assert.rejects(installReader({ env: home(t), python: null }), /python\.org/); });
