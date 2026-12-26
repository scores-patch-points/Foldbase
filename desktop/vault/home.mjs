// home.mjs: what the desktop app holds of a Foldbase kept in the vault, while it is open. No Electron here.
//   Settings (the page's localStorage), the app's own small files, and kept sign-ins are read once when the vault opens, answered from memory, and written to the vault as they change.
//   A write that finds the vault locked waits here, in memory, until it is open again. Nothing here is ever written to the person's folders.
import path from 'node:path';
import nodeFs from 'node:fs';
import { asker } from './client.mjs';

const UNDER = { settings: 'p/l/', files: 'd/f/', jars: 'd/j/' }, RETRY_MS = 5000;   // the page may ask for anything under p/, and never for d/
const none = (p) => Object.assign(new Error(`ENOENT: not there, ${p}`), { code: 'ENOENT' });

/** `vault()`: the open connection, or null */
export function createHome(vault) {
  const ask = asker(vault), held = { settings: new Map(), files: new Map(), jars: new Map() }, todo = new Map(); let going = null, timer = null, why = '';
  async function drain() {
    clearTimeout(timer); timer = null;
    for (;;) {
      const next = todo.entries().next(); if (next.done) { why = ''; return; } const [name, value] = next.value;
      const r = value === null ? await ask('remove', name) : await ask('put', name, Buffer.from(value, 'utf8'));
      if (!r.ok) { why = r.code; if (!['LOCKED', 'CLOSED', 'NOT_UNLOCKED'].includes(r.code)) { timer = setTimeout(go, RETRY_MS); timer.unref?.(); } return; }
      if (todo.get(name) === value) todo.delete(name);   // changed again meanwhile: once more
    }
  }
  function go() { return (going ||= drain().catch(() => {}).finally(() => { going = null; })); }
  const home = {
    held, go, pending: () => todo.size, why: () => why,
    async load() {
      for (const [kind, under] of Object.entries(UNDER)) {
        const l = await ask('list', under); if (!l.ok) throw Object.assign(new Error(l.message), { code: l.code }); const now = new Map();
        for (const name of l.names) { const r = await ask('get', name); if (!r.ok) throw Object.assign(new Error(r.message), { code: r.code }); if (r.there) now.set(name.slice(under.length), Buffer.from(r.body).toString('utf8')); }
        held[kind] = now;
      }
    },
    set(kind, k, value) { const m = held[kind], had = m.has(k) ? m.get(k) : null, v = value === null || value === undefined ? null : String(value); if (had === v) return; if (v === null) m.delete(k); else m.set(k, v); todo.delete(UNDER[kind] + k); todo.set(UNDER[kind] + k, v); go(); },
    /** true once all is in the vault; false if it could not be, in `ms` */
    async settled(ms = 3000) { const end = Date.now() + ms; while (todo.size && Date.now() < end) { await go(); if (todo.size) await new Promise((r) => setTimeout(r, 50)); } return !todo.size; },

    /** `fs` for the app's own files in `dir`: they are in the vault, and what is outside `dir` is the real one */
    files(dir, real = nodeFs) {
      const root = path.resolve(dir), at = (p) => { const f = path.resolve(String(p)); return f === root ? '' : f.startsWith(root + path.sep) ? f.slice(root.length + 1) : null; }, F = held;
      const mine = {
        readFileSync: (k, o) => { if (!F.files.has(k)) throw none(k); const t = F.files.get(k); return o ? t : Buffer.from(t, 'utf8'); }, writeFileSync: (k, text) => home.set('files', k, text), existsSync: (k) => k === '' || F.files.has(k),
        unlinkSync: (k) => home.set('files', k, null), rmSync: (k) => home.set('files', k, null), mkdirSync: () => {}, chmodSync: () => {},
        readdirSync: (k) => (k === 'Partitions' ? [...F.jars.keys()].map((s) => `foldbase-lane-${encodeURIComponent(s)}`) : [...F.files.keys()]),
      };
      return new Proxy(real, { get(t, what) { const f = t[what]; if (typeof f !== 'function') return f; return (p, ...a) => { const k = typeof p === 'string' ? at(p) : null; if (k === null) return f.call(t, p, ...a); if (!Object.hasOwn(mine, what)) throw new Error(`${String(what)} is not for a Foldbase kept in the vault`); return mine[what](k, ...a); }; } });
    },
    /** `session` for kept sign-ins (signins.cjs): each site's jar is in memory, and its lasting cookies are written to the vault */
    async jars(session, { cookieCopy, waitMs = 300 }) {
      const made = new Map(), LANE = 'persist:foldbase-lane-';
      const jar = (site) => {
        if (made.has(site)) return made.get(site); const part = session.fromPartition(`vault-lane-${encodeURIComponent(site)}`); made.set(site, part); let t = null;
        part.cookies.on('changed', () => { t ||= setTimeout(async () => { t = null; const all = (await part.cookies.get({})).filter((c) => c.expirationDate); home.set('jars', site, all.length ? JSON.stringify(all) : null); }, waitMs); }); return part;
      };
      for (const [site, text] of [...held.jars]) { const cookies = JSON.parse(text), part = session.fromPartition(`vault-lane-${encodeURIComponent(site)}`); for (const c of cookies) await part.cookies.set(cookieCopy(c)).catch(() => {}); jar(site); }   // filled before it is watched: what has run out does not count as a change
      return { fromPartition: (name, ...a) => (name.startsWith(LANE) ? jar(decodeURIComponent(name.slice(LANE.length))) : session.fromPartition(name.replace(/^persist:/, 'vault-old-'), ...a)) };   // regex-ok: Electron's prefix. Never one that is kept on the disk
    },
  };
  return home;
}
