// scale.mjs: what a very large store does to one device's log, piece bookkeeping and memory. SIMULATED: the index of N terabytes is built and used; no terabytes are read, sent or written.
//   node --expose-gc tools/big-data/scale.mjs one <TB>          one file of that size
//   node --expose-gc tools/big-data/scale.mjs photos <files>    that many files of 5 MB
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
} else if (what === 'oldlist') {
  const pieces = Number(n), t = cpu(), names = Array.from({ length: pieces }, (_, i) => `blob/${hash(i)}`), json = JSON.stringify({ size: 1, pieces: names });
  console.log(`a list naming ${pieces.toLocaleString()} pieces: ${mb(json.length)}, ${((cpu() - t)).toFixed(0)} ms to make, and it is read whole before the first byte`);
  console.log(`a listing of them every 2.5 s, as the small lane asks its places: ${mb(json.length)} each time`);
}
