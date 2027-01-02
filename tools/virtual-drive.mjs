// virtual-drive.mjs: things that are not files, shown to this Mac as a disk. An NFS version 3 server (RFC 1813) for macOS's own client: nothing to install.
//   serve(entries, read) -> { port, dir, close }      entries: [[path, { size, note: { t: 'd' | 'f' | 'l', mtime, mode, link? } }]]; read(m, from, to) -> bytes
//   mount(served, folder) / unmount(folder) / clearDead(folder)
// Heard on 127.0.0.1 only, and every handle carries a random secret, so a program that only finds the port gets nothing. Any program running as this person can read a mounted disk, as with any disk.
// `live` (app/hyphae/live.mjs) takes the changes; without it, everything that would change something answers "read-only".
// `owners` ({ uid, gid }): for programs in containers (app/box-files.mjs). Whose a thing is, and all its rights, are kept as they are set; a thing nobody was named for is theirs. A second name for a file is a copy of it, made of the same
// pieces: enough for a program that puts a finished file in place under its name (typed gap: what is written to one afterwards is not seen in the other).
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { pathOf } from '../app/hyphae/live.mjs';

const run = promisify(execFile), MOST = 1024 * 1024;   // typed gap: the most one read brings
const OK = 0, NOENT = 2, IO = 5, ACCES = 13, EXIST = 17, NOTEMPTY = 66, NAMETOOLONG = 63, NOSPC = 28, STALE = 70, NOTSYNC = 10002, NOTSUPP = 10004, NOTDIR = 20, ISDIR = 21, INVAL = 22, ROFS = 30, BADHANDLE = 10001, TOOSMALL = 10005;

/** XDR, as RFC 4506 has it: everything in fours, big end first */
class In {
  constructor(b) { this.b = b; this.o = 0; }
  u32() { const v = this.b.readUInt32BE(this.o); this.o += 4; return v; }
  u64() { const v = this.b.readBigUInt64BE(this.o); this.o += 8; return Number(v); }
  fixed(n) { if (this.o + n > this.b.length) throw new RangeError('short'); const v = this.b.subarray(this.o, this.o + n); this.o += n; return v; }
  bytes() { const n = this.u32(), v = this.fixed(n); this.o += -n & 3; return v; }
}
class Out {
  constructor() { this.p = []; this.n = 0; }
  raw(b) { this.p.push(b); this.n += b.length; return this; }
  u32(...vs) { const b = Buffer.alloc(4 * vs.length); vs.forEach((v, i) => b.writeUInt32BE(v >>> 0, 4 * i)); return this.raw(b); }
  u64(...vs) { const b = Buffer.alloc(8 * vs.length); vs.forEach((v, i) => b.writeBigUInt64BE(BigInt(v), 8 * i)); return this.raw(b); }
  bytes(v) { const b = Buffer.from(v); return this.u32(b.length).raw(b).raw(Buffer.alloc(-b.length & 3)); }
  done() { return Buffer.concat(this.p, this.n); }
}

/** a thing in a folder under a name. `seq` is its place in listings, never used twice there: a listing under way misses nothing when others go */
const put = (up, name, n) => { n.up = up; n.name = name; n.seq = up.next++; up.kids.set(name.normalize('NFC'), n); up.list.push(n); };
const placeOf = (list, seq) => { let a = 0, z = list.length; while (a < z) { const m = (a + z) >> 1; if (list[m].seq < seq) a = m + 1; else z = m; } return a; };   // the first with this seq or later
const take = (n) => { n.up.kids.delete(n.name.normalize('NFC')); n.up.list.splice(placeOf(n.up.list, n.seq), 1); };
/** the entries as a tree, numbered */
function treeOf(entries) {
  const nodes = [null], add = (name, up, m) => { const n = { id: nodes.length, name, up: null, m, kids: m.note.t === 'd' ? new Map() : null, list: [], next: 3, known: false }; nodes.push(n); if (up) put(up, name, n); return n; };
  const folder = { size: 0, note: { t: 'd', mtime: 0, mode: 0o755 } }, root = add('', null, folder);
  const at = (parts) => parts.reduce((n, name) => n.kids?.get(name.normalize('NFC')) || add(name, n, folder), root);
  for (const [p, m] of [...entries].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    const parts = p.split('/'), name = parts.pop(), up = at(parts), had = up.kids.get(name.normalize('NFC'));
    (had ? Object.assign(had, { m }) : add(name, up, m)).known = true;
  }
  return { nodes, root, add };
}

