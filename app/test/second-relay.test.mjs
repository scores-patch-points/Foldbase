// the set-up script for a second relay, in a pretend server (stand-ins for apt, systemctl and the rest): it does not touch a web server that is there, and takes away only its own
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../deploy/pipe/second-relay.sh', import.meta.url)), skip = process.platform === 'win32';
function server(over = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'second-relay-')), bin = path.join(dir, 'bin'), root = path.join(dir, 'root'), log = path.join(dir, 'log'); fs.mkdirSync(bin); fs.mkdirSync(root); fs.writeFileSync(log, ''); const app = path.join(path.dirname(script), '../..');
  const says = { id: 'echo 0', 'apt-get': '', systemctl: '', ss: '', getent: '[ "$2" = matrix.foldbase.org ] && echo "203.0.114.1 STREAM" || echo "203.0.114.9 STREAM"', ip: 'echo "1.1.1.1 via 203.0.114.254 dev eth0 src 203.0.114.9 uid 0"', sha256sum: 'echo "abc123  $1"', caddy: '', 'unbound-checkconf': '', node: `[ "$1" = -p ] && echo 18 || exec '${process.execPath}' "$@"`, sleep: '', ufw: 'echo inactive', curl: 'for a; do case "$p" in -o) o="$a";; esac; p="$a"; done; case "$*" in *health) printf ok;; *http_code*) printf 403;; *server.mjs*) cat "$APP/pipe/server.mjs" > "$o";; *) cat "$LISTED" > "$o";; esac', ...over };
  for (const [n, body] of Object.entries(says)) fs.writeFileSync(path.join(bin, n), `#!/bin/bash\necho "${n} $*" >> "${log}"\n${body}\n`, { mode: 0o755 });
  test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const files = () => fs.readdirSync(root, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => path.relative(root, path.join(f.parentPath ?? f.path, f.name))).sort();
  return { root, files, listed: path.join(app, 'relays.mjs'), log: () => fs.readFileSync(log, 'utf8'), run(...a) { const r = spawnSync('bash', [script, ...a], { env: { PATH: `${bin}:${process.env.PATH}`, RELAY_ROOT: root, APP: app, LISTED: this.listed }, encoding: 'utf8', input: '' }); return { code: r.status, said: r.stdout + r.stderr }; } };
}
const changed = (s) => /apt-get|systemctl/.test(s.log());

