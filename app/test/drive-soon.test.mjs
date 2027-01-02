// The sealed drive under programs in containers (app/hyphae/soon.mjs, live.mjs `journal`, virtual-drive.mjs `owners`): a database's small saves stay small, and the power may go at any moment.
import { test } from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import crypto from 'node:crypto'; import net from 'node:net';
import { backup, show, sleep, restore } from '../../tools/seal-drive.mjs'; import { openPhr, holder } from '../phr-file.mjs';
const FORM = process.env.DRIVE_FORM || 'out', ONE = FORM.endsWith('.phr');   // kept in a folder, or in one live .phr file (phr-soon.test.mjs)
/** the newest file of the journal, as it lies on the disk, and a way to spoil it: in a folder a file; in a .phr the newest records of it, one for each time it was made safe */
function newest(to) {
  if (!ONE) { const S = path.join(to, 'soon'), f = path.join(S, fs.readdirSync(S).sort((a, b) => a - b).at(-1)); return { size: fs.statSync(f).size, cut: (n) => fs.truncateSync(f, n), flip: (i) => { const b = fs.readFileSync(f); b[i] ^= 1; fs.writeFileSync(f, b); } }; }
  const phr = openPhr(to), n = phr.journal.all().at(-1); phr.close(); const b = fs.readFileSync(to), parts = [];
  for (let at = 1024; at + 512 <= b.length; at += 512) if (b.readUInt32LE(at) === 0x72524850 && b[at + 4] === 1) { const [s, k, i] = b.subarray(at + 32, at + 32 + b.readUInt16LE(at + 6)).toString().split('/'); if (s === 'soon' && Number(k) === n) parts[i] = { at: at + 512, n: b.readUInt32LE(at + 12) }; }
  const size = parts.reduce((x, p) => x + p.n, 0), save = () => fs.writeFileSync(to, b), from = (c) => { let o = 0; for (const p of parts) { const d = Math.min(p.n, Math.max(0, c - o)); b.fill(0, p.at + d, p.at + p.n); o += p.n; } };
  return { size, cut: (c) => { from(c); save(); }, flip: (i) => { let o = 0; for (const p of parts) { if (i >= o && i < o + p.n) b[p.at + i - o] ^= 1; o += p.n; } save(); } };
}
const opts = { iterations: 1000 }, PASS = 'a long passphrase', owners = { uid: 1000, gid: 1000 }, H = (b) => crypto.createHash('sha256').update(b).digest('hex').slice(0, 16), tmp = []; test.after(() => { for (const d of tmp) fs.rmSync(d, { recursive: true, force: true }); });
const folder = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'ds-')); tmp.push(d); return d; };
/** a small NFS 3 client: what a kernel asks, without a kernel, so this runs anywhere */
class W { constructor() { this.p = []; } u32(...v) { for (const x of v) { const b = Buffer.alloc(4); b.writeUInt32BE(x >>> 0); this.p.push(b); } return this; } u64(v) { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(v)); this.p.push(b); return this; } bytes(v) { const b = Buffer.from(v); this.u32(b.length); this.p.push(b, Buffer.alloc(-b.length & 3)); return this; } raw(b) { this.p.push(b); return this; } done() { return Buffer.concat(this.p); } }
class R { constructor(b) { this.b = b; this.o = 0; } u32() { const v = this.b.readUInt32BE(this.o); this.o += 4; return v; } u64() { const v = Number(this.b.readBigUInt64BE(this.o)); this.o += 8; return v; } bytes() { const n = this.u32(), v = this.b.subarray(this.o, this.o + n); this.o += n + (-n & 3); return v; } attr() { const a = { type: this.u32(), mode: this.u32(), nlink: this.u32(), uid: this.u32(), gid: this.u32(), size: this.u64() }; this.o += 56; return a; } }
async function client({ port, dir }, who = { uid: 0, gid: 0 }) {
  const s = net.connect(port, '127.0.0.1'), wait = new Map(); let held = Buffer.alloc(0), x = 0; await new Promise((r) => s.once('connect', r));
  s.on('data', (d) => { held = Buffer.concat([held, d]); while (held.length >= 4) { const n = held.readUInt32BE(0) & 0x7fffffff; if (held.length < 4 + n) break; const m = held.subarray(4, 4 + n); held = held.subarray(4 + n); wait.get(m.readUInt32BE(0))(new R(m.subarray(24))); wait.delete(m.readUInt32BE(0)); } });
  const call = (prog, proc, body) => new Promise((ok) => { const card = new W().u32(0).bytes('t').u32(who.uid, who.gid, 0).done(), b = new W().u32(++x, 0, 2, prog, 3, proc, 1).bytes(card).u32(0, 0).raw(body.done()).done(), l = Buffer.alloc(4); l.writeUInt32BE((0x80000000 | b.length) >>> 0); wait.set(x, ok); s.write(Buffer.concat([l, b])); });
  const r = await call(100005, 1, new W().bytes(dir)); r.u32(); const root = Buffer.from(r.bytes()), nfs = (p, b) => call(100003, p, b), none = [0, 0, 0, 0, 0, 0];
  const look = async (p) => { let h = root; for (const n of p.split('/').filter(Boolean)) { const a = await nfs(3, new W().bytes(h).bytes(n)); if (a.u32()) return null; h = Buffer.from(a.bytes()); } return h; }, cut = async (p) => { const i = p.lastIndexOf('/'); return [await look(i < 0 ? '' : p.slice(0, i)), p.slice(i + 1)]; }, ok = (a, w) => { const c = a.u32(); if (c) throw Object.assign(new Error(`${w}: ${c}`), { code: c }); return a; };
  return { look, close: () => s.destroy(),
    async write(p, at, b, how = 2) { let h = await look(p); if (!h) { const [d, n] = await cut(p); const a = ok(await nfs(8, new W().bytes(d).bytes(n).u32(1, ...none)), 'create'); a.u32(); h = Buffer.from(a.bytes()); } for (let i = 0; i < b.length; i += 1 << 20) { const c = b.subarray(i, i + (1 << 20)); ok(await nfs(7, new W().bytes(h).u64(at + i).u32(c.length, how).bytes(c)), 'write'); } },
    commit: async (p) => ok(await nfs(21, new W().bytes(await look(p)).u64(0).u32(0)), 'commit'),
    size: async (p, n) => ok(await nfs(2, new W().bytes(await look(p)).u32(0, 0, 0, 1).u64(n).u32(0, 0, 0)), 'size'),
    own: async (p, mode, uid, gid) => ok(await nfs(2, new W().bytes(await look(p)).u32(1, mode, 1, uid, 1, gid, 0, 0, 0, 0)), 'own'),
    rm: async (p) => { const [d, n] = await cut(p); ok(await nfs(12, new W().bytes(d).bytes(n)), 'rm'); }, mkdir: async (p) => { const [d, n] = await cut(p); ok(await nfs(9, new W().bytes(d).bytes(n).u32(...none)), 'mkdir'); },
    mv: async (p, q) => { const [d, n] = await cut(p), [e, m] = await cut(q); ok(await nfs(14, new W().bytes(d).bytes(n).bytes(e).bytes(m)), 'mv'); }, link: async (p, q) => { const [e, m] = await cut(q); ok(await nfs(15, new W().bytes(await look(p)).bytes(e).bytes(m)), 'link'); },
    sock: async (p) => { const [d, n] = await cut(p); ok(await nfs(11, new W().bytes(d).bytes(n).u32(6, ...none)), 'sock'); },
    attr: async (p) => { const h = await look(p); return h && ok(await nfs(1, new W().bytes(h)), 'attr').attr(); },
    may: async (p) => { const a = ok(await nfs(4, new W().bytes(await look(p)).u32(0x3f)), 'may'); if (a.u32()) a.attr(); return a.u32(); },
    read: async (p) => { const h = await look(p), { size } = await (async () => ok(await nfs(1, new W().bytes(h)), 'attr').attr())(), out = []; for (let i = 0; i < size; i += 1 << 20) { const a = ok(await nfs(6, new W().bytes(h).u64(i).u32(1 << 20)), 'read'); if (a.u32()) a.attr(); a.u32(); a.u32(); out.push(a.bytes()); } return Buffer.concat(out); } };
}
const openAt = async (out, more = {}) => { const d = await show(out, path.join(folder(), 'x'), PASS, { ...opts, soon: true, owners, diskless: true, mounting: async () => { throw new Error('none'); }, tell: () => {}, ...more }); d.c = await client(d.served); const close = d.close; d.close = async (f) => { d.c.close(); await close(f); }; return d; };
const begun = async (files = { 'data/first': 'one' }) => { const d = folder(), src = path.join(d, 'src'), out = path.join(d, FORM); for (const [p, b] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(src, p)), { recursive: true }); fs.writeFileSync(path.join(src, p), b); } assert.deepEqual((await backup(src, out, PASS, opts)).errors, []); return out; };
/** the disk as it is this instant, opened as if the power had gone */
const crashed = async (out, spoil = () => {}) => { const to = path.join(folder(), FORM); fs.cpSync(out, to, { recursive: true }); if (!ONE) fs.rmSync(path.join(to, 'in-use.json'), { force: true }); else holder.write(to, null); spoil(to); return openAt(to); };
const all = async (d) => { const o = []; const go = async (n, p) => { for (const k of n.kids.values()) { const q = p ? `${p}/${k.name}` : k.name; if (k.kids) { o.push(q + '/'); await go(k, q); } else o.push(`${q} ${H(await d.c.read(q))}`); } }; await go(d.served.find('data').up, ''); return o.sort().join('\n'); };
const said = (M) => [...M].map(([p, b]) => (b === null ? p + '/' : `${p} ${H(b)}`)).sort().join('\n');

