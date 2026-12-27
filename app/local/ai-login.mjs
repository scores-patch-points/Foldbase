// ai-login.mjs: a hidden Mac login for AI tools, as a role for roles.mjs. Its programs cannot enter the person's home, and it reaches Foldbase only through
// the keeper's second socket, with a lease (connect/keeper.mjs). It has its own group: in `staff` it could read much of what other people here keep.
// It holds none of the person's sign-ins: an AI tool signs in again there.
//
// STARTING A TOOL WITHOUT A PASSWORD EACH TIME: one line for sudo lets this person, and only them, run one fixed program as this login. The program belongs to
// the administrator and puts the sandbox round whatever it starts (ai-run.mjs). What that opens: any program running as the person can act as the AI login, so it
// can read what AIs keep there, their sign-ins included. It gets nothing of the person's by it, and no administrator's power.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { profile } from './ai-sandbox.mjs';
import { installRoles, removeRoles, q } from './roles.mjs';
import { tellVault } from './vault-role.mjs';

export const LOGIN = '_foldbaseai', HOME = '/var/foldbase-ai', PLACE = '/Library/Application Support/Foldbase AI', DOOR = `${PLACE}/door`, STARTER = '/Library/PrivilegedHelperTools/foldbase-ai-start', PROBE = `${PLACE}/probe`;
const MARK = 'FOLDBASE-MADE-UP-ITEM';
/** where the keeper also listens, once this login is here: only the person can put anything in it, only the AI login can enter it */
export const aiDoor = () => { try { fs.accessSync(DOOR, fs.constants.W_OK); return process.platform === 'darwin' ? `${DOOR}/door.sock` : null; } catch { return null; } };

const starter = `#!/bin/sh
# Foldbase: starts an AI tool as the ${LOGIN} login, inside a sandbox. Written by app/local/ai-login.mjs.
[ "$(/usr/bin/id -un)" = ${LOGIN} ] || { echo "run by Foldbase only" >&2; exit 1; }
[ $# -gt 0 ] || { echo "which program?" >&2; exit 1; }
HOME=${HOME}; TMPDIR=${HOME}/tmp; PATH=/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin; FOLDBASE_DOOR='${DOOR}/door.sock'
export HOME TMPDIR PATH FOLDBASE_DOOR
umask 077; /bin/mkdir -p "$TMPDIR"; cd "$HOME" || exit 1
exec /usr/bin/sandbox-exec -f '${PLACE}/ai.sb' "$@"
`;

export function aiRole({ person = os.userInfo().username, home = os.homedir(), uid = process.getuid?.() } = {}) {
  if (!/^[A-Za-z0-9._-]+$/.test(person)) throw new Error('this login\'s name cannot be written into a sudo rule');   // regex-ok: a login's name
  const as = `as ${LOGIN}`, shut = [path.join(home, '.foldbase'), path.join(home, 'Library', 'Application Support', 'Foldbase')];
  return {
    id: 'ai', login: { name: LOGIN, about: 'Foldbase AI', home: HOME },
    makes: [
      { dir: PLACE, owner: 'root', group: 'wheel', mode: '0755' },
      { dir: DOOR, owner: person, group: LOGIN, mode: '0750' },
      { file: `${PLACE}/ai.sb`, owner: 'root', group: 'wheel', mode: '0644', text: profile({ home: HOME, uid, doors: [`${DOOR}/door.sock`], shut: [home] }) },
      { file: STARTER, owner: 'root', group: 'wheel', mode: '0755', text: starter },
      { dir: PROBE, owner: 'root', group: 'wheel', mode: '0755' },
      { file: `${PROBE}/open`, owner: person, group: 'wheel', mode: '0644', text: MARK },
      { dir: `${PROBE}/shut`, owner: person, group: 'wheel', mode: '0700' },
      { file: `${PROBE}/shut/item`, by: person, mode: '0644', text: MARK },
      { file: '/etc/sudoers.d/foldbase-ai', owner: 'root', group: 'wheel', mode: '0440', vet: 'visudo -cf', text: `# Foldbase: ${person} may start AI tools as ${LOGIN}, and nothing else\nDefaults!${STARTER} env_keep += "FOLDBASE_LEASE_TOKEN"\n${person} ALL=(${LOGIN}:${LOGIN}) NOPASSWD: ${STARTER}\n` },
    ],
    install: [tellVault('$UID_ai')], remove: [tellVault('none')],   // the vault answers this login too (it lends it what was allowed), so it must know its number
    checks: [
      { name: 'the control: it can read what anyone may', run: `${as} grep -q ${MARK} "$ROOT"${q(`${PROBE}/open`)}`, want: 'yes' },
      { name: 'it can read the made-up item only you may', run: `${as} grep -q ${MARK} "$ROOT"${q(`${PROBE}/shut/item`)}`, want: 'no' },
      { name: 'the control: you can read that item', run: `sudo -n -u ${q(person)} grep -q ${MARK} "$ROOT"${q(`${PROBE}/shut/item`)}`, want: 'yes' },
      { name: 'a tool starts in the sandbox', run: `sudo -n -u ${q(person)} sudo -n -u ${LOGIN} -g ${LOGIN} "$ROOT"${STARTER} /usr/bin/true`, want: 'yes' },
      { name: 'it can enter your home folder', run: `${as} test -r ${q(home)} -a -x ${q(home)}`, want: 'no' },
      ...shut.map((p) => ({ name: `it can enter ${p.replace(home, '~')}`, run: `${as} test -r ${q(p)} -a -x ${q(p)}`, want: 'no' })),
    ],
  };
}

/** what is told to the person, in few words. It says "on" only when every check came out right. */
export function told(report) {
  const r = report.ai;
  if (r.on) return 'AIs have their own login: on. It tried to read a made-up item of yours and was refused.';
  const bad = r.checks.filter((c) => c.got !== c.want);
  return `AIs do not have their own login: off. ${r.stopped || (bad.length ? bad.map((c) => `${c.name}: ${c.got}, should be ${c.want}`).join('; ') : 'It was not finished; run it again.')}`;
}

/** folders of the person's that others on this Mac may enter. Only looked at: closing one is `tighten`, after a yes. */
export const loose = (home = os.homedir(), names = ['', 'Documents', 'Downloads', 'Desktop', 'Movies', 'Pictures']) => names.map((n) => path.join(home, n)).filter((p) => { try { return (fs.statSync(p).mode & 0o007) !== 0; } catch { return false; } });
/** close a folder to other logins. The person said yes to these very folders. Returns what each was, so it can be put back. */
export const tighten = (folders) => folders.map((p) => { const was = fs.statSync(p).mode & 0o777; fs.chmodSync(p, was & 0o770); return { path: p, was: was.toString(8) }; });

/** `others`: more roles for the same single password prompt */
export async function setUpAi({ others = [], admin, platform = process.platform, person } = {}) {
  if (platform !== 'darwin') return { on: false, told: 'AIs have no login of their own here: Foldbase can make one only on a Mac.' };
  const roles = [aiRole(person), ...others];
  let report; try { report = await installRoles(roles, { admin }); } catch (e) { return { on: false, told: `AIs do not have their own login: off. ${String(e.stderr || e.message).includes('-128') ? 'You said no.' : 'macOS did not run it.'}` }; }
  return { on: report.ai.on, told: told(report), report };
}
export const removeAi = ({ others = [], admin, person } = {}) => removeRoles([aiRole(person), ...others], { admin });
