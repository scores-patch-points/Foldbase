// the vendored pharos and chat modules are exactly what their pins say
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'vendor');
const pins = fs.readFileSync(path.join(dir, 'VENDOR.sha256'), 'utf8').trim().split('\n').map((l) => l.split(/\s+/));
// the editors, the QR readers and the rest that has no folder check of its own: every script, style and program here runs in the app (noble-secp256k1 has a pin file of its own, checked by nostr.test.mjs)
const RUNS = /\.(m?js|css|wasm)$/, rest = (f) => RUNS.test(f) && (!f.includes('/') || /^(editors|jsqr|konva|opaque|opencode|tts)\//.test(f));   // regex-ok: file names
const where = (name) => (loose.has(name) || name.startsWith('chat/') || name.startsWith('foldchat/') || name.startsWith('alhazen/') || name.startsWith('brotli/') || name.startsWith('js-yaml/') || name.startsWith('dafthunk/') || name.startsWith('forms/') || name.startsWith('pipe/') || name.startsWith('papaparse/') || name.startsWith('formula/') || name.startsWith('slate/') || name.startsWith('holodeck/') || name.startsWith('fold/') || name.startsWith('gary/') || name.startsWith('matrix/') ? path.join(dir, name) : path.join(dir, 'pharos', name));
// every file under a folder, however deep, as 'a/b.js'
const walk = (root, at = '') => fs.readdirSync(path.join(root, at), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(root, `${at}${e.name}/`) : [at + e.name]));
const loose = new Set(walk(dir).filter(rest));
test('every vendored file matches its sha256 pin, and every vendored file is pinned', () => {
  assert.ok(pins.length >= 7);
  for (const [hash, name] of pins) assert.equal(crypto.createHash('sha256').update(fs.readFileSync(where(name))).digest('hex'), hash, `${name} was edited or is out of date`);
  const files = [...walk(path.join(dir, 'pharos')), ...fs.readdirSync(path.join(dir, 'chat')).map((f) => 'chat/' + f), ...fs.readdirSync(path.join(dir, 'foldchat')).map((f) => 'foldchat/' + f), ...fs.readdirSync(path.join(dir, 'brotli')).map((f) => 'brotli/' + f), ...fs.readdirSync(path.join(dir, 'js-yaml')).map((f) => 'js-yaml/' + f), ...fs.readdirSync(path.join(dir, 'alhazen')).map((f) => 'alhazen/' + f), ...fs.readdirSync(path.join(dir, 'dafthunk')).map((f) => 'dafthunk/' + f), ...fs.readdirSync(path.join(dir, 'forms')).map((f) => 'forms/' + f), ...fs.readdirSync(path.join(dir, 'pipe')).map((f) => 'pipe/' + f), ...fs.readdirSync(path.join(dir, 'papaparse')).map((f) => 'papaparse/' + f), ...fs.readdirSync(path.join(dir, 'formula')).map((f) => 'formula/' + f), ...fs.readdirSync(path.join(dir, 'slate')).map((f) => 'slate/' + f), ...fs.readdirSync(path.join(dir, 'holodeck')).map((f) => 'holodeck/' + f), ...fs.readdirSync(path.join(dir, 'fold')).map((f) => 'fold/' + f), ...fs.readdirSync(path.join(dir, 'gary')).map((f) => 'gary/' + f), 'matrix/matrix.js', 'matrix/pkg/matrix_sdk_crypto_wasm_bg.wasm', ...loose].sort();
  assert.deepEqual(pins.map((p) => p[1]).sort(), files);
});
test('no folder of vendored scripts is outside that check', () => {
  const seen = new Set([...pins.map((p) => p[1]), ...pins.map((p) => 'pharos/' + p[1])]);
  assert.deepEqual(walk(dir).filter((f) => RUNS.test(f) && !seen.has(f) && !f.startsWith('noble-secp256k1/')), []);
});
test('the chat copy names the foldbase-chat commit it came from', () => {
  const readme = fs.readFileSync(path.join(dir, 'README.txt'), 'utf8');
  assert.match(readme, /foldbase-chat commit: [0-9a-f]{40}/);
});

// a copy that leaves out a file the others import loads nothing at all in the page
test('every relative import among the vendored chat modules is vendored too', () => {
  const dir = new URL('../vendor/chat/', import.meta.url);
  for (const f of fs.readdirSync(dir)) for (const m of fs.readFileSync(new URL(f, dir), 'utf8').matchAll(/from '(\.\/[^']+)'/g)) assert.ok(fs.existsSync(new URL(m[1], dir)), `${f} imports ${m[1]}, which is not vendored`);
});

// the pharos modules reach into pharos/vendor: every path they name must be there, and be a path (a browser cannot resolve a package name)
test('every import among the vendored pharos modules is a relative file that is vendored too', () => {
  const root = path.join(dir, 'pharos'); let seen = 0;
  // noble's files are .js: without this mark a Node older than 20.19 (the app says 18+) reads them as CommonJS and signing does not load
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).type, 'module');
  for (const f of walk(root).filter((x) => x.endsWith('.js') || x.endsWith('.mjs'))) {
    const src = fs.readFileSync(path.join(root, f), 'utf8');
    for (const m of src.matchAll(/^\s*(?:import|export)\b[^;'"]*?\bfrom\s*['"]([^'"]+)['"]|^\s*import\s*['"]([^'"]+)['"]|\bimport\(\s*['"]([^'"]+)['"]/gm)) {   // regex-ok: import paths in source
      const spec = m[1] || m[2] || m[3], to = path.resolve(root, path.dirname(f), spec); seen++;
      assert.ok(spec.startsWith('.') && to.startsWith(root + path.sep) && fs.existsSync(to), `${f} imports ${spec}, which is not vendored`);
    }
  }
  assert.ok(seen > 20, 'the check found the imports it is meant to check');
});

// Slate's preparation: the copy names its Slate base commit, and the process version it carries is the one the README states
test('the Slate copy names its Slate commit and carries the process version the README states', async () => {
  const readme = fs.readFileSync(path.join(dir, 'README.txt'), 'utf8'); assert.match(readme, /Slate commit: [0-9a-f]{40}/);
  const { PREPARE_VERSION } = await import('../vendor/slate/prepare.mjs'); assert.ok(readme.includes(`Process version: ${PREPARE_VERSION}`), 'README.txt names another process version than the vendored code');
});
test('every relative import among the vendored Slate files is vendored too', () => {
  const d = new URL('../vendor/slate/', import.meta.url);
  for (const f of fs.readdirSync(d)) for (const m of fs.readFileSync(new URL(f, d), 'utf8').matchAll(/from "(\.\/[^"]+)"/g)) assert.ok(fs.existsSync(new URL(m[1], d)), `${f} imports ${m[1]}, which is not vendored`);   // regex-ok: import paths in source
});

// what a model is given for an agent's step is built with The Fold's own two modules (agent-fold.mjs): the copy names its commit, and imports nothing
test('the copy of The Fold\'s fold and scoper names its commit and needs no other file', () => {
  const readme = fs.readFileSync(path.join(dir, 'README.txt'), 'utf8'); assert.match(readme, /the-fold fold commit: [0-9a-f]{40}/);
  for (const f of ['fold.js', 'fold-chat-scope.js']) assert.ok(!/^\s*import\s/m.test(fs.readFileSync(path.join(dir, 'fold', f), 'utf8')), `${f} imports something that is not vendored`);   // regex-ok: import statements in source
});