test('a thousand small saves of a database take little room, and are all there after a crash and after closing', { timeout: 60000 }, async () => {
  const out = await begun(), size = (d) => ONE ? fs.statSync(d).size : fs.readdirSync(d, { recursive: true }).reduce((n, f) => { const s = fs.statSync(path.join(d, f)); return n + (s.isFile() ? s.size : 0); }, 0); let d = await openAt(out); const db = crypto.randomBytes(8e6); await d.c.write('data/db', 0, db, 0); await d.c.commit('data/db'); const was = size(out);
  for (let i = 0; i < 1000; i++) { const at = Math.floor(Math.random() * 1900) * 4096, b = crypto.randomBytes(512); b.copy(db, at); await d.c.write('data/db', at, b); }
  const grew = size(out) - was; assert.ok(grew < 2e6, `1,000 saves of 512 bytes took ${grew}`); const k = await crashed(out); assert.equal(H(await k.c.read('data/db')), H(db)); await k.close(); await d.close();
  if (!ONE) assert.equal(fs.readdirSync(path.join(out, 'soon')).length, 1); d = await openAt(out); assert.equal(H(await d.c.read('data/db')), H(db)); await d.close();
});

test('random work with names and bytes, the power gone again and again: what was asked to be safe is there, and the rest is a state that really was', { timeout: 110000 }, async () => {
  for (const full of [32 * 1024 * 1024, 60000]) {   // the second: the log is brought up to date all the time
    const out = await begun(), M = new Map([['data', null], ['data/first', Buffer.from('one')]]), d = await openAt(out, { live: { full, soon: 20 } }), seed = crypto.randomInt(1e9), states = new Set(); let s = seed; const rnd = (n) => { s = (Math.imul(s, 1103515245) + 12345) >>> 0; return (s >>> 8) % n; }; let crashes = 0, torn = 0;
    const files = () => [...M].filter(([, b]) => b !== null).map(([p]) => p), dirs = () => [...M].filter(([, b]) => b === null).map(([p]) => p), pick = (l) => l[rnd(l.length)]; states.add(said(M));
    for (let i = 0; i < 260; i++) {
      const what = rnd(10), f = pick(files()), to = `${pick(dirs())}/f${rnd(25)}`;
      if (what < 4 || !f) { const p = f && rnd(2) ? f : to; if (M.get(p) !== null || !M.has(p)) { const old = M.get(p) || Buffer.alloc(0), at = rnd(old.length + 2000), b = crypto.randomBytes(1 + rnd(rnd(6) ? 9000 : 700000)), now = Buffer.alloc(Math.max(old.length, at + b.length)); old.copy(now); b.copy(now, at); if (!M.has(p)) { M.set(p, Buffer.alloc(0)); states.add(said(M)); } await d.c.write(p, at, b, 0); await d.c.commit(p); M.set(p, now); } }
      else if (what === 4) { const n = rnd(M.get(f).length + 3000), now = Buffer.alloc(n); M.get(f).copy(now); await d.c.size(f, n); M.set(f, now); }
      else if (what === 5) { await d.c.rm(f); M.delete(f); }
      else if (what === 6 && dirs().length < 8) { const p = `${pick(dirs())}/d${i}`; await d.c.mkdir(p); M.set(p, null); }
      else if (what === 7 && dirs().length > 1) { const a = pick(dirs().slice(1)), b = `data/m${i}`; await d.c.mv(a, b); for (const [p, x] of [...M]) if (p === a || p.startsWith(a + '/')) { M.delete(p); M.set(b + p.slice(a.length), x); } }
      else if (what === 8 && !M.has(to)) { await d.c.link(f, to); M.set(to, M.get(f)); }
      else if (M.get(to) !== null || !M.has(to)) { if (to !== f) { await d.c.mv(f, to); M.set(to, M.get(f)); M.delete(f); } }
      states.add(said(M));
      if (i % 13 === 0) { await d.c.write('data/first2', 0, Buffer.from('safe'), 2); if (!M.has('data/first2')) { M.set('data/first2', Buffer.alloc(0)); states.add(said(M)); } M.set('data/first2', Buffer.concat([Buffer.from('safe'), M.get('data/first2').subarray(4)])); states.add(said(M)); const k = await crashed(out); assert.equal(await all(k), said(M), `seed ${seed}, step ${i}`); await k.close(); crashes++; }
      if (i % 17 === 0) { let cut = 0; const k = await crashed(out, (to) => { const f = newest(to); cut = rnd(f.size + 1); f.cut(cut); }); const got = await all(k); assert.ok(states.has(got), `seed ${seed}, step ${i}, cut at ${cut}: a state that never was`); await k.close(); torn++; }
    }
    await d.close(); const e = await openAt(out); assert.equal(await all(e), said(M), `seed ${seed}, closed`); await e.close(); assert.ok(crashes > 15 && torn > 12);
  }
});

