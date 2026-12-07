// the vendored pharos and chat modules are exactly what their pins say
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'vendor');
const pins = fs.readFileSync(path.join(dir, 'VENDOR.sha256'), 'utf8').trim().split('\n').map((l) => l.split(/\s+/));
const where = (name) => (name.startsWith('chat/') || name.startsWith('alhazen/') || name.startsWith('dafthunk/') || name.startsWith('forms/') || name.startsWith('pipe/') ? path.join(dir, name) : path.join(dir, 'pharos', name));
test('every vendored file matches its sha256 pin, and every vendored file is pinned', () => {
  assert.ok(pins.length >= 7);
  for (const [hash, name] of pins) assert.equal(crypto.createHash('sha256').update(fs.readFileSync(where(name))).digest('hex'), hash, `${name} was edited or is out of date`);
  const files = [...fs.readdirSync(path.join(dir, 'pharos')), ...fs.readdirSync(path.join(dir, 'chat')).map((f) => 'chat/' + f), ...fs.readdirSync(path.join(dir, 'alhazen')).map((f) => 'alhazen/' + f), ...fs.readdirSync(path.join(dir, 'dafthunk')).map((f) => 'dafthunk/' + f), ...fs.readdirSync(path.join(dir, 'forms')).map((f) => 'forms/' + f), ...fs.readdirSync(path.join(dir, 'pipe')).map((f) => 'pipe/' + f)].sort();
  assert.deepEqual(pins.map((p) => p[1]).sort(), files);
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
