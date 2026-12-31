// relay-disk.mjs: what a relay holds (relay.mjs), kept in a folder so that a restart loses nothing. One file for each box, named by the box, only ever added to: a put is a record at its end, written before the
// sender is told it is kept. Erasing a box removes its file; taking one object out writes the file anew beside the old one and swaps them. A record cut off by a stop is dropped, and the rest stands.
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
    try { for (let n = 0; n < bytes.length;) n += fs.writeSync(f, bytes, n); fs.fsyncSync(f); } catch (e) { try { fs.ftruncateSync(f, was); } catch { /* the reader drops it */ } throw e; } finally { fs.closeSync(f); }
  };
  return {
    /** every box kept: [{ box, objects: Map(name -> bytes), hidden: Set(name), last }] */
    load() {
      const all = [];
      for (const box of fs.readdirSync(dir)) {
        if (box.endsWith('.new')) { fs.rmSync(path.join(dir, box), { force: true }); continue; }   // a swap that a stop cut off
        if (!BOX.test(box)) continue;
        const b = fs.readFileSync(at(box)), objects = new Map(), hidden = new Set(); let i = 0;
        while (i + HEAD <= b.length) {
          const n = b.readUInt32BE(i + 1), size = b.readUInt32BE(i + 5), end = i + HEAD + n + size; if (end > b.length) break;
          const name = b.toString('utf8', i + HEAD, i + HEAD + n);
          if (!objects.has(name)) { objects.set(name, Buffer.from(b.subarray(i + HEAD + n, end))); if (b[i]) hidden.add(name); }
          i = end;
        }
        if (i < b.length) { warn(`a record cut off at the end of a box was dropped (${b.length - i} bytes)`); fs.truncateSync(at(box), i); }
        if (objects.size) all.push({ box, objects, hidden, last: fs.statSync(at(box)).mtimeMs }); else fs.rmSync(at(box), { force: true });
      }
      return all;
    },
    /** throws when it could not be kept: then the sender is not told that it was */
    put(box, name, bytes) { add(box, record(name, bytes, false)); },
    /** the box as it is now, in place of what the file says */
    rewrite(box, objects, hidden = new Set()) {
      if (!objects.size) return this.drop(box);
      const tmp = `${at(box)}.new`, f = fs.openSync(tmp, 'w', 0o600);
      try { for (const [name, bytes] of objects) { const r = record(name, bytes, hidden.has(name)); for (let n = 0; n < r.length;) n += fs.writeSync(f, r, n); } fs.fsyncSync(f); } finally { fs.closeSync(f); }
      fs.renameSync(tmp, at(box));
    },
    drop(box) { seen.delete(box); fs.rmSync(at(box), { force: true }); },
    touch(box, t) {
      if (t - (seen.get(box) || 0) < SEEN_MS) return; seen.set(box, t);
      try { fs.utimesSync(at(box), new Date(t), new Date(t)); } catch { /* not kept yet */ }
    },
  };
}
