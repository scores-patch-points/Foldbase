// The offload job moves old uploads to the cold store, keeps the new ones, drops expired cold copies, writes a small backup, and refuses to run when the cold store is not mounted.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const JOB = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'deploy', 'matrix', 'offload.py');
const write = (p, body = 'x', ageHours = 0) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, body); const t = (Date.now() - ageHours * 3600e3) / 1000; fs.utimesSync(p, t, t); };
const media = (root, id, body, age) => write(path.join(root, 'local_content', id.slice(0, 2), id.slice(2, 4), id.slice(4)), body, age);

function world(live) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'offload-')), bin = path.join(dir, 'bin'); fs.mkdirSync(bin);
  const local = path.join(dir, 'local'), cold = path.join(dir, 'cold'), secrets = path.join(dir, 'etc'); fs.mkdirSync(local); fs.mkdirSync(cold); write(path.join(secrets, 'k.yaml'), 'secret: 1');
  fs.writeFileSync(path.join(bin, 'psql'), `#!/bin/sh\nprintf '%s\\n' ${live.map((i) => `'${i}'`).join(' ')}\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(bin, 'pg_dump'), '#!/bin/sh\nwhile [ "$1" ]; do [ "$1" = -f ] && out="$2"; shift; done; echo DUMP > "$out"\n', { mode: 0o755 });
  const conf = path.join(dir, 'conf.json'); fs.writeFileSync(conf, JSON.stringify({ local, cold, secrets: [secrets], require_mount: false, hot_hours: 24, max_bytes: 1e9, keep_backups: 2 }));
  const run = (...a) => spawnSync('python3', ['-I', JOB, conf, ...a], { env: { ...process.env, PATH: bin + ':' + process.env.PATH }, encoding: 'utf8' });
  return { dir, local, cold, conf, run, coldFile: (id) => path.join(cold, 'media', 'local_content', id.slice(0, 2), id.slice(2, 4), id.slice(4)), localFile: (id) => path.join(local, 'local_content', id.slice(0, 2), id.slice(2, 4), id.slice(4)) };
}

test('old uploads move to the cold store and the local copy goes; fresh ones stay; expired cold copies are dropped; a backup is written', () => {
  const w = world(['AAAAAAAAAAAAAAAA', 'BBBBBBBBBBBBBBBB']);
  fs.writeFileSync(path.join(w.cold, '.foldbase-offload'), '');
  media(w.local, 'AAAAAAAAAAAAAAAA', 'old-sealed-blob', 48); media(w.local, 'BBBBBBBBBBBBBBBB', 'fresh-blob', 1);
  write(path.join(w.cold, 'media', 'local_content', 'CC', 'CC', 'CCCCCCCCCCCC'), 'expired', 100);      // Synapse no longer lists CC…, so this is an orphan
  const r = w.run(); assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(fs.existsSync(w.localFile('AAAAAAAAAAAAAAAA')), false, 'old local copy removed');
  assert.equal(fs.readFileSync(w.coldFile('AAAAAAAAAAAAAAAA'), 'utf8'), 'old-sealed-blob', 'old upload now in the cold store, same bytes');
  assert.equal(fs.existsSync(w.localFile('BBBBBBBBBBBBBBBB')), true, 'fresh upload stays local');
  assert.equal(fs.existsSync(w.coldFile('BBBBBBBBBBBBBBBB')), false, 'fresh upload is not moved yet');
  assert.equal(fs.existsSync(w.coldFile('CCCCCCCCCCCCCCCC')), false, 'expired cold copy removed');
  const backups = fs.readdirSync(path.join(w.cold, 'backups')); assert.equal(backups.length, 1); assert.match(r.stdout, /backup written/);
  assert.doesNotMatch(r.stdout, /AAAA|sealed|blob/, 'the log holds counts, never names');
});

test('an old upload already in the cold store with the same size is only removed locally; a different size is copied again', () => {
  const w = world(['AAAAAAAAAAAAAAAA', 'BBBBBBBBBBBBBBBB']); fs.writeFileSync(path.join(w.cold, '.foldbase-offload'), '');
  media(w.local, 'AAAAAAAAAAAAAAAA', 'same-bytes', 48); write(w.coldFile('AAAAAAAAAAAAAAAA'), 'same-bytes', 30);
  media(w.local, 'BBBBBBBBBBBBBBBB', 'whole-file-here', 48); write(w.coldFile('BBBBBBBBBBBBBBBB'), 'cut', 30);      // a half-copied file
  const r = w.run(); assert.equal(r.status, 0, r.stdout);
  assert.equal(fs.readFileSync(w.coldFile('BBBBBBBBBBBBBBBB'), 'utf8'), 'whole-file-here'); assert.equal(fs.existsSync(w.localFile('BBBBBBBBBBBBBBBB')), false); assert.equal(fs.existsSync(w.localFile('AAAAAAAAAAAAAAAA')), false);
});

test('without the marker the job does nothing at all (an unmounted folder must never be filled)', () => {
  const w = world(['AAAAAAAAAAAAAAAA']); media(w.local, 'AAAAAAAAAAAAAAAA', 'blob', 48);
  const r = w.run(); assert.equal(r.status, 3); assert.equal(fs.existsSync(w.localFile('AAAAAAAAAAAAAAAA')), true, 'local copy untouched'); assert.equal(fs.existsSync(path.join(w.cold, 'media')), false);
});

test('over the size cap: no copy and no local removal, and the log says so', () => {
  const w = world(['AAAAAAAAAAAAAAAA']); fs.writeFileSync(path.join(w.cold, '.foldbase-offload'), ''); fs.writeFileSync(w.conf, JSON.stringify({ local: w.local, cold: w.cold, require_mount: false, max_bytes: 5, secrets: [] }));
  media(w.local, 'AAAAAAAAAAAAAAAA', 'bigger-than-the-cap', 48); const r = w.run();
  assert.equal(r.status, 0); assert.equal(fs.existsSync(w.localFile('AAAAAAAAAAAAAAAA')), true); assert.match(r.stdout, /held back cap 1/);
});

test('backups: one is kept per run window and only the newest N remain', () => {
  const w = world(['AAAAAAAAAAAAAAAA']); fs.writeFileSync(path.join(w.cold, '.foldbase-offload'), '');
  for (const d of ['20250101-000000', '20250102-000000', '20250103-000000']) write(path.join(w.cold, 'backups', `matrix-${d}.tar`), 'old', 100);
  const r = w.run(); assert.equal(r.status, 0, r.stdout);
  const left = fs.readdirSync(path.join(w.cold, 'backups')).sort(); assert.equal(left.length, 2, 'keeps 2'); assert.ok(left[0] >= 'matrix-20250103', 'the oldest were removed, the newest one is the one just written or the newest old');
  const again = w.run(); assert.match(again.stdout, /backup recent/, 'a second run inside the window writes no new backup');
});

test('key rotation: the job writes only to the first (current) store, drains expired files from older stores, and says how many live files an older store still holds', () => {
  const w = world(['AAAAAAAAAAAAAAAA', 'DDDDDDDDDDDDDDDD']); const old = path.join(w.dir, 'old-cold'); fs.mkdirSync(old);
  fs.writeFileSync(path.join(w.cold, '.foldbase-offload'), ''); fs.writeFileSync(path.join(old, '.foldbase-offload'), '');
  fs.writeFileSync(w.conf, JSON.stringify({ local: w.local, cold: [w.cold, old], require_mount: false, secrets: [], max_bytes: 1e9 }));
  media(w.local, 'AAAAAAAAAAAAAAAA', 'blob-a', 48);
  write(path.join(old, 'media', 'local_content', 'DD', 'DD', 'DDDDDDDDDDDD'), 'still-listed', 30);      // live, only in the older store
  write(path.join(old, 'media', 'local_content', 'EE', 'EE', 'EEEEEEEEEEEE'), 'expired', 30);          // no longer listed
  const r = w.run(); assert.equal(r.status, 0, r.stdout);
  assert.equal(fs.existsSync(w.coldFile('AAAAAAAAAAAAAAAA')), true, 'new copies go to the current store');
  assert.equal(fs.existsSync(path.join(old, 'media', 'local_content', 'AA')), false, 'nothing new is written to the older store');
  assert.equal(fs.existsSync(path.join(old, 'media', 'local_content', 'EE', 'EE', 'EEEEEEEEEEEE')), false, 'expired file drained from the older store');
  assert.equal(fs.existsSync(path.join(old, 'media', 'local_content', 'DD', 'DD', 'DDDDDDDDDDDD')), true, 'a file Synapse still lists is kept');
  const n = spawnSync('python3', ['-I', JOB, w.conf, '--live-in', old], { env: { ...process.env, PATH: path.join(w.dir, 'bin') + ':' + process.env.PATH }, encoding: 'utf8' });
  assert.equal(n.stdout.trim(), '1', 'one live file left before the older store may be retired');
});

test('the transit-full flag appears when the cold store has no room left and goes away when there is room again', () => {
  const w = world(['AAAAAAAAAAAAAAAA']); fs.writeFileSync(path.join(w.cold, '.foldbase-offload'), ''); const flag = path.join(w.dir, 'transit-full');
  const conf = (extra) => fs.writeFileSync(w.conf, JSON.stringify({ local: w.local, cold: w.cold, require_mount: false, secrets: [], flag, ...extra }));
  conf({ reserve_bytes: 1e18 }); let r = w.run(); assert.equal(r.status, 0, r.stdout); assert.equal(fs.existsSync(flag), true, 'no room left: flag set'); assert.match(r.stdout, /transit full 1/);
  conf({ reserve_bytes: 1 }); r = w.run(); assert.equal(r.status, 0, r.stdout); assert.equal(fs.existsSync(flag), false, 'room again: flag removed'); assert.match(r.stdout, /transit full 0/);
  conf({ reserve_bytes: 1, max_bytes: 0 }); r = w.run(); assert.equal(fs.existsSync(flag), true, 'at the owner’s cap: flag set');
});
