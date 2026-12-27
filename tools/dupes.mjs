#!/usr/bin/env node
// dupes.mjs: how many bytes under a folder are repeated. Reads only. node tools/dupes.mjs <folder>
//   whole files   the same content under more than one name
//   pieces        runs of the same bytes inside different files (cut where the content says, so a shift does not hide them)
// Typed gap: the piece sizes (256 KB to 4 MB, about 1 MB) are typed in. Re-encoded video shares no bytes and is not seen here.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { cutAt, MAX } from '../app/hyphae/pieces.mjs';

/** the pieces of one file: fn(bytes) for each */
export function pieces(file, fn) {
  const fd = fs.openSync(file, 'r'), buf = Buffer.alloc(MAX);
  try {
    for (let have = 0; ;) {
      for (let n; have < MAX && (n = fs.readSync(fd, buf, have, MAX - have, null)) > 0;) have += n;
      if (!have) return;
      const end = cutAt(buf, have);
      fn(buf.subarray(0, end));
      buf.copy(buf, 0, end, have); have -= end;
    }
  } finally { fs.closeSync(fd); }
}

export function measure(root, log = () => {}) {
  const seen = new Set(), files = new Map(), pairs = new Map(), where = [], unread = [];
  let total = 0, whole = 0, inPieces = 0, told = Date.now();
  const walk = (dir) => {
    let here; try { here = fs.readdirSync(dir, { withFileTypes: true }); } catch { unread.push(dir); return; }
    for (const e of here.sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p); else if (e.isFile()) one(p);
    }
  };
  const one = (p) => {
    const all = crypto.createHash('sha256'), me = where.push(p) - 1, shared = new Map();
    let size = 0, again = 0;
    try {
      pieces(p, (b) => {
        all.update(b); size += b.length;
        const k = crypto.createHash('sha256').update(b).digest('base64');
        const first = files.get(k);
        if (first === undefined) files.set(k, me); else { again += b.length; if (first !== me) shared.set(first, (shared.get(first) || 0) + b.length); }
      });
    } catch { unread.push(p); return; }
    total += size;
    const h = all.digest('base64');
    if (size && seen.has(h)) whole += size; else { seen.add(h); inPieces += again; for (const [f, n] of shared) pairs.set(`${f} ${me}`, n); }
    if (Date.now() - told > 10000) { told = Date.now(); log(`${(total / 1e9).toFixed(1)} GB read`); }
  };
  walk(root);
  const top = [...pairs].sort((a, b) => b[1] - a[1]).slice(0, 15).map(([k, n]) => { const [a, b] = k.split(' ').map(Number); return { bytes: n, a: where[a], b: where[b] }; });
  return { total, whole, pieces: inPieces, top, unread };
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const r = measure(process.argv[2], console.log), gb = (n) => `${(n / 1e9).toFixed(2)} GB`;
  console.log(`read ${gb(r.total)}\nrepeated as whole files: ${gb(r.whole)}\nrepeated as pieces of otherwise different files: ${gb(r.pieces)}`);
  for (const t of r.top) console.log(`  ${gb(t.bytes)} shared: ${t.a}  |  ${t.b}`);
  if (r.unread.length) console.log(`could not read ${r.unread.length}, first: ${r.unread[0]}`);
}
