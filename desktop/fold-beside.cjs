// fold-beside.cjs: what the Foldbase on a sealed drive carries to fold edits (app/hyphae/edit.mjs), and how it is run while the drive is open: the program that folds (Proteus) and the log library (pharos),
// put into the app by whoever packed it (desktop/pack-drive.mjs --fold). Everything it writes, the log, the footage it prepares and what it remembers, stays on the drive, sealed, and goes where the drive goes.
// The programs it calls (ffmpeg, ffprobe, mutool) are carried in the app too (carry.mjs), so the computer needs none of them.
'use strict';
const fs = require('node:fs'), path = require('node:path'), net = require('node:net'), { spawn } = require('node:child_process');

/** -> null when this app carries nothing to fold with; else { env, start(folder), stop() }. `env` is handed to the drive's program before it starts; `start` once the drive is a disk at `folder` */
async function foldBeside(dir, { node = process.execPath, log = () => {} } = {}) {
  const watcher = path.join(dir, 'proteus', 'bin', 'proteus.mjs'), lib = path.join(dir, 'pharos', 'lib', 'pharos.mjs'); if (!fs.existsSync(watcher) || !fs.existsSync(lib)) return null;
  const port = await new Promise((ok, no) => { const s = net.createServer(); s.on('error', no); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
  let child = null;
  return {
    env: { FOLD_LOG_LIB: lib, FOLD_LOG: 'drive:.foldbase/fold-log', PROTEUS_DOOR: `http://127.0.0.1:${port}` },
    start(folder) {
      const home = path.join(folder, '.foldbase', 'fold-home'), logs = path.join(folder, '.foldbase', 'fold-log'); fs.mkdirSync(home, { recursive: true }); fs.mkdirSync(logs, { recursive: true });
      child = spawn(node, [watcher, 'watch', '--pharos', logs, '--port', String(port)], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', HOME: home, PATH: `${path.join(dir, 'bin')}:${process.env.PATH || ''}:/opt/homebrew/bin:/usr/local/bin` }, stdio: ['ignore', 'ignore', 'pipe'] });
      child.stderr.on('data', (d) => log(String(d))); child.on('error', (e) => log(e.message));
      return child;
    },
    stop() { const c = child; child = null; if (!c || c.exitCode !== null) return Promise.resolve(); return new Promise((ok) => { c.once('exit', ok); setTimeout(() => { c.kill('SIGKILL'); }, 5000).unref(); c.kill('SIGTERM'); }); },
  };
}
module.exports = { foldBeside };
