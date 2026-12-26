// pass-disk.mjs: a journal for pass.mjs in a folder, for Node. Each entry is a file, written whole under another name, flushed, then given its own: after a crash it is there or it is not.
import fs from 'node:fs/promises';
import path from 'node:path';
import { dailyAllowance } from './pass.mjs';

const NAME = /^[a-z0-9-]{1,80}$/;   // regex-ok: names made in pass.mjs
const ok = (k) => { if (!NAME.test(k)) throw new Error('not a journal name'); return k; };
const absent = (v) => (e) => { if (e.code === 'ENOENT') return v; throw e; };
// one allowance a folder, so that transfers in one program take turns at its count (two programs on one folder at once can still undercount: typed gap)
const allowances = new Map(), turns = new Map();
let unfinished = 0;

/** one journal for each transfer: `diskJournals(dir).of(offer.id)` */
export function diskJournals(root) {
  const shared = () => { const at = path.resolve(root); if (!allowances.has(at)) allowances.set(at, dailyAllowance({ journal: of('allowance') })); return allowances.get(at); };
  const of = (id) => {
    const dir = path.join(root, ok(id)), at = (k) => path.join(dir, ok(k)), flush = async (p) => { const h = await fs.open(p, 'r'); try { await h.sync(); } finally { await h.close(); } };
    return {
      get allowance() { return shared(); },
      /** one at a time over this folder, whoever in this program asks */
      inTurn(f) { const r = (turns.get(dir) || Promise.resolve()).then(f); turns.set(dir, r.catch(() => {})); return r; },
      get: (k) => fs.readFile(at(k)).then((b) => new Uint8Array(b.buffer, b.byteOffset, b.length)).catch(absent(null)),
      async put(k, bytes) {
        const to = at(k), half = `${to}~${process.pid}-${unfinished++}`; await fs.mkdir(dir, { recursive: true, mode: 0o700 });
        const h = await fs.open(half, 'w', 0o600); try { await h.writeFile(bytes); await h.sync(); } finally { await h.close(); }
        await fs.rename(half, to); await flush(dir);
      },
      del: (k) => fs.rm(at(k), { force: true }),
      keys: () => fs.readdir(dir).then((l) => l.filter((k) => NAME.test(k))).catch(absent([])),
    };
  };
  return {
    of,
    /** forget transfers nothing was written to for `ms`: longer than any offer lasts, unless told otherwise */
    async sweep({ ms = 8 * 86_400_000, now = Date.now() } = {}) {
      for (const d of await fs.readdir(root).catch(absent([]))) { if (!NAME.test(d)) continue; const p = path.join(root, d), s = await fs.stat(p).catch(absent(null)); if (s?.isDirectory() && now - s.mtimeMs > ms) await fs.rm(p, { recursive: true, force: true }); }
    },
  };
}