test('whose a thing is, its rights, a second name and a socket are kept, and others are refused', async () => {
  const out = await begun(); let d = await openAt(out); await d.c.mkdir('data/pg'); await d.c.own('data/pg', 0o700, 999, 998); await d.c.write('data/pg/x', 0, Buffer.from('hello')); await d.c.own('data/pg/x', 0o2640, 999, 998); await d.c.link('data/pg/x', 'data/pg/y'); await d.c.rm('data/pg/x'); await d.c.sock('data/pg/s'); await assert.rejects(d.c.link('data/pg/y', 'data/first'), { code: 17 });
  const see = async (d) => { const { mode, uid, gid, type } = await d.c.attr('data/pg'); assert.deepEqual([mode, uid, gid, type], [0o700, 999, 998, 2]); const y = await d.c.attr('data/pg/y'); assert.deepEqual([y.mode, y.uid, y.gid, y.size], [0o2640, 999, 998, 5]); assert.equal(await d.c.attr('data/pg/x'), null); assert.equal((await d.c.attr('data/pg/s')).type, 6); const f = await d.c.attr('data/first'); assert.deepEqual([f.uid, f.gid], [1000, 1000]);
    const other = await client(d.served, { uid: 5, gid: 5 }), same = await client(d.served, { uid: 999, gid: 5 }); assert.equal(await other.may('data/pg'), 0); assert.equal(await same.may('data/pg'), 0x3f); await same.write('data/pg/z', 0, Buffer.from('z')); assert.equal((await d.c.attr('data/pg/z')).uid, 999); await d.c.rm('data/pg/z'); other.close(); same.close(); };
  await see(d); const k = await crashed(out); await see(k); await k.close(); await d.close(); d = await openAt(out); await see(d); await d.close();
});

