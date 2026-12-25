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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'second-relay-')), bin = path.join(dir, 'bin'), root = path.join(dir, 'root'), log = path.join(dir, 'log'); fs.mkdirSync(bin); fs.mkdirSync(root); fs.writeFileSync(log, '');
  const says = { id: 'echo 0', 'apt-get': '', systemctl: '', ss: '', getent: 'echo 203.0.113.9', caddy: '', node: 'echo 18', sleep: '', ufw: 'echo inactive', curl: 'for a; do case "$p" in -o) o="$a";; esac; p="$a"; done; case "$*" in *health) printf ok;; *http_code*) printf 403;; *) echo "// $*" > "$o";; esac', ...over };
  for (const [n, body] of Object.entries(says)) fs.writeFileSync(path.join(bin, n), `#!/bin/bash\necho "${n} $*" >> "${log}"\n${body}\n`, { mode: 0o755 });
  test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const files = () => fs.readdirSync(root, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => path.relative(root, path.join(f.parentPath ?? f.path, f.name))).sort();
  return { root, files, log: () => fs.readFileSync(log, 'utf8'), run: (...a) => { const r = spawnSync('bash', [script, ...a], { env: { PATH: `${bin}:${process.env.PATH}`, RELAY_ROOT: root }, encoding: 'utf8', input: '' }); return { code: r.status, said: r.stdout + r.stderr }; } };
}
const changed = (s) => /apt-get|systemctl/.test(s.log());

test('one line sets it up, a second time too, and remove takes it away', { skip }, () => {
  const s = server(); for (let i = 0; i < 2; i++) { const r = s.run('Relay.example.org'); assert.equal(r.code, 0, r.said); assert.match(r.said, /It works[^]*wss:\/\/relay\.example\.org\/pipe\//); }
  assert.deepEqual(s.files(), ['etc/caddy/Caddyfile', 'etc/systemd/system/foldbase-relay.service', 'opt/foldbase-relay/name', 'opt/foldbase-relay/relays.mjs', 'opt/foldbase-relay/server.mjs']);
  const web = fs.readFileSync(path.join(s.root, 'etc/caddy/Caddyfile'), 'utf8'), unit = fs.readFileSync(path.join(s.root, 'etc/systemd/system/foldbase-relay.service'), 'utf8');
  assert.match(web, /\nrelay\.example\.org \{/); assert.match(web, /output discard/); assert.match(web, /X-Real-IP \{remote_host\}/); assert.match(unit, /--me relay\.example\.org /); assert.ok(!/--sites|--why/.test(unit)); assert.match(unit, /StandardOutput=null\nStandardError=null/);
  assert.equal(s.run('check').code, 0); assert.equal(s.run('remove').code, 0); assert.deepEqual(s.files(), []); assert.equal(s.run('relay.example.org').code, 0, 'and it can be set up again');
});
test('a web server that is there is left as it is', { skip }, () => {
  for (const f of ['etc/caddy/Caddyfile', 'etc/nginx/nginx.conf', 'etc/apache2/apache2.conf']) { const s = server(), at = path.join(s.root, f); fs.mkdirSync(path.dirname(at), { recursive: true }); fs.writeFileSync(at, 'theirs');
    for (const a of ['relay.example.org', 'remove']) { const r = s.run(a); assert.equal(r.code, 1); assert.deepEqual(s.files(), [f]); assert.equal(fs.readFileSync(at, 'utf8'), 'theirs'); assert.ok(!changed(s), s.log()); } }
  for (const port of [80, 443, 8794]) { const s = server({ ss: `echo 'LISTEN 0 128 0.0.0.0:${port} 0.0.0.0:*'` }), r = s.run('relay.example.org'); assert.match(r.said, /already uses/); assert.deepEqual(s.files(), []); assert.ok(!changed(s)); }
});
test('a wrong name, no root, nothing at the name, or no program: it stops before changing anything; one that serves strangers is not said to work', { skip }, () => {
  for (const [over, name] of [[{}, ''], [{}, 'relay'], [{}, 'a.example {\nx'], [{ id: 'echo 501' }, 'relay.example.org'], [{ getent: 'exit 2' }, 'relay.example.org'], [{ curl: 'exit 22' }, 'relay.example.org']]) { const s = server(over), r = s.run(name); assert.equal(r.code, 1, r.said); assert.deepEqual(s.files(), []); assert.ok(!changed(s)); }
  const open = server({ curl: 'for a; do case "$p" in -o) o="$a";; esac; p="$a"; done; case "$*" in *health) printf ok;; *http_code*) printf 101;; *) echo x > "$o";; esac' }), r = open.run('relay.example.org'); assert.equal(r.code, 1); assert.match(r.said, /refuse a stranger/);
});
