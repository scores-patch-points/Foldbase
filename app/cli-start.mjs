// cli-start.mjs: how a program started from a shell says it cannot start. --help prints its use; a port in use, a bad port, a missing file
// and a PharosError are one line and exit 1, never a stack. A stack is kept for a fault in the program, or with FOLDBASE_DEBUG=1.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** true when this module is the program that was started. Real paths: a folder with a space in its name, or reached by a link, still matches. */
export function isMain(url) {
  try { return !!process.argv[1] && fs.existsSync(process.argv[1]) && fs.realpathSync(fileURLToPath(url)) === fs.realpathSync(path.resolve(process.argv[1])); } catch { return false; }
}

/** what went wrong in plain words, or null for a fault in the program (which keeps its stack) */
export function plainly(e, env = process.env) {
  if (['1', 'true', 'yes', 'on'].includes(String(env.FOLDBASE_DEBUG ?? '').trim().toLowerCase())) return null;
  if (e?.name === 'Refused' || e?.name === 'PharosError') return e.message;
  const at = e?.path ? ` ${e.path}` : '';
  if (e?.syscall === 'mkdir') return `cannot make the folder${at} (${e.code})`;
  if (e?.code === 'ENOENT') return `there is no file or folder${at}`;
  if (e?.code === 'EISDIR') return `that is a folder, not a file${at}`;
  if (e?.code === 'EACCES' || e?.code === 'EPERM') return `not allowed to use${at || ' that'}`;
  if (e?.code === 'EADDRINUSE') return `port ${e.port} is already in use: stop what is using it, or give another port`;
  if (e?.code === 'ERR_SOCKET_BAD_PORT') return 'a port is a number from 0 to 65535';
  if (e?.syscall) return e.message;   // the system said no (a file, a socket): its words are about the computer. A Node ERR_ code is a fault in the program and keeps its stack
  return null;
}

/** --help or -h: print the use and stop */
export function helped(usage, argv = process.argv.slice(2)) {
  if (!argv.includes('--help') && !argv.includes('-h')) return;
  process.stdout.write(`${usage.trim()}\n`);
  process.exit(0);
}

/** the handler for a program's start: one line and exit 1, or the stack for a fault */
export const failed = (name) => (e) => { process.stderr.write(`${name}: ${plainly(e) ?? (e?.stack || e)}\n`); process.exit(1); };
