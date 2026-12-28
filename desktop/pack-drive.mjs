#!/usr/bin/env node
// pack-drive.mjs: Foldbase as a Mac app that lies on a sealed drive and opens it. It is Electron, the start (drive-boot.cjs) and nothing else: the program for the drive is the one the drive carries.
//   node desktop/pack-drive.mjs <folder beside the drive's own> [--electron path/to/Electron.app] [--fold <folder holding proteus and pharos>]     with --fold, edits on the drive fold (fold-beside.cjs)
// Built for the chip of the Electron it is given. Signed only "ad hoc". It is not updated: make it again.
import { execFileSync } from 'node:child_process';
import { carry } from './carry.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeIcon, nameBundle } from '../app/local/install-mac.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)), i = process.argv.indexOf('--electron'), to = process.argv[2], run = (cmd, args) => execFileSync(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 28 });
const f = process.argv.indexOf('--fold'), fold = f > 0 ? process.argv[f + 1] : null; if (fold) for (const at of ['proteus/bin/proteus.mjs', 'pharos/lib/pharos.mjs']) if (!fs.existsSync(path.join(fold, at))) throw new Error(`there is no ${at} in ${fold}`);
const electron = i > 0 ? process.argv[i + 1] : path.join(here, 'node_modules', 'electron', 'dist', 'Electron.app');
if (!to || to.startsWith('--')) throw new Error('say the folder it goes in'); if (!fs.existsSync(electron)) throw new Error(`there is no Electron at ${electron}: say --electron`);
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'foldbase-drive-pack-')), out = path.join(path.resolve(to), 'Foldbase.app'), next = `${out}.new`;
try {
  const bundle = path.join(work, 'Foldbase.app'), res = path.join(bundle, 'Contents', 'Resources'), code = path.join(res, 'app'), plist = path.join(bundle, 'Contents', 'Info.plist'), buddy = (c) => run('/usr/libexec/PlistBuddy', ['-c', c, plist]);
  run('/usr/bin/ditto', ['--norsrc', '--noextattr', electron, bundle]); fs.rmSync(path.join(res, 'default_app.asar'), { force: true }); fs.rmSync(code, { recursive: true, force: true }); fs.mkdirSync(code);
  fs.copyFileSync(path.join(here, 'drive-boot.cjs'), path.join(code, 'drive-boot.cjs')); fs.copyFileSync(path.join(here, 'hyphae-drive.cjs'), path.join(code, 'hyphae-drive.cjs')); fs.copyFileSync(path.join(here, 'fold-beside.cjs'), path.join(code, 'fold-beside.cjs'));
  if (fold) for (const part of ['proteus', 'pharos']) fs.cpSync(path.join(fold, part), path.join(code, 'fold', part), { recursive: true, filter: (p) => !['.git', '.github', 'node_modules', 'test', 'docs'].includes(path.basename(p)) });
  if (fold) { const got = carry(['ffmpeg', 'ffprobe', 'mutool'].map((n) => execFileSync('which', [n], { encoding: 'utf8' }).trim()), path.join(code, 'fold')); console.log(`carried ffmpeg, ffprobe and mutool with ${got.libraries} libraries, ${(got.bytes / 1e6).toFixed(0)} MB`); } const root = path.join(here, '..'), seed = path.join(code, 'seed'), keep = (f) => !['node_modules', 'test'].includes(path.basename(f));
  for (const part of ['app', 'desktop', 'extension']) fs.cpSync(path.join(root, part), path.join(seed, part), { recursive: true, filter: keep });
  fs.copyFileSync(path.join(root, 'app', 'local', 'update.mjs'), path.join(seed, 'update.mjs')); fs.writeFileSync(path.join(seed, 'VERSION'), run('git', ['-C', root, 'rev-parse', 'HEAD']));
  fs.writeFileSync(path.join(code, 'package.json'), JSON.stringify({ name: 'foldbase-drive', productName: 'Foldbase', version: '0.1.0', main: 'drive-boot.cjs' }));
  for (const f of ['LICENSE', 'LICENSES.chromium.html']) if (fs.existsSync(path.join(electron, '..', f))) fs.copyFileSync(path.join(electron, '..', f), path.join(res, f));
  await makeIcon(path.join(here, '..', 'app', 'icon-512.png'), path.join(res, 'Foldbase.icns')); await nameBundle(plist); buddy('Set :CFBundleIconFile Foldbase.icns'); buddy('Set :CFBundleIdentifier app.foldbase.drive');
  for (const [k, v] of [['NSRemovableVolumesUsageDescription', 'Foldbase opens the drive it is on.'], ['NSNetworkVolumesUsageDescription', 'Your files are shown as a disk. macOS calls it a network volume but it is on this computer.']]) { try { buddy(`Delete :${k}`); } catch { /* it was not there */ } buddy(`Add :${k} string ${v}`); }
  run('codesign', ['--force', '--deep', '--sign', '-', bundle]); run('codesign', ['--verify', '--deep', '--strict', bundle]);
  fs.rmSync(next, { recursive: true, force: true }); run('/usr/bin/ditto', ['--norsrc', '--noextattr', bundle, next]); run('/usr/bin/diff', ['-r', bundle, next]);   // whole on the drive before it takes the old one's place
  fs.rmSync(out, { recursive: true, force: true }); fs.renameSync(next, out); const now = new Date(); for (const f of [out, path.join(out, 'Contents'), path.join(out, 'Contents', 'Info.plist')]) fs.utimesSync(f, now, now);   // Electron's own files say 1980 console.log(`${out}: ${run('/usr/bin/lipo', ['-archs', path.join(out, 'Contents', 'MacOS', run('/usr/libexec/PlistBuddy', ['-c', 'Print :CFBundleExecutable', plist]).toString().trim())]).toString().trim()}`);
} finally { fs.rmSync(work, { recursive: true, force: true }); }
