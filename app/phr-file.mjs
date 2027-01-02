// phr-file.mjs: one file that is always in flux (.phr), standing in for the folder a sealed drive is kept in (tools/seal-drive.mjs): its log, its keys and its pieces, each a record in the file. Node only.
// What is put in here is locked already (engine.mjs, bulk): this file knows names, lengths and places, and nothing of what they hold.
//   sector 0   'PHR2' and a line of JSON: { v, id }          sector 1   who has it open
//   then records, one after another, each a whole number of sectors: a head (one sector), then its bytes
// A record is LIVE or FREE. Nothing live is ever written over: a new one goes into free room or at the end, and counts only once its head is written, which is one sector and so is there whole or not at all.
// After a break: a head that is not whole is skipped to the next one that is, and that stretch is free room. Two with one name: the later one counts.
// (A `.phr` beginning with 'PHR1' is the other kind: a copy made once, for carrying, app/portable/phr.mjs.)
import fs from 'node:fs';
import { crc32 as quick } from 'node:zlib';
import { enc, dec } from './fs-backend.mjs';
import { runs } from './bulk-places.mjs';

const SECTOR = 512, START = 2 * SECTOR, MAGIC = 0x72524850, LIVE = 1, FREE = 0, SMALL = 64 * 1024;   // typed gap: up to SMALL a record is written in one go and proved by its sum when the file is opened
const TABLE = Int32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? n >>> 1 ^ 0xedb88320 : n >>> 1; return n; });
const crc = quick || ((b) => { let c = -1; for (let i = 0; i < b.length; i++) c = TABLE[(c ^ b[i]) & 255] ^ c >>> 8; return (c ^ -1) >>> 0; });
const over = (e) => (e.over ? e : Object.assign(new Error(`the .phr: ${e.message}`), { over: true, say: e.code === 'ENOSPC' ? 'the disk the .phr is on is full' : `the .phr: ${e.message}` }));
const full = (b) => (b.length % SECTOR ? Buffer.concat([b, Buffer.alloc(SECTOR - b.length % SECTOR)]) : b);   // to the end of its last sector
const sectors = (bytes) => 1 + Math.ceil(bytes / SECTOR);

/** is this one of them: an existing live file, or a name one will be made under */
export function isPhr(p) { try { const s = fs.statSync(p); if (!s.isFile()) return false; } catch { return /\.phr$/i.test(p); } return kindOf(p) !== 'PHR1'; }   // regex-ok: a file's ending
export function kindOf(p) { const fd = fs.openSync(p, 'r'); try { const b = Buffer.alloc(4); fs.readSync(fd, b, 0, 4, 0); return b.toString('latin1'); } finally { fs.closeSync(fd); } }
/** what the file says of itself, without opening it -> { v, id } */
export function cardOf(p) { const fd = fs.openSync(p, 'r'); try { const b = Buffer.alloc(SECTOR); fs.readSync(fd, b, 0, SECTOR, 0); return b.subarray(0, 4).toString('latin1') === 'PHR2' ? JSON.parse(b.subarray(4).toString('utf8').split('\n')[0]) : null; } catch { return null; } finally { fs.closeSync(fd); } }
const sector = (text) => { const b = Buffer.alloc(SECTOR); if (b.write(text) < Buffer.byteLength(text)) throw new Error('too long for its sector'); return b; };
export const holder = {
  read(p) { try { const fd = fs.openSync(p, 'r'); try { const b = Buffer.alloc(SECTOR); fs.readSync(fd, b, 0, SECTOR, SECTOR); return JSON.parse(b.toString('utf8').split('\0')[0]); } finally { fs.closeSync(fd); } } catch { return null; } },
  write(p, who) { const fd = fs.openSync(p, 'r+'); try { fs.writeSync(fd, sector(who ? JSON.stringify(who) : ''), 0, SECTOR, SECTOR); } finally { fs.closeSync(fd); } },
};
/** an empty one. Never over something that is there */
export function makePhr(p, id) { const fd = fs.openSync(p, 'wx', 0o600); try { fs.writeSync(fd, sector(`PHR2${JSON.stringify({ v: 2, id })}\n`), 0, SECTOR, 0); fs.writeSync(fd, sector(''), 0, SECTOR, SECTOR); fs.fsyncSync(fd); } finally { fs.closeSync(fd); } }

