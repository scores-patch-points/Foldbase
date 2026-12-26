#!/usr/bin/env node
// pack-mac.mjs: Foldbase as one file to hand to someone: a Mac app with Electron and a first copy of the code inside, which then keeps itself at
// GitHub's main (packed-boot.cjs). They need nothing installed. It is signed only "ad hoc", so macOS asks them once before opening it.
//
//   node desktop/pack-mac.mjs [--out Foldbase-mac.zip] [--ref origin/main] [--electron path/to/Electron.app]
//
// Built for the chip of the Electron it is given (Apple silicon or Intel), never both.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeIcon, nameBundle } from '../app/local/install-mac.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)), repo = path.resolve(here, '..');
const value = (f, d) => { const i = process.argv.indexOf(f); return i > 0 ? process.argv[i + 1] : d; };
const run = (cmd, args, opts) => execFileSync(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1024 * 1024 * 1024, ...opts });

const electron = path.resolve(value('--electron', path.join(here, 'node_modules', 'electron', 'dist', 'Electron.app')));
const out = path.resolve(value('--out', 'Foldbase-mac.zip')), ref = value('--ref', 'origin/main');
if (!fs.existsSync(electron)) throw new Error(`there is no Electron at ${electron}: run "npm install" in desktop/, or say --electron`);
const sha = run('git', ['-C', repo, 'rev-parse', `${ref}^{commit}`]).toString().trim();

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'foldbase-pack-'));
try {
  const bundle = path.join(work, 'Foldbase.app'), res = path.join(bundle, 'Contents', 'Resources'), app = path.join(res, 'app'), seed = path.join(app, 'seed');
  run('/usr/bin/ditto', [electron, bundle]);   // ditto keeps the frameworks' own links as Apple made them
  fs.rmSync(path.join(res, 'default_app.asar'), { force: true });
  fs.mkdirSync(seed, { recursive: true });
  // the first copy: exactly what is committed at `ref`, never what happens to be lying in this folder
  const tar = path.join(work, 'seed.tar');
  run('git', ['-C', repo, 'archive', '--format=tar', '-o', tar, sha, 'app', 'extension', 'desktop']);
  run('tar', ['-xf', tar, '-C', seed]);
  fs.writeFileSync(path.join(seed, 'VERSION'), `${sha}\n`);
  fs.copyFileSync(path.join(seed, 'app', 'local', 'update.mjs'), path.join(seed, 'update.mjs'));
  fs.copyFileSync(path.join(here, 'packed-boot.cjs'), path.join(app, 'boot.cjs'));
  fs.writeFileSync(path.join(app, 'package.json'), JSON.stringify({ name: 'foldbase-desktop', productName: 'Foldbase', version: '0.1.0', main: 'boot.cjs' }, null, 2));
  for (const f of ['LICENSE', 'LICENSES.chromium.html']) if (fs.existsSync(path.join(electron, '..', f))) fs.copyFileSync(path.join(electron, '..', f), path.join(res, `electron-${f}`));

  // the icon and the bundle's name are made as the Mac installer makes them (app/local/install-mac.mjs)
  const plist = path.join(bundle, 'Contents', 'Info.plist');
  await makeIcon(path.join(seed, 'app', 'icon-512.png'), path.join(res, 'Foldbase.icns'));
  await nameBundle(plist);
  run('/usr/libexec/PlistBuddy', ['-c', 'Set :CFBundleIconFile Foldbase.icns', plist]);
  for (const c of ['Add :CFBundleURLTypes array', 'Add :CFBundleURLTypes:0 dict', 'Add :CFBundleURLTypes:0:CFBundleURLName string Foldbase', 'Add :CFBundleURLTypes:0:CFBundleURLSchemes array', 'Add :CFBundleURLTypes:0:CFBundleURLSchemes:0 string foldbase']) run('/usr/libexec/PlistBuddy', ['-c', c, plist]);

  run('codesign', ['--force', '--deep', '--sign', '-', bundle]);
  run('codesign', ['--verify', '--deep', '--strict', bundle]);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.rmSync(out, { force: true });
  run('/usr/bin/ditto', ['-c', '-k', '--sequesterRsrc', '--keepParent', bundle, out]);
  console.log(JSON.stringify({ file: out, from: sha, bytes: fs.statSync(out).size }));
} finally { fs.rmSync(work, { recursive: true, force: true }); }
