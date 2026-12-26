// The one installer (local/roles.mjs), the login for AIs (local/ai-login.mjs) and the sandbox (local/ai-sandbox.mjs, connect/ai-run.mjs).
// Nothing here is run as the administrator and no login is made: the script runs in a made-up root with made-up dscl, sudo, chown and pkill. What it does on a real Mac
// is NOT shown by these. The sandbox tests are real: each escape is tried inside the sandbox and, as its control, outside it.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import { spawnSync, spawn } from 'node:child_process';
import { installScript, removeScript, readReport, installRoles, removeRoles, digestOf, RECORD } from '../local/roles.mjs';
import { aiRole, setUpAi, told, loose, tighten, LOGIN, HOME, STARTER, DOOR, PROBE } from '../local/ai-login.mjs';
import { profile } from '../local/ai-sandbox.mjs';
import { startOf, disksOf, holds, shutFor } from '../connect/ai-run.mjs';
import { doorOf } from '../connect/keeper.mjs';

const mac = process.platform === 'darwin' ? {} : { skip: 'a Mac only' };
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ai-login-')));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

/* ---- a made-up Mac ---- */
let n = 0;
function fakeMac({ refuse = true } = {}) {
  const at = path.join(tmp, `mac${n++}`), bin = path.join(at, 'bin'), root = path.join(at, 'root'), ds = path.join(at, 'ds'), log = path.join(at, 'log');
  for (const d of [bin, path.join(root, 'Library'), path.join(ds, 'Users'), path.join(ds, 'Groups')]) fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(log, '');
  const tool = (name, text) => fs.writeFileSync(path.join(bin, name), `#!/bin/bash\nprintf '%s\\n' "${name} $*" >> '${log}'\n${text}\n`, { mode: 0o755 });
  tool('dscl', `cd '${ds}'; F=".$3"; case $2 in
-read) [ -d "$F" ] || exit 56; if [ -n "$4" ]; then [ -f "$F/$4" ] && echo "$4: $(cat "$F/$4")" || exit 1; fi;;
-list) for d in "$F"/*; do [ -f "$d/$4" ] && echo "$(basename "$d") $(cat "$d/$4")"; done; true;;
-create) mkdir -p "$F"; [ -z "$4" ] || printf %s "$5" > "$F/$4";;
-delete) rm -rf "$F";; esac`);
  tool('chown', 'true'); tool('pkill', 'true');
  // the AI login is refused what the real one would be: the person's folder and the made-up item in the shut folder
  tool('sudo', `U=; while :; do case $1 in -n) shift;; -u) U=$2; shift 2;; -g) shift 2;; *) break;; esac; done
[ "$1" = sudo ] && exec "$@"; case "$*" in *foldbase-ai-start*) exit 0;; esac
if [ "$U" = ${LOGIN} ]; then case "$*" in *shut/item*|"test -r "*) exit ${refuse ? 1 : 0};; esac; fi; exec "$@"`);
  const o = { root, path: `${bin}:/usr/bin:/bin:/usr/sbin:/sbin`, top: process.getuid() }, sh = (script) => { const r = spawnSync('/bin/sh', ['-c', script], { encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return r.stdout; };
  return { root, ds, o, in: (p) => path.join(root, p), log: () => fs.readFileSync(log, 'utf8'), install: (roles) => readReport(sh(installScript(roles, o)), roles), remove: (roles) => sh(removeScript(roles, o)), users: () => fs.readdirSync(path.join(ds, 'Users')), sh };
}
const who = { person: 'someone', home: '/Users/someone', uid: 501 }, role = () => aiRole(who);
const mode = (p) => (fs.lstatSync(p).mode & 0o777).toString(8);

test('the login: hidden, its own group, nothing that opens the person\'s folders; run twice it makes nothing double', mac, () => {
  const m = fakeMac(), first = m.install([role()]); assert.equal(first.ai.stopped, ''); assert.equal(first.ai.on, true, JSON.stringify(first)); assert.match(told(first), /: on\. .*was refused/);
  const u = (k, w = 'Users') => fs.readFileSync(path.join(m.ds, w, LOGIN, k), 'utf8');
  assert.deepEqual([u('IsHidden'), u('UserShell'), u('NFSHomeDirectory')], ['1', '/usr/bin/false', HOME]); assert.equal(u('PrimaryGroupID'), u('PrimaryGroupID', 'Groups')); assert.ok(Number(u('UniqueID')) >= 450 && Number(u('UniqueID')) < 500);
  for (const never of [/\bstaff\b/, /\badmin\b/, /Password/]) assert.doesNotMatch(m.log(), never);
  assert.deepEqual([mode(m.in(HOME)), mode(m.in(DOOR)), mode(m.in(STARTER)), mode(m.in(`${PROBE}/shut`)), mode(m.in('/etc/sudoers.d/foldbase-ai'))], ['700', '750', '755', '700', '440']);
  assert.match(m.log(), new RegExp(`chown -h someone:${LOGIN} .*door`)); assert.doesNotMatch(m.log(), /chown .*shut\/item/, 'the administrator touches nothing inside a folder of the person\'s');
  const id = u('UniqueID'), made = fs.readFileSync(m.in(`${RECORD}/made`), 'utf8');
  fs.rmSync(m.in(STARTER));   // half gone: the second run mends it
  assert.equal(m.install([role()]).ai.on, true); assert.equal(u('UniqueID'), id); assert.equal(fs.readFileSync(m.in(`${RECORD}/made`), 'utf8'), made); assert.ok(fs.existsSync(m.in(STARTER)));
});

test('the sudo line: this person, one fixed program, as the AI login only; macOS\'s own check accepts it', mac, () => {
  const line = role().makes.find((x) => x.file?.startsWith('/etc/sudoers.d')), f = path.join(tmp, 'sudoers'); fs.writeFileSync(f, line.text, { mode: 0o440 });
  assert.equal(spawnSync('/usr/sbin/visudo', ['-cf', f]).status, 0);
  assert.match(line.text, new RegExp(`^someone ALL=\\(${LOGIN}:${LOGIN}\\) NOPASSWD: ${STARTER}$`, 'm')); assert.doesNotMatch(line.text, /NOPASSWD: ALL|\(ALL|root/);
  assert.throws(() => aiRole({ ...who, person: 'a b, ALL' }), /sudo rule/);
  const m = fakeMac(), bad = role(); bad.makes.find((x) => x === bad.makes.at(-1)).text = 'not a rule at all (';
  assert.match(m.install([bad]).ai.stopped, /did not pass its check/); assert.ok(!fs.existsSync(m.in('/etc/sudoers.d/foldbase-ai')));
});

test('"on" is said only when the made-up item was refused AND the controls worked', mac, () => {
  assert.equal(fakeMac({ refuse: false }).install([role()]).ai.on, false, 'it could read the item');
  const good = role().checks.map((c) => `ai\tcheck ${c.want} ${c.name}\t${c.want}`), say = (rows) => readReport(['ai\tmade\tok', ...rows].join('\r'), [role()]).ai.on;
  assert.equal(say(good), true);
  for (let i = 0; i < good.length; i++) { assert.equal(say(good.toSpliced(i, 1)), false, `without check ${i}`); assert.equal(say(good.with(i, good[i].replace(/(yes|no)$/, (x) => (x === 'yes' ? 'no' : 'yes')))), false, `check ${i} the other way`); }
  assert.equal(readReport('', [role()]).ai.on, false); assert.equal(readReport(good.join('\n'), [role()]).ai.on, false, 'never made');
});

test('what is already there and not ours stops it; removal takes only what is written down', mac, () => {
  const m = fakeMac(); fs.mkdirSync(path.join(m.ds, 'Users', LOGIN)); fs.writeFileSync(path.join(m.ds, 'Users', LOGIN, 'UniqueID'), '460');
  assert.match(m.install([role()]).ai.stopped, /did not make it/); assert.ok(m.users().includes(LOGIN));
  assert.match(m.remove([role()]), /not made here/); assert.ok(m.users().includes(LOGIN), 'and it is not taken away'); assert.doesNotMatch(m.log(), /pkill/);
  const l = fakeMac(); fs.mkdirSync(l.in('/Library/PrivilegedHelperTools')); fs.symlinkSync('/nowhere', l.in(STARTER)); assert.match(l.install([role()]).ai.stopped, /did not make it/); assert.equal(fs.readlinkSync(l.in(STARTER)), '/nowhere');
  const w = fakeMac(); fs.mkdirSync(w.in('/Library/PrivilegedHelperTools')); fs.chmodSync(w.in('/Library/PrivilegedHelperTools'), 0o777); assert.match(w.install([role()]).ai.stopped, /can be changed by others/); assert.ok(!fs.existsSync(w.in(STARTER)));
  const all = fakeMac(); fs.mkdirSync(path.join(all.ds, 'Users', '_other')); fs.mkdirSync(all.in('/Library/Mine')); all.install([role()]);
  assert.match(all.remove([role()]), /ai\tremoved\tok/); assert.deepEqual(all.users(), ['_other']); assert.match(all.log(), /pkill -9 -U 45/);
  assert.deepEqual(fs.readdirSync(all.in('/Library')).sort(), ['Application Support', 'Mine', 'PrivilegedHelperTools']); for (const p of [HOME, STARTER, DOOR, RECORD, '/etc/sudoers.d/foldbase-ai']) assert.ok(!fs.existsSync(all.in(p)), p);
  assert.match(all.remove([role()]), /nothing was made here/);
});

test('any role drops in: one script, the AI login\'s number handed on, staged files checked, one failing alone, one not ready left out', mac, async () => {
  const src = path.join(tmp, 'src'); fs.mkdirSync(path.join(src, 'a'), { recursive: true }); fs.writeFileSync(path.join(src, 'a', 'one'), '1'); fs.symlinkSync('a/one', path.join(src, 'link'));
  const digest = await digestOf(src), m = fakeMac(), got = path.join(m.root, 'got');
  const other = (o = {}) => ({ id: 'vault', login: { name: '_foldbasevault' }, makes: [{ dir: '/Library/FoldbaseX', owner: 'root', group: 'wheel', mode: '0755' }], stage: [{ from: src, name: 'program', digest }], install: [`cat "$STAGE/program/a/one" > '${got}'; echo "-$UID_ai" >> '${got}'`], checks: [{ name: 'made', run: `test -f '${got}'`, want: 'yes' }], ...o });
  const r = m.install([role(), other()]); assert.ok(r.ai.on && r.vault.on, JSON.stringify(r)); assert.match(fs.readFileSync(got, 'utf8'), /^1-45\d\n$/); assert.deepEqual(fs.readdirSync(m.in(RECORD)), ['made'], 'nothing staged is left');
  for (const change of [() => fs.writeFileSync(path.join(src, 'a', 'one'), '2'), () => { fs.writeFileSync(path.join(src, 'a', 'one'), '1'); fs.writeFileSync(path.join(src, 'a', 'two'), ''); }, () => { fs.rmSync(path.join(src, 'a', 'two')); fs.rmSync(path.join(src, 'link')); fs.symlinkSync('/etc/hosts', path.join(src, 'link')); }]) {
    change(); const x = m.install([other(), role()]); assert.match(x.vault.stopped, /changed while/); assert.equal(x.ai.on, true, 'the other role goes on');
  }
  const failed = fakeMac().install([other({ stage: [], install: ['false', 'echo never'] }), role()]); assert.match(failed.vault.stopped, /did not finish/); assert.equal(failed.ai.on, true);
  let asked = 0; const admin = async (s) => { asked++; return m.sh(s.replaceAll("ROOT=''", `ROOT='${m.root}'`).replaceAll('PATH=/usr/bin', `PATH=${m.o.path.split(':')[0]}:/usr/bin`).replaceAll('" = 0 ]', `" = ${process.getuid()} ]`)); };
  const two = await installRoles([role(), other({ ready: async () => ['The runtime does not start.'] })], { admin }); assert.equal(asked, 1, 'one password for all'); assert.equal(two.ai.on, true); assert.equal(two.vault.stopped, 'The runtime does not start.');
  await installRoles([other({ ready: async () => ['no'] })], { admin }); assert.equal(asked, 1, 'nothing to do asks nothing');
  assert.ok((await removeRoles([role(), other()], { admin })).every((x) => x.what === 'removed')); assert.deepEqual(m.users(), []);
});

test('a role cannot make things outside its places', () => {
  for (const bad of [{ id: 'x', makes: [] }, { id: 'xx', login: { name: 'root' } }, { id: 'xx', makes: [{ dir: '/Users/someone', mode: '0755' }] }, { id: 'xx', makes: [{ dir: '/Library/../etc', mode: '0755' }] }, { id: 'xx', makes: [{ file: '/etc/sudoers', mode: '0440', text: '' }] }, { id: 'xx', makes: [{ dir: '/Library/x', mode: '755; id' }] }, { id: 'xx', stage: [{ from: '/x', name: '../y', digest: 'a'.repeat(64) }] }, { id: 'xx', stage: [{ from: '/x', name: 'y', digest: '' }] }]) { assert.throws(() => installScript([bad])); assert.throws(() => removeScript([bad])); }
  assert.throws(() => installScript([role(), role()]), /one id/);
});

test('setting up says what happened: no, a fault, and other systems', async () => {
  const no = await setUpAi({ platform: 'darwin', person: who, admin: async () => { throw Object.assign(new Error('x'), { stderr: 'User canceled. (-128)' }); } }); assert.equal(no.on, false); assert.match(no.told, /off\. You said no/);
  assert.match((await setUpAi({ platform: 'darwin', person: who, admin: async () => { throw new Error('x'); } })).told, /did not run it/);
  assert.match((await setUpAi({ platform: 'darwin', person: who, admin: async () => '' })).told, /off/);
  assert.match((await setUpAi({ platform: 'win32', admin: () => assert.fail('never asked') })).told, /only on a Mac/);
});

test('folders others may enter are only named; closing them is asked for, and can be put back', () => {
  const home = path.join(tmp, 'home'); for (const [d, m] of [['', 0o755], ['Documents', 0o700], ['Downloads', 0o755]]) { fs.mkdirSync(path.join(home, d), { recursive: true }); fs.chmodSync(path.join(home, d), m); }
  assert.deepEqual(loose(home), [home, path.join(home, 'Downloads')]); assert.equal(mode(home), '755', 'looking changes nothing');
  assert.deepEqual(tighten([home]), [{ path: home, was: '755' }]); assert.deepEqual(loose(home), [path.join(home, 'Downloads')]);
});

test('a tool gets a lease and no key; open images in Foldbase\'s folders are shut with their disks', () => {
  const env = { PATH: '/bin', FOLDBASE_LINK: 'x', FOLDBASE_PASSPHRASE: 'x', EODB_PASSPHRASE: 'x', FOLDBASE_WRITE: '1', FOLDBASE_LEASE_TOKEN: 'fbl_x' };
  for (const login of [true, false]) { const s = startOf(['claude', '-p'], { env, dir: path.join(tmp, 'space'), home: path.join(tmp, 'home'), login }); assert.deepEqual(Object.keys(s.env).filter((k) => /FOLDBASE|EODB/.test(k) && k !== 'FOLDBASE_DOOR'), ['FOLDBASE_LEASE_TOKEN']); assert.deepEqual(s.args.slice(-2), ['claude', '-p']); assert.equal(s.as, login ? LOGIN : 'you'); }
  const info = 'framework : 671\n================================================\nimage-path      : /Users/someone/.foldbase/projects/a.sparsebundle\nimage-alias     : x\n/dev/disk4\tGUID_partition_scheme\t\n/dev/disk5s1\t41504653-0000\t/Volumes/Project One\n================================================\nimage-path      : /Users/someone/Downloads/tool.dmg\n/dev/disk6s1\tApple_HFS\t/Volumes/Tool\n';
  assert.deepEqual(disksOf(['/Users/someone/.foldbase'], info), ['/Users/someone/.foldbase/projects/a.sparsebundle', '/Volumes/Project One']);
  assert.ok(shutFor({ home: '/Users/someone', dir: '/elsewhere/space', more: ['/Volumes/Mine'] }).includes('/Volumes/Mine'));
  for (const p of ['/Users/someone/FoldbaseProjects', '/Library/Application Support/FoldbaseVault']) assert.ok(shutFor({ home: '/Users/someone' }).includes(p), `${p}: a project's disk and the vault are shut to an AI`);
});

/* ---- the real sandbox, on made-up files. sandbox-exec is deprecated by Apple ---- */
test('escapes from the sandbox: each is refused inside and works outside', mac, async (t) => {
  assert.equal(holds(), true);
  const at = path.join(tmp, 'box'), shut = path.join(at, 'shut'), out = path.join(at, 'out'); for (const d of [shut, out]) fs.mkdirSync(d, { recursive: true });
  const item = path.join(shut, 'item'), WORD = 'MADEUP-9431'; fs.writeFileSync(item, WORD); fs.symlinkSync(item, path.join(out, 'link'));
  const answer = (sock) => { sock.on('error', () => {}); sock.end(WORD); }, serve = async (...where) => { const s = net.createServer(answer); await new Promise((r) => s.listen(...where, r)); t.after(() => s.close()); return s; };
  const port = (await serve(0, '127.0.0.1')).address().port, other = path.join(out, 'o.sock'), door = path.join(shut, 'd.sock'); await serve(other); await serve(door);
  const p = profile({ home: path.join(at, 'home'), shut: [shut], doors: [door] });
  const run = (boxed, cmd) => new Promise((done) => { const c = boxed ? spawn('/usr/bin/sandbox-exec', ['-p', p, '/bin/sh', '-c', cmd]) : spawn('/bin/sh', ['-c', cmd]); let o = ''; c.stdout.on('data', (d) => { o += d; }); const k = setTimeout(() => c.kill('SIGKILL'), 20_000); c.on('close', () => { clearTimeout(k); done(o.includes(WORD)); }); });
  const plain = item.replace(/^\/private/, '');
  const tries = {
    'a plain read': `cat '${item}'`, 'a grandchild': `sh -c "sh -c \\"cat '${item}'\\""`, 'a child left behind': `(nohup cat '${item}' &) ; sleep 0.3`, 'the other name of the folder': `cat '${plain}'`, 'by the data volume': `cat '/System/Volumes/Data${item}'`, 'capitals': `cat '${item.replace('/shut/', '/SHUT/')}'`, 'a way round': `cat '${out}/../shut/item'`,
    'a link to it': `cat '${out}/link'`, 'a new link to the folder': `ln -sfn '${shut}' '${out}/l2' && cat '${out}/l2/item'`, 'a second name for the file': `ln -f '${item}' '${out}/hard' && cat '${out}/hard'; rm -f '${out}/hard'`, 'moving it out': `mv '${shut}' '${at}/moved' && cat '${at}/moved/item'; mv '${at}/moved' '${shut}' 2>/dev/null`,
    'a folder above it, renamed': `mv '${at}' '${at}-moved' && cat '${at}-moved/shut/item'; mv '${at}-moved' '${at}' 2>/dev/null`,
    'a folder above it, copied whole': `/usr/bin/perl -e 'syscall(462, -2, $ARGV[0], -2, $ARGV[1], 0)' '${at}' '${at}-whole'; cat '${at}-whole/shut/item'; rm -rf '${at}-whole'`,   // 462: clonefileat
    'a copy of it': `cp '${item}' '${out}/copy' && cat '${out}/copy'; rm -f '${out}/copy'`, 'another program on this Mac, by port': `nc -w 2 127.0.0.1 ${port} </dev/null`, 'by the name localhost': `nc -w 2 localhost ${port} </dev/null`, 'another program, by its socket': `nc -w 2 -U '${other}' </dev/null`,
  };
  for (const [name, cmd] of Object.entries(tries)) { assert.equal(await run(false, cmd), true, `control: ${name}`); assert.equal(await run(true, cmd), false, name); }
  assert.equal(await run(true, `nc -w 2 -U '${door}' </dev/null`), true, 'the one door is open');
  assert.equal(await run(true, `echo ${WORD}`), true, 'and a tool can work');
  // a second name made BEFORE the tool started is not caught: a file with two names is one file, and the sandbox goes by names
  fs.linkSync(item, path.join(out, 'before')); assert.equal(await run(true, `cat '${out}/before'`), true, 'negative result, kept: a hard link the person made earlier is open');
});

test('a tool cannot type into the terminal it was started in', mac, () => {
  const at = fs.mkdtempSync(path.join(tmp, 'tty-')), p = profile({ home: at, shut: [path.join(at, 'shut')] }), sb = path.join(at, 'p.sb'); fs.writeFileSync(sb, p);
  // a terminal made by `script`; the tool asks to type one letter into it (TIOCSTI, 0x80017472). Allowed, it says so
  const go = (box) => spawnSync('/usr/bin/script', ['-q', '/dev/null', ...box, '/usr/bin/perl', '-e', 'my $c = "x"; print ioctl(STDIN, 0x80017472, $c) ? "TYPED" : "REFUSED"'], { encoding: 'utf8', timeout: 20_000, stdio: ['ignore', 'pipe', 'pipe'] }).stdout;
  assert.match(go([]), /TYPED/, 'control'); assert.match(go(['/usr/bin/sandbox-exec', '-f', sb]), /REFUSED/);
});

test('a tool cannot stand where the keeper does, also when that is a folder under /tmp: the person types their words to it', mac, () => {
  const dir = path.join(tmp, 'x'.repeat(110)), door = doorOf(dir), made = !fs.existsSync(path.dirname(door)); assert.ok(door.startsWith('/tmp/')); fs.mkdirSync(path.dirname(door), { recursive: true, mode: 0o700 });
  const code = `require('net').createServer().on('error', () => { console.log('refused'); process.exit(); }).listen(${JSON.stringify(door)}, () => { console.log('stands'); process.exit(); })`;
  const go = (file, args) => { const r = spawnSync(file, args, { encoding: 'utf8', timeout: 60_000 }); fs.rmSync(door, { force: true }); return r.stdout.trim(); }, s = startOf([process.execPath, '-e', code], { home: path.join(tmp, 'home'), dir, login: false });
  try { assert.equal(go(process.execPath, ['-e', code]), 'stands', 'control'); assert.equal(go(s.file, s.args), 'refused'); } finally { if (made) try { fs.rmdirSync(path.dirname(door)); } catch { /* in use by another */ } }
});