export async function serve(entries, read, { name = 'drive', live = null, disk = null, owners = null, port: at0 = 0 } = {}) {
  const { nodes, root, add } = treeOf(entries), secret = crypto.randomBytes(16); let dir = null;
  const total = entries.reduce((n, [, m]) => n + m.size, 0), uid = owners?.uid ?? process.getuid?.() ?? 0, gid = owners?.gid ?? process.getgid?.() ?? 0, RIGHTS = owners ? 0o7777 : 0o777, KIND = { d: 2, l: 5, s: 6, p: 7 };
  const handle = (n) => { const b = Buffer.alloc(24); secret.copy(b); b.writeBigUInt64BE(BigInt(n.id), 16); return b; };
  const nodeOf = (h) => (h.length === 24 && crypto.timingSafeEqual(h.subarray(0, 16), secret) && nodes[Number(h.readBigUInt64BE(16))]) || null, isDir = (n) => n.m.note.t === 'd';
  const attr = (o, n) => {
    const { t, mtime, mode } = n.m.note, size = t === 'l' ? Buffer.byteLength(n.m.note.link) : n.m.size, when = Math.max(0, mtime), s = Math.floor(when / 1000), ns = (when % 1000) * 1e6, c = Math.max(when, n.ctime || 0), cs = Math.floor(c / 1000), cn = (c % 1000) * 1e6;
    return o.u32(KIND[t] || 1, owners ? mode : live ? (t === 'd' ? mode | 0o700 : mode | 0o400) : t === 'd' ? 0o555 : (mode & 0o555) | 0o400, t === 'd' ? 2 : 1, n.m.note.uid ?? uid, n.m.note.gid ?? gid).u64(size, size).u32(0, 0).u64(1, n.id).u32(s, ns, s, ns, cs, cn);
  };
  /** before and after, so that the one asking knows nobody else came between */
  const before = (n) => { const w = Math.max(0, n.m.note.mtime), c = Math.max(w, n.ctime || 0); return new Out().u32(1).u64(n.m.size).u32(Math.floor(w / 1000), (w % 1000) * 1e6, Math.floor(c / 1000), (c % 1000) * 1e6).done(); };
  const maybe = (o, n) => (n ? attr(o.u32(1), n) : o.u32(0));
  const refuse = { 2: 2, 7: 2, 8: 2, 9: 2, 10: 2, 11: 2, 12: 2, 13: 2, 14: 4, 15: 3, 21: 2 };   // procedure -> how many "nothing said" follow the refusal

  const badName = (s) => (!s || s === '.' || s === '..' || s.includes('/') || s.includes('\0') ? INVAL : Buffer.byteLength(s) > 255 ? NAMETOOLONG : 0);
  const wishes = (a) => {   // sattr3
    const w = {}, time = (h) => (h === 1 ? Date.now() : h === 2 ? a.u32() * 1000 + Math.round(a.u32() / 1e6) : undefined);
    if (a.u32()) w.mode = a.u32() & RIGHTS; if (a.u32()) w.uid = a.u32(); if (a.u32()) w.gid = a.u32(); if (a.u32()) w.size = a.u64(); time(a.u32()); w.mtime = time(a.u32()); return w;
  };
  const noted = (w) => ({ ...(owners && w.uid !== undefined ? { uid: w.uid } : {}), ...(owners && w.gid !== undefined ? { gid: w.gid } : {}), ...(w.mode !== undefined ? { mode: w.mode } : {}), ...(w.mtime !== undefined ? { mtime: w.mtime } : {}) });
  const codeOf = (e) => (e.code === 'ENOSPC' ? NOSPC : e.code === 'ESTALE' ? STALE : IO);
  const lines = new Map(), inLine = (k, go) => { const r = (lines.get(k) || Promise.resolve()).then(go); lines.set(k, r.catch(() => {})); return r; };   // names change one at a time
  const stirred = (d) => live.set(d, { mtime: Date.now() });

  const DEAD = { dead: true }, away = (n) => { take(n); nodes[n.id] = DEAD; };
  /** it has this name, in this folder, from now on; what had it is gone */
  const moveTo = (had, m, to) => {
    const n = had.up, over = m.kids.get(to.normalize('NFC')), other = over && over !== had ? over : null; live.renamed(pathOf(had), m.up ? `${pathOf(m)}/${to}` : to, other, isDir(had)); if (other) away(other);
    take(had); put(m, to, had); had.ctime = Date.now(); if (!had.known) live.mark(had); stirred(n); if (m !== n) stirred(m);
  };
  const find = (p) => { let n = root; for (const s of p ? p.split('/') : []) n = n?.kids?.get(s.normalize('NFC')); return n; };
  /** one thing the journal holds (app/hyphae/live.mjs), done again */
  const redo = async ([what, p, x, y], bytes) => {
    const cut = (q) => { const i = q.lastIndexOf('/'); return [i < 0 ? root : find(q.slice(0, i)), q.slice(i + 1)]; };
    if (what === 'b') { const [up, nm] = cut(p); if (up?.kids && !up.kids.has(nm.normalize('NFC'))) live.born(add(nm, up, { size: 0, hash: '', recipe: [], note: x })); return; }
    const n = find(p); if (!n) return;
    if (what === 'w') await live.write(n, x, Buffer.from(bytes)); else if (what === 's') await live.resize(n, x); else if (what === 'm') { if (n.m.size !== x) await live.resize(n, x); live.set(n, y); } else if (what === 'n') live.set(n, x);
    else if (what === 'g') { live.gone(n, p); away(n); } else if (what === 'r') { const [up, nm] = cut(x); if (up?.kids) moveTo(n, up, nm); } else if (what === 'c') { const [up, nm] = cut(x); if (up?.kids) await second(n, up, nm); }
    else throw new Error(`what was done last has something this version does not know: ${what}`);
  };
  /** the same bytes under a second name */
  const second = async (n, up, nm) => { await live.save(n); const k = add(nm, up, { ...n.m, note: { ...n.m.note } }); k.ctime = Date.now(); live.mark(k); stirred(up); return k; };

  /** the calls that change something */
  async function change(proc, a, who) {
    const o = new Out(), h = a.bytes(), n = nodeOf(h), mine = owners && who ? { uid: who.uid, gid: n?.m?.note.mode & 0o2000 ? n.m.note.gid ?? gid : who.gid } : {}, blank = (s) => o.u32(s, ...Array(refuse[proc]).fill(0));
    if (!n || n.dead) return blank(n ? STALE : BADHANDLE);
    const was = before(n), wcc = (s) => attr(o.u32(s).raw(was).u32(1), n), done = (kid) => { o.u32(OK, 1).bytes(handle(kid)); maybe(o, kid); return attr(o.raw(was).u32(1), n); }, no = (s) => (proc === 14 ? blank(s) : wcc(s));
    try {
      live.whole();
      if (proc === 2) {
        const w = wishes(a); if (a.u32()) { const s = a.u32(), ns = a.u32(), c = Math.max(n.m.note.mtime, n.ctime || 0, 0); if (s !== Math.floor(c / 1000) || ns !== (c % 1000) * 1e6) return no(NOTSYNC); }
        if (w.size !== undefined) { if (n.m.note.t !== 'f') return no(isDir(n) ? ISDIR : INVAL); if (w.size > 2 ** 43) return no(INVAL); await live.resize(n, w.size); }
        const s = noted(w); if (Object.keys(s).length && n.up) live.noted(n, s);
        return wcc(OK);
      }
      if (proc === 7) {
        const at = a.u64(); a.u32(); const how = a.u32(), b = a.bytes(); if (n.m.note.t !== 'f') return no(isDir(n) ? ISDIR : INVAL); if (b.length > MOST) return no(INVAL);
        if (b.length) await live.write(n, at, b);
        return wcc(OK).u32(b.length, how ? 2 : 0).raw(secret.subarray(0, 8));
      }
      if (proc === 21) { await live.commit(n); return wcc(OK).raw(secret.subarray(0, 8)); }
      if (proc === 15) {
        const up = nodeOf(a.bytes()), nm = a.bytes().toString('utf8'); if (!owners) return blank(NOTSUPP); if (!up || up.dead) return blank(up ? STALE : BADHANDLE); const was2 = before(up), both = (s) => attr(attr(o.u32(s, 1), n).raw(was2).u32(1), up);
        if (!up.kids) return both(NOTDIR); if (n.m.note.t !== 'f') return both(INVAL); if (badName(nm)) return both(badName(nm)); if (up.kids.has(nm.normalize('NFC'))) return both(EXIST);
        await live.ready(n); const k = await second(n, up, nm); live.copied(pathOf(n), pathOf(k)); return both(OK);
      }
      if (proc === 11 && !owners) return blank(NOTSUPP);
      if (!n.kids) return no(NOTDIR);
      const nm = a.bytes().toString('utf8'), bad = badName(nm); if (bad) return no(bad); const key = nm.normalize('NFC'), had = n.kids.get(key), now = Date.now();
      if (proc === 8) {
        const how = a.u32(), mark = how === 2 ? a.fixed(8).toString('hex') : null, w = how === 2 ? {} : wishes(a);
        if (had) { if (how === 2 ? had.mark !== mark : how === 1 || isDir(had)) return no(EXIST); if (w.size !== undefined && had.m.note.t === 'f') await live.resize(had, w.size); return done(had); }
        const k = add(nm, n, { size: 0, hash: '', recipe: [], note: { t: 'f', mtime: now, mode: 0o644, ...mine, ...noted(w) } }); k.mark = mark; k.ctime = now; live.born(k); stirred(n); if (w.size) await live.resize(k, w.size); return done(k);
      }
      if (proc === 11) {
        if (had) return no(EXIST); const t = { 6: 's', 7: 'p' }[a.u32()]; if (!t) return blank(NOTSUPP); const k = add(nm, n, { size: 0, hash: '', recipe: [], note: { t, mtime: now, mode: 0o755, ...mine, ...noted(wishes(a)) } }); k.ctime = now; live.born(k); stirred(n); return done(k);
      }
      if (proc === 9 || proc === 10) {
        if (had) return no(EXIST); const w = wishes(a), link = proc === 10 ? a.bytes().toString('utf8') : undefined;
        const k = add(nm, n, { size: 0, hash: '', recipe: [], note: proc === 9 ? { t: 'd', mtime: now, mode: 0o755, ...mine, ...noted(w) } : { t: 'l', mtime: now, mode: 0o777, link, ...mine, ...(owners ? noted({ uid: w.uid, gid: w.gid }) : {}) } }); k.ctime = now; live.born(k); stirred(n); return done(k);
      }
      if (proc === 12 || proc === 13) {
        if (!had) return no(NOENT); if (proc === 12 && isDir(had)) return no(ISDIR); if (proc === 13 && !isDir(had)) return no(NOTDIR); if (had.kids?.size) return no(NOTEMPTY);
        live.gone(had, pathOf(had)); away(had); stirred(n); return wcc(OK);
      }
      if (proc === 14) {
        const m = nodeOf(a.bytes()), to = a.bytes().toString('utf8'); if (!m || m.dead) return blank(m ? STALE : BADHANDLE); const was2 = before(m), both = (s) => attr(attr(o.u32(s).raw(was).u32(1), n).raw(was2).u32(1), m);
        if (!m.kids) return both(NOTDIR); if (badName(to)) return both(badName(to)); if (!had) return both(NOENT);
        for (let x = m; x; x = x.up) if (x === had) return both(INVAL);
        if (had.m.note.t === 'f') { await live.ready(had); if (had.dead || n.kids.get(key) !== had) return both(NOENT); }   // what takes a name is whole first: a break leaves the old or the new, never neither
        const over = m.kids.get(to.normalize('NFC')); if (over === had && had.name === to) return both(OK);
        if (over && over !== had) { if (isDir(over) !== isDir(had)) return both(isDir(over) ? ISDIR : NOTDIR); if (over.kids?.size) return both(NOTEMPTY); }
        moveTo(had, m, to); return both(OK);
      }
    } catch (e) { if (e instanceof RangeError) throw e; return no(codeOf(e)); }
    return null;
  }

  /** make everything at `prefix` ('': all), or `only` these names, as it is in `then` (name -> version) -> how many things changed */
  const become = (prefix, then, only = null) => inLine('names', async () => {
    const under = (p) => (only ? only.has(p) : !prefix || p === prefix || p.startsWith(`${prefix}/`)), goal = new Map([...then].filter(([p]) => under(p))), folders = new Set(); let changed = 0, turn = 0;
    for (const p of goal.keys()) for (let i = p.lastIndexOf('/'); i > 0 && !folders.has(p.slice(0, i)); i = p.lastIndexOf('/', i - 1)) folders.add(p.slice(0, i));
    const away = async (n) => { const p = pathOf(n), t = goal.get(p); if (n.kids) for (const k of [...n.list]) await away(k); if (++turn % 1000 === 0) await new Promise((r) => setImmediate(r)); if (!n.up || !under(p) || n.kids?.size || (t ? t.note.t === n.m.note.t : folders.has(p) && isDir(n))) return; live.gone(n, p); const up = n.up; take(n); nodes[n.id] = { dead: true }; stirred(up); changed++; };
    let from = root; for (const s of prefix ? prefix.split('/') : []) from = from?.kids?.get(s.normalize('NFC')); if (from) await away(from);
    for (const [p, m] of [...goal].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
      const parts = p.split('/'), name = parts.pop(); let up = root; if (++turn % 1000 === 0) await new Promise((r) => setImmediate(r));
      for (const s of parts) { let k = up.kids.get(s.normalize('NFC')); if (k && !k.kids) { live.gone(k, pathOf(k)); take(k); nodes[k.id] = { dead: true }; k = null; } if (!k) { k = add(s, up, { size: 0, hash: '', recipe: [], note: { t: 'd', mtime: Date.now(), mode: 0o755 } }); live.mark(k); stirred(up); } up = k; }
      const had = up.kids.get(name.normalize('NFC'));
      if (!had) { live.mark(add(name, up, m)); stirred(up); changed++; }
      else if (had.w || had.m.size !== m.size || JSON.stringify([had.m.recipe, had.m.note]) !== JSON.stringify([m.recipe, m.note])) { await live.become(had, m); if (!isDir(had)) changed++; }
    }
    return changed;
  });

  async function nfs(proc, a, who) {
    const o = new Out();
    if (proc === 0) return o;
    if (live && proc === 21) return change(proc, a);
    if (live && proc === 7) { const c = new In(a.b); c.o = a.o; const n = nodeOf(c.bytes()); c.u64(); c.u32(); const how = c.u32(), r = await live.change(() => change(proc, a, who)); if (how && n && !n.dead && r.p[0].readUInt32BE(0) === OK) try { await live.commit(n); } catch (e) { return new Out().u32(codeOf(e), 0, 0); } return r; }   // safe before it is answered, if that was asked
    if (live && refuse[proc]) return proc === 2 ? live.change(() => change(proc, a, who)) : inLine('names', () => live.change(() => change(proc, a, who)));
    if (refuse[proc]) return o.u32(ROFS, ...Array(refuse[proc]).fill(0));
    const n = nodeOf(a.bytes());
    if (!n || n.dead) return proc === 1 ? o.u32(n ? STALE : BADHANDLE) : o.u32(n ? STALE : BADHANDLE, 0);
    const say = (status) => maybe(o.u32(status), n);
    if (proc === 1) return attr(o.u32(OK), n);
    if (proc === 3) {
      const want = a.bytes().toString('utf8').normalize('NFC');
      if (!n.kids) return say(NOTDIR);
      const kid = want === '.' ? n : want === '..' ? n.up || n : n.kids.get(want);
      return kid ? maybe(maybe(o.u32(OK).bytes(handle(kid)), kid), n) : say(NOENT);
    }
    if (proc === 4 && owners) { const { mode, uid: u = uid, gid: g = gid } = n.m.note, r = !who || who.uid === 0 ? 6 | (n.kids || mode & 0o111 ? 1 : 0) : (who.uid === u ? mode >> 6 : who.gid === g || who.gids.includes(g) ? mode >> 3 : mode) & 7; return say(OK).u32(a.u32() & ((r & 4 ? 0x01 : 0) | (r & 2 ? 0x0c | (n.kids ? 0x10 : 0) : 0) | (r & 1 ? 0x22 : 0))); }
    if (proc === 4) return say(OK).u32(a.u32() & ((n.kids || n.m.note.mode & 0o111 ? 0x23 : 0x01) | (!live ? 0 : n.kids ? 0x1c : n.m.note.mode & 0o200 ? 0x0c : 0)));   // read, look up, run; change, add, take away
    if (proc === 5) return n.m.note.t === 'l' ? say(OK).bytes(n.m.note.link) : say(INVAL);
    if (proc === 6) {
      const from = a.u64(), count = Math.min(a.u32(), MOST);
      if (n.m.note.t !== 'f') return say(n.kids ? ISDIR : INVAL);
      const to = Math.min(n.m.size, from + count);
      let b; try { b = from < to ? (live && n.w && await live.read(n, from, to)) || await read(n.m, from, to) : Buffer.alloc(0); if (b.length !== Math.max(0, to - from)) throw new Error('short'); } catch { return say(IO); }   // damage is an error, never wrong bytes
      return say(OK).u32(b.length, to >= n.m.size ? 1 : 0).bytes(b);
    }
    if (proc === 16 || proc === 17) {
      const plus = proc === 17, start = a.u64(); a.fixed(8); const few = a.u32(), most = Math.min(plus ? a.u32() : few, 256 * 1024);
      if (!n.kids) return say(NOTDIR);
      const all = [['.', n, 1], ['..', n.up || n, 2], ...n.list.slice(placeOf(n.list, start + 1), placeOf(n.list, start + 1) + 4096).map((k) => [k.name, k, k.seq])].filter((x) => x[2] > start), end = all.length;
      say(OK).raw(Buffer.alloc(8));
      let i = 0; const first = o.n;
      for (; i < end; i++) {
        const [nm, k, seq] = all[i], e = new Out().u32(1).u64(k.id).bytes(nm).u64(seq);
        if (plus) maybe(e, k).u32(1).bytes(handle(k));
        if (o.n + e.n + 32 > most) break;
        o.raw(e.done());
      }
      if (o.n === first && i < end) return maybe(new Out().u32(TOOSMALL), n);
      return o.u32(0, i >= end && (!end || all[end - 1][1] === n.list.at(-1) || !n.list.length) ? 1 : 0);
    }
    if (proc === 18) { const d = live && disk?.(); return (d ? say(OK).u64(d.size, d.free, d.free, nodes.length + 1e6, 1e6, 1e6) : say(OK).u64(total, 0, 0, nodes.length, 0, 0)).u32(0); }
    if (proc === 19) return say(OK).u32(MOST, MOST, 4096, MOST, MOST, 4096, 65536).u64(2 ** 53 - 1).u32(0, 1000000, 0x1a);
    if (proc === 20) return say(OK).u32(1, 255, 1, 1, 0, 1);
    return null;
  }
  function mounts(proc, a) {
    const o = new Out();
    if (proc === 1) return a.bytes().toString('utf8') === dir ? o.u32(OK).bytes(handle(root)).u32(1, 1) : o.u32(13);
    return proc === 0 || proc === 3 || proc === 4 ? o : proc === 2 || proc === 5 ? o.u32(0) : null;
  }
  async function answer(msg) {
    const a = new In(msg), xid = a.u32(); if (a.u32() !== 0) return null;
    const head = new Out().u32(xid, 1, 0, 0, 0);
    a.u32(); const prog = a.u32(), vers = a.u32(), proc = a.u32(); const kind = a.u32(), card = new In(a.bytes()); a.u32(); a.bytes();
    let who = null; if (kind === 1 && owners) { card.u32(); card.bytes(); who = { uid: card.u32(), gid: card.u32(), gids: [] }; for (let i = Math.min(card.u32(), 16); i > 0; i--) who.gids.push(card.u32()); }
    if (prog !== 100003 && prog !== 100005) return head.u32(1).done();
    if (vers !== 3) return head.u32(2, 3, 3).done();
    let r; try { r = prog === 100003 ? await nfs(proc, a, who) : mounts(proc, a); } catch (e) { return head.u32(e instanceof RangeError || e.code === 'ERR_OUT_OF_RANGE' ? 4 : 5).done(); }
    return r ? head.u32(0).raw(r.done()).done() : head.u32(3).done();
  }

  const open = new Set(), server = net.createServer((s) => {
    open.add(s); s.setNoDelay(true); s.on('error', () => {}); s.on('close', () => open.delete(s));
    let held = Buffer.alloc(0), parts = [];
    s.on('data', (d) => {
      held = held.length ? Buffer.concat([held, d]) : d;
      while (held.length >= 4) {
        const h = held.readUInt32BE(0), n = h & 0x7fffffff; if (n > 2 * MOST) return s.destroy();
        if (held.length < 4 + n) break;
        parts.push(held.subarray(4, 4 + n)); held = held.subarray(4 + n);
        if (parts.length > 64) return s.destroy();
        if (!(h >>> 31)) continue;
        const msg = Buffer.concat(parts); parts = [];
        answer(msg).then((r) => { if (!r || s.destroyed) return; const m = Buffer.alloc(4); m.writeUInt32BE((0x80000000 | r.length) >>> 0, 0); s.write(Buffer.concat([m, r])); }).catch(() => s.destroy());
      }
    });
  });
  const hear = (p) => new Promise((ok, no) => { server.once('error', no); server.listen(p, '127.0.0.1', () => { server.off('error', no); ok(); }); }); await hear(at0).catch((e) => { if (!at0) throw e; return hear(0); });   // the port it had before, if it is free
  dir = `/${crypto.randomBytes(16).toString('hex')}/${server.address().port}/${name}`;   // the port is in it, so that anyone who sees the disk can ask whether its program still runs
  return { port: server.address().port, dir, become, redo, find, read: async (n, from, to) => (live && n.w && await live.read(n, from, to)) || read(n.m, from, to), close: () => new Promise((ok) => { server.close(ok); for (const s of open) s.destroy(); }) };
}