test('many files and many saves at once, while it is brought up to date', { timeout: 60000 }, async () => {
  const out = await begun(), d = await openAt(out, { live: { full: 200000, soon: 10 } }), M = Array.from({ length: 12 }, () => Buffer.alloc(400000));
  await Promise.all(M.map(async (b, n) => { await d.c.write(`data/p${n}`, 0, b); for (let i = 0; i < 60; i++) { const x = crypto.randomBytes(3000), at = Math.floor(Math.random() * 390000); x.copy(b, at); await d.c.write(`data/p${n}`, at, x); if (i % 20 === 7) { await d.c.write(`data/t${n}`, 0, x); await d.c.mv(`data/t${n}`, `data/u${n}`); } } }));
  const k = await crashed(out); for (const [n, b] of M.entries()) assert.equal(H(await k.c.read(`data/p${n}`)), H(b)); await k.close(); await d.close();
});

test('nothing of what is written lies there in the open, and a changed journal is not believed', async () => {
  const out = await begun(), d = await openAt(out), word = 'a name nobody else has 7f3a'; await d.c.write('data/' + word, 0, Buffer.from(word.repeat(50)));
  const seen = (o) => ONE ? fs.readFileSync(o).includes(word) || fs.readFileSync(o).includes('7f3a') : fs.readdirSync(o, { recursive: true }).some((f) => f.includes('7f3a') || (fs.statSync(path.join(o, f)).isFile() && fs.readFileSync(path.join(o, f)).includes(word))); assert.equal(seen(out), false);
  const k = await crashed(out, (to) => newest(to).flip(60)); assert.equal(await k.c.attr('data/' + word), null); await k.close(); await d.close(); assert.equal(seen(out), false);
});

