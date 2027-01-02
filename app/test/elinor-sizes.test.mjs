// the sizes Elinor is given out in, the dictionary cut by language, and the programs a browser does itself
import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import zlib from 'node:zlib'; import { createHash } from 'node:crypto';
import { SIZES, inSize } from '../native/sizes.mjs'; import { cut } from '../native/cut-dictionary.mjs'; import { TOOLS } from '../native/node/tools.mjs';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'elinor-sizes-')); test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

test('each size holds what the smaller one holds', () => {
  const F = ['data/priors/ud-parser-eng-ewt.json.gz', 'data/priors/ud-parser-deu-gsd.json.gz', 'data/priors/ud-parser-fin-finnish-tdt.json.gz', 'data/priors/time-prior.json', 'data/overviews/seeds/en.seed', 'data/overviews/seeds/de.seed', 'data/overviews/taught/en-10ffdd79bd6e.uses', 'data/overviews/seeds/fi.seed', 'data/hyperlexicon/nodes.id', 'parts/janus/package.json'], of = (z) => F.filter((f) => inSize(z, f)), [s, m, f] = Object.keys(SIZES).map(of);
  assert.ok(s.every((x) => m.includes(x)) && m.every((x) => f.includes(x)));
  assert.deepEqual(s, [F[0], F[3], F[4], F[6], F[8], F[9]]); assert.ok(m.includes(F[1]) && !m.includes(F[2]) && !m.includes(F[7])); assert.equal(f.length, F.length); assert.throws(() => inSize('huge', F[0]));
});
test('the dictionary cut by language keeps every entry of it, and is opened by the same look-up', () => {
  const rows = ['a', 'bank', 'chat', 'gift', 'zu'].map((w, i) => ({ w, e: [...(i % 2 ? [{ c: 'en', s: [w + ' in English'] }] : []), { c: 'de', s: [w + ' auf Deutsch'] }] })), from = path.join(tmp, 'a.pack'), to = path.join(tmp, 'b.pack'), parts = [Buffer.from('WSLMPACK')]; let off = 8; const chunks = [];
  for (let i = 0; i < rows.length; i += 2) { const R = rows.slice(i, i + 2), raw = Buffer.from(R.map((r) => JSON.stringify(r)).join('\n') + '\n'), b = zlib.brotliCompressSync(raw); chunks.push({ first: R[0].w, last: R.at(-1).w, sha256: createHash('sha256').update(b).digest('hex'), bytes: b.length, rawBytes: raw.length, words: R.length, off }); parts.push(b); off += b.length; }
  const ix = Buffer.from(JSON.stringify({ version: 1, chunks })), foot = Buffer.alloc(8); foot.writeUInt32LE(ix.length, 0); foot.writeUInt32LE(0x57534c31, 4); fs.writeFileSync(from, Buffer.concat([...parts, ix, foot]));
  assert.deepEqual((({ words, entries }) => ({ words, entries }))(cut(from, to, ['en'])), { words: 2, entries: 2 });
  const b = fs.readFileSync(to), n = b.readUInt32LE(b.length - 8), M = JSON.parse(b.subarray(b.length - 8 - n, b.length - 8)), got = M.chunks.flatMap((c) => { const z = b.subarray(c.off, c.off + c.bytes); assert.equal(createHash('sha256').update(z).digest('hex'), c.sha256); return zlib.brotliDecompressSync(z).toString().trim().split('\n').map((l) => JSON.parse(l)); });
  assert.deepEqual(got, rows.filter((r) => r.e.length === 2).map((r) => ({ w: r.w, e: [r.e[0]] }))); assert.deepEqual(M.languagesKept, ['en']);
});
/** a zip of files, stored or pressed */
export function zip(files) { const L = [], D = []; let at = 0; for (const [name, text, press] of files) { const raw = Buffer.from(text), z = press ? zlib.deflateRawSync(raw) : raw, n = Buffer.from(name), h = Buffer.alloc(30), d = Buffer.alloc(46); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(press ? 8 : 0, 8); h.writeUInt32LE(z.length, 18); h.writeUInt32LE(raw.length, 22); h.writeUInt16LE(n.length, 26); d.writeUInt32LE(0x02014b50, 0); d.writeUInt16LE(press ? 8 : 0, 10); d.writeUInt32LE(z.length, 20); d.writeUInt32LE(raw.length, 24); d.writeUInt16LE(n.length, 28); d.writeUInt32LE(at, 42); L.push(h, n, z); D.push(d, n); at += 30 + n.length + z.length; } const dir = Buffer.concat(D), e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(files.length, 8); e.writeUInt16LE(files.length, 10); e.writeUInt32LE(dir.length, 12); e.writeUInt32LE(at, 16); return Buffer.concat([...L, dir, e]); }
test('a Word file is its headings and paragraphs, without what was struck out', async () => {
  const x = '<w:document><w:body><w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Lease</w:t></w:r></w:p><w:p/><w:p><w:r><w:t xml:space="preserve">Dogs are </w:t></w:r><w:del><w:r><w:delText>not </w:delText></w:r></w:del><w:r><w:t>allowed &amp; welcome.</w:t></w:r></w:p></w:body></w:document>';
  for (const press of [true, false]) assert.equal((await TOOLS.textutil(['-stdin', '-stdout', '-format', 'docx', '-convert', 'html'], new Uint8Array(zip([['[Content_Types].xml', '<a/>', press], ['word/document.xml', x, press]])))).trim(), '<h1>Lease</h1>\n\n<p>Dogs are allowed &amp; welcome.</p>');
  await assert.rejects(TOOLS.textutil(['-format', 'doc'], new Uint8Array(4)));
});
test('the cipher a browser does itself gives what Node gives, in one go and bit by bit, and where the counter runs over', async () => {
  const { counter } = await import('../native/node/aes.mjs'), C = await import('node:crypto');
  for (const [n, iv] of [[0, C.randomBytes(16)], [1, C.randomBytes(16)], [16, Buffer.alloc(16)], [1000, C.randomBytes(16)], [100, Buffer.alloc(16, 255)], [100, Buffer.concat([Buffer.alloc(8, 7), Buffer.alloc(8, 255)])]]) {
    const key = C.randomBytes(32), b = C.randomBytes(n), want = C.createCipheriv('aes-256-ctr', key, iv).update(b); assert.deepEqual(Buffer.from(counter(key, iv)(b)), want); const go = counter(key, iv); assert.deepEqual(Buffer.concat([go(b.subarray(0, 7)), go(b.subarray(7, 40)), go(b.subarray(40))]), want);
  }
});
test('an index made from another reader than the one in the folder is left behind, and a hash in no release is not known', async () => {
  const fs = await import('node:fs'), os = await import('node:os'), path = await import('node:path'), { ofThisReader, published } = await import('../native/pack.mjs'), d = fs.mkdtempSync(path.join(os.tmpdir(), 'pack-')), p = path.join(d, 'data/priors'), n = 'ud-parser-eng-ewt.json.gz';
  try { fs.mkdirSync(p, { recursive: true }); fs.writeFileSync(path.join(p, n), 'abcd'); fs.utimesSync(path.join(p, n), 1000, 1000); assert.equal(ofThisReader(d, `${n}.4-1000000.ud-index-3.bin`), true); assert.equal(ofThisReader(d, `${n}.5-1000000.ud-index-3.bin`), false); assert.equal(ofThisReader(d, 'letters.ab.bin'), true);
    const a = 'a'.repeat(64), b = 'b'.repeat(64), c = 'c'.repeat(64); fs.writeFileSync(path.join(p, 'SHA256SUMS-x'), `${a}  ./x\n`); fs.writeFileSync(path.join(d, 'MANIFEST.json'), JSON.stringify({ x: { sha256: b } })); fs.writeFileSync(path.join(d, 'NOTICE.md'), c); const k = published(d, path.join(d, 'NOTICE.md')); assert.deepEqual([a, b, c].map((x) => k.has(x)), [true, true, false]);
  } finally { fs.rmSync(d, { recursive: true }); }
});