/** soft: if this program dies, readers get an error and not a hang */
export async function mount({ port, dir }, folder, { write = false } = {}) {
  if (process.platform === 'linux') {   // Linux lets only root do this; anyone else gets normal files
const o = `vers=3,proto=tcp,port=${port},mountport=${port},mountproto=tcp,nolock,${write ? 'rw' : 'ro'},soft,timeo=100,retrans=6,rsize=${MOST},wsize=${MOST}`, from = `127.0.0.1:${dir}`;
    try { await run('mount', ['-t', 'nfs', '-o', o, from, folder], { timeout: 30000 }); } catch { await run('mount', ['-i', '-t', 'nfs', '-o', `${o},addr=127.0.0.1,mountaddr=127.0.0.1`, from, folder], { timeout: 30000 }); }   // the second: no NFS helper installed, so the kernel is asked itself
    return;
  }
  if (process.platform !== 'darwin') throw new Error('this computer has no way built yet to show it as a disk');
  await run('/sbin/mount_nfs', ['-o', `vers=3,tcp,port=${port},mountport=${port},${write ? 'rw' : 'rdonly'},soft,timeo=100,retrans=6,intr,locallocks,noresvport,rsize=${MOST},wsize=${MOST},readahead=4,rdirplus,actimeo=${write ? 1 : 3600}`, `127.0.0.1:${dir}`, folder], { timeout: 30000 });
}
export const unmount = (folder, force = false) => run(process.platform === 'darwin' ? '/sbin/umount' : 'umount', [...(force ? ['-f'] : []), folder], { timeout: 30000 });

/** disks of ours at `folder` or under it whose program is gone (it crashed) are taken away: they would only give errors, and stand where the drive should open again. One that still answers is never touched. -> the folders cleared */
export async function clearDead(folder) {
  if (!['darwin', 'linux'].includes(process.platform)) return [];
  let at; try { at = path.join(fs.realpathSync(path.dirname(path.resolve(folder))), path.basename(folder)); } catch { return []; }   // the folder itself is not touched: asking a dead disk anything takes long
  const cleared = [];
  for (const line of (await run('mount', [], { timeout: 30000 })).stdout.split('\n')) {
    const m = /^127\.0\.0\.1:\/[0-9a-f]{32}\/(\d+)\/[^/]* on (\/.*) (?:\(nfs|type nfs)/.exec(line); if (!m || (m[2] !== at && !m[2].startsWith(at + path.sep))) continue;   // regex-ok: a line of `mount`, with our own path in it
    const gone = await new Promise((ok) => { const c = net.connect(Number(m[1]), '127.0.0.1', () => { c.destroy(); ok(false); }); c.on('error', (e) => ok(e.code === 'ECONNREFUSED')); });
    if (gone) { await unmount(m[2], true); cleared.push(m[2]); }
  }
  return cleared;
}
