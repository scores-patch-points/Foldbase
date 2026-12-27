// roles.mjs: the one installer that needs the Mac's administrator. It takes a list of roles (ai-login.mjs, and any other that hands in the same shape), writes
// one script, and macOS asks for the password once. Foldbase never sees the password: osascript passes the script to macOS and macOS runs it.
//
// A role: {
//   id: 'ai',
//   ready: async () => ['a problem', ...],                                             optional, run as the person BEFORE the password is asked. Any problem leaves the role out
//   login: { name: '_foldbaseai', about: 'Foldbase AI', home: '/var/foldbase-ai' },    a hidden login with its own group (never `staff`). Optional
//   makes: [{ dir | file, owner, group, mode, text }],                                 in order. `text` is a file's whole content. `by`: who writes it, where the folder is not the administrator's
//   stage: [{ from, name, digest }],                                                   optional: copied to "$STAGE/name", which only the administrator can write, and refused if it is not what `digestOf(from)` said
//   install: ['shell line', ...], remove: ['shell line', ...],                         optional, run as the administrator after `makes`, and before anything is taken away. `$UID_ai` is the number of
//                                                                                      role `ai`'s login if that role is here, else empty
//   checks: [{ name, run, want: 'yes' | 'no' }],                                       every one must come out as wanted, or the role is reported off
// }
// A role that fails stops alone; the others go on. What runs as the administrator is macOS's own tools and what was staged: never a program the person's login could change.
// Run twice, it repairs and makes nothing double. What it made is written down in RECORD (only the administrator can change it), and remove() takes away only
// that. A login or a path of the same name that it did not make stops it.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const exec = promisify(execFile);
export const RECORD = '/Library/Application Support/Foldbase Roles';
export const q = (s) => `'${String(s).split("'").join(`'\\''`)}'`;
const NAME = /^_[a-z]{3,24}$/, PLACES = ['/Library/', '/var/foldbase', '/etc/sudoers.d/foldbase'];   // regex-ok: a login's name
const TOOLS = '/usr/bin:/bin:/usr/sbin:/sbin';
function vet(roles) {
  if (new Set(roles.map((r) => r.id)).size !== roles.length) throw new Error('two roles with one id');
  for (const r of roles) {
    if (!/^[a-z]{2,16}$/.test(r.id)) throw new Error('a role needs a short id');   // regex-ok: an id
    if (r.login && !NAME.test(r.login.name)) throw new Error(`${r.login.name}: a role's login starts with _ and is small letters`);
    for (const p of [r.login?.home, ...(r.makes || []).map((m) => m.dir || m.file)].filter(Boolean)) if (!PLACES.some((x) => p.startsWith(x)) || p.includes('..') || p.includes('\n')) throw new Error(`${p} is not a place a role may make`);
    for (const m of r.makes || []) if (!/^[0-7]{3,4}$/.test(m.mode)) throw new Error('a mode is like 0750');   // regex-ok: a file mode
    for (const s of r.stage || []) if (!/^[A-Za-z0-9._-]+$/.test(s.name) || s.name.startsWith('.') || !/^[0-9a-f]{64}$/.test(s.digest)) throw new Error('a staged thing needs a plain name and its digest');   // regex-ok: a file name, a digest
  }
}
// everything in a folder (or one file) as one number: each file's content and place, and where each link points
const DIGEST = 'digest() { ( export LC_ALL=C; if [ -d "$1" ] && [ ! -L "$1" ]; then cd "$1"; { find . -type f -print0 | sort -z | xargs -0 shasum -a 256; find . -type l -print0 | sort -z | xargs -0 stat -f "%N %Y"; find . ! -type f ! -type l ! -type d; } | shasum -a 256; elif [ -L "$1" ]; then echo link; else shasum -a 256 < "$1"; fi | cut -c1-64 ); }';
export async function digestOf(from) { return (await exec('/bin/sh', ['-c', `PATH=${TOOLS}; ${DIGEST}; digest "$1"`, 'sh', from], { maxBuffer: 1 << 24 })).stdout.trim(); }

const head = ({ path, root, top }) => `set -eu
PATH=${path}; export PATH; umask 022
ROOT=${q(root)}; REC="$ROOT"${q(RECORD)}; MADE="$REC/made"
say() { printf '%s\\t%s\\t%s\\n' "$1" "$2" "$3"; }
ours() { [ -f "$MADE" ] && grep -qxF "$1" "$MADE"; }
note() { ours "$1" || printf '%s\\n' "$1" >> "$MADE"; }
as() { L=$1; shift; sudo -n -u "$L" -g "$L" "$@"; }
yes() { if "$@" >/dev/null 2>&1; then echo yes; else echo no; fi; }
uid() { dscl . -read "/Users/$1" UniqueID 2>/dev/null | awk '{print $2}' || true; }
solid() { D=$(dirname "$1"); while [ "$D" != / ] && [ "$D" != "$ROOT" ]; do if [ -e "$D" ]; then [ "$(stat -L -f %u "$D")" = ${Number(top)} ] && [ -z "$(find -L "$D" -prune -perm +022)" ] || return 1; fi; D=$(dirname "$D"); done; }
`;
const uids = (roles) => roles.filter((r) => r.login).map((r) => `UID_${r.id}=$(uid ${r.login.name}); export UID_${r.id}\n`).join('');
// one role at a time, in a shell of its own: what goes wrong in it stops it and no other
const alone = (id, body) => `set +e; ( set -e\n${body}); [ $? = 0 ] || say ${id} stopped "it did not finish"; set -e\n`;