test('cut off while in use, it is not added to or put away behind its own last saves; opened once as a disk, they are in', async () => {
  const out = await begun(), d = await openAt(out); await d.c.write('data/last', 0, Buffer.from('said safe'), 2); const to = path.join(folder(), FORM); fs.cpSync(out, to, { recursive: true }); if (ONE) holder.write(to, null); else fs.rmSync(path.join(to, 'in-use.json'), { force: true }); await d.close();
  const src = path.join(folder(), 'src'); fs.mkdirSync(path.join(src, 'data'), { recursive: true }); fs.writeFileSync(path.join(src, 'data', 'first'), 'two');
  await assert.rejects(backup(src, to, PASS, opts), /last saves/); await assert.rejects(sleep(to, PASS, opts), /last saves/);
  const r = await restore(to, path.join(folder(), 'back'), PASS, opts); assert.match(r.errors[0], /last saves/);
  const k = await openAt(to, { soon: false }); assert.equal(String(await k.c.read('data/last')), 'said safe'); await k.close(); await sleep(to, PASS, opts);
  const back = path.join(folder(), 'back'), now = await restore(to, back, PASS, opts); assert.deepEqual(now.errors, []); assert.equal(fs.readFileSync(path.join(back, 'data', 'last'), 'utf8'), 'said safe');
});

