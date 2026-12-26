// ai-run.mjs: `foldbase ai run -- COMMAND` and `foldbase ai login`. Starts an AI tool that cannot open Foldbase's folders, the open project disks, or their images.
// If the AI login is here (local/ai-login.mjs) the tool runs as that login, with the sandbox round it as well. If not, only the sandbox stands between them: it runs as the
// person, and whatever the sandbox does not shut is open to it.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { Refused } from './data.mjs';
import { profile } from '../local/ai-sandbox.mjs';
import { doorOf } from './keeper.mjs';
import { Session } from './session.mjs';
import { STARTER, LOGIN, aiDoor, setUpAi, removeAi, aiRole, loose } from '../local/ai-login.mjs';
import { vaultRole } from '../local/vault-role.mjs';
import { installScript, removeScript } from '../local/roles.mjs';

const BOX = '/usr/bin/sandbox-exec';
/** disk images open now that live in a shut folder, or that the caller names: the image and where it is open */
export function disksOf(shut, text = spawnSync('/usr/bin/hdiutil', ['info'], { encoding: 'utf8', timeout: 20_000 }).stdout || '') {
  const out = []; let image = null;
  for (const line of text.split('\n')) {
    if (line.startsWith('image-path')) image = line.slice(line.indexOf(':') + 1).trim();
    else if (line.startsWith('/dev/') && image) { const at = line.split('\t').pop().trim(); if (at.startsWith('/') && at !== line.trim() && shut.some((s) => image === s || image.startsWith(`${s}/`))) out.push(image, at); }
  }
  return out;
}
/** what no AI tool may open: where Foldbase keeps things on this Mac, and what the person adds */
export function shutFor({ home = os.homedir(), dir, more = [] }) {
  const base = [path.join(home, '.foldbase'), path.join(home, '.sealwall'), ...['Foldbase', 'foldbase', 'foldbase-desktop', 'app.foldbase.desktop', 'Slate'].map((n) => path.join(home, 'Library', 'Application Support', n)), path.join(home, 'Library', 'Caches', 'app.foldbase.desktop'), path.join(home, 'FoldbaseProjects'), '/Library/Application Support/FoldbaseVault', ...(dir ? [dir] : []), ...more];
  return [...new Set([...base, ...disksOf(base)])];
}
/** does the sandbox hold, now, on this Mac? A made-up file must be refused inside it, and must open outside it. */
export function holds() {
  const t = fs.mkdtempSync(path.join(os.tmpdir(), 'fb-try-')), f = path.join(t, 'item');
  try {
    fs.writeFileSync(f, 'made up'); const cat = (cmd, args) => spawnSync(cmd, args, { encoding: 'utf8', timeout: 20_000 }).stdout === 'made up';
    return cat('/bin/cat', [f]) && !cat(BOX, ['-p', profile({ home: t, shut: [t] }), '/bin/cat', f]) && spawnSync(BOX, ['-p', profile({ home: t, shut: [t] }), '/usr/bin/true'], { timeout: 20_000 }).status === 0;
  } finally { fs.rmSync(t, { recursive: true, force: true }); }
}
/** the program and its arguments, and the settings it gets: never a key to the whole space */
export function startOf(command, { env = process.env, dir, home = os.homedir(), more = [], login = !!aiDoor() } = {}) {
  const clean = Object.fromEntries(Object.entries(env).filter(([k]) => !(k.startsWith('FOLDBASE_') || k.startsWith('EODB_')) || k === 'FOLDBASE_LEASE_TOKEN'));
  if (login) return { file: '/usr/bin/sudo', args: ['-n', '-u', LOGIN, '-g', LOGIN, STARTER, ...command], env: clean, as: LOGIN };
  const door = doorOf(dir);   // it may speak to the door and not put one of its own there: the person's words are typed to whoever answers
  return { file: BOX, args: ['-p', profile({ home, shut: shutFor({ home, dir, more: [...more, path.dirname(door)] }), doors: [door] }), ...command], env: { ...clean, FOLDBASE_DOOR: door }, as: 'you' };
}

export async function aiCommand([what], command, flags, { env, out }) {
  if (process.platform !== 'darwin') throw new Refused('this works only on a Mac. Elsewhere, run the AI as another user or on another computer');
  if (what === 'login') {
    const vault = flags.vault ? await vaultRole() : null, others = vault ? [vault] : [];
    if (flags.vault && !vault) throw new Refused('the vault is not in this copy of Foldbase');
    if (flags['dry-run']) return out(flags.remove ? removeScript([aiRole(), ...others]) : installScript([aiRole(), ...others]));
    if (flags.remove) return out(await removeAi({ others }));
    const done = await setUpAi({ others }); if (vault) out(done.report?.vault?.on ? 'The vault is here. Set it up in Foldbase: menu Foldbase, Vault.' : `The vault is not here. ${done.report?.vault?.stopped || ''}`); out(done.told);
    const open = loose(); if (open.length) out(`Other logins on this Mac may enter: ${open.join(', ')}. Foldbase has not changed them.`);
    if (!done.on) process.exitCode = 1;
    return;
  }
  if (what !== 'run' || !command.length) throw new Refused('foldbase ai run -- COMMAND, or foldbase ai login');
  if (!holds()) throw new Refused('the sandbox does not hold on this Mac, so nothing was started');
  const start = startOf(command, { env, dir: new Session({ dir: flags.dir || env.FOLDBASE_DIR }).dir });
  process.stderr.write(`foldbase: starting as ${start.as}, in a sandbox${start.as === 'you' ? '. AIs have no login of their own yet: foldbase ai login' : ''}\n`);
  const child = spawn(start.file, start.args, { stdio: 'inherit', env: start.env });
  const code = await new Promise((r) => { child.on('error', () => r(127)); child.on('exit', (c, sig) => r(c ?? (sig ? 1 : 0))); });
  process.exitCode = code;
}