test('one line sets it up, a second time too, and remove takes it away', { skip }, () => {
  const s = server(); for (let i = 0; i < 2; i++) { const r = s.run('Relay.example.org'); assert.equal(r.code, 0, r.said); assert.match(r.said, /It works[^]*wss:\/\/relay\.example\.org\/pipe\//); }
  assert.deepEqual(s.files(), ['etc/caddy/Caddyfile', 'etc/systemd/system/foldbase-relay.service', 'etc/systemd/system/unbound.service.d/foldbase-quiet.conf', 'etc/unbound/unbound.conf.d/foldbase-relay.conf', 'opt/foldbase-relay/name', 'opt/foldbase-relay/relays.mjs', 'opt/foldbase-relay/server.mjs']);
  const names = fs.readFileSync(path.join(s.root, 'etc/unbound/unbound.conf.d/foldbase-relay.conf'), 'utf8'), unitNow = fs.readFileSync(path.join(s.root, 'etc/systemd/system/foldbase-relay.service'), 'utf8');
  assert.match(names, /interface: 127\.0\.0\.1\n\tport: 5335/); assert.match(names, /log-queries: no/); assert.match(unitNow, /--resolver 127\.0\.0\.1:5335 /, 'the relay asks its own name server');
  assert.match(fs.readFileSync(path.join(s.root, 'etc/caddy/Caddyfile'), 'utf8'), /log default \{\n\t\toutput discard\n\t\texclude http\.log\.error\n\t\}/, 'not even a request it could not pass on is written');
  const web = fs.readFileSync(path.join(s.root, 'etc/caddy/Caddyfile'), 'utf8'), unit = fs.readFileSync(path.join(s.root, 'etc/systemd/system/foldbase-relay.service'), 'utf8');
  assert.match(web, /\nrelay\.example\.org \{/); assert.match(web, /output discard/); assert.match(web, /X-Real-IP \{remote_host\}/); assert.match(unit, /--me relay\.example\.org /); assert.ok(!/--sites|--why/.test(unit)); assert.match(unit, /StandardOutput=null\nStandardError=null/);
  assert.match(web, /handle \{\n\t\trespond 404\n/); assert.equal(web.split('reverse_proxy').length, web.split('header_up X-Real-IP {remote_host}').length, 'every way in sets who is asking'); assert.match(web, /handle_path \/pipe\/\* \{\n\t\treverse_proxy/); assert.match(web, /handle \/health \{\n\t\treverse_proxy/);
  assert.match(s.log(), /X-Real-IP: 203\.0\.114\.1 https:\/\/relay\.example\.org\/example\.com:443/, 'the check says it is a listed relay, and comes by the other way in');
  assert.equal(s.run('check').code, 0); assert.equal(s.run('remove').code, 0); assert.deepEqual(s.files(), []); assert.equal(s.run('relay.example.org').code, 0, 'and it can be set up again');
});
test('a web server that is there is left as it is', { skip }, () => {
  for (const f of ['etc/caddy/Caddyfile', 'etc/nginx/nginx.conf', 'etc/apache2/apache2.conf']) { const s = server(), at = path.join(s.root, f); fs.mkdirSync(path.dirname(at), { recursive: true }); fs.writeFileSync(at, 'theirs');
    for (const a of ['relay.example.org', 'remove']) { const r = s.run(a); assert.equal(r.code, 1); assert.deepEqual(s.files(), [f]); assert.equal(fs.readFileSync(at, 'utf8'), 'theirs'); assert.ok(!changed(s), s.log()); } }
  for (const port of [80, 443, 8794]) { const s = server({ ss: `echo 'LISTEN 0 128 0.0.0.0:${port} 0.0.0.0:*'` }), r = s.run('relay.example.org'); assert.match(r.said, /already uses/); assert.deepEqual(s.files(), []); assert.ok(!changed(s)); }
});
test('a wrong name, no root, nothing at the name, or no program: it stops before changing anything; one that serves strangers is not said to work', { skip }, () => {
  for (const [over, name] of [[{}, ''], [{}, 'relay'], [{}, 'a.example {\nx'], [{ id: 'echo 501' }, 'relay.example.org'], [{ getent: 'exit 2' }, 'relay.example.org'], [{ curl: 'exit 22' }, 'relay.example.org']]) { const s = server(over), r = s.run(name); assert.equal(r.code, 1, r.said); assert.deepEqual(s.files(), []); assert.ok(!changed(s)); }
  const open = server({ curl: 'for a; do case "$p" in -o) o="$a";; esac; p="$a"; done; case "$*" in *health) printf ok;; *http_code*) case "$*" in */pipe/*) printf 403;; *) printf 101;; esac;; *server.mjs*) cat "$APP/pipe/server.mjs" > "$o";; *) cat "$LISTED" > "$o";; esac' }), r = open.run('relay.example.org'); assert.equal(r.code, 1); assert.match(r.said, /refuse a stranger/);
});

test('it says so where the name leads elsewhere, the programs cannot be fetched, or the relay does not start', { skip }, () => {
  let s = server({ ip: 'echo "1.1.1.1 dev eth0 src 203.0.114.77 uid 0"' }), r = s.run('relay.example.org'); assert.equal(r.code, 1); assert.match(r.said, /leads to 203\.0\.114\.9, but this server goes out from 203\.0\.114\.77/); assert.deepEqual(s.files(), []); assert.ok(!changed(s));
  s = server({ ip: 'echo "1.1.1.1 dev eth0 src 10.0.0.5 uid 0"' }); r = s.run('relay.example.org'); assert.equal(r.code, 0, r.said); assert.match(r.said, /Not checked: whether/, 'a company that translates addresses');
  s = server({ 'apt-get': '[ "$1" != update ]' }); r = s.run('relay.example.org'); assert.equal(r.code, 1); assert.match(r.said, /list of programs could not be fetched/); assert.doesNotMatch(r.said, /too old/);
  s = server(); assert.equal(s.run('relay.example.org').code, 0); const kept = path.join(s.root, 'opt/foldbase-relay/relays.mjs'), before = fs.readFileSync(kept, 'utf8');
  s.listed = path.join(s.root, '../bad.mjs'); fs.writeFileSync(s.listed, before.replace("by: 'Foldbase'", "by: ''")); r = s.run('relay.example.org'); assert.equal(r.code, 1); assert.match(r.said, /was not put in place.*list of relays has a mistake/); assert.equal(fs.readFileSync(kept, 'utf8'), before);
  fs.writeFileSync(kept, fs.readFileSync(s.listed)); fs.writeFileSync(path.join(s.root, '../bin/systemctl'), '#!/bin/bash\n[ "$1" != is-active ]\n'); r = s.run('check'); assert.equal(r.code, 1); assert.match(r.said, /not running\. .*list of relays has a mistake/);
});
test('the list alone: only entries are taken, no code, and what changes is shown', { skip }, () => {
  const s = server(); assert.equal(s.run('relay.example.org').code, 0); const kept = path.join(s.root, 'opt/foldbase-relay/relays.mjs'), program = path.join(s.root, 'opt/foldbase-relay/server.mjs'), before = fs.readFileSync(kept, 'utf8');
  assert.match(s.run('check').said, /not in the list yet/); assert.match(s.run('list').said, /The list is the same/);
  const to = (t) => { s.listed = path.join(s.root, '../new.mjs'); fs.writeFileSync(s.listed, t); }, with_ = (line) => before.replace(/\n\];/, `\n${line}\n];`); fs.appendFileSync(program, '// as it was\n');
  for (const bad of ["  { at: 'wss://x.example/pipe/', by: 'X' }, ...evil(),", "  evil(),", "  { at: 'wss://x.example/pipe/', by: 'X' + evil() },"]) { to(with_(bad)); const r = s.run('list'); assert.equal(r.code, 1); assert.match(r.said, /not an entry/); assert.equal(fs.readFileSync(kept, 'utf8'), before); }
  to('throw 1;'); assert.match(s.run('list').said, /holds no list/);
  to(`evil();\n${with_("  { at: 'wss://relay.example.org/pipe/', by: 'Bo', soon: true },")}`); const r = s.run('list'); assert.equal(r.code, 0, r.said); assert.match(r.said, /\+   \{ at: 'wss:\/\/relay\.example\.org/); assert.doesNotMatch(r.said, /not in the list/);
  assert.equal(fs.readFileSync(kept, 'utf8'), with_("  { at: 'wss://relay.example.org/pipe/', by: 'Bo', soon: true },")); assert.match(fs.readFileSync(program, 'utf8'), /as it was/, 'the program is not touched');
});
test('remove closes the ports it opened, not ones that were open, and says what it leaves', { skip }, () => {
  for (const [open, n] of [['', 1], ['echo "80,443/tcp ALLOW Anywhere"', 0]]) { const s = server({ ufw: `echo 'Status: active'; ${open}` }); for (let i = 0; i < 2; i++) assert.equal(s.run('relay.example.org').code, 0); const r = s.run('remove'); assert.equal((s.log().match(/ufw delete allow 80,443\/tcp/g) || []).length, n); assert.match(r.said, /certificate and its key/); assert.deepEqual(s.files(), []); }
});
