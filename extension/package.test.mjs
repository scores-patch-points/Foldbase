// The extension package: a valid zip containing the extension shell and every file the engine needs, ready to load unpacked.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildExtension, importsOf } from './package.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));

/** the package's entries as name -> bytes (it is a STORE zip: each file follows its local header as it is) */
function unzip(buf) {
  const entries = new Map();
  for (let at = 0; buf.readUInt32LE(at) === 0x04034b50;) {
    const size = buf.readUInt32LE(at + 18), name = buf.readUInt16LE(at + 26), start = at + 30 + name + buf.readUInt16LE(at + 28);
    entries.set(buf.toString('utf8', at + 30, at + 30 + name), buf.subarray(start, start + size)); at = start + size;
  }
  return entries;
}
function built() {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'eodb-ext-'));
  try { return unzip(fs.readFileSync(buildExtension(out).file)); } finally { fs.rmSync(out, { recursive: true, force: true }); }
}

test('the extension package is a valid zip with the shell and the engine', () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'eodb-ext-'));
  const r = buildExtension(out);
  const buf = fs.readFileSync(r.file);

  assert.ok(buf.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04])), 'starts with the local-file-header magic (PK\\x03\\x04)');
  assert.ok(buf.subarray(buf.length - 22, buf.length - 18).equals(Buffer.from([0x50, 0x4b, 0x05, 0x06])), 'ends with the end-of-central-directory magic (PK\\x05\\x06)');

  for (const name of ['manifest.json', 'background.js', 'content.js', 'popup.html', 'sidepanel.html', 'engine.mjs', 'net.mjs', 'tabular.mjs', 'vendor/pharos/core.mjs', 'vendor/pharos/cells.json']) {
    assert.ok(buf.includes(Buffer.from(name, 'utf8')), `${name} is in the package`);
  }
  // every vendored pharos file, in folders too, is an entry with its own bytes (the signing code imports from a subfolder)
  const entries = unzip(buf);
  const pharos = path.join(here, '..', 'app', 'vendor', 'pharos');
  const walk = (at = '') => fs.readdirSync(path.join(pharos, at), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(`${at}${e.name}/`) : [at + e.name]));
  assert.ok(walk().some((f) => f.startsWith('vendor/')), 'there is a subfolder to carry');
  for (const f of walk()) assert.ok(entries.get('vendor/pharos/' + f)?.equals(fs.readFileSync(path.join(pharos, f))), `vendor/pharos/${f} is in the package`);
  // the manifest is valid JSON and declares a module service worker
  const m = JSON.parse(fs.readFileSync(path.join(here, 'manifest.json'), 'utf8'));
  assert.equal(m.manifest_version, 3);
  assert.equal(m.background.service_worker, 'background.js');
  fs.rmSync(out, { recursive: true, force: true });
});

test('every import inside the package resolves to a file inside the package', () => {
  const entries = built(); let seen = 0;
  for (const [name, data] of entries) {
    if (!name.endsWith('.js') && !name.endsWith('.mjs')) continue;
    for (const spec of importsOf(data.toString('utf8'))) {
      seen++;
      assert.ok(spec.startsWith('.'), `${name} imports "${spec}", which a browser cannot load`);
      assert.ok(entries.has(path.posix.join(path.posix.dirname(name), spec)), `${name} imports "${spec}", which is not in the package`);
    }
  }
  assert.ok(seen > 40, 'the check found the imports it is meant to check');
});

test('the pages run no script of their own text, and the scripts they name are packaged', () => {
  const entries = built();
  const pages = [...entries].filter(([name]) => name.endsWith('.html'));
  assert.equal(pages.length, 2);
  for (const [name, data] of pages) {
    const html = data.toString('utf8'), tags = html.split('<script').slice(1);
    assert.ok(tags.length, `${name} has a script`);
    for (const tag of tags) {
      // a classic script, or a module (the browser panel imports the app's files): either way only from a file, never written into the page
      const src = (/^(?: type="module")? src="([^"]+)"$/.exec(tag.slice(0, tag.indexOf('>'))) || [])[1] ?? null;   // regex-ok: markup
      assert.ok(src && entries.has(src), `${name}: an extension page may only run a script from a file in the package`);
      assert.ok(tag.slice(tag.indexOf('>') + 1, tag.indexOf('</script>')).trim() === '', `${name}: no script text beside src`);
    }
  }
});

test('the AGPL code in the package travels with its licence and notice', () => {
  const entries = built();
  assert.ok(entries.has('filen.mjs'), 'the engine imports it');
  for (const f of ['vendor/filen/LICENSE', 'vendor/filen/NOTICE.md']) assert.ok(entries.has(f), `${f} is in the package`);
});

// The real module loader, given only what is in the package. require() refuses a module graph that waits at the top level, as a service
// worker does; Node has no IndexedDB, so the space opens in memory.
const BOOT = `
  const fs = require('node:fs'), path = require('node:path'), { pathToFileURL, fileURLToPath } = require('node:url');
  const dir = process.argv[1]; let listener;
  globalThis.chrome = { runtime: { getURL: (p) => pathToFileURL(path.join(dir, p)).href, onMessage: { addListener: (f) => { listener = f; } } } };
  globalThis.fetch = async (u) => { if (String(u).startsWith('file:')) return new Response(fs.readFileSync(fileURLToPath(u))); throw new Error('no network in this test'); };
  require(path.join(dir, 'background.js'));
  listener({ t: 'status' }, {}, (answer) => { process.stdout.write(JSON.stringify(answer)); process.exit(0); });
`;
test('the background worker starts from the package alone and answers', { skip: !process.features.require_module && 'needs a Node that can require() an ES module' }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'eodb-ext-run-'));
  try {
    for (const [name, data] of built()) { fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true }); fs.writeFileSync(path.join(dir, name), data); }
    fs.writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}');   // what "type": "module" in the manifest says to the browser
    const r = spawnSync(process.execPath, ['-e', BOOT, dir], { encoding: 'utf8', timeout: 30000 });
    assert.equal(r.status, 0, r.stderr.slice(0, 600));
    const answer = JSON.parse(r.stdout);
    assert.equal(answer.ok, true, JSON.stringify(answer));
    assert.equal(answer.role, 'solo');
    assert.ok(answer.entries > 0 && answer.device, 'a space was opened and named');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('started through a folder reached by a link, it still builds', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'eodb-ext-link-')), link = path.join(tmp, 'A copy'), out = path.join(tmp, 'saf');
  try {
    fs.symlinkSync(here, link);
    const r = spawnSync(process.execPath, [path.join(link, 'package.mjs'), '--safari', out], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr); assert.ok(fs.existsSync(path.join(out, 'manifest.json')), `wrote nothing: ${r.stdout}${r.stderr}`);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('the popup and the panel call themselves Foldbase, as the store entry does', () => {
  for (const page of ['popup.html', 'sidepanel.html']) assert.ok(!/EODB/.test(fs.readFileSync(path.join(here, page), 'utf8')), page);
});
