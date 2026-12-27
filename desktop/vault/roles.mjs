// roles.mjs: what the Mac vault needs from the system, for the ONE installer that asks for the password. This module asks for nothing and runs no sudo: the installer calls it already as root.
//
//   describe({ person, ai, edit, ids })       -> { logins, folders, launchd }      plain data: everything it would make. Changes nothing.
//   await check({ source, runtime })          -> [problem, ...]                    run BEFORE the password is asked, as the person. [] is ready. Changes nothing.
//   await install({ person, ai, edit, app, source, runtime })                      as root. -> { vault, edit, enclave, socket, config }   (uids; enclave: is Touch ID there to use)
//         Undoes what it made if any step fails. Run again, it repairs or updates, and keeps the data.
//   await setAi(uid | null)                                                        as root. The AIs' login was made or removed later.
//   await remove({ data: 'keep' | 'delete' })                                      as root. 'keep' leaves the sealed pieces, for the system only. The editing login's own files are never deleted.
//
//   person    the uid the Foldbase window runs as (not 0, and not whoever sudo made us: say it)
//   ai        the uid of the AIs' login, or null. That login is the AI gate's to make; it must not be in `staff` or `admin`
//   edit      true to also make the login "Foldbase Editing" (for Premiere). It is made with no password: the person sets one in System Settings, then can log in
//   app       true to also make the copy of the app that only the system can change (app-copy.mjs). The vault then answers no other program, and the person's own app opens that one
//   source    the folder that holds app/ and desktop/ of the version being installed
//   runtime   what runs the service: { from, exec, env }. The Foldbase app itself will do: { from: '<…>/Foldbase.app', exec: 'Contents/MacOS/Electron', env: { ELECTRON_RUN_AS_NODE: '1' } }.
//             It must carry all its own parts: Homebrew's node does not (its libraries belong to the person's login, so a program there could change the vault), and `check` refuses it.
//
// THE FILES IT INSTALLS lie in folders the person's programs can change. Used by itself, `install` takes what is there at that moment. role() is for the one installer (app/local/roles.mjs), which copies them
// to a place only the system can write, checks that they are what they were before the password was asked, and only then runs what is in that place:
//   role({ person, ai, edit, app, source, runtime, digestOf })                     as the person. -> a role in that installer's shape. `digestOf`: its own. `ai`: true if its AI login is in the same run ($UID_ai)
//
// After install the vault is there and holds nothing. The window finishes setting up (client.mjs setUp): a passphrase, the recovery key, a touch. Until then Foldbase opens as it always did.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { solid } from './pieces.mjs';
import { makeApp, foldbaseIn, versionFiles } from './app-copy.mjs';
import { TRUST, enforced } from '../../app/release.mjs';
import { fetchIn } from './update.mjs';

export const PLACE = '/Library/Application Support/FoldbaseVault', LABEL = 'org.foldbase.vault', PLIST = `/Library/LaunchDaemons/${LABEL}.plist`, UPDATES = `/Library/LaunchDaemons/${LABEL}.update.plist`;
const VAULT = { name: '_foldbasevault', full: 'Foldbase Vault' }, EDIT = { name: 'foldbaseedit', full: 'Foldbase Editing' };
const xml = (s) => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const plist = (v) => (typeof v === 'string' ? `<string>${xml(v)}</string>` : typeof v === 'boolean' ? `<${v}/>` : typeof v === 'number' ? `<integer>${v}</integer>` : Array.isArray(v) ? `<array>${v.map(plist).join('')}</array>` : `<dict>${Object.entries(v).map(([k, x]) => `<key>${xml(k)}</key>${plist(x)}`).join('')}</dict>`);
export const plistText = (v) => `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0">${plist(v)}</plist>\n`;

