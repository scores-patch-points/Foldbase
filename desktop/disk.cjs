'use strict';
// A project as a disk: an encrypted disk image (hdiutil, AES-256, APFS) that is attached only after the person says yes with
// Touch ID, and detached again on a timer, on lock, on quit and after a crash. Closed, it is sealed. Open, ANY program of this
// login can read it, and the screen says so. Never forced: a program holding a file is named instead. The password comes from
// the page for that one call, goes to hdiutil on stdin and is kept nowhere. The page fills the disk and takes what changed back
// (app/disk-ui.js). Everything is under ONE folder, ~/FoldbaseProjects, for a sandbox to deny:
//   .sealed/<id>.sparsebundle   the images      .sealed/log   what was opened and closed, sealed
//   open/<id>/                  where one is attached
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { execFile, spawn } = require('node:child_process');

const ROOT = path.join(os.homedir(), 'FoldbaseProjects');
const run = (cmd, args, input) => new Promise((ok, no) => {
  const c = execFile(cmd, args, { timeout: 600000, maxBuffer: 1 << 24 }, (e, out, err) => (e ? no(new Error(String(err || e.message).trim())) : ok(out)));
  if (input !== undefined) c.stdin.on('error', () => {}); c.stdin.end(input);
});
/** a busy Mac answers "Device not configured" now and then, and the same command works a moment later: twice more, then it is said. Any other failure is said at once */
async function patient(what, { tries = 3, waitMs = 3000 } = {}) {
  for (let i = 1; ; i++) { try { return await what(); } catch (e) { if (i >= tries || !e.message.includes('Device not configured')) throw e; await new Promise((r) => setTimeout(r, waitMs * i)); } }
}
const attached = (at) => { try { return fs.statSync(at).dev !== fs.statSync(path.dirname(at)).dev; } catch { return false; } };
/** the programs with a file open on the disk mounted at `at` */
const holders = (at) => run('/usr/sbin/lsof', ['-F', 'c', at]).catch(() => '').then((out) => [...new Set(out.split('\n').filter((l) => l[0] === 'c').map((l) => l.slice(1)))]);

