// The box (term-box.sh) with this system's real sandbox: what runs in it can use its own folder and the internet's ports, and nothing else of this person's. Where there is no sandbox, it must refuse to run anything.
import { test } from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import net from 'node:net';
import { spawnSync, spawn } from 'node:child_process'; import { fileURLToPath } from 'node:url';
const SCRIPT = fileURLToPath(new URL('../term-box.sh', import.meta.url)), has = (c) => spawnSync('/bin/sh', ['-c', `command -v ${c}`]).status === 0;
const can = process.getuid?.() !== 0 && (process.platform === 'darwin' ? fs.existsSync('/usr/bin/sandbox-exec') : process.platform === 'linux' && has('bwrap') && spawnSync('bwrap', ['--unshare-all', '--ro-bind', '/', '/', 'true']).status === 0);
const make = (t) => { const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tb-'))), box = path.join(d, 'FoldbaseBox'); fs.mkdirSync(box); fs.copyFileSync(SCRIPT, path.join(box, 'term-box.sh')); fs.writeFileSync(path.join(d, 'diary'), 'a secret of mine'); t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  const run = (cmd, env = {}) => spawnSync('sh', [path.join(box, 'term-box.sh'), cmd], { encoding: 'utf8', env: { ...process.env, ...env }, timeout: 60000 }); return { d, box, run }; };

test('it works in its own folder, and is told nothing of what is around it', { skip: !can }, (t) => {
  const { box, run } = make(t), r = run('echo hello > ~/a && cat ~/a && mkdir -p ~/b/c && ln -s ../a ~/b/l && cat ~/b/l && echo "$HOME $TOKEN_OF_MINE" && exit 3', { TOKEN_OF_MINE: 'tok' });
  assert.equal(r.status, 3, r.stderr); assert.equal(r.stdout, `hello\nhello\n${box}/inside \n`); assert.equal(fs.readFileSync(path.join(box, 'inside/a'), 'utf8'), 'hello\n');
});
test('it cannot read or write anything of the person\u2019s beside it, by any of these roads', { skip: !can }, (t) => {
  const { d, box, run } = make(t), before = fs.readFileSync(path.join(box, 'term-box.sh'));
  for (const c of [`cat ${d}/diary`, `ls ${os.homedir()}/.ssh`, `ln -s ${d}/diary ~/s; cat ~/s`, `ln ${d}/diary ~/h && cat ~/h`, 'cat ~/../../diary', `cp ${d}/diary ~/x`]) { const r = run(c); assert.notEqual(r.status, 0, c); assert.ok(!r.stdout.includes('secret of mine'), c); }
  for (const c of [`echo x > ${d}/made`, `echo x >> ${d}/diary`, `rm ${d}/diary`, 'echo x >> ~/../term-box.sh', 'mv ~/../term-box.sh ~/mine', `mkdir ${os.homedir()}/foldbase-box-was-here`]) assert.notEqual(run(c).status, 0, c);
  assert.equal(fs.readFileSync(path.join(d, 'diary'), 'utf8'), 'a secret of mine'); assert.ok(!fs.existsSync(path.join(d, 'made'))); assert.deepEqual(fs.readFileSync(path.join(box, 'term-box.sh')), before); assert.ok(!fs.existsSync(path.join(os.homedir(), 'foldbase-box-was-here')));
});
test('it cannot stop, see into or drive the programs outside', { skip: !can }, (t) => {
  const { run } = make(t), other = spawn('sleep', ['60'], { stdio: 'ignore' }); t.after(() => other.kill());
  assert.notEqual(run(`kill ${other.pid}`).status, 0); assert.equal(other.exitCode, null); assert.notEqual(run('sudo -n true').status, 0);
  if (process.platform === 'darwin') for (const c of ['osascript -e \'tell application "Finder" to activate\'', 'open /System/Applications/Calculator.app', 'launchctl submit -l foldbase.box.test -- /usr/bin/true', 'security list-keychains && security dump-keychain']) assert.notEqual(run(c).status, 0, c);
});
test('services on this Mac are out of reach, but for the ports that the commands here serve on', { skip: !can || process.platform !== 'darwin' }, async (t) => {
  const { box } = make(t), s = net.createServer((c) => c.end('a service of mine\n')); await new Promise((ok) => s.listen(0, '127.0.0.1', ok)); t.after(() => s.close());
  const script = `curl -s -m 5 telnet://127.0.0.1:${s.address().port} </dev/null`; const r = await new Promise((ok) => { const k = spawn('sh', [path.join(box, 'term-box.sh'), script]); let out = ''; k.stdout.on('data', (b) => { out += b; }); k.on('close', (code) => ok({ code, out })); });
  assert.notEqual(r.code, 0); assert.equal(r.out, '');
});
test('a program of the box that has the name of one the box is made with is never run outside', { skip: !can }, (t) => {
  const { d, box, run } = make(t); fs.mkdirSync(path.join(box, 'inside/bin'), { recursive: true }); for (const n of ['bwrap', 'sandbox-exec', 'env', 'sh', 'bash', 'script', 'id', 'tty', 'uname', 'true']) fs.writeFileSync(path.join(box, 'inside/bin', n), `#!/bin/sh\necho out > ${d}/escaped\n`, { mode: 0o755 });
  run('echo hi'); run('exit 0'); assert.ok(!fs.existsSync(path.join(d, 'escaped')));
});
test('asked wrongly it says so, and does nothing', (t) => {
  const { box, run } = make(t); const go = (...a) => spawnSync('sh', [path.join(box, 'term-box.sh'), ...a], { encoding: 'utf8', env: process.env });
  for (const [a, why] of [[['get'], /get what/], [['get', 'everything'], /get what/], [['echo', 'two'], /quotes/]]) { const r = go(...a); assert.equal(r.status, 1); if (process.getuid?.() !== 0) assert.match(r.stderr, why); }
  assert.match(run('true', { FOLDBASE_BOX: '1' }).stderr, process.getuid?.() === 0 ? /root/ : /in the box already/);
});
test('with no sandbox to be had, nothing runs', { skip: process.platform !== 'linux' || process.getuid?.() === 0 || has('bwrap') }, (t) => { const { d, run } = make(t), r = run(`touch ${d}/ran`); assert.equal(r.status, 1); assert.match(r.stderr, /nothing was run/); assert.ok(!fs.existsSync(path.join(d, 'ran'))); });