export function describe({ person, ai = null, edit = false, app = false, trust = TRUST, ids = {}, runtime = { from: '', exec: '', env: {} } }) {
  if (!Number.isInteger(person) || person < 500) throw new Error('Say whose Foldbase this is.');
  const at = (...p) => path.join(PLACE, ...p), exec = at('bin', path.basename(runtime.from), runtime.exec);
  return {
    logins: [
      { ...VAULT, id: ids.vault, group: VAULT.name, shell: '/usr/bin/false', home: '/var/empty', hidden: true },
      ...(edit ? [{ ...EDIT, id: ids.edit, group: EDIT.name, shell: '/bin/zsh', home: `/Users/${EDIT.name}`, hidden: false }] : []),
    ],
    folders: [   // everything the service is made of is the system's; only data/ and run/ are the vault's
      { path: PLACE, owner: 'root', mode: 0o755 }, { path: at('bin'), owner: 'root', mode: 0o755 }, { path: at('program'), owner: 'root', mode: 0o755 },
      ...(enforced(trust) ? [{ path: at('inbox'), owner: person, mode: 0o700 }] : []),   // new versions, where there are people named to approve them (update.mjs)
      { path: at('data'), owner: VAULT.name, mode: 0o700 }, { path: at('run'), owner: VAULT.name, mode: 0o755 },
    ],
    config: { v: 1, person, ai, edit: edit ? ids.edit ?? null : null, vault: ids.vault, data: at('data'), socket: at('run', 'vault.sock'), enclave: null, app: app ? at('app', 'Foldbase.app', runtime.exec) : null },
    updates: enforced(trust) ? { Label: `${LABEL}.update`, ProgramArguments: [exec, at('program', 'desktop', 'vault', 'update.mjs')], EnvironmentVariables: { ...runtime.env }, WatchPaths: [at('inbox', 'release.json')], ThrottleInterval: 60, StandardOutPath: '/dev/null', StandardErrorPath: '/dev/null' } : null,
    launchd: {
      Label: LABEL, UserName: VAULT.name, GroupName: VAULT.name, InitGroups: false, ProgramArguments: [exec, at('program', 'desktop', 'vault', 'service.mjs'), at('config.json')], EnvironmentVariables: { ...runtime.env },
      RunAtLoad: true, KeepAlive: { SuccessfulExit: false }, ThrottleInterval: 10, Umask: 0o077, SoftResourceLimits: { Core: 0 }, HardResourceLimits: { Core: 0 }, StandardOutPath: '/dev/null', StandardErrorPath: at('run', 'service.log'),
    },
  };
}

/** the files the service, its client and restore.mjs are made of, found by following their imports from `source` */
export function programFiles(source) {
  const seen = new Set(), go = (f) => {
    if (seen.has(f)) return; seen.add(f);
    for (const m of fs.readFileSync(path.join(source, f), 'utf8').matchAll(/^\s*(?:import|export)\s[^;]*?from\s*['"](\.[^'"]+)['"]/gm)) go(path.normalize(path.join(path.dirname(f), m[1])));   // regex-ok: import statements
    for (let d = path.dirname(f); d !== '.'; d = path.dirname(d)) if (fs.existsSync(path.join(source, d, 'package.json'))) seen.add(path.join(d, 'package.json'));
  };
  for (const f of ['service.mjs', 'client.mjs', 'restore.mjs', 'roles.mjs', 'update.mjs']) go(path.join('desktop', 'vault', f)); for (const f of ['enclave.swift', 'owner-test.mjs']) seen.add(path.join('desktop', 'vault', f));
  for (const f of seen) if (f.startsWith('..')) throw new Error(`${f} is outside Foldbase`); return [...seen].sort();
}

// `run(file, args, { input, env })` -> { code, out }. Replaced in tests: nothing here is ever run as root by a test.
const really = (file, args, { input = '', env = {}, timeout = 300_000 } = {}) => new Promise((yes) => { const c = execFile(file, args, { env: { PATH: '/usr/bin:/bin:/usr/sbin:/sbin', ...env }, timeout, maxBuffer: 1 << 24 }, (e, out) => yes({ code: e ? (typeof e.code === 'number' ? e.code : 1) : 0, out })); c.stdin.on('error', () => {}); c.stdin.end(input); });
const system = { run: really, root: '', chown: fs.chownSync, isRoot: () => process.getuid() === 0, owners: [0] };