const head = (state, n, key = '', bytes = null, turn = 0) => {
  const b = Buffer.alloc(SECTOR), k = Buffer.from(key); if (k.length > SECTOR - 40) throw new Error('a name too long for a .phr');
  b.writeUInt32LE(MAGIC, 0); b.writeUInt8(state, 4); b.writeUInt16LE(k.length, 6); b.writeUInt32LE(n, 8); b.writeUInt32LE(bytes?.length || 0, 12); b.writeDoubleLE(turn, 16); b.writeUInt32LE(bytes ? crc(bytes) : 0, 24); k.copy(b, 32);
  b.writeUInt32LE(crc(b.subarray(0, SECTOR - 4)), SECTOR - 4); return b;
};
const parse = (b) => { if (b.readUInt32LE(0) !== MAGIC || b.readUInt32LE(SECTOR - 4) !== crc(b.subarray(0, SECTOR - 4))) return null; const k = b.readUInt16LE(6); return { live: b[4] === LIVE, n: b.readUInt32LE(8), size: b.readUInt32LE(12), turn: b.readDoubleLE(16), sum: b.readUInt32LE(24), key: b.toString('utf8', 32, 32 + k) }; };

/** open it. -> { place, backend(name), tidy, sizes, close } */
export function openPhr(p) {
  const fd = fs.openSync(p, 'r+'), have = new Map(), groups = new Map(); let free = [], turn = 0, end, mended = 0, damaged = [];   // free: { at, n }, by place, never two that touch
  const read = (at, n) => { const b = Buffer.allocUnsafe(n); let got = 0; while (got < n) { const r = fs.readSync(fd, b, got, n - got, at + got); if (!r) break; got += r; } return got === n ? b : null; };
  const write = (b, at) => { for (let o = 0; o < b.length;) o += fs.writeSync(fd, b, o, b.length - o, at + o); };
  let unsure = false;   // something was marked free and the disk may not know it yet: until it does, nothing is written there
  const sync = () => { fs.fsyncSync(fd); unsure = false; }, later = (b, at) => new Promise((ok, no) => { const go = (o) => fs.write(fd, b, o, b.length - o, at + o, (e, n) => (e ? no(e) : o + n < b.length ? go(o + n) : ok())); go(0); }), synced = () => new Promise((ok, no) => fs.fsync(fd, (e) => (e ? no(e) : ok())));
  const group = (key) => key.slice(0, key.lastIndexOf('/')), index = (key, r) => { have.set(key, r); const g = group(key); (groups.get(g) || groups.set(g, new Set()).get(g)).add(key); }, unindex = (key) => { have.delete(key); const g = group(key), s = groups.get(g); s?.delete(key); if (!s?.size) groups.delete(g); };
  /** this stretch is free: joined to what is free on both sides; at the end of the file it is given back to the disk */
  const release = (at, n) => {
    let i = 0, j = free.length; while (i < j) { const m = (i + j) >> 1; if (free[m].at < at) i = m + 1; else j = m; }
    const before = free[i - 1], after = free[i]; let f = { at, n };
    if (before && before.at + before.n * SECTOR === at) { f = before; f.n += n; i--; } else free.splice(i, 0, f);
    if (after && f.at + f.n * SECTOR === after.at) { f.n += after.n; free.splice(i + 1, 1); }
    write(head(FREE, f.n), f.at); unsure = true;
    if (f.at + f.n * SECTOR === end) { free.splice(i, 1); end = f.at; fs.ftruncateSync(fd, end); }
  };
  /** room for n sectors: the smallest free stretch it fits in, before `under`; or at the end. What is left of a stretch says so itself before it counts */
  const room = (n, under = Infinity) => {
    let best = -1; for (let i = 0; i < free.length && free[i].at < under; i++) if (free[i].n >= n && (best < 0 || free[i].n < free[best].n)) best = i;
    if (best >= 0) { if (unsure) sync(); const f = free[best]; if (f.n === n) free.splice(best, 1); else { write(head(FREE, f.n - n), f.at + n * SECTOR); free[best] = { at: f.at + n * SECTOR, n: f.n - n }; } return f.at; }
    if (under !== Infinity) return -1;
    const at = end; end += n * SECTOR; write(head(FREE, n), at); return at;
  };
  const counts = (key, at, b, t) => { const was = have.get(key); index(key, { at, n: sectors(b.length), size: b.length, turn: t }); if (was) release(was.at, was.n); };
  const take = (key) => { const r = have.get(key); if (!r) return null; const b = read(r.at + SECTOR, r.size); if (!b) throw new Error(`${key} is cut short`); return b; };
  const putNow = (key, b) => { const t = ++turn, n = sectors(b.length), h = head(LIVE, n, key, b, t), at = room(n); if (b.length > SMALL) { write(full(b), at + SECTOR); sync(); write(h, at); } else write(Buffer.concat([h, full(b)]), at); sync(); counts(key, at, b, t); };
  const drop = (key) => { const r = have.get(key); if (r) { unindex(key); release(r.at, r.n); } };

  end = fs.fstatSync(fd).size;
  try {
    if (read(0, 4)?.toString('latin1') !== 'PHR2') throw new Error('that is not a live .phr file');
    const all = [], holes = [];
    for (let at = START; at < end;) {
      const b = read(at, SECTOR), h = b && parse(b), whole = h && h.n > 0 && (!h.live || sectors(h.size) === h.n) && at + h.n * SECTOR <= end;
      if (!whole) { const from = at; do at += SECTOR; while (at < end && !(at + SECTOR <= end && parse(read(at, SECTOR)))); if (at > end) at = end; holes.push({ at: from, n: Math.ceil((at - from) / SECTOR) }); mended++; continue; }
      if (h.live && h.size <= SMALL && crc(read(at + SECTOR, h.size)) !== h.sum) { damaged.push(h.key); h.live = false; }
      (h.live ? all : holes).push({ ...h, at }); at += h.n * SECTOR;
    }
    end = START + Math.ceil((end - START) / SECTOR) * SECTOR;
    for (const r of all.sort((a, b) => a.turn - b.turn)) { const was = have.get(r.key); if (was) holes.push(was); index(r.key, { at: r.at, n: r.n, size: r.size, turn: r.turn }); turn = Math.max(turn, r.turn); }
    for (const h of holes.sort((a, b) => a.at - b.at)) release(h.at, h.n);
  } catch (e) { fs.closeSync(fd); throw over(e); }

  /** kept under this name, without holding up the rest meanwhile. A small one goes in one write and is proved by its sum; a larger one counts only once all of it is on the disk */
  const lay = async (key, b) => {
    const t = ++turn, n = sectors(b.length), h = head(LIVE, n, key, b, t), at = room(n);
    try { if (b.length <= SMALL) await later(Buffer.concat([h, full(b)]), at); else { await later(full(b), at + SECTOR); await synced(); await later(h, at); } await synced(); } catch (e) { try { release(at, n); } catch { /* the disk is gone, and it counts as free there already */ } throw e; }
    counts(key, at, b, t);
  };
  const inGroup = (g) => [...(groups.get(g) || [])];
  const place = {
    /** writing past this computer's memory is not done here: what is read back may come from memory, and is not said to come from the disk */
    get direct() { return false; }, set direct(on) { if (on) place.plainly++; }, plainly: 0,
    async put(tag, i, bytes) { try { await lay(`pieces/${tag}/${i}`, Buffer.from(bytes)); } catch (e) { throw over(e); } },
    async get(tag, i) { try { const b = take(`pieces/${tag}/${i}`); return b && new Uint8Array(b); } catch (e) { throw over(e); } },
    async have(tag) { return runs(inGroup(`pieces/${tag}`).map((k) => Number(k.slice(k.lastIndexOf('/') + 1)))); },
    async cut(tag, i) { try { drop(`pieces/${tag}/${i}`); } catch (e) { throw over(e); } },
    async drop(tag) { try { for (const k of inGroup(`pieces/${tag}`)) drop(k); } catch (e) { throw over(e); } },
  };
  /** the same as fs-backend.mjs, in here */
  const backend = (name) => {
    const chunk = (s, seq) => `${name}/chunks/${s}/${seq}`, meta = (k) => `${name}/meta/${k}`, get = (k) => { const b = take(k); return b ? dec(b.toString('utf8')) : undefined; }, put = (k, v) => { try { putNow(k, Buffer.from(enc(v))); } catch (e) { throw over(e); } };
    return {
      kind: 'phr',
      async streams() { const at = `${name}/chunks/`; return [...groups.keys()].filter((g) => g.startsWith(at)).map((g) => g.slice(at.length)); },
      async chunks(s, from = 1) { return inGroup(`${name}/chunks/${s}`).map((k) => Number(k.slice(k.lastIndexOf('/') + 1))).filter((n) => Number.isInteger(n) && n >= from).sort((a, b) => a - b).map((seq) => ({ seq, record: get(chunk(s, seq)) })); },
      async putChunk(s, seq, record, { replace = false } = {}) { const k = chunk(s, seq); if (have.has(k) && !replace) throw Object.assign(new Error(`chunk ${seq} of ${s} already exists`), { code: 'EXISTS' }); put(k, record); },
      async getMeta(k) { return get(meta(k)); },
      async getOrCreateMeta(k, make) { if (have.has(meta(k))) return get(meta(k)); const v = await make(); put(meta(k), v); return v; },
      async putMeta(k, v) { put(meta(k), v); },
    };
  };
  /** the journal of a drive in use (hyphae/soon.mjs), in here: each time it is made safe is a record of its own, read back in order up to the first that is not there */
  const journal = {
    all: () => [...groups.keys()].filter((g) => g.startsWith('soon/')).map((g) => Number(g.slice(5))).sort((a, b) => a - b),
    read(n) { const out = []; for (let i = 0, b; (b = take(`soon/${n}/${i}`)); i++) out.push(b); return Buffer.concat(out); },
    async make(n, first) { let i = 0; const add = async (b) => { try { await lay(`soon/${n}/${i}`, b); i++; } catch (e) { throw over(e); } }; await add(first); return { add, close: async () => {} }; },
    drop(n) { for (const k of inGroup(`soon/${n}`)) drop(k); },
  };
  const spare = () => free.reduce((n, f) => n + f.n * SECTOR, 0);
  return {
    place, backend, journal, mended, damaged, has: (key) => have.has(key),
    sizes: () => ({ file: end, free: spare(), records: have.size }),
    /** bring what lies last into the free room before it, and give the end back. Each is written and read back before the old one is let go. -> bytes given back */
    async tidy(awake = () => false) {
      const was = end;
      for (const [key, r] of [...have].sort((a, b) => b[1].at - a[1].at)) {
        if (awake() || !free.length) break; if (have.get(key) !== r) continue;
        const b = take(key), t = ++turn, h = head(LIVE, r.n, key, b, t), at = room(r.n, r.at); if (at < 0) continue;
        write(full(b), at + SECTOR); sync(); if (crc(read(at + SECTOR, r.size)) !== crc(b)) throw over(new Error('what was moved did not come back as it was')); write(h, at); sync(); counts(key, at, b, t);
        await new Promise((ok) => setImmediate(ok));
      }
      return was - end;
    },
    close() { fs.closeSync(fd); },
  };
}
