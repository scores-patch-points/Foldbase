#!/usr/bin/env node
// enrol.mjs: put the helper (helper.mjs) on the devices YOU LIST, with the ssh access you already have, and on nothing else.
//   node app/helper/enrol.mjs --list devices.txt                      what would be done (a read-only look at each listed device)
//   node app/helper/enrol.mjs --list devices.txt --apply              install or update
//   ... --only <name>          one listed device          ... --remove [--apply]     take the helper off (its token and stored pieces stay)
// It does not scan or discover. ssh runs with BatchMode (it never asks for or tries a password) and StrictHostKeyChecking (a host you have not already accepted is refused).
// Run it again and a device that was off last time is picked up; one already up to date is left alone.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url)), app = path.dirname(here);
export const FILES = () => fs.readFileSync(path.join(here, 'FILES'), 'utf8').split('\n').filter(Boolean);

const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;          // regex-ok: a device or user name; never starts with "-", which ssh would read as an option
const ADDRESS = /^[A-Za-z0-9][A-Za-z0-9._:-]*$/;      // regex-ok: one host name or address: no range, wildcard or option
const OPTIONS = { port: '--port', listen: '--listen', disk: '--disk-mb', memory: '--memory-mb', daily: '--daily-mb', allow: '--allow', public: '--public' };
const VALUE = /^[0-9a-fA-F:./,]+$/;                   // regex-ok: what install.sh takes

/** the owner's list: `name address ssh-user [port=N] [disk=MB] [memory=MB] [daily=MB] [listen=ADDR] [allow=RANGES] [public=yes]`, # starts a comment. One bad line refuses the whole list. */
export function parseList(text) {
  const out = [], seen = new Set();
  text.split('\n').forEach((line, i) => {
    const words = line.split('#')[0].split(/\s+/).filter(Boolean);   // regex-ok: columns of a list file
    if (!words.length) return;
    const bad = (why) => { throw new Error(`line ${i + 1}: ${why}`); };
    const [name, address, user, ...rest] = words;
    if (!user) bad('needs a name, an address and an ssh user');
    if (!NAME.test(name) || !NAME.test(user)) bad('a name or user is letters, digits, . _ -');
    if (!ADDRESS.test(address)) bad(`not one host name or address: ${address}`);
    if (seen.has(name)) bad(`${name} is listed twice`);
    seen.add(name);
    const args = [];
    for (const w of rest) {
      const at = w.indexOf('='), k = w.slice(0, at), v = w.slice(at + 1);
      if (at < 0 || !Object.hasOwn(OPTIONS, k)) bad(`not understood: ${w}`);
      if (k === 'public') { if (v !== 'yes' && v !== 'no') bad('public is yes or no'); if (v === 'yes') args.push('--public'); continue; }
      if (!VALUE.test(v)) bad(`not a value for ${k}: ${v}`);
      args.push(OPTIONS[k], v);
    }
    out.push({ name, address, user, args });
  });
  return out;
}