export async function check({ source, runtime, ...o }) {
  const { run } = { ...system, ...o }, bad = [];
  if (process.platform !== 'darwin') return ['This is for a Mac.'];
  if (!fs.existsSync('/usr/bin/perl')) bad.push('This Mac has no perl, which the vault uses to know who is asking.');
  try { programFiles(source); } catch { bad.push('Foldbase is not all here.'); }
  try {
    const from = fs.realpathSync(runtime.from), r = await run(path.join(from, runtime.exec), ['-p', 'JSON.stringify({ v: process.versions.node, parts: [process.execPath, ...process.report.getReport().sharedObjects] })'], { env: runtime.env }), j = JSON.parse(r.out);
    const out = j.parts.filter((f) => !f.startsWith('/usr/lib/') && !f.startsWith('/System/') && f !== from && !f.startsWith(from + path.sep));
    if (out.length) bad.push('The runtime uses parts that are not its own.'); if (Number(j.v.split('.')[0]) < 22) bad.push('The runtime is too old.');
  } catch { bad.push('The runtime does not start.'); }
  return bad;
}

async function idFree(run, from, to) {
  const used = new Set(); for (const [kind, field] of [['Users', 'UniqueID'], ['Groups', 'PrimaryGroupID']]) { const r = await run('/usr/bin/dscl', ['.', '-list', `/${kind}`, field]); if (r.code) throw new Error('The list of logins could not be read.'); for (const l of r.out.split('\n')) used.add(Number(l.trim().split(' ').pop())); }
  for (let i = from; from < to ? i <= to : i >= to; i += from < to ? 1 : -1) if (!used.has(i)) return i; throw new Error('No free number for a login.');
}
/** the uid of a login of ours, null if there is none; anyone else's login of that name stops everything */
async function ours(run, l) {
  const r = await run('/usr/bin/dscl', ['-plist', '.', '-read', `/Users/${l.name}`, 'RealName', 'UniqueID']); if (r.code) return null;
  const said = [...r.out.matchAll(/<string>([^<]*)<\/string>/g)].map((m) => m[1]); if (!said.includes(l.full)) throw new Error(`There is already a login called ${l.name}, and it is not Foldbase's.`);   // regex-ok: a property list
  return Number(said.find((x) => String(Number(x)) === x));
}

/** the program and the app of one version, laid beside the ones in use and then put in their place. -> put them back */
async function lay({ sys, at, source, runtime, app, version }) {
  const { run, chown } = sys, must = async (file, args) => { const r = await run(file, args); if (r.code) throw new Error(`${path.basename(file)} ${args[0]} did not work.`); };
  const ours_ = async (dir) => { await must('/usr/sbin/chown', ['-R', '0:0', at(dir)]); await must('/bin/chmod', ['-R', 'u+rwX,go+rX,go-w', at(dir)]); };
  for (const d of ['program.new', 'app.new', 'program.old', 'app.old']) fs.rmSync(at(d), { recursive: true, force: true });
  fs.mkdirSync(at('program.new'), { mode: 0o755 }); chown(at('program.new'), 0, 0);
  for (const f of programFiles(source)) { const to = at('program.new', f); fs.mkdirSync(path.dirname(to), { recursive: true, mode: 0o755 }); fs.copyFileSync(path.join(source, f), to); fs.chmodSync(to, 0o644); }
  fs.writeFileSync(at('program.new', 'VERSION.json'), JSON.stringify(version)); await ours_('program.new');
  if (app) { fs.mkdirSync(at('app.new'), { mode: 0o755 }); chown(at('app.new'), 0, 0); await makeApp({ from: runtime.from, to: at('app.new', 'Foldbase.app'), run, fill: foldbaseIn(source) }); await ours_('app.new'); }
  const dirs = ['program', ...(app ? ['app'] : [])]; for (const d of dirs) { if (fs.existsSync(at(d))) fs.renameSync(at(d), at(`${d}.old`)); fs.renameSync(at(`${d}.new`), at(d)); }
  return { back: () => { for (const d of dirs) if (fs.existsSync(at(`${d}.old`))) { fs.rmSync(at(d), { recursive: true, force: true }); fs.renameSync(at(`${d}.old`), at(d)); } }, done: () => { for (const d of dirs) fs.rmSync(at(`${d}.old`), { recursive: true, force: true }); } };
}
const answers = async (sys, file) => { for (let i = 0; i < (sys.tries ?? 60); i++) { if (fs.existsSync(file) && fs.lstatSync(file).isSocket()) return true; await new Promise((r) => setTimeout(r, 500)); } return false; };

