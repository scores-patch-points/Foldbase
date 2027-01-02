// box-files.mjs: where the apps in containers (box-run.mjs) keep their files. Each app has a pharos of its own (tools/seal-drive.mjs): every piece of bytes once and sealed, every file a recipe, and what an app opens is made from its
// pieces as it is read. Docker mounts that directly from here, so no plain copy of an app's files is ever on this computer's disk; and as Docker needs to see no folder of ours, any Docker will do that can reach this computer.
//   <dir>/<app>/files        the sealed store.   <dir>/<app>/plan, cookies, port and so on: small things, sealed whole (`put`, `get`).   <dir>/<app>/on: it is to run.   What is in the open: which apps there are, and when they changed
// THE KEY is the person's, kept in their account and given by their own page (box-ui.js `boxKey`) or node (headless.mjs): here it is only in memory. Without it nothing opens: the apps wait.
// A PROGRAM THAT DIES: the app's port is the same next time, so what still holds the old mount gets an answer ("stale"), lets go, and is started again. What was asked to be safe is there (app/hyphae/soon.mjs).
// Typed gaps: while an app runs, what it holds in memory, writes outside its own folder, or prints is in the open inside Docker. Docker on another computer, or one run without root, cannot mount this.
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import crypto from 'node:crypto';
const ITER = { iterations: 1000 };   // the key is 32 random bytes, not a word somebody thought of: there is nothing to guess slowly
const OWNER = { uid: 1000, gid: 1000 }, MODE = { d: 0o755, f: 0o644 };   // whose the store's files are, as Umbrel has it
const ID = /^[a-z0-9][a-z0-9-]{0,40}$/;   // regex-ok: an app's id
const clean = (p) => { const l = String(p).split('/').filter((x) => x && x !== '.'); if (l.includes('..')) throw new Error('a path outside its folder'); return l.join('/'); };