export function ssh(device, script, { bin = 'ssh', timeoutMs = 120_000 } = {}) {
  const args = ['-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes', '-o', 'PasswordAuthentication=no', '-o', 'KbdInteractiveAuthentication=no', '-o', 'ConnectTimeout=10', '-l', device.user, '--', device.address, 'sh -s'];
  return new Promise((resolve) => {
    const p = spawn(bin, args, { stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '', err = '';
    const timer = setTimeout(() => p.kill('SIGKILL'), timeoutMs);
    p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { err += d; });
    p.stdin.on('error', () => {});
    p.on('error', (e) => { clearTimeout(timer); resolve({ code: -1, out, err: e.message }); });
    p.on('close', (code) => { clearTimeout(timer); resolve({ code: code ?? -1, out, err }); });
    p.stdin.end(script);
  });
}

const PROBE = `os=$(uname -s); echo "os=$os"; echo "uid=$(id -u)"
n=$(command -v node || true); for c in /opt/homebrew/bin/node /usr/local/bin/node; do [ -n "$n" ] || { [ -x "$c" ] && n=$c; } || true; done
[ -n "$n" ] && echo "node=$("$n" -v)"
if [ "$os" = Darwin ]; then c="$HOME/Library/Application Support/FoldbaseHelper/code"; else c=/opt/foldbase-helper; fi
c="\${HELPER_PREFIX:-}$c"   # for tests, as in install.sh
[ -f "$c/STAMP" ] && echo "stamp=$(cat "$c/STAMP")"
[ -f "$c/helper/install.sh" ] && echo "installed=yes"
if [ "$os" = Darwin ]; then launchctl print "gui/$(id -u)/app.foldbase.helper" 2>/dev/null | grep -q "state = running" && echo "active=yes"; else systemctl is-active --quiet foldbase-helper 2>/dev/null && echo "active=yes"; fi
[ "$os" = Linux ] && [ "$(id -u)" != 0 ] && { sudo -n true 2>/dev/null && echo "sudo=yes" || echo "sudo=no"; }
exit 0
`;

/** what a device is sent: the files of FILES, each as base64 in a here-document, into a fresh folder that is removed afterwards */
export function installScript(args, { root = false } = {}) {
  const lines = ['set -eu', 'd=$(mktemp -d)', "trap 'rm -rf \"$d\"' EXIT"];
  for (const f of FILES()) {
    lines.push(`mkdir -p "$d/${path.posix.dirname(f)}"`, `base64 -d > "$d/${f}" <<'FB_END'`);
    lines.push(...fs.readFileSync(path.join(app, f)).toString('base64').match(/.{1,76}/g), 'FB_END');   // regex-ok: wrapping base64
  }
  lines.push(`${root ? 'sudo -n ' : ''}sh "$d/helper/install.sh" ${args.map((a) => `'${a}'`).join(' ')} </dev/null`);
  return lines.join('\n') + '\n';
}

export const stampOf = (args) => {
  const h = crypto.createHash('sha256').update(JSON.stringify(args));
  for (const f of FILES()) h.update(f).update(fs.readFileSync(path.join(app, f)));
  return h.digest('hex');
};

/** one listed device. state: offline | would-install | installed | up-to-date | would-remove | removed | not-installed | cannot | failed */
export async function enrolOne(device, { apply = false, remove = false, bin } = {}) {
  const probe = await ssh(device, PROBE, { bin, timeoutMs: 30_000 });
  const said = (err) => err.trim().split('\n').at(-1) || 'no answer';
  if (probe.code !== 0) return { name: device.name, state: 'offline', why: said(probe.err) };   // off, away, or ssh refused: the reason is ssh's own
  const at = Object.fromEntries(probe.out.split('\n').filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]));
  const result = (state, why) => ({ name: device.name, state, ...(why ? { why } : {}) });
  if (at.os !== 'Linux' && at.os !== 'Darwin') return result('cannot', `${at.os || 'unknown system'} is not Linux or macOS`);
  const root = at.os === 'Linux' && at.uid !== '0';
  const stamp = stampOf(device.args);
  if (remove) { if (at.installed !== 'yes') return result('not-installed'); }
  else {
    if (at.stamp === stamp && at.active === 'yes') return result('up-to-date');   // installed but not running is installed again
    const [major, minor] = String(at.node || '').replace('v', '').split('.').map(Number);
    if (!(major > 18 || (major === 18 && minor >= 17))) return result('cannot', at.node ? `node ${at.node} is older than 18.17` : 'no node found; install it on the device first');
  }
  if (root && at.sudo !== 'yes') return result('cannot', `${device.user} is not root and has no password-free sudo`);
  if (!apply) return result(remove ? 'would-remove' : 'would-install');
  const r = await ssh(device, installScript(remove ? ['--remove'] : [...device.args, '--stamp', stamp], { root }), { bin });
  return r.code === 0 ? { ...result(remove ? 'removed' : 'installed'), os: at.os } : result('failed', said(r.err));
}

async function main(argv) {
  let list = '', only = '', apply = false, remove = false, bin;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i], value = () => { const v = argv[++i]; if (v === undefined) throw new Error(`${a} needs a value`); return v; };
    if (a === '--list') list = value(); else if (a === '--only') only = value(); else if (a === '--ssh') bin = value(); else if (a === '--apply') apply = true; else if (a === '--remove') remove = true; else throw new Error(`not understood: ${a}`);
  }
  if (!list) throw new Error('say which list: --list devices.txt (see devices.example)');
  let devices = parseList(fs.readFileSync(list, 'utf8'));
  if (only) { devices = devices.filter((d) => d.name === only); if (!devices.length) throw new Error(`${only} is not in the list`); }
  if (!apply) console.log('Dry run: nothing is changed. Add --apply to do it.');
  let bad = 0;
  for (const d of devices) {
    const r = await enrolOne(d, { apply, remove, bin });
    if (r.state === 'failed' || r.state === 'cannot') bad++;
    console.log(`${d.name} (${d.user}@${d.address}): ${r.state}${r.why ? `: ${r.why}` : ''}`);
    if (r.state === 'installed') console.log(`  its app route:  ssh -t ${d.user}@${d.address} ${r.os === 'Darwin' ? `'sh "$HOME/Library/Application Support/FoldbaseHelper/code/helper/install.sh" --route'` : `${d.user === 'root' ? '' : 'sudo '}sh /opt/foldbase-helper/helper/install.sh --route`}`);
  }
  process.exit(bad ? 1 : 0);
}
if (process.argv[1] && fs.existsSync(process.argv[1]) && fs.realpathSync(fileURLToPath(import.meta.url)) === fs.realpathSync(path.resolve(process.argv[1]))) main(process.argv.slice(2)).catch((e) => { console.error(e.message); process.exit(2); });
