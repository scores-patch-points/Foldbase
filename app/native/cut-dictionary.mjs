// cut-dictionary.mjs: the packed dictionary with only some languages' entries, in the same form, so the same reader opens it. node app/native/cut-dictionary.mjs <in.pack> <out.pack> en,mul,…
// A word keeps its record with the entries of those languages; a word with none of them is left out. Nothing is reworded. Words are put together until a piece is as long as the whole dictionary's pieces are (a look-up reads one).
import fs from 'node:fs'; import zlib from 'node:zlib'; import { createHash } from 'node:crypto'; import { pathToFileURL } from 'node:url';
const FOOT = 0x57534c31, K = zlib.constants;
export function cut(from, to, codes) {
  const keep = new Set(codes), fd = fs.openSync(from, 'r'), size = fs.fstatSync(fd).size, foot = Buffer.alloc(8); fs.readSync(fd, foot, 0, 8, size - 8); if (foot.readUInt32LE(4) !== FOOT) throw new Error('not a dictionary pack');
  const index = Buffer.alloc(foot.readUInt32LE(0)); fs.readSync(fd, index, 0, index.length, size - 8 - index.length); const M = JSON.parse(index), LONG = Math.max(...M.chunks.map((c) => c.rawBytes));
  const out = fs.openSync(to, 'w'), chunks = []; let off = 0, words = 0, entries = 0, held = [], long = 0; const put = (b) => { fs.writeSync(out, b); off += b.length; };
  put(Buffer.from('WSLMPACK'));
  const flush = () => { if (!held.length) return; const raw = Buffer.from(held.map((x) => x[1]).join('\n') + '\n'), b = zlib.brotliCompressSync(raw, { params: { [K.BROTLI_PARAM_QUALITY]: 9, [K.BROTLI_PARAM_LGWIN]: 24, [K.BROTLI_PARAM_SIZE_HINT]: raw.length } }); chunks.push({ first: held[0][0], last: held.at(-1)[0], sha256: createHash('sha256').update(b).digest('hex'), bytes: b.length, rawBytes: raw.length, words: held.length, off }); put(b); held = []; long = 0; };
  for (const c of M.chunks) {
    const b = Buffer.alloc(c.bytes); fs.readSync(fd, b, 0, c.bytes, c.off);
    for (const l of zlib.brotliDecompressSync(b).toString('utf8').split('\n')) { if (!l) continue; const r = JSON.parse(l), e = r.e.filter((x) => keep.has(x.c)); if (!e.length) continue; const t = e.length === r.e.length ? l : JSON.stringify({ ...r, e }); if (long + t.length > LONG) flush(); held.push([r.w, t]); long += t.length + 1; words++; entries += e.length; }
  }
  flush(); const last = Buffer.from(JSON.stringify({ ...M, chunks, words, entriesKept: entries, languagesKept: [...keep] })); put(last); foot.writeUInt32LE(last.length, 0); put(foot); fs.closeSync(out); fs.closeSync(fd); return { words, entries, bytes: off, chunks: chunks.length };
}
if (process.argv[1] && fs.existsSync(process.argv[1]) && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) { const [a, b, c] = process.argv.slice(2); if (!c) { console.error('node app/native/cut-dictionary.mjs <in.pack> <out.pack> en,mul'); process.exit(2); } console.log(JSON.stringify(cut(a, b, c.split(',')))); }