export async function install({ person, ai = null, edit = false, app = false, source, runtime, ...o }) {
  const sys = { ...system, ...o }, { run, chown } = sys, P = (p) => sys.root + p, undo = [];
  if (!sys.isRoot()) throw new Error('The installer must run this.');
  const must = async (file, args, opt) => { const r = await run(file, args, opt); if (r.code) throw new Error(`${path.basename(file)} ${args[0]} did not work.`); return r.out; };
  const login = async (l) => {
    const had = await ours(run, l); if (had !== null) return had;
    if (!(await run('/usr/bin/dscl', ['.', '-read', `/Groups/${l.name}`, 'PrimaryGroupID'])).code) throw new Error(`There is already a group called ${l.name}.`);
    const id = l.hidden ? await idFree(run, 499, 400) : await idFree(run, 502, 999), set = (kind, k, v) => must('/usr/bin/dscl', ['.', '-create', `/${kind}/${l.name}`, ...(k ? [k, String(v)] : [])]);
    undo.push(async () => { await run('/usr/bin/dscl', ['.', '-delete', `/Users/${l.name}`]); await run('/usr/bin/dscl', ['.', '-delete', `/Groups/${l.name}`]); });
    await set('Groups'); for (const [k, v] of [['PrimaryGroupID', id], ['RealName', l.full], ['Password', '*']]) await set('Groups', k, v);
    await set('Users'); for (const [k, v] of [['IsHidden', l.hidden ? 1 : 0], ['RealName', l.full], ['UniqueID', id], ['PrimaryGroupID', id], ['UserShell', l.shell], ['NFSHomeDirectory', l.home], ['Password', '*']]) await set('Users', k, v);
    return id;
  };
  try {
    const trust = sys.trust || TRUST, first = describe({ person, ai, edit, app, trust, runtime }), ids = {};
    if (ai !== null && (!Number.isInteger(ai) || ai === person || ai === 0)) throw new Error('The AIs need a login of their own.');
    for (const l of first.logins) ids[l.name === VAULT.name ? 'vault' : 'edit'] = await login(l);
    const d = describe({ person, ai, edit, app, trust, ids, runtime }), at = (...p) => P(path.join(PLACE, ...p)), fresh = !fs.existsSync(at());
    const kept = Object.fromEntries([P(PLIST), at('config.json')].filter((f) => fs.existsSync(f)).map((f) => [f, fs.readFileSync(f)]));
    await run('/bin/launchctl', ['bootout', `system/${LABEL}`]);   // an earlier one is stopped first; none is fine
    if (kept[P(PLIST)]) undo.push(async () => { for (const [f, b] of Object.entries(kept)) { fs.writeFileSync(f, b, { mode: 0o644 }); chown(f, 0, 0); } await run('/bin/launchctl', ['bootstrap', 'system', P(PLIST)]); });   // one that worked goes on working
    if (fresh) undo.push(() => fs.rmSync(at(), { recursive: true, force: true }));
    for (const f of d.folders) { fs.mkdirSync(P(f.path), { recursive: true }); if (fs.lstatSync(P(f.path)).isSymbolicLink()) throw new Error('Something else is in the vault’s place.'); const id = f.owner === 'root' ? 0 : f.owner === person ? person : ids.vault; chown(P(f.path), id, id); fs.chmodSync(P(f.path), f.mode); }
    for (const dir of ['data', 'run']) for (const f of fs.readdirSync(at(dir), { recursive: true })) { const p = at(dir, f); if (fs.lstatSync(p).isSymbolicLink()) fs.unlinkSync(p); else chown(p, ids.vault, ids.vault); }   // kept from an earlier vault, whose number may have been another

    // the program and what runs it: copied, then the system's alone
    fs.rmSync(at('bin.old'), { recursive: true, force: true }); fs.renameSync(at('bin'), at('bin.old')); undo.push(() => { fs.rmSync(at('bin'), { recursive: true, force: true }); fs.renameSync(at('bin.old'), at('bin')); }); fs.mkdirSync(at('bin'), { mode: 0o755 }); chown(at('bin'), 0, 0);
    let version = { commit: null, at: new Date().toISOString() }; try { version = { ...version, commit: fs.readFileSync(path.join(source, 'VERSION'), 'utf8').trim() }; } catch { /* run from the source */ }
    const laid = await lay({ sys, at, source, runtime, app, version }); undo.push(laid.back); if (!app) fs.rmSync(at('app'), { recursive: true, force: true });
    await must('/usr/bin/ditto', ['--noextattr', '--noacl', runtime.from, at('bin', path.basename(runtime.from))]);
    for (const dir of ['bin']) { await must('/usr/sbin/chown', ['-R', '0:0', at(dir)]); await must('/bin/chmod', ['-R', 'u+rwX,go+rX,go-w', at(dir)]); }
    for (const f of fs.readdirSync(at('bin'), { recursive: true })) if (fs.lstatSync(at('bin', f)).isSymbolicLink() && !fs.realpathSync(at('bin', f)).startsWith(fs.realpathSync(at('bin')) + path.sep)) throw new Error('The runtime uses parts that are not its own.');

    // can that login see whether the screen is locked? If not, the vault would never open, or would have to open without knowing: asked now, as that login, with the person here at the screen
    const seen = (await run('/usr/bin/sudo', ['-n', '-u', `#${ids.vault}`, '/usr/bin/env', '-i', ...Object.entries(runtime.env).map(([k, v]) => `${k}=${v}`), at('bin', path.basename(runtime.from), runtime.exec), at('program', 'desktop', 'vault', 'service.mjs'), '--screen', String(person)])).out.trim();
    if (seen !== 'yes') throw new Error(seen === 'no' ? 'Install it from this Mac’s own screen, signed in as yourself.' : 'This Mac does not tell the vault whether its screen is locked, so it would never open.');

    d.config.enclave = await chipProgram({ run, at, uid: ids.vault, chown }) ? path.join(PLACE, 'bin', 'enclave') : null;
    const put = (p, text) => { fs.writeFileSync(`${p}.new`, text, { mode: 0o644 }); chown(`${p}.new`, 0, 0); fs.chmodSync(`${p}.new`, 0o644); fs.renameSync(`${p}.new`, p); };
    put(at('config.json'), `${JSON.stringify(d.config)}\n`); if (sys.root === '') { const bad = solid(at('config.json'), sys.owners) || solid(at('program'), sys.owners); if (bad) throw new Error(bad); }
    fs.rmSync(P(d.config.socket), { force: true });   // left by one that was killed: it would look as if this one had started
    undo.push(async () => { await run('/bin/launchctl', ['bootout', `system/${LABEL}`]); fs.rmSync(P(PLIST), { force: true }); }); put(P(PLIST), plistText(d.launchd));
    await run('/bin/launchctl', ['bootout', `system/${LABEL}.update`]); fs.rmSync(P(UPDATES), { force: true }); if (d.updates) { undo.push(async () => { await run('/bin/launchctl', ['bootout', `system/${LABEL}.update`]); fs.rmSync(P(UPDATES), { force: true }); }); put(P(UPDATES), plistText(d.updates)); await must('/bin/launchctl', ['bootstrap', 'system', P(UPDATES)]); }
    await must('/bin/launchctl', ['bootstrap', 'system', P(PLIST)]);
    if (!await answers(sys, P(d.config.socket))) throw new Error('The vault did not start.'); laid.done(); fs.rmSync(at('bin.old'), { recursive: true, force: true });
    return { vault: ids.vault, edit: ids.edit ?? null, enclave: !!d.config.enclave, socket: d.config.socket, config: d.config };
  } catch (e) { for (const f of undo.reverse()) await Promise.resolve().then(f).catch(() => {}); throw e; }
}