/** `top`: who owns the system's folders (0). Tests name another root and themselves. */
export function installScript(roles, { root = '', path = TOOLS, top = 0 } = {}) {
  vet(roles);
  let s = `${head({ path, root, top })}${DIGEST}\nsolid "$REC/made" || { say all stopped "a system folder here can be changed by others"; exit 0; }\nmkdir -p "$REC"; chown root:wheel "$REC"; chmod 0755 "$REC"; touch "$MADE"; chmod 0644 "$MADE"\n${roles.filter((r) => r.login).map((r) => `UID_${r.id}=; export UID_${r.id}\n`).join('')}`;
  for (const r of roles) {
    let b = '';
    if (r.login) {
      const u = r.login.name;
      b += `if dscl . -read /Users/${u} >/dev/null 2>&1 || dscl . -read /Groups/${u} >/dev/null 2>&1; then ours ${q(`login ${u}`)} || { say ${r.id} stopped "a login or group called ${u} is already here and Foldbase did not make it"; exit 0; }; fi
note ${q(`login ${u}`)}
ID=$(uid ${u})
if [ -z "$ID" ]; then ID=450; while dscl . -list /Users UniqueID | awk '{print $2}' | grep -qx $ID || dscl . -list /Groups PrimaryGroupID | awk '{print $2}' | grep -qx $ID; do ID=$((ID+1)); [ $ID -lt 500 ] || { say ${r.id} stopped "no free hidden login number"; exit 0; }; done; fi
dscl . -create /Groups/${u}; dscl . -create /Groups/${u} PrimaryGroupID $ID; dscl . -create /Groups/${u} RealName ${q(r.login.about || u)}
dscl . -create /Users/${u}; dscl . -create /Users/${u} UniqueID $ID; dscl . -create /Users/${u} PrimaryGroupID $ID; dscl . -create /Users/${u} IsHidden 1
dscl . -create /Users/${u} RealName ${q(r.login.about || u)}; dscl . -create /Users/${u} UserShell /usr/bin/false; dscl . -create /Users/${u} NFSHomeDirectory ${q(r.login.home || '/var/empty')}
UID_${r.id}=$ID
`;
      if (r.login.home) b += makeLine({ dir: r.login.home, owner: u, group: u, mode: '0700' }, r.id);
    }
    for (const m of r.makes || []) b += makeLine(m, r.id);
    if (r.stage?.length) b += `STAGE=$(mktemp -d "$REC/stage.XXXXXX"); trap 'rm -rf "$STAGE"' EXIT\n`;
    for (const x of r.stage || []) b += `cp -RP ${q(x.from)} "$STAGE/${x.name}"; [ "$(digest "$STAGE/${x.name}")" = ${x.digest} ] || { say ${r.id} stopped ${q(`${x.name} changed while the password was asked`)}; exit 0; }\n`;
    for (const line of r.install || []) b += `${line}\n`;
    s += `# ---- ${r.id}\n${alone(r.id, `${b}say ${r.id} made ok\n`)}${uids([r])}`;
  }
  for (const r of roles) for (const c of r.checks || []) s += `say ${r.id} ${q(`check ${c.want} ${c.name}`)} "$(yes ${c.run})"\n`;
  return s;
}
function makeLine(m, id) {
  const p = m.dir || m.file, at = `"$ROOT"${q(p)}`, rec = q(`path ${p}`), text = m.text === undefined ? '' : q(Buffer.from(m.text).toString('base64'));
  const have = `if [ -e ${at} ] || [ -L ${at} ]; then ours ${rec} && [ ! -L ${at} ] || { say ${id} stopped ${q(`${p} is already here and Foldbase did not make it`)}; exit 0; }; fi\n`;
  // in a folder of someone else's the administrator writes nothing: whoever owns it could point the name elsewhere
  if (m.by) return `${have}note ${rec}\nsudo -n -u ${q(m.by)} /bin/sh -c 'printf %s "$2" | base64 -d > "$1"; chmod ${m.mode} "$1"' sh ${at} ${text}\n`;
  return `solid ${at} || { say ${id} stopped ${q(`${p}: a folder above it can be changed by others`)}; exit 0; }
${have}note ${rec}
${m.dir ? `mkdir -p ${at}` : `T=$(mktemp "$REC/new.XXXXXX"); printf %s ${text} | base64 -d > "$T"${m.vet ? `; ${m.vet} "$T" >/dev/null || { rm -f "$T"; say ${id} stopped ${q(`${p} did not pass its check`)}; exit 0; }` : ''}; mkdir -p "$(dirname ${at})"; mv -f "$T" ${at}`}
chown -h ${q(`${m.owner}:${m.group}`)} ${at}; chmod -h ${m.mode} ${at}
`;
}

