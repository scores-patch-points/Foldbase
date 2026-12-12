// pwa.test.mjs: installable, and updating itself from the commit it was built from.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.join(here, '..', '..');
const read = (p) => fs.readFileSync(path.join(repo, p), 'utf8');

test('the manifest has what an install needs', () => {
  const m = JSON.parse(read('app/manifest.webmanifest'));
  for (const k of ['name', 'short_name', 'id', 'start_url', 'scope', 'display']) assert.ok(m[k], k);
  assert.equal(m.display, 'standalone');
  const sizes = Object.fromEntries(m.icons.map((i) => [i.sizes, i.type]));
  assert.equal(sizes['192x192'], 'image/png');
  assert.equal(sizes['512x512'], 'image/png');
  for (const i of m.icons) assert.ok(fs.existsSync(path.join(repo, 'app', i.src)), i.src);
});

test('the page declares itself installable: manifest, theme, apple icon, worker', () => {
  const h = read('app/index.html');
  assert.ok(h.includes('rel="manifest"'), 'manifest link');
  assert.ok(h.includes('name="theme-color"'), 'theme-color');
  assert.ok(h.includes('rel="apple-touch-icon"'), 'apple touch icon for Add to Home Screen');
  assert.ok(h.includes("navigator.serviceWorker.register('./sw.js')"), 'worker registration');
  assert.ok(h.includes('beforeinstallprompt') && h.includes('installApp'), 'the install button is wired, not just declared');
});

test('serve.mjs answers /version.json with the commit it was built from', async () => {
  const { server } = await import('../serve.mjs');
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const r = await fetch('http://127.0.0.1:' + server.address().port + '/version.json');
    assert.equal(r.status, 200);
    const v = await r.json();
    assert.match(v.sha, /^[0-9a-f]{40}$/);
    assert.equal(typeof v.at, 'string');
    const head = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' });
    if (head.status === 0) assert.equal(v.sha, head.stdout.trim(), 'the running checkout names itself');
  } finally { await new Promise((r) => server.close(r)); }
});
