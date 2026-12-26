'use strict';
// disk-watch.cjs <mount> <pid> <until>: waits, and detaches the disk if Foldbase (pid) is gone or has not closed it a minute
// after its time. Never forced: while a program holds a file it tries again. Ends when the disk is not attached.
const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const [at, pid, until] = process.argv.slice(2), every = Number(process.env.FOLDBASE_WATCH_MS) || 3000;
const attached = () => { try { return fs.statSync(at).dev !== fs.statSync(path.dirname(at)).dev; } catch { return false; } };
const alive = () => { try { process.kill(Number(pid), 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const look = () => {
  if (!attached()) { try { fs.rmdirSync(at); } catch {} return; }
  if (alive() && Date.now() < Number(until) + 60000) return setTimeout(look, every);
  execFile('/usr/bin/hdiutil', ['detach', at], () => setTimeout(look, every));
};
setTimeout(look, every);