/** takes away only what is in the record, last made first */
export function removeScript(roles, { root = '', path = TOOLS, top = 0 } = {}) {
  vet(roles);
  let s = `${head({ path, root, top })}[ -f "$MADE" ] || { say all removed "nothing was made here"; exit 0; }\n${uids(roles)}`;
  for (const r of [...roles].reverse()) {
    const u = r.login?.name, gone = (rec) => `grep -vxF ${q(rec)} "$MADE" > "$MADE.new" || true; mv -f "$MADE.new" "$MADE"`;
    let b = '';
    for (const line of r.remove || []) b += `${line} || true\n`;
    if (u) b += `if ours ${q(`login ${u}`)}; then ID=$(uid ${u}); if [ -n "$ID" ]; then pkill -9 -U "$ID" || true; fi; fi\n`;
    const places = [...(r.login?.home ? [{ dir: r.login.home }] : []), ...(r.makes || [])].reverse();
    for (const m of places) { const p = m.dir || m.file; b += `if ours ${q(`path ${p}`)}; then rm -rf "$ROOT"${q(p)}; ${gone(`path ${p}`)}; fi\n`; }
    if (u) b += `if ours ${q(`login ${u}`)}; then dscl . -delete /Users/${u} >/dev/null 2>&1 || true; dscl . -delete /Groups/${u} >/dev/null 2>&1 || true; if dscl . -read /Users/${u} >/dev/null 2>&1; then say ${r.id} stopped "the login is still there"; else ${gone(`login ${u}`)}; say ${r.id} removed ok; fi; else say ${r.id} removed "not made here"; fi\n`;
    else b += `say ${r.id} removed ok\n`;
    s += alone(r.id, b);
  }
  return `${s}[ -s "$MADE" ] || rm -rf "$REC"\n`;
}

const lines = (text) => String(text).split(/\r\n|\r|\n/).filter(Boolean).map((l) => l.split('\t'));   // regex-ok: line ends (osascript gives \r)
/** what the script said -> { ai: { on, stopped, checks: [{ name, want, got }] } }. On only when it was made, it has checks, and every one came out as wanted. */
export function readReport(text, roles) {
  const out = Object.fromEntries(roles.map((r) => [r.id, { on: false, stopped: '', made: false, checks: [] }]));
  for (const [id, what, said] of lines(text)) {
    for (const r of id === 'all' ? Object.values(out) : out[id] ? [out[id]] : []) {
      if (what === 'stopped') r.stopped ||= said; else if (what === 'made') r.made = true;
      else if (what?.startsWith('check ')) { const [, want, ...name] = what.split(' '); r.checks.push({ name: name.join(' '), want, got: said }); }
    }
  }
  for (const role of roles) { const r = out[role.id], asked = (role.checks || []).length; r.on = r.made && !r.stopped && asked > 0 && r.checks.length === asked && r.checks.every((c) => c.got === c.want); }
  return out;
}

/** macOS asks for the administrator's password in its own window and runs the script. The script travels as an argument, never as a file another program could swap. */
export async function asAdministrator(script, { why = 'Foldbase wants to give AIs a login of their own.' } = {}) {
  const r = await exec('/usr/bin/osascript', ['-e', 'on run argv', '-e', 'do shell script (item 1 of argv) with prompt (item 2 of argv) with administrator privileges', '-e', 'end run', script, why], { maxBuffer: 1 << 22 });
  return r.stdout;
}
export async function installRoles(roles, { admin = asAdministrator } = {}) {
  const out = {}, can = [];
  for (const r of roles) { const bad = r.ready ? await r.ready().catch((e) => [String(e.message || e)]) : []; if (bad.length) out[r.id] = { on: false, made: false, stopped: bad.join(' '), checks: [] }; else can.push(r); }
  return can.length ? { ...out, ...readReport(await admin(installScript(can)), can) } : out;   // nothing to do: no password is asked
}
export async function removeRoles(roles, { admin = asAdministrator } = {}) { return lines(await admin(removeScript(roles), { why: 'Foldbase wants to remove the logins it made.' })).map(([id, what, said]) => ({ id, what, said })); }
