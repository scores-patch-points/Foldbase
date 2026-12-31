// Running code nobody has checked: no network but this machine's loopback, a bare environment, no reading
// of the home folder, writes only inside the run's own folder. macOS sandbox-exec.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const WORK = fs.realpathSync(os.tmpdir());
const profile = (root) => `(version 1)(allow default)
(deny network*)(allow network* (local ip "localhost:*"))(allow network-inbound (local ip "localhost:*"))(allow network-outbound (remote ip "localhost:*"))
(deny file-read* (subpath "${os.homedir()}"))
(deny file-write* (subpath "/"))(allow file-write* (subpath "${root}") (subpath "/dev"))`;

/** A new run folder with home/ and tmp/ in it. */
export function folder() {
  const root = fs.mkdtempSync(path.join(WORK, 'audrey-'));
  for (const sub of ['repo', 'home', 'tmp']) fs.mkdirSync(path.join(root, sub));
  return root;
}
export function node(root, args, { cwd = path.join(root, 'repo'), timeout = 60_000 } = {}) {
  return spawnSync('sandbox-exec', ['-p', profile(root), process.execPath, ...args], {
    cwd, timeout, killSignal: 'SIGKILL', maxBuffer: 1 << 26, encoding: 'utf8',
    env: { PATH: '/usr/bin:/bin', HOME: path.join(root, 'home'), TMPDIR: path.join(root, 'tmp') },
  });
}
// some runs leave folders they made read-only; give the write bit back before removing
export const drop = (root) => { spawnSync('chmod', ['-R', 'u+rwX', root]); fs.rmSync(root, { recursive: true, force: true }); };
