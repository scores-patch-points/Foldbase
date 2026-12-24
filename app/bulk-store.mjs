// bulk-store.mjs: large files on the person's own machine (a computer that stays on, a NAS, a server): /v1/big on their mailbox server (mailbox.mjs --big DIR), for whoever has its token. Node only.
// Kept apart from the mailbox's other objects because that store lists every object at each sync, reads each one whole and writes it in hex (twice its size): right for small sealed records, not for a terabyte.
// Here a piece is one plain file holding the sealed bytes, in folders of at most 1,000, and nothing is ever listed but one file's own pieces.
//   GET    /v1/big                 { free }            what this disk can still take
//   PUT    /v1/big/<tag>/<i>       create-only         409 if it is there; 507 when the disk is down to what is kept free
//   GET    /v1/big/<tag>/<i>       the piece
//   GET    /v1/big/<tag>           { have: [[from, to], ...] }   the pieces that are there, as runs: a finished file of 250,000 is one run
//   DELETE /v1/big/<tag>           all of one file's pieces
//   DELETE /v1/big/<tag>/<i>       one piece
// NO LIMIT on how much, but the disk: LANES.keepFree is left free, so that a full disk never stops the rest of the machine. Typed gap: it is hand-set.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { LANES, MB } from './limits.mjs';

const PER_FOLDER = 1000, TAG = /^[0-9a-f]{32}$/, LARGEST = 16 * MB;   // regex-ok: a tag

export function diskStore(dir, { keepFree = LANES.keepFree, statfs = fs.statfsSync } = {}) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const home = (tag) => { if (!TAG.test(tag)) throw Object.assign(new Error('bad name'), { status: 400 }); return path.join(dir, tag.slice(0, 2), tag); };
  const at = (tag, i) => { if (!Number.isSafeInteger(i) || i < 0) throw Object.assign(new Error('bad name'), { status: 400 }); return path.join(home(tag), String(Math.floor(i / PER_FOLDER)), String(i)); };
  const free = () => { const s = statfs(dir); return Math.max(0, s.bavail * s.bsize - keepFree); };
  return {
    free,
    /** true when it was written, false when that piece is already there */
    async put(tag, i, bytes) {
      const full = at(tag, i); if (fs.existsSync(full)) return false;
      if (bytes.length > free()) throw Object.assign(new Error('this disk is full'), { status: 507 });
      await fs.promises.mkdir(path.dirname(full), { recursive: true, mode: 0o700 });
      const half = `${full}~${crypto.randomBytes(6).toString('hex')}`;   // whole under another name first: a crash leaves no broken piece under a real one
      try {
        const f = await fs.promises.open(half, 'wx', 0o600); try { await f.writeFile(bytes); await f.sync(); } finally { await f.close(); }
        try { await fs.promises.link(half, full); } catch (e) { if (e.code === 'EEXIST') return false; throw e; }
      } finally { await fs.promises.rm(half, { force: true }); }
      return true;
    },
    async get(tag, i) { try { return await fs.promises.readFile(at(tag, i)); } catch (e) { if (e.code === 'ENOENT') return null; throw e; } },
    async have(tag) {
      const all = []; let folders = []; try { folders = await fs.promises.readdir(home(tag)); } catch (e) { if (e.code !== 'ENOENT') throw e; }
      for (const d of folders.map(Number).sort((a, b) => a - b)) for (const n of (await fs.promises.readdir(path.join(home(tag), String(d)))).filter((x) => !x.includes('~')).map(Number).sort((a, b) => a - b)) { const last = all.at(-1); if (last && last[1] === n - 1) last[1] = n; else all.push([n, n]); }
      return all;
    },
    async cut(tag, i) { await fs.promises.rm(at(tag, i), { force: true }); },
    async drop(tag) { await fs.promises.rm(home(tag), { recursive: true, force: true }); },
  };
}

/** the calls above, over a mailbox server that has already checked the token */
export function bigCalls(opts) {
  const store = diskStore(opts.dir, opts); let reading = 0;
  return async (req, res, u, { send, fail }) => {
    const no = (code, why) => { req.resume(); return fail(res, code, why); };
    const [tag, piece, more] = u.slice('/v1/big'.length).split('/').slice(1);
    if (tag === undefined) return req.method === 'GET' ? send(res, 200, { free: store.free() }) : no(405, 'method not allowed');
    const i = piece === undefined ? null : Number(piece);
    if (!TAG.test(tag) || more !== undefined || (i !== null && (!Number.isSafeInteger(i) || i < 0 || String(i) !== piece))) return no(400, 'bad name');
    if (i === null) {
      if (req.method === 'GET') return send(res, 200, { have: await store.have(tag) });
      if (req.method === 'DELETE') { await store.drop(tag); return send(res, 200, { gone: true }); }
      return no(405, 'method not allowed');
    }
    if (req.method === 'GET') { const b = await store.get(tag, i); return b ? send(res, 200, b, 'application/octet-stream') : fail(res, 404, 'no such piece'); }
    if (req.method === 'DELETE') { await store.cut(tag, i); return send(res, 200, { gone: true }); }
    if (req.method !== 'PUT') return no(405, 'method not allowed');
    const size = Number(req.headers['content-length']);
    if (!Number.isSafeInteger(size) || size <= 0) return no(411, 'length required');
    if (size > LARGEST) return no(413, 'a piece is smaller than that');
    if (size > store.free()) return no(507, 'this disk is full');
    if (reading + size > 8 * LARGEST) return no(503, 'busy: try again');
    reading += size;
    try {
      const chunks = []; let n = 0;
      for await (const c of req) { n += c.length; if (n > size) throw Object.assign(new Error('larger than it was said to be'), { status: 400 }); chunks.push(c); }
      if (n !== size) return fail(res, 400, 'that is not the size it was said to be');
      return (await store.put(tag, i, Buffer.concat(chunks))) ? send(res, 201, { ok: true }) : fail(res, 409, 'already there');
    } catch (e) { if (!res.headersSent && !res.destroyed) fail(res, e.status || 500, String(e.message || e)); } finally { reading -= size; }
  };
}
