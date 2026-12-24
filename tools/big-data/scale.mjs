// scale.mjs: what a very large store does to one device's log, piece bookkeeping and memory. SIMULATED: the index of N terabytes is built and used; no terabytes are read, sent or written.
//   node --expose-gc tools/big-data/scale.mjs one <TB>          one file of that size
//   node --expose-gc tools/big-data/scale.mjs photos <files>    that many files of 5 MB
//   node --expose-gc tools/big-data/scale.mjs folder <files>    that many files of 5 MB in one big folder: for the person who has it, and for somebody in the space who never opens it
//   node --expose-gc tools/big-data/scale.mjs oldlist <pieces>  the list of pieces the small lane writes for a file, for comparison
import { spaceWith, account } from '../../app/test/bulk-standins.mjs';
import { runs } from '../../app/bulk-places.mjs';
import { LANES } from '../../app/limits.mjs';

const [, , what, n = '1'] = process.argv, mb = (x) => `${(x / 1e6).toFixed(1)} MB`;
const heap = () => { globalThis.gc?.(); return process.memoryUsage().heapUsed; };
const cpu = () => { const c = process.cpuUsage(); return (c.user + c.system) / 1000; };   // processor time, not the clock: the machine this is run on is shared
const time = async (name, f) => { const t = cpu(), v = await f(); console.log(`${name}: ${(cpu() - t).toFixed(1)} ms`); return v; };
const hash = (i) => i.toString(16).padStart(64, '0'), id = 'b:0123456789abcdef';
const entry = (i, size, big = {}) => ({ ws: 'w', hash: hash(i + 1), name: `IMG_${i}.jpg`, size, type: 'image/jpeg', at: 'Today', big: { v: 1, step: LANES.piece, k: hash(1e9 + Math.floor(i / 500)), fp: hash(i).slice(32), at: [{ id, kind: 'dropbox', label: 'Dropbox' }], ...big } });

