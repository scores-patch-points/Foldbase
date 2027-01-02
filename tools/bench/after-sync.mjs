// after-sync.mjs: what a phone pays once it is linked to a computer whose Foldbase is large: the first taking in, then for one small change arriving, one made here, and a look that finds nothing.
//   node tools/bench/after-sync.mjs 1000 3000        node --jitless ... is a web view with its compiler off (GrapheneOS)
import fs from 'node:fs';
import { openSpace } from '../../app/engine.mjs';
import { startRelay } from '../../app/relay.mjs';
import * as B from '../../app/vendor/pharos/browser-store.mjs';
import { usePure } from '../../app/vendor/pharos/identity-pure.mjs';
const cells = JSON.parse(fs.readFileSync(new URL('../../app/vendor/pharos/cells.json', import.meta.url), 'utf8')), ms = (t) => Math.round((performance.now() - t) * 10) / 10;
const mid = (a) => [...a].sort((x, y) => x - y)[a.length >> 1];
if (process.env.PURE) usePure();
for (const n of process.argv.slice(2).map(Number)) {
  const relay = await startRelay({ port: 0 }), all = [];
  const open = async (x = {}) => { const s = await openSpace({ name: 'Foldbase', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, passphrase: 'pw', iterations: 1000, syncMs: 3_600_000, ...x }); all.push(s); return s; };
  const mac = await open(); let t = performance.now();
  mac.append('doc+', { id: 'd1', title: 'Notes', kind: 'doc', ws: 'w1' });
  for (let i = 0; i < n; i++) { mac.append('blk+', { id: `b${i}`, doc: 'd1', t: 'p', x: `line ${i} of the notes kept on the computer` }); if (i % 4 === 3) await mac.settle(); }
  const link = await mac.share({ routes: [`relay:${relay.url}`] }); await mac.settle(); await mac.syncOnce();
  const made = ms(t); t = performance.now();
  const phone = await open({ join: link }); let heard = 0; phone.onChange(() => heard++);
  for (let i = 0; i < 3; i++) await phone.syncOnce();
  const first = ms(t), entries = phone.view().length, calls = heard;
  const arrive = [], write = [], quiet = []; heard = 0;
  for (let i = 0; i < 9; i++) {
    mac.append('blk+', { id: `n${i}`, doc: 'd1', t: 'p', x: `new ${i}` }); await mac.settle(); await mac.syncOnce();
    t = performance.now(); await phone.syncOnce(); arrive.push(ms(t));
    t = performance.now(); await phone.syncOnce(); quiet.push(ms(t));
    t = performance.now(); phone.append('blk+', { id: `p${i}`, doc: 'd1', t: 'p', x: `here ${i}` }); await phone.settle(); write.push(ms(t));
  }
  console.log(JSON.stringify({ n, entries, made, first, calls, arrive: mid(arrive), quiet: mid(quiet), write: mid(write), heard9: heard }));
  for (const s of all) s.close(); await relay.close();
}
process.exit(0);
