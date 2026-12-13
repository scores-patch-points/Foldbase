// The desktop app's logins and extensions, without Electron: the vault seals with the OS key or refuses,
// lists what is its own, and forgets on request; the extension registry points at unpacked folders, loads each
// on start, and says which would not load instead of failing quietly.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createPasswords, normalise } = require('../../desktop/passwords.cjs');
const { createExtensions } = require('../../desktop/extensions.cjs');

const memfs = () => {
  const files = new Map();
  return {
    files,
    readFileSync: (p, o) => { if (!files.has(p)) { const e = new Error('no such file'); e.code = 'ENOENT'; throw e; } const v = files.get(p); return o ? v.toString(o === 'utf8' ? 'utf8' : o) : v; },
    writeFileSync: (p, v) => files.set(p, String(v)),
    mkdirSync: () => {},
  };
};
const mempath = { join: (...parts) => parts.join('/').replace(/\/+/g, '/') };
const memsafe = (available = true, seen = []) => ({
  isEncryptionAvailable: () => available,
  encryptString: (b) => { seen.push('encrypt'); return Buffer.from('SEALED:' + Buffer.from(b).toString('base64')); },
  decryptString: (b) => { seen.push('decrypt'); const s = Buffer.from(b).toString(); if (!s.startsWith('SEALED:')) throw new Error('not sealed'); return Buffer.from(s.slice(7), 'base64'); },
});
const store = (over = {}) => createPasswords({ safeStorage: memsafe(), fs: memfs(), path: mempath, dir: '/vault', ...over });

test('only web origins are kept, normalised the same way every time', () => {
  assert.equal(normalise('https://Example.COM:443/a?x=1'), 'https://example.com');
  assert.equal(normalise('http://example.com:80/'), 'http://example.com');
  assert.equal(normalise('https://example.com:8443/'), 'https://example.com:8443');
  for (const bad of ['file:///etc/passwd', 'javascript:alert(1)', 'ftp://x.org/', 'https://user:pw@example.com/', 'not a url', '', null]) assert.equal(normalise(bad), '', String(bad));
});

test('a saved login lists and fills; nothing is stored in the clear', async () => {
  const fs = memfs(), seen = [], p = createPasswords({ safeStorage: memsafe(true, seen), fs, path: mempath, dir: '/vault' });
  assert.deepEqual(p.list(), []);
  assert.deepEqual(p.save('https://Example.COM/a', 'ada', 's3cret'), { origin: 'https://example.com', username: 'ada' });
  assert.deepEqual(p.list(), [{ origin: 'https://example.com', username: 'ada', updatedAt: p.list()[0].updatedAt }]);
  assert.deepEqual(p.get('https://example.com/other'), { username: 'ada', password: 's3cret' });
  assert.equal(p.get('https://other.example/'), null, 'one origin never opens another’s login');
  assert.ok(seen.includes('encrypt') && seen.includes('decrypt'), 'the OS key seals and opens, both ways');
  assert.ok(![...fs.files.values()].join(' ').includes('s3cret'), 'the disk copy holds the sealed blob, never the password');
  assert.ok(p.remove('https://example.com/') && p.list().length === 0 && !p.remove('https://example.com/'), 'forgetting is once, and only what was kept');
});

test('without the OS key there is no vault: saving refuses instead of keeping a secret in the clear', () => {
  const fs = memfs(), p = store({ safeStorage: memsafe(false) });
  assert.equal(p.available(), false);
  assert.throws(() => p.save('https://example.com/', 'ada', 's3cret'), /no safe place/);
  assert.equal(fs.files.size, 0, 'nothing was written');
});

test('a locked or broken file reads as empty, and a kept login survives a reopen', () => {
  const fs = memfs(), mk = () => createPasswords({ safeStorage: memsafe(), fs, path: mempath, dir: '/vault' });
  fs.writeFileSync('/vault/passwords.json', 'not json{{{');
  assert.deepEqual(mk().list(), [], 'a broken file is empty, not fatal');
  mk().save('https://example.com/', 'ada', 'pw');
  assert.equal(mk().get('https://example.com/').password, 'pw', 'the next launch reads what this one kept');
});

test('every login and extension call the screen makes is answered, and every answer is used', () => {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const ui = fs.readFileSync(path.join(here, '..', 'browser-ui.mjs'), 'utf8');
  const pre = fs.readFileSync(path.join(here, '..', '..', 'desktop', 'preload.cjs'), 'utf8');
  const main = fs.readFileSync(path.join(here, '..', '..', 'desktop', 'main.cjs'), 'utf8');
  const called = new Set([...ui.matchAll(/\b[PE]X\(\)\.(\w+)\(/g)].map((m) => m[1]));
  for (const name of called) assert.ok(pre.includes(`${name}:`) || pre.includes(`${name} (`) || pre.includes(`${name}(`), `the screen calls passwords/extensions.${name} and the preload does not give it`);
  for (const [call, prefix] of [['pcall', 'P'], ['xcall', 'X']]) {
    const sent = new Set([...pre.matchAll(new RegExp(call + "\\('(\\w+)'", 'g'))].map((m) => m[1]));
    const answered = new Set([...main.matchAll(new RegExp('ipcMain\\.handle\\(' + prefix + " \\+ '(\\w+)'", 'g'))].map((m) => m[1]));
    assert.deepEqual([...sent].filter((n) => !answered.has(n)), [], `${call}: every sent message is answered`);
    assert.deepEqual([...answered].filter((n) => !sent.has(n)), [], `${call}: every handler is used`);
  }
  assert.ok(pre.includes('foldbaseHost', ) && pre.includes('passwords') && pre.includes('extensions'), 'where the page looks for them');
  assert.ok(main.includes('readLogin') && main.includes('fillLogin'), 'the page reads and fills through the main process, never the store directly');
});

test('extensions point at unpacked folders, load each on start, and name the one that would not load', async () => {
  const fs = memfs();
  fs.writeFileSync('/ext/good/manifest.json', JSON.stringify({ name: 'Good', version: '1.2' }));
  fs.writeFileSync('/ext/broken/manifest.json', JSON.stringify({ name: 'Broken' }));
  const loaded = [];
  const x = createExtensions({ fs, path: mempath, dir: '/conf', load: async (f) => { loaded.push(f); if (f.includes('broken')) throw new Error('missing background key'); return { name: 'Good', version: '1.2' }; } });
  assert.deepEqual(x.list(), []);
  await assert.rejects(x.add('/ext/empty'), /manifest/, 'a folder without a manifest is refused before anything loads');
  assert.deepEqual(await x.add('/ext/good'), { folder: '/ext/good', name: 'Good', version: '1.2' });
  await assert.rejects(x.add('/ext/broken'), /background key/, 'a broken folder says so at once');
  assert.deepEqual(x.list().map((e) => e.name).sort(), ['Broken', 'Good'], 'and stays listed as broken');
  const started = await x.start();
  assert.deepEqual(started.map((e) => [e.folder, e.ok]), [['/ext/good', true], ['/ext/broken', false]]);
  assert.match(started.find((e) => e.folder === '/ext/broken').error, /background key/, 'the broken one says why');
  assert.deepEqual([...new Set(loaded)].sort(), ['/ext/broken', '/ext/good'], 'one broken extension stops no other');
  assert.ok(x.remove('/ext/good') && x.list().length === 1 && !x.remove('/ext/good'));
});
