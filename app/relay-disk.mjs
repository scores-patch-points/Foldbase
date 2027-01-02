// relay-disk.mjs: what a relay holds (relay.mjs), kept in a folder so that a restart loses nothing. One file for each box, named by the box, only ever added to: a put is a record at its end, written before the
// sender is told it is kept. Erasing a box removes its file; taking one object out writes the file anew beside the old one and swaps them. A record cut off by a stop is dropped, and the rest stands.
// THE BYTES ARE NOT IN MEMORY: what the relay is given for an object is where it lies ({ box, pos, length }), and `read` fetches it when somebody asks. So what a relay can hold is a matter of its disk.
// It holds what the relay holds and no more: sealed bytes, their names, a fingerprint of a pass. When a box was last used is the file's own time.
import fs from 'node:fs';
import path from 'node:path';

const BOX = /^[0-9a-f]{64}$/, HEAD = 9;   // regex-ok: an id. A record: hidden (1 byte), length of the name (4), length of the bytes (4), the name, the bytes
const SEEN_MS = 60 * 60 * 1000;   // typed gap: hand-set. How often a box that is only read has its time written down

const record = (name, bytes, hidden) => {
  const n = Buffer.from(name), head = Buffer.alloc(HEAD);
  head[0] = hidden ? 1 : 0; head.writeUInt32BE(n.length, 1); head.writeUInt32BE(bytes.length, 5);
  return Buffer.concat([head, n, bytes]);
};

export function relayDisk(dir, { warn = console.warn } = {}) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const at = (box) => path.join(dir, box), seen = new Map();
  /** all of it to the file, or none: a disk that fills half way leaves the file as it was */
  const add = (box, bytes) => {
    const f = fs.openSync(at(box), 'a', 0o600), was = fs.fstatSync(f).size;
    try { for (let n = 0; n < bytes.length;) n += fs.writeSync(f, bytes, n); fs.fsyncSync(f); return was; } catch (e) { try { fs.ftruncateSync(f, was); } catch { /* the reader drops it */ } throw e; } finally { fs.closeSync(f); }
  };
  const from = (f, pos, length) => { const b = Buffer.alloc(length); let n = 0; while (n < length) { const k = fs.readSync(f, b, n, length - n, pos + n); if (!k) break; n += k; } return n === length ? b : b.subarray(0, n); };
  /** the bytes of an object as `put` and `load` give it, or the bytes themselves */
  const read = (v) => { if (Buffer.isBuffer(v)) return v; const f = fs.openSync(at(v.box), 'r'); try { return from(f, v.pos, v.length); } finally { fs.closeSync(f); } };
  return {
    read,
    /** every box kept: [{ box, objects: Map(name -> { box, pos, length }), hidden: Set(name), last }]. Only the heads and the names are read */
    load() {
      const all = [];
      for (const box of fs.readdirSync(dir)) {
        if (box.endsWith('.new')) { fs.rmSync(path.join(dir, box), { force: true }); continue; }   // a swap that a stop cut off
        if (!BOX.test(box)) continue;
        const objects = new Map(), hidden = new Set(), f = fs.openSync(at(box), 'r'), whole = fs.fstatSync(f).size; let i = 0;
        try {
          while (i + HEAD <= whole) {
            const b = from(f, i, HEAD), n = b.readUInt32BE(1), length = b.readUInt32BE(5), pos = i + HEAD + n, end = pos + length; if (end > whole) break;
            const name = from(f, i + HEAD, n).toString('utf8');
            if (!objects.has(name)) { objects.set(name, { box, pos, length }); if (b[0]) hidden.add(name); }
            i = end;
          }
        } finally { fs.closeSync(f); }
        if (i < whole) { warn(`a record cut off at the end of a box was dropped (${whole - i} bytes)`); fs.truncateSync(at(box), i); }
        if (objects.size) all.push({ box, objects, hidden, last: fs.statSync(at(box)).mtimeMs }); else fs.rmSync(at(box), { force: true });
      }
      return all;
    },
    /** -> where it lies. Throws when it could not be kept: then the sender is not told that it was */
    put(box, name, bytes) { const r = record(name, bytes, false); return { box, pos: add(box, r) + r.length - bytes.length, length: bytes.length }; },
    /** the box as it is now, in place of what the file says */
    rewrite(box, objects, hidden = new Set()) {
      if (!objects.size) return this.drop(box);
      const tmp = `${at(box)}.new`, f = fs.openSync(tmp, 'w', 0o600), moved = []; let pos = 0;
      try { for (const [name, v] of objects) { const bytes = read(v), r = record(name, bytes, hidden.has(name)); for (let n = 0; n < r.length;) n += fs.writeSync(f, r, n); pos += r.length; moved.push([v, pos - bytes.length]); } fs.fsyncSync(f); } finally { fs.closeSync(f); }
      fs.renameSync(tmp, at(box)); for (const [v, p] of moved) if (!Buffer.isBuffer(v)) v.pos = p;   // only now: until the swap the old file stood
    },
    drop(box) { seen.delete(box); fs.rmSync(at(box), { force: true }); },
    touch(box, t) {
      if (t - (seen.get(box) || 0) < SEEN_MS) return; seen.set(box, t);
      try { fs.utimesSync(at(box), new Date(t), new Date(t)); } catch { /* not kept yet */ }
    },
  };
}