test('two lines of time written to at once: after a crash each has its own saves, and none of the other', { timeout: 60000 }, async () => {
  const out = await begun(), shown = [], opening = { flux: 'given', diskless: false, mounting: async (s) => { shown.push(s); }, unmounting: async () => {}, look: async () => ['x'] }, d = await openAt(out, { ...opening, live: { soon: 20 } });
  const id = await d.drive.split({ name: 'second' }).then((r) => r.id); await d.drive.lineDisk(id); const two = await client(shown.at(-1)), P = Array.from({ length: 30 }, (_, i) => i);
  await Promise.all([(async () => { for (const i of P) { await d.c.write(`data/one${i % 5}`, 0, Buffer.from(`one ${i}`), 2); if (i % 7 === 3) await d.c.mv(`data/one${i % 5}`, `data/moved${i}`); } })(), (async () => { for (const i of P) { await two.write(`data/two${i % 5}`, 0, Buffer.from(`two ${i}`), 2); await two.write('data/first', 0, Buffer.from(`t${i % 10}x`), 2); } })()]);
  await d.c.write('data/end', 0, Buffer.from('one'), 2); await two.write('data/end', 0, Buffer.from('two'), 2);
  const to = path.join(folder(), FORM); fs.cpSync(out, to, { recursive: true }); if (ONE) holder.write(to, null); else fs.rmSync(path.join(to, 'in-use.json'), { force: true });
  const see = async (k, c) => { await k.drive.lineDisk(id); const b = await client(shown.at(-1)); assert.equal(String(await c.read('data/end')), 'one'); assert.equal(String(await b.read('data/end')), 'two'); assert.equal(String(await c.read('data/first')), 'one'); assert.equal(String(await b.read('data/first')), 't9x');
    for (const i of [0, 1, 2, 3, 4]) { assert.equal(await c.attr(`data/two${i}`), null); assert.equal(await b.attr(`data/one${i}`), null); assert.equal(String(await b.read(`data/two${i}`)), `two ${25 + i}`); } for (const i of [3, 10, 17, 24]) { assert.equal(String(await c.read(`data/moved${i}`)), `one ${i}`); assert.equal(await b.attr(`data/moved${i}`), null); } b.close(); };
  const k = await openAt(to, opening); await see(k, k.c); await k.close(true); two.close(); await d.close(true); const e = await openAt(out, opening); await see(e, e.c); await e.close(true);
});
test('left alone while it is open, it sleeps with the journal put away: what was written twice is there once and packed, and a write in the middle of that is not lost', async () => {
  const out = await begun(), d = await openAt(out, { quiet: 400 }), t = Buffer.from(Array.from({ length: 60000 }, (_, i) => `line ${i} of a program\n`).join('')), size = () => { let n = 0; const go = (p) => { const s = fs.statSync(p, { throwIfNoEntry: false }); if (!s) return; if (s.isDirectory()) for (const f of fs.readdirSync(p)) go(path.join(p, f)); else n += s.size; }; for (const p of ONE ? [out] : ['log', 'pieces', 'soon'].map((k) => path.join(out, k))) if (fs.existsSync(p)) go(p); return n; };   // not the tool that a folder keeps beside them
  try {
  await d.c.write('data/a', 0, t); await d.c.commit('data/a'); await d.c.write('data/b', 0, t); await d.c.commit('data/b'); const big = size(); assert.ok(big > t.length, `${big}`);
  for (let i = 0; i < 100 && size() > big / 2; i++) { await new Promise((r) => setTimeout(r, 200)); if (i === 2) { await d.c.write('data/mid', 0, Buffer.from('meanwhile')); await d.c.commit('data/mid'); } } assert.ok(size() < big / 2, `${size()} of ${big}`);
  await d.c.write('data/c', 0, Buffer.from('after')); await d.c.commit('data/c'); const was = await all(d), then = await crashed(out); assert.equal(await all(then), was); await then.close(); } finally { await d.close(true); }
});
