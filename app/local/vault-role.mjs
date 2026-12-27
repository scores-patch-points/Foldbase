// vault-role.mjs: the Mac vault among the roles of the one installer (roles.mjs). The vault's own module makes the role (desktop/vault/roles.mjs `role`); here it is found, given
// Foldbase.app's own Electron to run on, and told when the AIs' login comes or goes. Null while that module is not in this copy of Foldbase.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { digestOf, q } from './roles.mjs';

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..'), PLACE = '/Library/Application Support/FoldbaseVault';
/** the one runtime the vault takes: Homebrew's Node, say, is made of parts the person's programs can change */
export function vaultRuntime(repo = REPO) {
  const own = `${path.resolve(process.execPath).split(`.app${path.sep}`)[0]}.app`, dist = path.join(repo, 'desktop', 'node_modules', 'electron', 'dist');
  const from = [process.versions.electron ? own : '', path.join(dist, 'Foldbase.app'), path.join(dist, 'Electron.app')].find((p) => p && fs.existsSync(path.join(p, 'Contents', 'MacOS', 'Electron')));
  return from ? { from, exec: 'Contents/MacOS/Electron', env: { ELECTRON_RUN_AS_NODE: '1' } } : null;
}
/** a line for the AI login's role: a vault already here learns that login's number, or that it is gone. It runs only what the administrator holds: the vault's own copy of itself. `uid`: shell. Not as arguments: the module takes those for the installer's */
export const tellVault = (uid) => `V="$ROOT"${q(PLACE)}; for A in "$V"/bin/*.app/Contents/MacOS/Electron; do if [ -x "$A" ] && solid "$A" && solid "$V/program/desktop/vault/roles.mjs"; then /usr/bin/env -i PATH=/usr/bin:/bin:/usr/sbin:/sbin ELECTRON_RUN_AS_NODE=1 "VAULT=$V/program/desktop/vault/roles.mjs" "AI=${uid}" "$A" --input-type=module -e 'const { VAULT, AI } = process.env; await (await import(VAULT)).setAi(AI === "none" ? null : Number(AI));' >/dev/null 2>&1 || true; fi; done`;

/** the role, for the same password as the AIs' login, which must be in the list before it. `app`: also the copy of the app only the system can change */
export async function vaultRole({ source = REPO, runtime = vaultRuntime(source), person = process.getuid?.(), edit = false, app = true } = {}) {
  const module = path.join(source, 'desktop', 'vault', 'roles.mjs'); if (!fs.existsSync(module)) return null;
  if (!runtime) return { id: 'vault', ready: async () => ['The vault needs the Foldbase app, with its own Electron.'] };
  const role = await (await import(pathToFileURL(module).href)).role({ person, ai: true, edit, app, source, runtime, digestOf });
  process.once('exit', () => fs.rmSync(path.dirname(role.stage[0].from), { recursive: true, force: true }));   // the copy it made to be staged
  return role;
}
