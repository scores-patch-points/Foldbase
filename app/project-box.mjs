// project-box.mjs: a coding agent gets its project's files and nothing else of the person's. File tools check their paths, but a shell
// command, or a whole program like OpenCode, opens what it likes: so the system itself refuses (macOS sandbox, sandbox-exec).
//   open     the project (or the folders named in `keep`), temporary folders, and the system's own programs
//   read     the tools on the PATH and their settings (git, gh, npm), and what `see` names
//   refused  the rest of the home folder, other disks, Foldbase's data (spaces, keys, Elinor), the keeper's socket, Elinor's ports,
//            and asking another app or launchd to do it instead
// The box holds for everything started inside it, and cannot be left from inside. Where the system has no box we have tried, the answer
// is a refusal, never a run without one (typed gap: Linux and Windows).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const BOX = '/usr/bin/sandbox-exec';
const ELINOR = [8797, 11471];   // her chat and her door on this computer: they answer whoever asks
export const canBox = ({ platform = process.platform } = {}) => platform === 'darwin' && fs.existsSync(BOX);

/** the real path, also of something not there yet: the system judges real paths, so a link would slip past a written one */
export function real(p) {
  const full = path.resolve(p);
  try { return fs.realpathSync(full); } catch { const up = path.dirname(full); return up === full ? full : path.join(real(up), path.basename(full)); }
}

const TOOLS = ['.gitconfig', '.config/git', '.config/gh', '.npmrc', '.nvm', '.volta', '.cargo', '.rustup', '.pyenv', '.rbenv', '.bun', '.deno', 'Library/Keychains'];   // read only; the keychain file is sealed, and gh keeps its login there
const CACHES = ['.npm', '.cache'];

/** the rules, as sandbox-exec reads them: the last one that matches decides */
export function rules({ keep, see = [], hide = [], home = os.homedir(), env = process.env, ports = [] }) {
  const at = (list) => [...new Set(list.filter(Boolean).map(real))].map((p) => `(subpath ${JSON.stringify(p)})`).join(' ');
  const h = (p) => path.join(home, p);
  const bins = String(env.PATH || '').split(path.delimiter).filter((p) => path.isAbsolute(p) && !path.relative(home, p).startsWith('..') && path.resolve(p) !== path.resolve(home));
  const elinor = env.EODB_CODE_ELINOR && URL.canParse(env.EODB_CODE_ELINOR) ? Number(new URL(env.EODB_CODE_ELINOR).port) : 0;
  const mine = [h('.foldbase'), env.FOLDBASE_DIR, env.FOLDBASE_USERDATA, env.FOLDBASE_ELINOR_DIR, env.EODB_CODE_DIR, ...hide];
  return [
    '(version 1)', '(allow default)',
    '(deny appleevent-send)', '(deny job-creation)', '(deny lsopen)',
    '(deny network-outbound (remote unix-socket))', '(allow network-outbound (literal "/private/var/run/mDNSResponder"))',
    ...[...new Set([...ELINOR, elinor, ...ports].filter(Boolean))].map((p) => `(deny network-outbound (remote ip "*:${p}"))`),
    `(deny file-read-data file-write* ${at([home, '/Users', '/Volumes'])})`,
    `(allow file-read-data ${at([...TOOLS.map(h), ...CACHES.map(h), ...bins])})`,
    `(allow file-write* ${at(CACHES.map(h))})`,
    `(deny file-read-data file-write* ${at(mine)})`,
    ...(see.length ? [`(allow file-read-data ${at(see)})`] : []),
    `(allow file-read-data file-write* ${at(keep)})`,
  ].join('\n');
}

/** a command as it is run inside the box: [program, arguments]. Throws where there is none. */
export function boxed(cmd, args, o) {
  if (!canBox(o)) throw new Error('commands are off here: this system cannot keep them to the project\'s files');
  return [BOX, ['-p', rules(o), cmd, ...args]];
}