/** the small program that asks the chip (enclave.swift), made here if Apple's tools are. They run as the vault's login, not as the system. false: no tools or no chip, and the passphrase is used alone */
async function chipProgram({ run, at, uid, chown }) {
  if ((await run('/usr/bin/xcode-select', ['-p'])).code) return false;   // without this, swiftc would put up a window asking to install the tools
  const work = at('bin', 'making'); fs.mkdirSync(work, { mode: 0o700 }); chown(work, uid, uid);
  try {
    const r = await run('/usr/bin/sudo', ['-n', '-u', `#${uid}`, '/usr/bin/env', '-i', 'PATH=/usr/bin:/bin', `TMPDIR=${work}`, `HOME=${work}`, '/usr/bin/swiftc', '-O', '-module-cache-path', path.join(work, 'cache'), '-o', path.join(work, 'enclave'), at('program', 'desktop', 'vault', 'enclave.swift')]);
    if (r.code || !fs.lstatSync(path.join(work, 'enclave')).isFile()) return false;
    fs.copyFileSync(path.join(work, 'enclave'), at('bin', 'enclave')); chown(at('bin', 'enclave'), 0, 0); fs.chmodSync(at('bin', 'enclave'), 0o755);
    const said = (await run(at('bin', 'enclave'), ['open'], { input: '{}' })).out; if (said.includes('"usage"')) return true;   // it runs, and there is a chip
    fs.rmSync(at('bin', 'enclave')); return false;
  } catch { return false; } finally { fs.rmSync(work, { recursive: true, force: true }); }
}