function createProjectDisk({ root = ROOT, approve, seal, unseal, watch = watcher, beforeClose = async () => {}, changed = () => {}, retryMs = 15000, size = '2t' }) {
  const sealed = path.join(root, '.sealed'), mounts = path.join(root, 'open'), logFile = path.join(sealed, 'log');
  const open = new Map();   // id -> { name, until, timer, busy }
  let shuts = 0;   // how often everything was told to close: a disk still being opened then is closed as soon as it is there
  const idOk = (id) => { if (typeof id !== 'string' || !/^[0-9a-f]{32}$/.test(id)) throw new Error('not a disk'); return id; };   // regex-ok: an id format
  const imageOf = (id) => path.join(sealed, `${idOk(id)}.sparsebundle`), mountOf = (id) => path.join(mounts, idOk(id));
  const dirs = () => { for (const d of [root, sealed, mounts]) fs.mkdirSync(d, { recursive: true, mode: 0o700 }); };
  const say = (what, id, why) => { dirs(); fs.appendFileSync(logFile, seal(JSON.stringify({ at: Date.now(), what, id, why })) + '\n', { mode: 0o600 }); };
  const log = () => { let text = ''; try { text = fs.readFileSync(logFile, 'utf8'); } catch { return []; } return text.split('\n').filter(Boolean).flatMap((l) => { try { return [JSON.parse(unseal(l))]; } catch { return []; } }); };
  /** a file inside the open disk, and nowhere else: no way up, and no link leading out */
  function inside(id, rel) {
    if (!open.has(id)) throw new Error('that disk is not open');
    const top = fs.realpathSync(mountOf(id)), parts = String(rel).split('/');
    if (parts.some((p) => !p || p === '.' || p === '..' || p.includes('\0'))) throw new Error('not a name on the disk');
    let at = top;
    for (const p of parts) { at = path.join(at, p); let s = null; try { s = fs.lstatSync(at); } catch {} if (s && s.isSymbolicLink()) throw new Error('a link is not followed'); }
    return at;
  }
  const manifestFile = (id) => inside(id, '.foldbase.json');
  async function detach(id) {
    const at = mountOf(id);
    if (!attached(at)) return true;
    try { await run('/usr/bin/hdiutil', ['detach', at]); } catch (e) { if (attached(at)) return false; }
    return true;
  }
  const gone = (id) => { try { fs.rmdirSync(mountOf(id)); } catch {} };

  async function close(id, why = 'asked') {
    const s = open.get(idOk(id)); if (!s) return { closed: true };
    if (s.closing) return s.closing;
    s.closing = (async () => {
      clearTimeout(s.timer);
      await Promise.race([beforeClose(id, why).catch(() => {}), s.now]);   // what changed goes back into Foldbase; if it cannot now, it stays sealed here for next time
      if (await detach(id)) { open.delete(id); gone(id); say('closed', id, why); changed(); return { closed: true }; }
      s.busy = await holders(mountOf(id)); s.closing = null; changed();
      s.timer = setTimeout(() => close(id, why).catch(() => {}), retryMs); s.timer.unref?.();
      return { closed: false, busy: s.busy };
    })();
    return s.closing;
  }

  return {
    root,
    status: () => ({ root, open: [...open].map(([id, s]) => ({ id, name: s.name, path: mountOf(id), until: s.until, busy: s.busy })), log: log().slice(-20), images: (() => { try { return fs.readdirSync(sealed).filter((f) => f.endsWith('.sparsebundle') && !f.endsWith('-half.sparsebundle')).map((f) => f.slice(0, -13)); } catch { return []; } })() }),
    async open({ id, key, name, minutes }) {
      idOk(id);
      if (open.has(id)) return { path: mountOf(id) };
      const asked = shuts, mins = Number(minutes); if (!(mins > 0)) throw new Error('for how long?');
      if (typeof key !== 'string' || !key) throw new Error('no key');
      await approve(String(name || '').slice(0, 80), mins);   // throws unless the person says yes themselves
      dirs();
      const image = imageOf(id), at = mountOf(id);
      if (!fs.existsSync(image)) {   // made under another name and moved when whole: one that was stopped half way is never taken for the disk
        const half = path.join(sealed, `${id}-half.sparsebundle`);
        await patient(() => { fs.rmSync(half, { recursive: true, force: true }); return run('/usr/bin/hdiutil', ['create', '-size', size, '-type', 'SPARSEBUNDLE', '-fs', 'APFS', '-encryption', 'AES-256', '-stdinpass', '-volname', 'Foldbase project', half], key); });
        fs.renameSync(half, image);
      }
      fs.mkdirSync(at, { recursive: true, mode: 0o700 });
      await patient(async () => { if (!attached(at)) await run('/usr/bin/hdiutil', ['attach', '-stdinpass', '-nobrowse', '-owners', 'on', '-mountpoint', at, image], key); });
      const until = Date.now() + mins * 60000, s = { name: String(name || ''), until, busy: [] }; s.now = new Promise((r) => { s.hurry = r; });
      open.set(id, s);
      try { fs.chmodSync(at, 0o700); fs.writeFileSync(path.join(at, '.metadata_never_index'), ''); fs.mkdirSync(path.join(at, 'Scratch'), { recursive: true }); } catch {}
      watch(at, until);
      s.timer = setTimeout(() => close(id, 'time').catch(() => {}), mins * 60000); s.timer.unref?.();
      say('opened', id, `${mins} min`); changed();
      if (shuts !== asked) { s.hurry(); await close(id, 'closed while it opened'); throw new Error('It was closed while it opened.'); }
      return { path: at };
    },
    close,
    /** close every one of them -> those still held, and by what */
    async closeAll(why) { shuts++; const out = []; await Promise.all([...open.keys()].map(async (id) => { const r = await close(id, why); if (!r.closed) out.push({ id, name: open.get(id)?.name, busy: r.busy }); })); return out; },
    /** the same, at once: nothing is waited for. What changed and was not taken back yet stays sealed on the disk until it is opened again */
    closeNow(why) { for (const s of open.values()) s.hurry(); return this.closeAll(why); },
    /** at start: a disk left attached by a run that ended badly is closed, and the log says so */
    async sweep() {
      let ids = []; try { ids = fs.readdirSync(mounts); } catch { return; }
      for (const id of ids) { if (!/^[0-9a-f]{32}$/.test(id) || open.has(id)) continue; if (await detach(id)) gone(id); }   // regex-ok: an id format
      const last = new Map(); for (const e of log()) last.set(e.id, e.what);
      for (const [id, what] of last) if (what === 'opened' && !open.has(id) && !attached(mountOf(id))) say('closed', id, 'found at start');
    },
    async drop(id) { if (open.has(idOk(id))) throw new Error('close it first'); if (attached(mountOf(id))) throw new Error('it is still attached'); fs.rmSync(imageOf(id), { recursive: true, force: true }); say('removed', id, 'asked'); return {}; },
    list(id) {
      if (!open.has(id)) throw new Error('that disk is not open');
      const top = mountOf(id), out = [];
      const walk = (rel) => {
        for (const e of fs.readdirSync(path.join(top, rel), { withFileTypes: true })) {
          if (e.name.startsWith('.') || (!rel && e.name === 'Scratch')) continue;
          const r = rel ? `${rel}/${e.name}` : e.name;
          if (e.isDirectory()) walk(r);
          else if (e.isFile()) { const s = fs.statSync(path.join(top, r)); out.push({ rel: r, size: s.size, mtime: Math.round(s.mtimeMs) }); }
        }
      };
      walk('');
      return out;
    },
    manifest(id, m) {
      const file = manifestFile(id);
      if (m !== undefined && m !== null) { fs.writeFileSync(`${file}.new`, JSON.stringify(m)); fs.renameSync(`${file}.new`, file); return m; }
      try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return { files: {} }; }
    },
    put(id, rel, at, bytes) {
      const file = inside(id, rel); fs.mkdirSync(path.dirname(file), { recursive: true });
      const fd = fs.openSync(file, at ? 'r+' : 'w');
      try { for (let done = 0; done < bytes.length;) done += fs.writeSync(fd, bytes, done, bytes.length - done, at + done); if (!at) fs.ftruncateSync(fd, bytes.length); } finally { fs.closeSync(fd); }
      const s = fs.statSync(file); return { size: s.size, mtime: Math.round(s.mtimeMs) };
    },
    read(id, rel, from, to) {
      const fd = fs.openSync(inside(id, rel), 'r');
      try { const b = Buffer.alloc(Math.max(0, to - from)); const n = fs.readSync(fd, b, 0, b.length, from); return new Uint8Array(b.subarray(0, n)); } finally { fs.closeSync(fd); }
    },
    remove(id, rel) { fs.rmSync(inside(id, rel), { force: true }); return {}; },
  };
}

