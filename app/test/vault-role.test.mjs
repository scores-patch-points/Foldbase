// The vault among the roles of the one installer (local/vault-role.mjs). Nothing runs as the administrator: a made-up root and made-up macOS tools, as in ai-login.test.mjs.
// FOLDBASE_TEST_VAULT=<a copy of Foldbase with desktop/vault> runs the vault's own module, with the steps only the administrator can do stood in for. What a real Mac does is NOT shown.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { vaultRole, vaultRuntime } from '../local/vault-role.mjs';
import { installScript, removeScript, readReport, digestOf, RECORD } from '../local/roles.mjs';
import { aiRole } from '../local/ai-login.mjs';

const mac = process.platform === 'darwin' ? {} : { skip: 'a Mac only' }, tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'vault-role-')));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const PLACE = '/Library/Application Support/FoldbaseVault', who = { person: 'someone', home: '/Users/someone', uid: 501 };
const put = (f, text, mode = 0o644) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text, { mode }); };
let n = 0;
function fakeMac() {
  const at = path.join(tmp, `mac${n++}`), bin = path.join(at, 'bin'), root = path.join(at, 'root'), ds = path.join(at, 'ds'); for (const d of [bin, path.join(root, 'Library/LaunchDaemons'), path.join(ds, 'Users'), path.join(ds, 'Groups')]) fs.mkdirSync(d, { recursive: true });
  const tool = (name, text) => put(path.join(bin, name), `#!/bin/bash\n${text}\n`, 0o755);
  tool('dscl', `cd '${ds}'; F=".$3"; case $2 in -read) [ -d "$F" ] || exit 56; if [ -n "$4" ]; then [ -f "$F/$4" ] && echo "$4: $(cat "$F/$4")" || exit 1; fi;; -list) for d in "$F"/*; do [ -f "$d/$4" ] && echo "$(basename "$d") $(cat "$d/$4")"; done; true;; -create) mkdir -p "$F"; [ -z "$4" ] || printf %s "$5" > "$F/$4";; -delete) rm -rf "$F";; esac`);
  tool('chown', 'true'); tool('pkill', 'true');
  tool('sudo', 'U=; while :; do case $1 in -n) shift;; -u) U=$2; shift 2;; -g) shift 2;; *) break;; esac; done\n[ "$1" = sudo ] && exec "$@"; case "$*" in *foldbase-ai-start*) exit 0;; *FoldbaseVault/data*|"test -w "*FoldbaseVault*) exit 1;; esac\nif [ "$U" = _foldbaseai ]; then case "$*" in *shut/item*|"test -r "*) exit 1;; esac; fi; exec "$@"');
  // the vault's lines name its place on a real Mac; here they are pointed into the made-up root
  const o = { root, path: `${bin}:/usr/bin:/bin:/usr/sbin:/sbin`, top: process.getuid() }, here = (s) => s.split(`"$ROOT"'${PLACE}'`).join('\u0001').split(PLACE).join(`${root}${PLACE}`).split('\u0001').join(`"$ROOT"'${PLACE}'`), sh = (s) => { const r = spawnSync('/bin/sh', ['-c', here(s)], { encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return r.stdout; };
  return { root, in: (p) => path.join(root, p), install: (roles) => readReport(sh(installScript(roles, o)), roles), remove: (roles) => sh(removeScript(roles, o)) };
}
/** an app bundle whose program is this Node: it stands where Foldbase.app's Electron would be */
const runtime = () => { const from = path.join(tmp, 'Foldbase.app'); put(path.join(from, 'Contents/MacOS/Electron'), `#!/bin/sh\n[ "$ELECTRON_RUN_AS_NODE" = 1 ] || exit 9\nexec '${process.execPath}' "$@"\n`, 0o755); return { from, exec: 'Contents/MacOS/Electron', env: { ELECTRON_RUN_AS_NODE: '1' } }; };

test('not in this copy of Foldbase: no role; no Electron: not ready, and no password is asked', async () => {
  const empty = path.join(tmp, 'empty'), src = path.join(tmp, 'src'); fs.mkdirSync(empty); assert.equal(await vaultRole({ source: empty }), null); assert.equal(vaultRuntime(empty), null);
  put(path.join(src, 'desktop/vault/roles.mjs'), 'export const role = async (o) => ({ id: "vault", given: o, stage: [{ from: "/nowhere/x/y" }] });');
  assert.match((await (await vaultRole({ source: src, runtime: null })).ready())[0], /needs the Foldbase app/);
  const { given } = await vaultRole({ source: src, runtime: runtime(), person: 501 }); assert.equal(given.ai, true); assert.equal(given.app, true); assert.equal(given.person, 501); assert.equal(given.digestOf, digestOf);
});
test('a vault that is here learns the number of the AIs\' login, and that it went', mac, () => {
  const m = fakeMac(), said = path.join(m.root, 'said'), app = runtime(); fs.cpSync(app.from, m.in(`${PLACE}/bin/Foldbase.app`), { recursive: true });
  put(m.in(`${PLACE}/program/desktop/vault/roles.mjs`), `import fs from 'node:fs'; export const setAi = async (u) => fs.appendFileSync(${JSON.stringify(said)}, String(u) + ' ');`);
  assert.equal(m.install([aiRole(who)]).ai.on, true); m.remove([aiRole(who)]); assert.match(fs.readFileSync(said, 'utf8'), /^4\d\d null $/);
  fs.chmodSync(m.in(`${PLACE}/program`), 0o777); m.install([aiRole(who)]); assert.match(fs.readFileSync(said, 'utf8'), /^4\d\d null $/, 'what others could change is not run');
});
test('the vault\'s own module, with the administrator\'s steps stood in for: made with the AIs\' login in one script, told when that goes, removed with the data kept', { skip: !process.env.FOLDBASE_TEST_VAULT || mac.skip }, async () => {
  const m = fakeMac(), seen = path.join(m.root, 'seen'), role = await vaultRole({ source: process.env.FOLDBASE_TEST_VAULT, runtime: runtime(), person: 501, app: false });
  // in the copy that is staged, `system` (what the vault runs macOS's tools with) is a made-up one: it records the tools and answers as macOS would
  const program = role.stage[0].from, f = path.join(program, 'desktop/vault/roles.mjs'), text = fs.readFileSync(f, 'utf8'), at = text.indexOf('const system = '), end = text.indexOf('\n', at); assert.ok(at > 0);
  const standIn = `import { spawnSync as SP } from 'node:child_process';
const RT = ${JSON.stringify(m.root)}, US = RT + '/users', NOTE = (x) => fs.appendFileSync(${JSON.stringify(seen)}, JSON.stringify(x) + '\\n'); fs.mkdirSync(US, { recursive: true });
const system = { root: RT, chown: () => {}, isRoot: () => true, owners: [0, process.getuid()], tries: 4, run: async (file, args) => { NOTE([path.basename(file), ...args]); const [a, b, , d, e] = args, ok = { code: 0, out: '' };
  if (file.endsWith('dscl')) { const u = path.join(US, path.basename(String(args.at(a === '-plist' ? 3 : 2) || '')) + '.json'), had = fs.existsSync(u); if (b === '-list') return { code: 0, out: 'root 0\\n' }; if (a === '-plist') return had ? { code: 0, out: Object.values(JSON.parse(fs.readFileSync(u))).map((v) => '<string>' + v + '</string>').join('') } : { code: 1, out: '' }; if (b === '-read') return { code: 1, out: '' }; if (b === '-delete') { fs.rmSync(u, { force: true }); return ok; } const j = had ? JSON.parse(fs.readFileSync(u)) : {}; if (d) j[d] = e; fs.writeFileSync(u, JSON.stringify(j)); return ok; }
  if (file.endsWith('ditto')) { fs.cpSync(args.at(-2), args.at(-1), { recursive: true, verbatimSymlinks: true }); return ok; }
  if (args.includes('--screen')) return { code: 0, out: 'yes' }; if (file.endsWith('xcode-select')) return { code: 1, out: '' };
  if (file.endsWith('launchctl') && a === 'bootstrap' && !String(args.at(-1)).includes('update')) SP(process.execPath, ['-e', 'process.chdir(process.argv[1]);require("net").createServer().listen("vault.sock",()=>process.kill(process.pid,"SIGKILL"))', path.join(RT + PLACE, 'run')], { env: { ELECTRON_RUN_AS_NODE: '1' } });
  return ok; } };`;
  fs.writeFileSync(f, text.slice(0, at) + standIn + text.slice(end)); role.stage[0].digest = await digestOf(program);
  const r = m.install([aiRole(who), role]), told = fs.existsSync(seen) ? fs.readFileSync(seen, 'utf8') : ''; assert.ok(r.ai.on && r.vault.on, JSON.stringify(r.vault) + told.slice(-600));
  const config = () => JSON.parse(fs.readFileSync(m.in(`${PLACE}/config.json`), 'utf8')); assert.equal(config().person, 501); assert.ok(config().ai >= 450 && config().ai < 500); assert.deepEqual(fs.readdirSync(m.in(RECORD)), ['made']);
  m.remove([aiRole(who)]); assert.equal(config().ai, null); m.remove([role]); m.install([aiRole(who)]); m.remove([aiRole(who), role]);
  assert.ok(fs.existsSync(m.in(`${PLACE}/data`))); assert.ok(!fs.existsSync(m.in(`${PLACE}/program`))); assert.ok(!told.includes('staff'));
});
test('files changed while the password was asked are not run', { skip: !process.env.FOLDBASE_TEST_VAULT || mac.skip }, async () => {
  const m = fakeMac(), role = await vaultRole({ source: process.env.FOLDBASE_TEST_VAULT, runtime: runtime(), person: 501, app: false }); fs.appendFileSync(path.join(role.stage[0].from, 'desktop/vault/roles.mjs'), '\n// changed');
  const r = m.install([aiRole(who), role]); assert.match(r.vault.stopped, /changed while/); assert.equal(r.ai.on, true);
});
