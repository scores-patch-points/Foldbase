// The servers as a person starts them from a shell: --help, a port in use, a path with a space or a link, and the install kits laid out as their READMEs say.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const APP = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'server-start-'))), kids = [];
after(() => { for (const k of kids) k.kill('SIGKILL'); fs.rmSync(tmp, { recursive: true, force: true }); });
const ENV = { PATH: process.env.PATH, HOME: tmp, TMPDIR: tmp, EODB_NO_BRIDGES: '1' };
const trace = (s) => /^\s+at .*(file:|node:)/m.test(s);
/** run until it exits, or until `ready` is seen (then it is stopped and counted as started) */
function run(file, args = [], env = {}, { ready = null, ms = 30000, cmd = process.execPath } = {}) {
  return new Promise((done) => {
    const c = spawn(cmd, cmd === process.execPath ? [file, ...args] : args, { cwd: tmp, env: { ...ENV, ...env }, stdio: ['ignore', 'pipe', 'pipe'] }); kids.push(c);
    let out = '', err = '', started = false;
    const look = () => { if (ready && !started && ready.test(out)) { started = true; c.kill('SIGKILL'); } };
    c.stdout.on('data', (d) => { out += d; look(); }); c.stderr.on('data', (d) => { err += d; });
    const t = setTimeout(() => c.kill('SIGKILL'), ms);
    c.on('close', (code) => { clearTimeout(t); done({ code, out, err, started }); });
  });
}
const freePort = () => new Promise((r) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
// the import closure of a module, static and dynamic, as an install would have to copy it
function closure(entry) {
  const seen = new Set(), todo = [entry];
  while (todo.length) {
    const f = todo.pop(); if (seen.has(f)) continue; seen.add(f);
    for (const m of fs.readFileSync(path.join(APP, f), 'utf8').matchAll(/^\s*(?:import|export)\b[^'";]*?from\s*['"](\.[^'"]+)['"]|^\s*import\s*['"](\.[^'"]+)['"]|import\(\s*['"](\.[^'"]+)['"]\s*\)/gm)) todo.push(path.posix.join(path.posix.dirname(f), m[1] || m[2] || m[3]));   // regex-ok: import specifiers in source, not language
  }
  return [...seen].sort();
}
const listed = (kit) => fs.readFileSync(path.join(APP, 'deploy', kit, 'FILES'), 'utf8').split('\n').filter(Boolean).sort();

test('the relay starts from a folder with a space in its name, reached by a link', async () => {
  const link = path.join(tmp, 'A copy'); fs.symlinkSync(APP, link);
  const r = await run(path.join(link, 'relay.mjs'), [String(await freePort())], {}, { ready: /listening/ });
  assert.ok(r.started, `exit ${r.code}: ${r.out}${r.err}`);
});

test('--help helps, and starts nothing', async () => {
  for (const [file, env] of [['relay.mjs'], ['serve.mjs', { FOLDBASE_CODE: '' }], ['pipe/server.mjs'], ['inbox/server.mjs'], ['mailbox/mailbox.mjs'], ['site-server.mjs'], ['setup/wizard.mjs']]) {
    for (const flag of ['--help', '-h']) {
      const r = await run(path.join(APP, file), [flag], env || {}, { ms: 15000 });
      assert.equal(r.code, 0, `${file} ${flag}: ${r.err}`); assert.match(r.out, /usage/, file); assert.ok(!/listening|Setup is open/.test(r.out), `${file} ${flag} started: ${r.out}`);
    }
  }
});

test('a port in use is said in one line, exit 1', async () => {
  const busy = net.createServer(); await new Promise((r) => busy.listen(0, '127.0.0.1', r)); const p = String(busy.address().port);
  try {
    for (const [file, args, env] of [['relay.mjs', [p]], ['serve.mjs', [p]], ['pipe/server.mjs', ['--port', p]], ['inbox/server.mjs', ['--port', p, '--datadir', path.join(tmp, 'in')]], ['mailbox/mailbox.mjs', ['--port', p, '--datadir', path.join(tmp, 'mb')], { MAILBOX_TOKEN: 'x'.repeat(40) }], ['site-server.mjs', ['--port', p, '--site', 'A'.repeat(87), '--datadir', path.join(tmp, 'st')]]]) {
      const r = await run(path.join(APP, file), args, env || {});
      assert.equal(r.code, 1, `${file}: ${r.out}${r.err}`); assert.match(r.err, /already in use/, file); assert.ok(!trace(r.err), `${file}: ${r.err}`);
    }
    for (const file of ['relay.mjs', 'serve.mjs']) { const r = await run(path.join(APP, file), ['abc']); assert.equal(r.code, 1, file); assert.match(r.err, /a port is a number/, file); assert.ok(!trace(r.err), r.err); }
  } finally { busy.close(); }
});

test('headless says a bad link in plain words', async () => {
  const r = await run(path.join(APP, 'headless.mjs'), ['--dir', path.join(tmp, 'n'), '--join', 'garbage', '--no-update'], { EODB_PASSPHRASE: 'made-up' });
  assert.equal(r.code, 1, r.err); assert.match(r.err, /share link/); assert.ok(!trace(r.err), r.err);
});

test('the mailbox kit installs every file the mailbox loads, and it starts from there', async () => {
  assert.deepEqual(listed('mailbox'), closure('mailbox/mailbox.mjs'));
  const prefix = path.join(tmp, 'sys');
  const r = await run('', [path.join(APP, 'deploy/mailbox/install.sh')], { MB_PREFIX: prefix, MB_SKIP_SYSTEM: '1' }, { cmd: '/bin/bash' });
  assert.equal(r.code, 0, r.err);
  const env = fs.readFileSync(path.join(prefix, 'etc/mailbox/env'), 'utf8'); for (const l of env.split('\n').filter(Boolean)) assert.ok(!(r.out + r.err).includes(l.split('=')[1]), 'no secret printed');
  const unit = fs.readFileSync(path.join(prefix, 'etc/systemd/system/mailbox.service'), 'utf8'), at = /ExecStart=\S+ (\S+)/.exec(unit)[1];   // regex-ok: a unit file line
  const s = await run(path.join(prefix, at), ['--datadir', path.join(tmp, 'mnt'), '--port', '0'], { MAILBOX_TOKEN: 'x'.repeat(40) }, { ready: /listening/ });
  assert.ok(s.started, `exit ${s.code}: ${s.err}`);
});

test('the website kit installs every file its server loads, and it starts from there; a key or a domain that could write lines of its own is refused; a Caddyfile in use is left alone', async () => {
  assert.deepEqual(listed('site'), closure('site-server.mjs')); const prefix = path.join(tmp, 'site'), key = 'A'.repeat(87), sh = (args) => run('', [path.join(APP, 'deploy/site/install.sh'), ...args], { SITE_PREFIX: prefix, SITE_SKIP_SYSTEM: '1' }, { cmd: '/bin/bash' });
  for (const a of [[], ['short', 'a.example.org'], [key], [key, 'a.example.org\nroot'], [key, 'a b.org'], [`${key}\nExecStart=x`, 'a.example.org'], [key, '-x.org']]) { const r = await sh(a); assert.equal(r.code, 1, JSON.stringify(a)); } assert.ok(!fs.existsSync(prefix));
  const r = await sh([key, 'garden.example.org']); assert.equal(r.code, 0, r.err); const caddy = path.join(prefix, 'etc/caddy/Caddyfile'), unit = () => fs.readFileSync(path.join(prefix, 'etc/systemd/system/foldbase-site.service'), 'utf8'); assert.match(fs.readFileSync(caddy, 'utf8'), /garden\.example\.org \{\n\treverse_proxy 127\.0\.0\.1:8795/); assert.match(unit(), new RegExp(`--site ${key} --front proxy\n`)); assert.ok(!unit().includes('@'));
  fs.writeFileSync(caddy, 'mine.example.org {\n}\n'); assert.match((await sh([key, 'garden.example.org'])).out, /in use here already/); assert.equal(fs.readFileSync(caddy, 'utf8'), 'mine.example.org {\n}\n'); assert.equal((await sh([key, 'cloudflare'])).code, 0); assert.match(unit(), /--front cloudflare/);
  const s = await run(path.join(prefix, 'opt/foldbase-site/site-server.mjs'), ['--site', key, '--datadir', path.join(tmp, 'sd'), '--port', '0'], {}, { ready: /listening/ }); assert.ok(s.started, `exit ${s.code}: ${s.err}`);
});

test('the inbox laid out as its README says starts', async () => {
  assert.deepEqual(listed('inbox'), closure('inbox/server.mjs'));
  const opt = path.join(tmp, 'opt-inbox');
  for (const f of listed('inbox')) { fs.mkdirSync(path.dirname(path.join(opt, f)), { recursive: true }); fs.copyFileSync(path.join(APP, f), path.join(opt, f)); }
  const unit = fs.readFileSync(path.join(APP, 'deploy/inbox/inbox.service'), 'utf8'); assert.match(unit, /\/opt\/inbox\/inbox\/server\.mjs/);
  const s = await run(path.join(opt, 'inbox/server.mjs'), ['--datadir', path.join(tmp, 'mnt2'), '--port', '0'], { INBOX_OPERATOR_TOKEN: 'x'.repeat(40) }, { ready: /listening/ });
  assert.ok(s.started, `exit ${s.code}: ${s.err}`);
});

test('the mailbox kit installs from a copy of app/ put where it installs to (/opt/mailbox/app), without deleting itself first', async () => {
  const prefix = path.join(tmp, 'self'), there = path.join(prefix, 'opt/mailbox/app');
  fs.mkdirSync(there, { recursive: true });
  for (const f of [...listed('mailbox'), 'deploy/mailbox/FILES', 'deploy/mailbox/install.sh', 'deploy/mailbox/mailbox.service']) { fs.mkdirSync(path.dirname(path.join(there, f)), { recursive: true }); fs.copyFileSync(path.join(APP, f), path.join(there, f)); }
  const r = await run('', [path.join(there, 'deploy/mailbox/install.sh')], { MB_PREFIX: prefix, MB_SKIP_SYSTEM: '1' }, { cmd: '/bin/bash' });
  assert.equal(r.code, 0, r.err);
  const s = await run(path.join(there, 'mailbox/mailbox.mjs'), ['--datadir', path.join(tmp, 'mnt2'), '--port', '0'], { MAILBOX_TOKEN: 'x'.repeat(40) }, { ready: /listening/ });
  assert.ok(s.started, `exit ${s.code}: ${s.err}`);
});