/** as root, by launchd: a version that enough of the named people signed. The runtime (Electron) is not changed by it: that needs the installer. It locks the vault */
export async function update(o = {}) {
  const sys = { ...system, trust: TRUST, ...o }, P = (p) => sys.root + p, at = (...p) => P(path.join(PLACE, ...p)); if (!sys.isRoot()) throw new Error('The system must run this.');
  const config = JSON.parse(fs.readFileSync(at('config.json'), 'utf8')), have = JSON.parse(fs.readFileSync(at('program', 'VERSION.json'), 'utf8')), into = at('.next'); fs.rmSync(into, { recursive: true, force: true });
  const source = await fetchIn({ inbox: at('inbox'), into, have, trust: sys.trust });
  try {
    const from = fs.readdirSync(at('bin')).find((n) => n.endsWith('.app')), laid = await lay({ sys, at, source, app: !!config.app, runtime: { from: at('bin', from || '') }, version: JSON.parse(fs.readFileSync(path.join(source, 'VERSION.json'), 'utf8')) });
    const again = async () => { fs.rmSync(P(config.socket), { force: true }); await sys.run('/bin/launchctl', ['kickstart', '-k', `system/${LABEL}`]); return answers(sys, P(config.socket)); };
    if (!await again()) { laid.back(); await again(); throw new Error('The new version did not start. The one before is back.'); } laid.done(); return JSON.parse(fs.readFileSync(at('program', 'VERSION.json'), 'utf8')).commit;
  } finally { fs.rmSync(into, { recursive: true, force: true }); }
}