/** A program of its own that detaches the disk if this one dies, or is a minute late: a crash does not leave it open. Never forced: while a program holds
 *  a file it tries again. The system's shell runs it, not this app: the copy of the app the vault answers (vault/app-copy.mjs) cannot run as Node.
 *  Asked with: the mount, this program's number, when it should be closed (seconds), how often to look (seconds). */
const WATCH = `up=$(/usr/bin/dirname "$1")
while /bin/sleep "$4"; do
  [ "$(/usr/bin/stat -f %d "$1" 2>/dev/null)" != "$(/usr/bin/stat -f %d "$up" 2>/dev/null)" ] && [ -d "$1" ] || { /bin/rmdir "$1" 2>/dev/null; exit 0; }
  /bin/ps -p "$2" >/dev/null && [ "$(/bin/date +%s)" -lt "$3" ] || /usr/bin/hdiutil detach "$1"
done`;
function watcher(at, until) {
  const c = spawn('/bin/sh', ['-c', WATCH, 'foldbase-disk-watch', at, String(process.pid), String(Math.ceil(until / 1000) + 60), String((Number(process.env.FOLDBASE_WATCH_MS) || 3000) / 1000)], { detached: true, stdio: 'ignore', cwd: '/', env: {} });
  c.unref();
  return c;
}

module.exports = { patient, createProjectDisk, attached, holders, ROOT };