/** d(args, o): docker. hosts(): the names by which that Docker may reach this computer, likeliest first */
export function makeFiles({ dir, d, hosts = () => ['192.168.5.2', 'host.docker.internal', '127.0.0.1'] }) {
  const at = (id, ...p) => { if (!ID.test(id)) throw new Error('not an app'); return path.join(dir, id, ...p); }, open = new Map(), opening = new Map(); let key = null, host = null;
  const need = () => { if (!key) throw new Error('Open Foldbase on that computer first.'); return key; }, of = (what) => crypto.createHmac('sha256', need()).update(what).digest();
  const seal = (what, b) => { const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', of(what), iv); c.setAAD(Buffer.from(what)); return Buffer.concat([iv, c.update(b), c.final(), c.getAuthTag()]); };
  const unseal = (what, b) => { const c = crypto.createDecipheriv('aes-256-gcm', of(what), b.subarray(0, 12)); c.setAAD(Buffer.from(what)); c.setAuthTag(b.subarray(-16)); return Buffer.concat([c.update(b.subarray(12, -16)), c.final()]); };
  const tool = () => import(new URL('../tools/seal-drive.mjs', import.meta.url).href), vol = (id) => 'foldbase-' + id + '--files';

  async function begin(id) {   // the sealed store, open and answering on this computer alone
    const out = at(id, 'files'), T = await tool(), pass = of('files\n' + id).toString('hex'); fs.mkdirSync(at(id), { recursive: true, mode: 0o700 });
    if (!fs.existsSync(path.join(out, 'made'))) {   // what a break left half made holds nothing yet
      fs.rmSync(out, { recursive: true, force: true }); fs.mkdirSync(out, { mode: 0o700 }); fs.writeFileSync(path.join(out, 'no-tool'), ''); const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'foldbase-')); try { const r = await T.backup(empty, out, pass, ITER); if (r.errors.length) throw new Error('Its files could not be begun.'); } finally { fs.rmSync(empty, { recursive: true, force: true }); } fs.writeFileSync(path.join(out, 'made'), '');
    }
    let port = 0; try { port = Number(api.get(id, 'port')) || 0; } catch { /* the first time */ }
    const D = await T.show(out, path.join(out, 'none'), pass, { ...ITER, soon: true, owners: OWNER, port, diskless: true, mounting: async () => { throw new Error('not here'); }, tell: (t) => { if (!t.startsWith('no disk')) console.error('apps: ' + id + ': ' + t); } });
    if (D.served.port !== port) api.put(id, 'port', String(D.served.port)); if (D.store.state.keeping !== 'now') { await D.live.alone(async () => { D.store.say(['keeping', 'now']); await D.store.flush(); }); D.tidy(); } return D;   // an app's old versions are not kept: one file of a database as it was an hour ago is of no use beside the others as they are now
  }
  const api = {
    get locked() { return !key; },
    /** the person's key for the apps of this computer. Another one than the apps here were made with is refused */
    unlock(hex) {
      if (!/^[0-9a-f]{64}$/.test(hex || '')) throw new Error('not a key'); const k = Buffer.from(hex, 'hex'), f = path.join(dir, '.whose'), tag = crypto.createHmac('sha256', k).update('foldbase apps').digest('hex');   // regex-ok: a key in hex
      const none = () => !fs.existsSync(dir) || !fs.readdirSync(dir).some((n) => !n.startsWith('.'));   // no app here yet: nothing was sealed with any key, so the newest is the one
      if (key && !crypto.timingSafeEqual(key, k) && none()) { key = null; fs.rmSync(f, { force: true }); } if (key) { if (!crypto.timingSafeEqual(key, k)) throw new Error('The apps here belong to another account.'); return false; } fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); if (!fs.existsSync(f)) fs.writeFileSync(f, tag, { mode: 0o600, flag: 'wx' }); else if (fs.readFileSync(f, 'utf8') !== tag && none()) fs.writeFileSync(f, tag, { mode: 0o600 }); else if (fs.readFileSync(f, 'utf8') !== tag) throw new Error('The apps here belong to another account.'); key = k; return true;
    },
    /** something only this person can work out, the same every time: what an app is given as its seed and password */
    secret: (id, what) => of('secret\n' + what + '\n' + id).toString('hex'),
    put(id, name, text) { const f = at(id, name); fs.mkdirSync(path.dirname(f), { recursive: true, mode: 0o700 }); fs.writeFileSync(f + '~', seal(id + '/' + name, Buffer.from(text)), { mode: 0o600 }); fs.renameSync(f + '~', f); },
    get(id, name) { return unseal(id + '/' + name, fs.readFileSync(at(id, name))).toString('utf8'); }, has: (id, name) => fs.existsSync(at(id, name)), drop: (id, name) => fs.rmSync(at(id, name), { force: true }),
    open(id) { const had = open.get(id); if (had) return Promise.resolve(had); let p = opening.get(id); if (!p) opening.set(id, p = begin(id).then((D) => { open.set(id, D); return D; }).finally(() => opening.delete(id))); return p; },
    /** put there, unless it is there already: [{ name, bytes, mode? }], and folders with nothing in them */
    async fill(id, files, folders = []) {
      const { served: S, live } = await api.open(id), folder = async (p) => { const l = clean(p).split('/').filter(Boolean); for (let i = 1; i <= l.length; i++) { const q = l.slice(0, i).join('/'), had = S.find(q); if (had && !had.kids) throw new Error('a file is where a folder should be'); if (!had) await S.redo(['b', q, { t: 'd', mtime: Date.now(), mode: MODE.d }]); } };
      for (const f of folders) await live.change(() => folder(f));
      for (const f of files) { const p = clean(f.name); if (!p || S.find(p)) continue; await live.change(async () => { await folder(path.posix.dirname(p)); await S.redo(['b', p, { t: 'f', mtime: Date.now(), mode: f.mode || MODE.f }]); if (f.bytes.length) await S.redo(['w', p, 0], f.bytes); }); await live.commit(S.find(p)); }
    },
    kind: async (id, p) => { const n = (await api.open(id)).served.find(clean(p)); return n ? n.m.note.t : null; },
    /** Docker holds it as a volume. First which way Docker finds this computer: asked once, with a look into it */
    async mount(id, image) {
      const { served: { port, dir: where } } = await api.open(id), make = async (h) => { await d(['volume', 'rm', '--force', vol(id)]).catch(() => {}); await d(['volume', 'create', '--driver', 'local', '--label', 'foldbase.app=' + id, '--opt', 'type=nfs', '--opt', `o=addr=${h},vers=3,proto=tcp,port=${port},mountport=${port},mountproto=tcp,nolock,rw,hard,timeo=600,rsize=1048576,wsize=1048576,noatime`, '--opt', 'device=:' + where, vol(id)]); };
      let why = null; for (const h of host ? [host] : hosts()) { try { await make(h); await d(['run', '--rm', '--network', 'none', '--pull', 'never', '--mount', `type=volume,src=${vol(id)},dst=/seen,readonly,volume-nocopy`, '--entrypoint', 'true', image], { ms: 20_000 }); host = h; return; } catch (e) { why ||= e; } } await d(['volume', 'rm', '--force', vol(id)]).catch(() => {}); host = null;
      console.error('apps: ' + why?.message); throw new Error('This Docker cannot reach Foldbase\u2019s files.');
    },
    arg: (id, from, to, ro = false) => `type=volume,src=${vol(id)},dst=${to},volume-nocopy${clean(from) ? ',volume-subpath=' + clean(from) : ''}${ro ? ',readonly' : ''}`,
    unmount: (id) => d(['volume', 'rm', '--force', vol(id)]).catch(() => {}),
    /** everything in a folder of it, and the bytes of a file, made as they are asked for: nothing is brought here first */
    async list(id, p = '') { const n = (await api.open(id)).served.find(clean(p)); if (!n?.kids) throw new Error('There is no such folder.'); return [...n.kids.values()].filter((k) => ['d', 'f'].includes(k.m.note.t)).map((k) => ({ name: k.name, folder: !!k.kids, size: k.kids ? 0 : k.m.size, at: k.m.note.mtime })).sort((a, b) => b.folder - a.folder || (a.name < b.name ? -1 : 1)); },
    async* bytes(id, p, from = 0, to = Infinity) { const D = await api.open(id), n = D.served.find(clean(p)); if (n?.m.note.t !== 'f') throw new Error('There is no such file.'); for (let o = from, z = Math.min(to, n.m.size); o < z; o += 1 << 20) yield D.served.read(n, o, Math.min(z, o + (1 << 20))); },
    async size(id, p) { const n = (await api.open(id)).served.find(clean(p)); return n?.m.note.t === 'f' ? n.m.size : -1; },
    /** everything is down in the log, and it is closed */
    async close(id) { await opening.get(id)?.catch(() => {}); const D = open.get(id); if (!D) return; open.delete(id); await D.close(); },
    async closeAll() { await Promise.all([...new Set([...open.keys(), ...opening.keys()])].map((id) => api.close(id).catch((e) => console.error('apps: ' + id + ': ' + e.message)))); },
    opened: () => [...open.keys()],
  };
  return api;
}