/** what the one installer is given (app/local/roles.mjs). What it runs as the administrator is what it staged and checked, never the folders these came from */
export async function role({ person, ai = null, edit = false, app = true, source, runtime, digestOf }) {
  const here = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'foldbase-vault-')), program = path.join(here, 'program'), name = path.basename(runtime.from), q = (s) => `'${String(s).split("'").join(`'\\''`)}'`;
  for (const f of new Set([...versionFiles(source), ...programFiles(source)])) { const to = path.join(program, f); fs.mkdirSync(path.dirname(to), { recursive: true }); fs.copyFileSync(path.join(source, f), to); fs.chmodSync(to, 0o644); }
  if (fs.existsSync(path.join(source, 'VERSION'))) fs.copyFileSync(path.join(source, 'VERSION'), path.join(program, 'VERSION'));
  const env = Object.entries(runtime.env).map(([k, v]) => `${k}=${q(v)}`).join(' '), run = (base, bin) => `/usr/bin/env -i PATH=/usr/bin:/bin:/usr/sbin:/sbin ${env} ${base}/${bin}${name}/${runtime.exec} ${base}/program/desktop/vault/roles.mjs`, P = q(PLACE);
  return {
    id: 'vault', ready: () => check({ source: program, runtime }), stage: [{ from: program, name: 'program', digest: await digestOf(program) }, { from: runtime.from, name, digest: await digestOf(runtime.from) }],
    install: [`${run('"$STAGE"', '')} install "$STAGE/program" "$STAGE/${name}" ${q(JSON.stringify({ person, edit, app, runtime: { exec: runtime.exec, env: runtime.env } }))} ${ai === true ? '"$UID_ai"' : ai === null ? '""' : q(ai)} >/dev/null 2>&1 || { say vault stopped "the vault could not be made"; exit 0; }`],
    remove: [`[ ! -d ${P}/program ] || ${run(P, 'bin/')} remove keep >/dev/null 2>&1`],   // the sealed data stays, for the administrator alone
    checks: [{ name: 'the vault is there', want: 'yes', run: `test -S ${P}/run/vault.sock` }, { name: 'you cannot read the sealed data', want: 'no', run: `sudo -n -u ${q(`#${person}`)} ls ${P}/data` }, { name: 'you cannot change its program', want: 'no', run: `sudo -n -u ${q(`#${person}`)} test -w ${P}/program/desktop/vault/service.mjs` }],
  };
}

export async function setAi(ai, o = {}) {
  const sys = { ...system, ...o }, f = sys.root + path.join(PLACE, 'config.json'); if (!sys.isRoot()) throw new Error('The installer must run this.');
  const c = JSON.parse(fs.readFileSync(f, 'utf8')); if (ai !== null && (!Number.isInteger(ai) || [0, c.person, c.vault, c.edit].includes(ai))) throw new Error('The AIs need a login of their own.');
  fs.writeFileSync(`${f}.new`, `${JSON.stringify({ ...c, ai })}\n`, { mode: 0o644 }); sys.chown(`${f}.new`, 0, 0); fs.renameSync(`${f}.new`, f);
  await sys.run('/bin/launchctl', ['kickstart', '-k', `system/${LABEL}`]);
}

export async function remove({ data, ...o } = {}) {
  const sys = { ...system, ...o }, { run, chown } = sys, P = (p) => sys.root + p, at = (...p) => P(path.join(PLACE, ...p));
  if (!sys.isRoot()) throw new Error('The installer must run this.'); if (!['keep', 'delete'].includes(data)) throw new Error('Say whether to keep the data.');
  await run('/bin/launchctl', ['bootout', `system/${LABEL}`]); fs.rmSync(P(PLIST), { force: true }); await run('/bin/launchctl', ['bootout', `system/${LABEL}.update`]); fs.rmSync(P(UPDATES), { force: true });
  for (const l of [VAULT, EDIT]) if (await ours(run, l) !== null) { await run('/usr/bin/dscl', ['.', '-delete', `/Users/${l.name}`]); await run('/usr/bin/dscl', ['.', '-delete', `/Groups/${l.name}`]); }
  if (data === 'delete') fs.rmSync(at(), { recursive: true, force: true });
  else { for (const d of ['bin', 'program', 'app', 'inbox', 'run', 'config.json']) fs.rmSync(at(d), { recursive: true, force: true }); if (fs.existsSync(at('data'))) chown(at('data'), 0, 0); }
  return { kept: data === 'keep' && fs.existsSync(at('data')) ? path.join(PLACE, 'data') : null };
}

if (process.argv[1] && fs.existsSync(process.argv[1]) && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {   // run by the installer, from what it staged
  const [what, ...a] = process.argv.slice(2);
  try { if (what === 'install') { const o = JSON.parse(a[2]); console.log(JSON.stringify(await install({ ...o, ai: a[3] ? Number(a[3]) : null, source: a[0], runtime: { ...o.runtime, from: a[1] } }))); } else if (what === 'remove') await remove({ data: a[0] }); else throw new Error('Not known.'); } catch (e) { console.error(e.message); process.exit(1); }
}
