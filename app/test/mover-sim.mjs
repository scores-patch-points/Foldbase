// A simulation, not a test: node app/test/mover-sim.mjs [seed...]. Place speeds are ASSUMED, the reads are generated.
import { makeMover, cost } from '../hyphae/mover.mjs';
const slow = { seek: 0.008, rate: 35e6 }, fast = { seek: 0.0002, rate: 1500e6 };
const rng = (s) => () => (s = (s * 48271) % 2147483647) / 2147483647;
function trace(kind, seed) {
  const r = rng(seed), sizes = Array.from({ length: 3000 }, () => Math.round(20e3 * (r() < 0.9 ? 1 + r() * 20 : 200 + r() * 800)));
  const out = []; let shift = 0, scan = 0;
  for (let t = 0; t < 8000; t++) {
    let id = Math.floor(r() * 3000);
    if (kind !== 'random') { if (t % 1500 === 0) shift = Math.floor(r() * 3000); if (r() < 0.8) id = (shift + Math.floor(3000 * r() ** 6)) % 3000; }
    if (kind === 'favourites with a full pass now and then' && t % 2000 >= 1600) id = scan++ % 3000;
    out.push({ id, size: sizes[id], t });
  }
  return out;
}
const lru = (reads, room) => { const c = new Map(); let used = 0, took = 0; for (const { id, size } of reads) { if (c.has(id)) { took += cost(fast, size); c.delete(id); c.set(id, size); continue; } took += cost(slow, size); if (size > room) continue; took += cost(fast, size); c.set(id, size); used += size; for (const [k, v] of c) { if (used <= room) break; c.delete(k); used -= v; } } return took; };
const mover = (reads, room, h) => { const m = makeMover({ slow, fast, room, h }); return reads.reduce((took, { id, size, t }) => { const p = m.read(id, size, t); return took + cost(p.from === 'fast' ? fast : slow, size) + (p.keep ? cost(fast, size) : 0); }, 0); };
const seeds = process.argv.slice(2).map(Number);
for (const kind of ['changing favourites', 'favourites with a full pass now and then', 'random']) for (const room of [150e6, 600e6]) {
  const sum = { none: 0, lru: 0, m100: 0, m1000: 0 };
  for (const seed of seeds) { const reads = trace(kind, seed); sum.none += reads.reduce((n, x) => n + cost(slow, x.size), 0); sum.lru += lru(reads, room); sum.m100 += mover(reads, room, 100); sum.m1000 += mover(reads, room, 1000); }
  console.log(`${kind}, room ${room / 1e6} MB: ` + Object.entries(sum).map(([k, v]) => `${k} ${(v / seeds.length).toFixed(0)}s`).join(', '));
}
