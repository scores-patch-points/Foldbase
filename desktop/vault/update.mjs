// update.mjs: a new version of the vault and of its app, without the password. Run by the system (launchd) when something is put in the inbox, a folder the person's programs may write.
// ONLY WITH NAMED SIGNERS (app/release.mjs TRUST, in the copy only the system can change). There are none yet, so the installer does not set this up, and a new version needs the password. It must stay so:
// without signatures the only word for a version is GitHub's main, which any program with the person's GitHub sign-in can write to; it would then be running as the system within the hour.
//   inbox/release.json           what was signed (tools/release.mjs sign --mac): every file's hash
//   inbox/files/<hash>           the files, named by what they are
// Everything here was put there by a program that may mean harm: each file is opened without following a link, must be a plain file of a fair size, and must be exactly what was signed.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { TRUST, check, enforced } from '../../app/release.mjs';

const MOST = { list: 8 << 20, file: 64 << 20, all: 1024 << 20 };   // typed gap: hand-set
function read(file, most) {
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try { const s = fs.fstatSync(fd); if (!s.isFile() || s.size > most) throw new Error('That is not a file of a version.'); const b = Buffer.alloc(s.size); let at = 0; while (at < b.length) { const n = fs.readSync(fd, b, at, b.length - at, at); if (!n) throw new Error('It changed while it was read.'); at += n; } return b; } finally { fs.closeSync(fd); }
}
const fine = (p) => typeof p === 'string' && ['app/', 'desktop/', 'extension/'].some((d) => p.startsWith(d)) && path.posix.normalize(p) === p && !p.includes('\\') && !p.includes('\0') && !p.split('/').some((x) => !x || x === '..' || x === '.');

/** -> the folder the new version now lies in, for `put` to take from. `have`: { commit, at } of the version here; an older one, or the same, is refused */
export async function fetchIn({ inbox, into, have, trust = TRUST }) {
  if (!enforced(trust)) throw new Error('Nobody has been named to approve versions.');
  const release = JSON.parse(read(path.join(inbox, 'release.json'), MOST.list).toString('utf8')); await check(release, release.commit, trust);
  if (release.kind !== 'mac' || !(Date.parse(release.at) > Date.parse(have.at))) throw new Error('That version is not newer.');
  const list = Object.entries(release.files); if (!list.length || !list.every(([p, h]) => fine(p) && /^[0-9a-f]{64}$/.test(h)) || !release.files['desktop/vault/service.mjs']) throw new Error('That version is not whole.');   // regex-ok: a hash
  let all = 0; fs.mkdirSync(into, { mode: 0o700 });
  try {
    for (const [p, h] of list) { const b = read(path.join(inbox, 'files', h), MOST.file); all += b.length; if (all > MOST.all || crypto.createHash('sha256').update(b).digest('hex') !== h) throw new Error('A file is not the one that was approved.'); const to = path.join(into, p); fs.mkdirSync(path.dirname(to), { recursive: true, mode: 0o755 }); fs.writeFileSync(to, b, { mode: 0o644, flag: 'wx' }); }
    fs.writeFileSync(path.join(into, 'VERSION.json'), JSON.stringify({ commit: release.commit, at: release.at })); return into;
  } catch (e) { fs.rmSync(into, { recursive: true, force: true }); throw e; }
}

if (process.argv[1] && fs.existsSync(process.argv[1]) && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  try { const { update } = await import('./roles.mjs'); console.log(await update()); } catch (e) { console.error(e.message); process.exitCode = 1; }
}