if (what === 'one') {
  const size = Number(n) * 1e12, pieces = Math.ceil(size / LANES.piece), a = account(), h0 = heap(), S = await spaceWith({ a });
  console.log(`${n} TB in one file: ${pieces.toLocaleString()} pieces of ${mb(LANES.piece)}`);
  S.append('file+', entry(0, size, { at: [] })); console.log(`the log: 1 entry of ${JSON.stringify(entry(0, size)).length} bytes, and 1 for each copy`); console.log(`memory for the space and the file: ${mb(heap() - h0)}`);
  await time('where it stands, in words', () => S.big.standing(hash(1)));
  const all = Array.from({ length: pieces }, (_, i) => i), h1 = heap(); let r; await time('a place\'s list of its pieces, made into runs', () => { r = runs(all); }); console.log(`runs: ${r.length}; the numbers themselves, while it is made: ${mb(heap() - h1 + pieces * 8)}`);
  S.close();
} else if (what === 'photos') {
  const N = Number(n), a = account(), S = await spaceWith({ a }), h0 = heap();
  const t = cpu(); let at = t; for (let i = 0; i < N; i++) { S.append('file+', entry(i, 5e6)); if ((i + 1) % Math.ceil(N / 4) === 0) { const now = cpu(); console.log(`  ${i + 1} files: the last quarter took ${((now - at) / Math.ceil(N / 4)).toFixed(3)} ms a file`); at = cpu(); await new Promise((r) => setTimeout(r)); } }
  console.log(`${N.toLocaleString()} files (${(N * 5e6 / 1e12).toFixed(2)} TB): written in ${((cpu() - t) / 1000).toFixed(1)} s`);
  await time('signed and saved', () => S.settle()); console.log(`memory for the log: ${mb(heap() - h0)} (${Math.round((heap() - h0) / N)} bytes a file)`);
  await time('the index of large files, first time', () => S.big.files().length); await time('the index, once one more is added', () => { S.append('file+', entry(N, 5e6)); return S.big.info(hash(N + 1)); });
  await time('where each file not here stands (the Files list asks this)', () => Object.keys(S.fileStates()).length); await time('holdings', () => S.holdings().files); await time('a listing for the screen (space.files)', () => S.files().length);
  await S.share({ routes: ['memory:a'] }).catch((e) => console.log(`not shared: ${e.message}`));
  S.close();
} else if (what === 'folder') {
  // the pieces of files are not kept (only that they were put); the list, its record and its table are, on disk, as a place would keep them, so that they do not count as this device's memory. Pieces are 1 byte here: what is
  // measured is the list. `most` is the highest heap seen, after a collection, while files were being added.
  const { startRelay } = await import('../../app/relay.mjs'), fs = await import('node:fs'), os = await import('node:os'), path = await import('node:path');
  const N = Number(n), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'big-folder-')), relay = await startRelay(), a = { ranges: new Map(), index: 0, indexPuts: 0, puts: 0, gets: 0 };
  const open = () => ({
    async put(tag, i, b) { a.puts++; if (b.length < 200) { const l = a.ranges.get(tag); if (!l) a.ranges.set(tag, [i, i, b]); else { l[1] = Math.max(l[1], i); l[2] = b; } return; } a.index += b.length; a.indexPuts++; fs.mkdirSync(path.join(dir, tag), { recursive: true }); fs.writeFileSync(path.join(dir, tag, String(i)), b); },
    async get(tag, i) { a.gets++; const l = a.ranges.get(tag); if (l) return i === l[1] ? l[2] : null; try { return new Uint8Array(fs.readFileSync(path.join(dir, tag, String(i)))); } catch (e) { return null; } },
    async have(tag) { const l = a.ranges.get(tag); if (l) return [[l[0], l[1]]]; try { return runs(fs.readdirSync(path.join(dir, tag)).map(Number)); } catch (e) { return []; } },
    async cut(tag, i) { fs.rmSync(path.join(dir, tag, String(i)), { force: true }); }, async drop(tag) { fs.rmSync(path.join(dir, tag), { recursive: true, force: true }); a.ranges.delete(tag); },
  });
  try {
    const mk = (extra = {}) => spaceWith({}, extra, { open, limits: { piece: 4096 } }), A = await mk(), J = await mk({ join: await A.share({ routes: [`relay:${relay.url}`] }) }), at = await A.big.addPlace({ kind: 'folder', config: { ref: 'x' } });
    const pass = async (S) => { const t = cpu(); for (let i = 0; i < 5; i++) await S.syncOnce(); return (cpu() - t) / 5; };
    for (let i = 0; i < 3; i++) { await A.syncOnce(); await J.syncOnce(); } const idle0 = await pass(J), log0 = J.viewAll().length;
    const id = await A.bigFolders.create({ name: 'Photos', ws: 'w', at }), h0 = heap(); let most = h0, i = 0;
    async function* source() { for (; i < N; i++) { if (i % 20_000 === 0) most = Math.max(most, heap()); yield { path: `${String(Math.floor(i / 2000)).padStart(4, '0')}/IMG_${String(i).padStart(7, '0')}.jpg`, file: { size: 1, lastModified: 1.7e12 + i, type: 'image/jpeg', slice: () => ({ arrayBuffer: async () => new ArrayBuffer(1) }) } }; } }
    const t = cpu(); await A.bigFolders.add(id, source()); console.log(`${N.toLocaleString()} files put in: ${((cpu() - t) / 1000).toFixed(1)} s of processor (${((cpu() - t) / N).toFixed(3)} ms a file)`);
    console.log(`owner's memory while adding: ${mb(most - h0)} at most; after, with the screen closed: ${(A.bigFolders.forget(), mb(heap() - h0))}`); console.log(`written of the list: ${mb(a.index)} in ${a.indexPuts} objects; kept: ${mb(fs.readdirSync(dir).reduce((s, d) => s + fs.readdirSync(path.join(dir, d)).reduce((x, f) => x + fs.statSync(path.join(dir, d, f)).size, 0), 0))}`);
    a.gets = 0; await time('opened by the owner: the first screen', () => A.bigFolders.list(id)); console.log(`  ${a.gets} objects fetched`); a.gets = 0; await time('a screen in the middle', () => A.bigFolders.list(id, String(Math.floor(N / 4000)).padStart(4, '0'), { fresh: false })); console.log(`  ${a.gets} objects fetched`);
    if (N <= 100_000 || process.env.ALL) { await time('a word looked for in all of it', () => A.bigFolders.find(id, 'nothing like this')); }
    A.bigFolders.forget(); a.gets = 0; for (let k = 0; k < 3; k++) { await A.syncOnce(); await J.syncOnce(); }
    console.log(`somebody who never opens it: ${J.viewAll().length - log0} entries (${JSON.stringify(J.viewAll().filter((e) => e.op.startsWith('bigfolder')).map((e) => e.body)).length} bytes), ${a.gets} objects fetched from the storage, sees "${J.bigFolders.all()[0].name}, ${J.bigFolders.all()[0].files.toLocaleString()} files"`);
    console.log(`  a sync pass: ${idle0.toFixed(1)} ms before, ${(await pass(J)).toFixed(1)} ms after; the line itself: `); await time('  drawn', () => J.bigFolders.all());
    A.close(); J.close(); console.log(`  parts of the list in its memory: ${J.bigFolders.held().parts}`);
  } finally { await relay.close(); fs.rmSync(dir, { recursive: true, force: true }); }
} else if (what === 'member') {
  // what the same files cost somebody else in the space, each way: a space of its own with the entries such a folder puts in the log, or the entries the files put there on their own
  const N = Number(n), way = process.argv[4] || 'folder', S = await spaceWith({}), h0 = heap(), id = 'a'.repeat(32), t = cpu();
  if (way === 'folder') { S.append('bigfolder+', { id, ws: 'w', name: 'Photos', k: hash(1), step: LANES.piece, at: [{ id: 'b:0123456789abcdef', kind: 'folder', label: 'the folder Photos' }] }); S.append('bigfolder=', { id, shelf: '0'.repeat(16) }); S.append('bigfolder=', { id, files: N, size: N * 5e6, h: { ['0'.repeat(16)]: 9 } }); } else for (let i = 0; i < N; i++) S.append('file+', entry(i, 5e6));
  await S.settle(); console.log(`${N.toLocaleString()} files as ${way === 'folder' ? 'a big folder' : 'files on their own'}: ${S.viewAll().length} entries, ${((heap() - h0) / 1e6).toFixed(2)} MB, ${(cpu() - t).toFixed(0)} ms`); S.close();
} else if (what === 'oldlist') {
  const pieces = Number(n), t = cpu(), names = Array.from({ length: pieces }, (_, i) => `blob/${hash(i)}`), json = JSON.stringify({ size: 1, pieces: names });
  console.log(`a list naming ${pieces.toLocaleString()} pieces: ${mb(json.length)}, ${((cpu() - t)).toFixed(0)} ms to make, and it is read whole before the first byte`);
  console.log(`a listing of them every 2.5 s, as the small lane asks its places: ${mb(json.length)} each time`);
}
