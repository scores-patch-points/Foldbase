// box-setup.mjs: a store's own scripts for an app (exports.sh, which makes its names and passwords, and hooks/, which makes its first files), run shut in and never on the computer itself.
//
// SHUT IN. A container thrown away after each script: no network, no Docker, no rights at all, nothing of its own to write but a small /tmp, a bounded time, memory and number of programs, as the person's own user. It sees one folder,
// the app's own, and only reads it while exports.sh runs. What Foldbase keeps about the app (its plan, whether it may use the internet) is not in that folder (box-run.mjs), so a script cannot change it.
// WHAT COMES BACK. From exports.sh, the names it exports with their values: as many and as long as the bounds below, plain text, and never one Foldbase itself gives. From a hook, the files it leaves in the app's folder.
// PASSWORDS. derive_entropy gives the same answer for the same name each time, as Umbrel's does, from this computer's secret and the app's name.
// Typed gaps: with no rights, a script cannot give a file to another user: it is passed over, and on Linux an app that runs as somebody else may then not be able to write there. How much a hook writes in the app's folder is bounded by file and time only.
import crypto from 'node:crypto';

/** Debian with bash, coreutils, openssl and Python, as Umbrel's own scripts expect */
export const SETTER = 'python:3.13-slim-bookworm@sha256:e7eb637a371cde6969075753238611dfda78dc9eeea4b5790708ebf4f1addee7';
export const MOST = { ms: 120_000, out: 128 * 1024, names: 200, value: 8192 };   // typed gap: hand-set
const ROOT = '/umbrel', NAME = /^[A-Za-z_]\w{0,127}$/;   // regex-ok: a variable's name
const START = `set -euo pipefail
chown() { command chown "$@" 2>/dev/null || :; }; export -f chown
`;
const EXPORTS = START + `exec 3>&1 1>&2; had=" $(compgen -e | tr '\\n' ' ') "
derive_entropy() { [[ -n "\${1:-}" ]] || exit 1; printf '%s' "$1" | openssl dgst -sha256 -hmac "$FOLDBASE_SEED" | sed 's/^.* //'; }
app_entropy_identifier="app-$APP_ID-seed"; EXPORTS_APP_ID="$APP_ID"; EXPORTS_APP_DIR="$APP_DATA_DIR"; EXPORTS_APP_DATA_DIR="$APP_DATA_ROOT"; EXPORTS_TOR_DATA_DIR="$UMBREL_ROOT/tor/data"
. "$APP_DATA_DIR/exports.sh"
for n in $(compgen -e); do [[ "$had" == *" $n "* ]] || printf '%s=%s\\0' "$n" "\${!n}" >&3; done`;
// Umbrel passes over a hook that ends badly, and some end so only because their last look found nothing to do. Here one that ends badly and said nothing is passed over; one that said why, or was ended, is not
const HOOK = START + 'bash "$APP_DATA_DIR/hooks/$1" 2>/tmp/said || { s=$?; [[ $s -gt 128 || -s /tmp/said ]] || exit 0; tail -c 2000 /tmp/said >&2; exit $s; }';

/** what exports.sh printed, as names and values; anything odd is a no, never passed over */
export function readMade(out, given = {}) {
  const made = {}; if (out && !out.endsWith('\0')) throw new Error('cut short'); let n = 0;
  for (const x of out.split('\0').slice(0, -1)) { const i = x.indexOf('='), k = x.slice(0, i), v = x.slice(i + 1); if (i < 1 || !NAME.test(k)) throw new Error('a name that is none'); if (++n > MOST.names) throw new Error('too many names'); if (Buffer.byteLength(v) > MOST.value) throw new Error('a value too long');
    if (/[\x00-\x1f\x7f\ufffd]/.test(v)) throw new Error('a value that is not plain'); if (!Object.hasOwn(given, k) && !['__proto__', 'constructor', 'prototype'].includes(k)) made[k] = v; }   // regex-ok: characters that are not text
  return made;
}
/** the words for `docker run` of one script */
export function setArgs({ id, name, dir, vars, seed, hook = '', user = process.getuid ? process.getuid() + ':' + process.getgid() : '' }) {
  const at = ROOT + '/app-data/' + id, env = { ...vars, UMBREL_ROOT: ROOT, APP_ID: id, APP_DIR: at, APP_DATA_DIR: at, APP_DATA_ROOT: at + '/data', APP_MANIFEST_FILE: at + '/umbrel-app.yml', HOME: '/tmp', ...(hook ? {} : { FOLDBASE_SEED: seed }) };
  return ['run', '--rm', '--name', name, '--label', 'foldbase.setup=' + id, '--network', 'none', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--read-only', '--tmpfs', '/tmp:rw,nosuid,nodev,size=64m,mode=1777', '--memory', '256m', '--memory-swap', '256m', '--pids-limit', '128', '--cpus', '1', '--ulimit', 'fsize=67108864', '--log-driver', 'none', '--pull', 'never', ...(user ? ['--user', user] : []),
    '--hostname', 'app', '--workdir', at, '--mount', 'type=bind,src=' + dir + ',dst=' + at + (hook ? '' : ',readonly'), ...Object.entries(env).flatMap(([k, v]) => ['--env', k + '=' + v]), '--entrypoint', 'bash', SETTER, '-c', hook ? HOOK : EXPORTS, 'foldbase', ...(hook ? [hook] : [])];
}
/** run(args, { ms, most }) is Docker. It is taken away by name whatever happens: stopping the command that started it does not stop a container */
export function setter(run) {
  return async (o) => {
    const name = 'foldbase-' + o.id + '--set-' + crypto.randomBytes(6).toString('hex');
    try { const out = await run(setArgs({ ...o, name }), { ms: MOST.ms, most: MOST.out, killSignal: 'SIGKILL' });   // asked kindly, Docker's command hands the asking on to the script, which may not listen
       return o.hook ? null : readMade(out, o.vars); }
    catch (e) { console.error('apps: ' + o.id + ' ' + (o.hook || 'exports.sh') + ': ' + e.message); throw new Error('Its store\u2019s setup script did not work here.'); } finally { await run(['rm', '--force', name], { ms: 30_000, most: MOST.out }).catch(() => {}); }
  };
}
/** a file of names and values, as compose reads one. A value that asks for another is a no: it would have to be guessed whose */
export function readEnv(text) {
  const out = []; for (const line of String(text).split(/\r?\n/)) { const l = line.trim(); if (!l || l.startsWith('#')) continue; const m = /^(?:export\s+)?([A-Za-z_][\w.-]*)\s*=\s*(.*)$/.exec(l); if (!m) throw new Error('Its settings file cannot be read.'); let v = m[2];   // regex-ok: the format of an .env file
    const q = /^(["'])((?:\\.|(?!\1).)*)\1\s*(?:#.*)?$/.exec(v); if (q) v = q[1] === "'" ? q[2] : q[2].replace(/\\(.)/g, (_, c) => ({ n: '\n', t: '\t', r: '\r' }[c] ?? c)); else if (/^["']/.test(v)) throw new Error('Its settings file cannot be read.'); else v = v.replace(/(^|\s)#.*$/, '').trim();   // regex-ok: the same format
    if ((!q || q[1] === '"') && /\$[{A-Za-z_]/.test(v)) throw new Error('Its settings file cannot be read.'); out.push(m[1] + '=' + v); }   // regex-ok: the same format
  return out;
}
