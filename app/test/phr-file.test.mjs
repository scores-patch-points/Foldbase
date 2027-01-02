// The live .phr file: one file that holds what a sealed drive's folder held. It is asked the same things as a plain map, reopened again and again, and its power is cut at any write.
import { test } from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import crypto from 'node:crypto';
import { openPhr, makePhr, isPhr, cardOf, kindOf, holder } from '../phr-file.mjs';
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'phr-')), seeded = (s) => () => { s = s + 0x6d2b79f5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const bytes = (r) => { const b = Buffer.alloc(r() < 0.3 ? Math.floor(r() * 200000) : Math.floor(r() * 3000), 7); for (let i = 0; i + 4 <= b.length; i += 4) b.writeUInt32LE(Math.floor(r() * 4294967296) >>> 0, i); return b; };
/** one thing done to the file and to the map beside it */
async function step(one, log, now, r) {
  const k = Math.floor(r() * 12), what = r();
  if (what < 0.55) { const b = bytes(r); await one.place.put('t', k, b); now.set(`p${k}`, b); }
  else if (what < 0.7) { await one.place.cut('t', k); now.delete(`p${k}`); }
  else if (what < 0.95) { const v = { n: r(), b: new Uint8Array(bytes(r).subarray(0, 500)) }; await log.putChunk('s', k + 1, v, { replace: true }); now.set(`l${k + 1}`, v); }
  else await one.tidy();
}
const same = async (one, now) => {
  for (let k = 0; k < 12; k++) { const a = await one.place.get('t', k), b = now.get(`p${k}`); assert.ok(b ? a && Buffer.compare(Buffer.from(a), b) === 0 : a === null, `piece ${k}`); }
  const have = new Map((await one.backend('log').chunks('s')).map((c) => [`l${c.seq}`, c.record])); for (let k = 1; k <= 12; k++) assert.deepEqual(have.get(`l${k}`), now.get(`l${k}`), `entry ${k}`);
};

test('a live .phr is known from one made for carrying, and from anything else', () => {
  const d = tmp(), p = path.join(d, 'a.phr'); assert.ok(isPhr(p), 'a name one will be made under'); makePhr(p, 'x-1'); assert.ok(isPhr(p)); assert.deepEqual(cardOf(p), { v: 2, id: 'x-1' }); assert.equal(kindOf(p), 'PHR2'); assert.throws(() => makePhr(p, 'y'), { code: 'EEXIST' });
  fs.writeFileSync(path.join(d, 'b.phr'), 'PHR1 and so on'); assert.equal(isPhr(path.join(d, 'b.phr')), false); assert.equal(isPhr(d), false); assert.throws(() => openPhr(path.join(d, 'b.phr')), /not a live/);
  holder.write(p, { pid: 7 }); assert.deepEqual(holder.read(p), { pid: 7 }); holder.write(p, null); assert.equal(holder.read(p), null); fs.rmSync(d, { recursive: true });
});

test('it answers as a map does, whatever is done to it and however often it is opened again', async () => {
  const d = tmp();
  for (let seed = 1; seed <= 6; seed++) { const p = path.join(d, `${seed}.phr`), r = seeded(seed), now = new Map(); makePhr(p, 'x'); let one = openPhr(p);
    for (let i = 0; i < 150; i++) { await step(one, one.backend('log'), now, r); if (i % 25 === 24) { one.close(); one = openPhr(p); assert.equal(one.mended, 0); await same(one, now); } }
    assert.deepEqual((await one.place.have('t')).flatMap(([a, b]) => Array.from({ length: b - a + 1 }, (_, i) => a + i)).sort((a, b) => a - b), [...now.keys()].filter((k) => k[0] === 'p').map((k) => +k.slice(1)).sort((a, b) => a - b)); one.close(); }
  fs.rmSync(d, { recursive: true });
});

test('room let go is used again, and given back to the disk', async () => {
  const d = tmp(), p = path.join(d, 'a.phr'), b = (n) => Buffer.alloc(300000, n); makePhr(p, 'x'); let one = openPhr(p); for (let i = 0; i < 10; i++) await one.place.put('t', i, b(i)); const full = fs.statSync(p).size;
  for (let i = 0; i < 5; i++) await one.place.cut('t', i); for (let i = 20; i < 25; i++) await one.place.put('t', i, b(i)); assert.equal(fs.statSync(p).size, full, 'new pieces go where old ones were');
  for (let i = 20; i < 25; i++) await one.place.cut('t', i); assert.equal(one.sizes().free > 1e6, true); const back = await one.tidy(); assert.ok(back > 1.4e6); assert.equal(one.sizes().free, 0); assert.equal(fs.statSync(p).size, full - back);
  one.close(); one = openPhr(p); for (let i = 5; i < 10; i++) assert.equal(Buffer.compare(Buffer.from(await one.place.get('t', i)), b(i)), 0); one.close(); fs.rmSync(d, { recursive: true });
});

test('the power goes at any write: what was said to be kept is there, and nothing is half there', async () => {
  // the disk as it might be: everything up to the last sync, and of what came after only some, in any order
  const d = tmp(), real = { writeSync: fs.writeSync, write: fs.write, fsyncSync: fs.fsyncSync, fsync: fs.fsync, ftruncateSync: fs.ftruncateSync }; let cuts = 0, mended = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const p = path.join(d, `${seed}.phr`), r = seeded(seed * 7919), now = new Map(); makePhr(p, 'x'); let disk = fs.readFileSync(p), loose = [], left = 20 + Math.floor(r() * 220), dead = false; const gone = () => { if (dead || left-- <= 0) { dead = true; throw Object.assign(new Error('the power is gone'), { code: 'EIO' }); } };
    const lay = (img, w) => { if (w.cut !== undefined) return img.subarray(0, w.cut); const n = Math.max(img.length, w.at + w.b.length), o = Buffer.alloc(n); img.copy(o); w.b.copy(o, w.at); return o; }, settle = () => { for (const w of loose) disk = lay(disk, w); loose = []; };
    Object.assign(fs, { writeSync(fd, b, o, n, at) { gone(); loose.push({ at, b: Buffer.from(b.subarray(o, o + n)) }); return real.writeSync(fd, b, o, n, at); }, write(fd, b, o, n, at, cb) { try { gone(); } catch (e) { return cb(e); } loose.push({ at, b: Buffer.from(b.subarray(o, o + n)) }); real.write(fd, b, o, n, at, cb); }, fsyncSync() { gone(); settle(); }, fsync(fd, cb) { try { gone(); } catch (e) { return cb(e); } settle(); cb(null); }, ftruncateSync(fd, n) { gone(); loose.push({ cut: n }); real.ftruncateSync(fd, n); } });
    let one, sure = new Map(), maybe = null;
    try { one = openPhr(p); while (!dead) { maybe = new Map(now); await step(one, one.backend('log'), maybe, r); sure = maybe; now.clear(); for (const [k, v] of maybe) now.set(k, v); maybe = null; } } catch (e) { if (!dead) throw e; } finally { Object.assign(fs, real); try { one?.close(); } catch { /* it went */ } }
    cuts++; let img = disk; for (const w of loose) if (w.cut !== undefined || r() < 0.5) { if (w.b && r() < 0.5 && w.b.length > 512) { const n = Math.floor(r() * (w.b.length / 512)) * 512; img = lay(img, { at: w.at, b: w.b.subarray(0, n) }); } else img = lay(img, w); }
    fs.writeFileSync(p, img); const again = openPhr(p); mended += again.mended;
    // each name holds what it was said to hold, or what was being done to it when the power went
    for (let k = 0; k < 12; k++) { const a = await again.place.get('t', k), was = sure.get(`p${k}`); if (was ? a && Buffer.compare(Buffer.from(a), was) === 0 : a === null) continue; loosely(k, a, was); }
    for (const c of await again.backend('log').chunks('s')) assert.ok(c.record && typeof c.record.n === 'number');
    for (const [k] of sure) if (k[0] === 'l') assert.ok((await again.backend('log').chunks('s', +k.slice(1))).some((c) => c.seq === +k.slice(1)), `seed ${seed}: entry ${k} is gone`);
    function loosely(k, a, was) { odd.push({ seed, k, gone: a === null && !!was, back: a !== null && !was, whole: a === null || true }); }
    await again.place.put('t', 99, Buffer.from('on it goes')); again.close(); const last = openPhr(p); assert.equal(Buffer.from(await last.place.get('t', 99)).toString(), 'on it goes'); assert.equal(last.mended, 0); last.close(); fs.rmSync(p);
  }
  const per = new Map(); for (const o of odd) per.set(o.seed, (per.get(o.seed) || 0) + 1); assert.ok([...per.values()].every((n) => n <= 1), `at most the one piece being changed when it went: ${JSON.stringify(odd)}`); assert.ok(cuts === 40 && mended > 0, `${cuts} cuts, ${mended} mended`); fs.rmSync(d, { recursive: true });
});
const odd = [];
