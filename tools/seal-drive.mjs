#!/usr/bin/env node
// seal-drive.mjs: a folder kept on a drive as a pharos: every piece of bytes once, every file a recipe (app/hyphae/pieces.mjs), under a passphrase asked in a popup (macOS).
//   <out>/log, <out>/keys   the space: its log (one bigfolder+) and keys, locked with the passphrase, so the drive opens without this computer
//   <out>/pieces            one sealed BIG FOLDER (app/big-folder.mjs) holding pack/<n> (pieces, one after another) and log/<n> (the transformations, in order)
//   node seal-drive.mjs backup <folder> <out>    keeps what is new, then reads every new piece back (--all: every piece). Run again to resume or update.
//   node seal-drive.mjs restore <out> <folder> [part]   every file is checked against the hash of the original; `part`: only what is under that path
//   node seal-drive.mjs mount <out> <folder>     the same files as a disk at <folder>, which can be changed (app/hyphae/live.mjs), each made from its pieces as it is read (virtual-drive.mjs). Ctrl+C takes it away.
//   node seal-drive.mjs app <out>                a window of its own: the passphrase is typed there, the files open from there, and the past is there. Where the drive cannot be a disk, the window is enough
//   node seal-drive.mjs open <out> <folder>      that disk, or where this computer cannot have it, normal files
//                                                --at "<time>" with restore, mount or open: as it was then. --flux: go back in time in the browser (app/flux-capacitor.mjs)
//   node seal-drive.mjs sleep <out>              looks after it: reads everything back, lays together what is read together, gives back room. A drive left open does this by itself when nobody is reading
//   node seal-drive.mjs watch                    opens every sealed drive as it is plugged in, in ~/Hyphae; `always on` / `always off`: from sign-in, by itself
// A pack is written before the log that names it, so a break leaves at most bytes nobody names.
// Not kept: extended attributes, owners, hard links.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile, execFileSync, spawn } from 'node:child_process';
import zlib from 'node:zlib';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { makeSoon, leftIn } from '../app/hyphae/soon.mjs';
import { makeLive, turns } from '../app/hyphae/live.mjs';
import { compare, together } from '../app/hyphae/lines.mjs';
import { makeFlux } from '../app/flux-capacitor.mjs';
import { serve, mount, unmount, clearDead } from './virtual-drive.mjs';
import { ask, drives, nameFor, always, recall, offerToKeep } from './devices.mjs';
import { openSpace } from '../app/engine.mjs';
import { fsBackend } from '../app/fs-backend.mjs';
import { openPhr, makePhr, isPhr, cardOf, holder } from '../app/phr-file.mjs';
import { runs } from '../app/bulk-places.mjs';
import { makePieces, cutAt, MAX, roomOf } from '../app/hyphae/pieces.mjs';
import { better, misses } from '../app/hyphae/paths.mjs';
import { firstWay } from '../app/hyphae/ways.mjs';
import { LANES } from '../app/limits.mjs';

const app = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'app');
const SKIP = new Set(['.Spotlight-V100', '.Trashes', '.fseventsd', '.TemporaryItems', '.DocumentRevisions-V100']);   // macOS's own, at the top of a drive
const CHUNK = 4 * 1024 * 1024, PACK = 64 * 1024 * 1024, ENTRIES = 20000;   // typed gaps: how much is gathered before it is written
const SMALL = 1024 * 1024, TURN = 5;   // typed gaps: what is a small file, and how many ms are spent on them before the write gets its turn
const QUIET = 60000, ENOUGH = 300, HELD = 8;   // typed gaps: how long nobody reads before it sleeps, how many new reads are worth weighing, how many blocks a reader is taken to remember
const over = (e) => Object.assign(new Error(`the drive: ${e.message}`), { over: true, say: e.code === 'ENOSPC' ? 'the drive is full' : `the drive: ${e.message}` });

/** write a file past this computer's memory, so that reading it back asks the drive. Asking for that when reading is too late: what was just written plainly is still handed back from memory (measured on macOS 14: FAT32, ExFAT, APFS).
 *  `dd` comes with macOS and Linux. -> false: it could not be done here, and nothing is said about the file */
const past = (f, bytes) => (!['darwin', 'linux'].includes(process.platform) ? Promise.resolve(false) : new Promise((ok) => {
  const p = spawn('dd', [`of=${f}`, 'ibs=1048576', `obs=${CHUNK}`, 'oflag=direct'], { stdio: ['pipe', 'ignore', 'ignore'] });
  p.on('error', () => ok(false)); p.on('close', (code) => ok(code === 0)); p.stdin.on('error', () => {}); p.stdin.end(bytes);
}));

/** a plain folder as a place for pieces: <tag>/<i / 1000>/<i>, each written whole or not at all. Any failure stops the run; it is not waited out. */
export function drivePlace(root) {
  const at = (tag, i) => path.join(root, tag, String(Math.floor(i / 1000)), String(i));
  const names = (d) => { try { return fs.readdirSync(d); } catch (e) { if (e.code === 'ENOENT') return []; throw over(e); } };
  const place = {
    /** true: what is put is written past memory. `plainly`: how many could not be */
    direct: false, plainly: 0,
    async put(tag, i, bytes) {
      try {   // not in the way of reading meanwhile; and on the drive itself, not only in this computer's memory, before it counts
        const f = at(tag, i); await fs.promises.mkdir(path.dirname(f), { recursive: true });
        const done = place.direct && await past(`${f}.tmp`, bytes); if (place.direct && !done) place.plainly++;
        const h = await fs.promises.open(`${f}.tmp`, done ? 'r+' : 'w'); try { if (!done) await h.writeFile(bytes); await h.sync(); } finally { await h.close(); }
        await fs.promises.rename(`${f}.tmp`, f);
      } catch (e) { throw over(e); }
    },
    async get(tag, i) { try { return new Uint8Array(fs.readFileSync(at(tag, i))); } catch (e) { if (e.code === 'ENOENT') return null; throw over(e); } },
    async have(tag) { return runs(names(path.join(root, tag)).flatMap((d) => names(path.join(root, tag, d))).filter((n) => /^\d+$/.test(n)).map(Number)); },   // regex-ok: our own file names
    async cut(tag, i) { fs.rmSync(at(tag, i), { force: true }); },
    async drop(tag) { fs.rmSync(path.join(root, tag), { recursive: true, force: true }); },
  };
  return place;
}

/** there is one of ours there: a folder, or one live file */
const there = (out) => (isPhr(out) ? fs.existsSync(out) : fs.existsSync(path.join(out, 'log')));
/** one program at a time on a drive: two would write over each other */
const claimed = new Set();
/** when this process began, or null where that cannot be asked. After a crash its number may be given to another program: number and beginning together are one program */
const began = (pid) => { try { return execFileSync('ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8', env: { ...process.env, LC_ALL: 'C', TZ: 'UTC' }, stdio: ['ignore', 'pipe', 'ignore'] }).trim() || null; } catch { return null; } };
const final = (e) => Object.assign(e, { final: true });
function claim(out) {
  const one = isPhr(out), f = one ? out : path.join(out, 'in-use.json'), me = { pid: process.pid, host: os.hostname(), began: began(process.pid) };
  let was = null; try { was = one ? holder.read(f) : JSON.parse(fs.readFileSync(f, 'utf8')); } catch { /* free, or left half written */ }
  if (was && was.host === me.host && (was.pid !== me.pid || claimed.has(f))) { let alive = true; try { process.kill(was.pid, 0); } catch (e) { alive = e.code === 'EPERM'; } if (alive && was.began) { const b = began(was.pid); alive = !b || b === was.began; } if (alive) throw new Error('this drive is already in use by another program or window of Hyphae'); }
  if (one) holder.write(f, me); else fs.writeFileSync(f, JSON.stringify(me)); claimed.add(f);
  return () => { claimed.delete(f); try { if (one) holder.write(f, null); else fs.rmSync(f, { force: true }); } catch { /* the drive is gone */ } };
}
async function open(out, passphrase, opts) {
  if (isPhr(out) && !fs.existsSync(out)) makePhr(out, crypto.randomUUID());
  if (fs.existsSync(path.join(out, 'seal.json'))) throw final(new Error('that backup is in the first format: open it with tools/sealed-v1, and use a new folder for a new backup'));
  let release; try { release = claim(out); } catch (e) { throw final(e); }
  try {
    const card = path.join(out, 'drive.json'); if (!isPhr(out) && !fs.existsSync(card)) fs.writeFileSync(card, JSON.stringify({ v: 1, id: crypto.randomUUID() }));   // says only that this is one of ours, and which
    return Object.assign(await openDrive(out, passphrase, opts), { release, out });
  } catch (e) { release(); throw final(e); }
}
async function openDrive(out, passphrase, { iterations, limits = {} } = {}) {
  // one file, or a folder of them: the same log, keys and pieces either way
  const one = isPhr(out) ? openPhr(out) : null, place = one ? one.place : drivePlace(path.join(out, 'pieces')), at = (name) => (one ? one.backend(name) : fsBackend(path.join(out, name)));
  let space; try { space = await openSpace({
    name: 'drive', backend: at('log'), blobBackend: at('keys'), passphrase, iterations, autosync: false,
    cells: JSON.parse(fs.readFileSync(path.join(app, 'vendor', 'pharos', 'cells.json'), 'utf8')),
    // no connection to share with anything: the lane's manners (waiting, taking turns) are turned off
    bulk: { open: () => place, quiet: () => true, net: () => ({}), limits: { share: 1, slowShare: 1, commitFiles: 1000, ...limits } },
  });
  await space.big.ready; } catch (e) { one?.close(); throw e; }
  return Object.assign(space, { place, one });
}
const shut = async (space) => { try { await space.settle(); space.close(); } finally { try { space.one?.close(); } finally { space.release(); } } };

/** a file to read. A small one is read at once, which is much quicker than asking and waiting; a large one leaves room for the write that is under way */
async function reader(file, size) {
  if (size > SMALL) { const h = await fs.promises.open(file, 'r'); return { read: async (b, at, n) => (await h.read(b, at, n, null)).bytesRead, stat: () => h.stat(), close: () => h.close() }; }
  const fd = fs.openSync(file, 'r'); return { read: (b, at, n) => fs.readSync(fd, b, at, n, null), stat: () => fs.fstatSync(fd), close: () => fs.closeSync(fd) };
}

/** every entry under root in the order of paths; what cannot be read is reported, never skipped in silence */
function* walk(root, errors, rel = '') {
  let here;
  try { here = fs.readdirSync(path.join(root, rel)); } catch (e) { errors.push(`${rel || '.'}: ${e.code}`); return; }
  const found = [];
  for (const name of here) {
    if (!rel && SKIP.has(name)) continue;
    const p = rel ? `${rel}/${name}` : name;
    try {
      const s = fs.lstatSync(path.join(root, p)), t = s.isDirectory() ? 'd' : s.isFile() ? 'f' : s.isSymbolicLink() ? 'l' : null;
      if (!t) errors.push(`${p}: not a file, folder or link`);
      else found.push({ p, t, key: t === 'd' ? `${name}/` : name, size: s.size, mtime: Math.round(s.mtimeMs), mode: s.mode & 0o777, ...(t === 'l' ? { link: fs.readlinkSync(path.join(root, p)) } : {}) });
    } catch (e) { errors.push(`${p}: ${e.code}`); }
  }
  for (const e of found.sort((a, b) => (a.key < b.key ? -1 : 1))) { yield e; if (e.t === 'd') yield* walk(root, errors, e.p); }
}

const sha = (b) => crypto.createHash('sha256').update(b).digest('base64');
// compression, piece by piece, before the drive is sealed: brotli, which every Node that can open a drive has. Quickly as it is written; hard while it sleeps. Measured 2027-01-01 on installed programs (EXPLORATORY: 23 MB of programs, 22 MB of code):
// kept of each 100 bytes, programs and code: deflate 1 (until then) 38 and 34, brotli 5 30 and 28, brotli 11 26 and 25; opened at 120 to 300 MB a second, all of them. Typed gaps: the first 64 KB stand for the rest, and it is kept compressed only when a sixteenth or more comes off
const SAMPLE = 64 * 1024, worth = (small, all) => small <= all - all / 16, deflate = (b) => zlib.deflateRawSync(b, { level: 1 });
const brotli = (b, q) => ({ params: { [zlib.constants.BROTLI_PARAM_QUALITY]: q, [zlib.constants.BROTLI_PARAM_LGWIN]: 22, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: b.length } });
/** the bytes compressed, or null when that gives too little */
const shrink = (b) => { if (!b.length || !worth(deflate(b.subarray(0, SAMPLE)).length, Math.min(b.length, SAMPLE))) return null; const out = zlib.brotliCompressSync(b, brotli(b, 5)); return worth(out.length, b.length) ? out : null; };
const press = promisify(zlib.brotliCompress), shrinkHard = async (b) => { const out = await press(b, brotli(b, shrinking.hard)); return worth(out.length, b.length) ? out : null; };
const grow = (b, p) => { const out = p.how === 'd' ? zlib.inflateRawSync(b, { maxOutputLength: p.size }) : zlib.brotliDecompressSync(b, { maxOutputLength: p.size }); if (out.length !== p.size) throw new Error('a piece is not as long as it was'); return out; };
/** false: new pieces are written as they are and left for a sleep (tests). hard: how hard a sleep presses, of 11 */
export const shrinking = { on: true, hard: 11 };
const nameOf = (kind, n) => `${kind}/${String(n).padStart(8, '0')}`;
const inMemory = (p, b) => ({ path: p, file: { size: b.length, lastModified: 0, type: '', slice: (a, z) => ({ async arrayBuffer() { return new Uint8Array(b.subarray(a, z)).buffer; } }) } });

/** the pieces and the log of one drive */
async function openStore(space, id) {
  await space.bigFolders.upkeep(id);   // first of all: what a break left half written is finished. A list read before that is old, and acting on it loses packs
  const rows = new Map((await space.bigFolders.find(id, '', { limit: Number.MAX_SAFE_INTEGER })).rows.map((r) => [r.path, r]));
  const numbers = (kind) => [...rows.keys()].filter((p) => p.startsWith(`${kind}/`)).map((p) => Number(p.slice(kind.length + 1))).sort((a, b) => a - b);
  if ([...rows.keys()].some((p) => !p.startsWith('pack/') && !p.startsWith('log/'))) throw new Error('that folder was made by an earlier version: use a new one');
  const state = makePieces(), logs = numbers('log'), handles = new Map();
  if (logs.some((n, i) => n !== i + 1)) throw new Error('part of the log is missing from this drive');
  const read = async (p, from, to) => {
    let h = handles.get(p);
    if (!h) { if (!rows.has(p)) throw new Error(`${p} is missing`); h = await space.bigFolders.open(id, rows.get(p)); if (handles.size >= 8) handles.delete(handles.keys().next().value); handles.set(p, h); }
    return h.read(from, to);
  };
  const write = async (p, b) => {
    if (rows.has(p)) throw new Error(`${p} is there already`);
    const r = await space.bigFolders.add(id, [inMemory(p, b)]);
    if (r.files !== 1 || r.skippedCount) throw new Error(`${p} could not be written`);
    const row = (await space.bigFolders.find(id, p, { limit: 1 })).rows[0];
    if (!row || row.path !== p || row.size !== b.length) throw new Error(`${p} could not be found after it was written`);
    rows.set(p, row);
  };
  for (const n of logs) { const p = nameOf('log', n); for (const e of JSON.parse(Buffer.from(await read(p, 0, rows.get(p).size)))) state.apply(e); }
  let packs = Math.max(state.top, numbers('pack').at(-1) || 0), segments = logs.length, open = [], full = 0, said = [], writing = Promise.resolve();
  let waiting = new Map(), flying = { pack: 0, at: new Map() };   // pieces not on the drive yet, by where they will lie
  const put = (e) => { state.apply(e); said.push(e); }, sayOn = (id, e) => { if (['made', 'gone', 'named'].includes(e[0]) && state.on !== id) put(['on', id]); put(e); }, say = (e) => sayOn('', e);   // names are always said on the line they belong to
  /** a piece as it was, whole, wherever and however it lies */
  const grown = new Map(), load = async (p, pack = p.pack, at = p.at) => { const raw = await read(nameOf('pack', pack), at, at + roomOf(p)); return p.stored ? grow(raw, p) : raw; };
  const opened = async (p) => { const k = `${p.pack}/${p.at}`; let b = grown.get(k); if (!b) { b = await load(p); if (grown.size >= 8) grown.delete(grown.keys().next().value); grown.set(k, b); } return b; };
  let toolLeft = false; const pressed = new Map();   // pieces pressed in a sleep that was broken off, for the next one: at most one pack of them
  const store = {
    state, say,
    /** true: a pack may be written, but what was said waits for `flush`, so that the log only ever goes from one whole state to the next (live.mjs, with `soon`) */
    held: false,
    /** the same store, written to and seen on one line of time */
    on: (id) => ({ state: state.line(id), say: (e) => sayOn(id, e), keep: store.keep, flush: store.flush, bytes: store.bytes, get waiting() { return said.length; } }),
    /** the number of the piece holding these bytes, kept now if it was not */
    async keep(b) {
      const hash = sha(b), had = state.find(hash);
      if (had !== undefined && !state.lost.has(had)) return had;
      const own = Buffer.from(b), less = shrinking.on ? shrink(own) : null, lay = less || own, how = less ? ['q'] : [];
      say(had !== undefined ? ['repacked', [[had, packs + 1, full, lay.length, ...how]]] : shrinking.on ? ['packed', hash, packs + 1, full, own.length, lay.length, ...how] : ['piece', hash, packs + 1, full, own.length]); open.push(lay); waiting.set(full, own); full += lay.length;
      const n = had ?? state.pieces.length - 1;
      if (full >= PACK) await store.send(!store.held);
      return n;
    },
    /** begin writing what is gathered, once the write before it is done: one pack fills while one is written, never more. A write that failed is said here, and nothing is written after it */
    async send(names = true) {
      await writing;
      if (names && said.length && !toolLeft) { toolLeft = true; if (!sameLog(space.out)) leaveTool(space.out); }   // the tool beside the drive must be able to read what is written now
      const b = full ? Buffer.concat(open) : null, p = b ? ++packs : 0, l = names && said.length ? JSON.stringify(said) : null, s = l ? ++segments : 0;
      open = []; full = 0; if (names) said = []; if (b) flying = { pack: p, at: waiting }; waiting = new Map();
      writing = (async () => { if (b) await write(nameOf('pack', p), b); if (l) await write(nameOf('log', s), Buffer.from(l)); })();
      writing.catch(() => {});   // it is thrown to whoever waits next
    },
    async flush() { await store.send(); await writing; },
    /** nothing is under way any more, however it went */
    idle: () => writing.catch(() => {}),
    get waiting() { return said.length; },
    /** bytes [from, to) of a thing, made from its pieces */
    async* bytes(m, from, to, seen = () => {}) { for (const { piece, from: a, to: b } of state.parts(m, from, to)) { seen(piece.n); const soon = piece.pack === packs + 1 ? waiting.get(piece.at) : piece.pack === flying.pack ? flying.at.get(piece.at) : null; yield soon ? soon.subarray(a, b) : piece.stored ? (await opened(piece)).subarray(a, b) : read(nameOf('pack', piece.pack), piece.at + a, piece.at + b); } },
    /** read packs back: every piece against its hash -> the pieces that are wrong */
    async check(all, tell, awake = () => false) {
      const by = new Map(), bad = [], good = [], found = [];
      const held = state.held(); for (const p of held) if (all || !state.checked.has(p.pack)) (by.get(p.pack) || by.set(p.pack, []).get(p.pack)).push(p);
      let n = 0;
      for (const [pack, list] of by) {
        if (awake()) break;
        const was = bad.length;
        for (const p of list) try { if (sha(await load(p)) !== p.hash) bad.push(p); else if (state.lost.has(p.n)) found.push([p.n, p.pack, p.at]); } catch { bad.push(p); }
        if (bad.length === was && !state.checked.has(pack)) good.push(pack);
        n += list.length; tell(n, held.length);
      }
      if (found.length) say(['moved', found]);
      if (bad.length) say(['lost', bad.map((p) => p.n)]);
      if (good.length) say(['checked', good]);
      return { read: n, bad };
    },
    /** packs no piece lies in any more are given back. Nobody may be in the middle of reading one */
    async drop() {
      const live = new Set(state.held().map((p) => p.pack)), gone = numbers('pack').filter((n) => !live.has(n)).map((n) => nameOf('pack', n));
      if (gone.length) await space.bigFolders.remove(id, gone.map((p) => rows.get(p)));
      for (const p of gone) { rows.delete(p); handles.delete(p); }
      return gone.length;
    },
    /** lay these pieces one after another in new packs: each read whole, written, read back, and only then named there. The old bytes stay until `drop` */
    async move(list, awake) {
      let moved = 0;
      for (let i = 0; i < list.length && !awake();) {
        const parts = [], at = []; let size = 0; const lost = [];
        for (; i < list.length && size < PACK; i++) { const p = list[i]; let b = null; try { b = await read(nameOf('pack', p.pack), p.at, p.at + roomOf(p)); if (sha(p.stored ? grow(b, p) : b) !== p.hash) b = null; } catch { b = null; } if (!b) { lost.push(p.n); continue; } at.push([p.n, packs + 1, size, p]); parts.push(Buffer.from(b)); size += roomOf(p); }
        if (lost.length) say(['lost', lost]);
        if (size) {
          const name = nameOf('pack', packs + 1); space.place.direct = true; try { await write(name, Buffer.concat(parts, size)); } finally { space.place.direct = false; } packs++;
          for (const [, , a, p] of at) if (sha(await load(p, packs, a)) !== p.hash) throw new Error('what was moved did not come back as it was: it stays where it is');
          say(['moved', at.map(([n, pack, a]) => [n, pack, a])]); say(['checked', [packs]]); moved += size;
        }
        await store.flush();
      }
      return moved;
    },
    /** make it smaller while nobody reads, a pack at a time: every piece not yet pressed hard, written anew, read back, named there, and the old pack given back. -> bytes saved */
    async squeeze(awake = () => false, room = Infinity) {
      const by = new Map(); let saved = 0, left = [];
      for (const p of state.held()) (by.get(p.pack) || by.set(p.pack, []).get(p.pack)).push(p);
      const sayLeft = () => { if (left.length) say(['tried', left]); left = []; };
      for (const [pack, list] of by) {
        if (awake() || room < PACK) break;
        const fresh = list.filter((p) => !p.hard && (p.stored ? p.how !== 'h' : !p.tried) && !state.lost.has(p.n)); if (!fresh.length) continue;
        let gain = 0, unread = false, stopped = false;
        for (const p of fresh) {
          if (awake()) { stopped = true; break; }   // what is pressed already is kept for the next time it sleeps
          try { let s = pressed.get(p.n); if (s === undefined) { const head = p.stored ? null : await read(nameOf('pack', pack), p.at, p.at + Math.min(SAMPLE, p.size)); if (head && !worth(deflate(head).length, head.length)) s = null; else { const b = await load(p); if (sha(b) !== p.hash) throw new Error('not as it was'); s = await shrinkHard(b); } pressed.set(p.n, s); }
            if (s && s.length < roomOf(p)) gain += roomOf(p) - s.length; } catch { unread = true; }
        }
        if (stopped) break;
        const done = () => { for (const p of fresh) pressed.delete(p.n); };
        if (unread) { done(); continue; }   // a pack that does not read back is for `check` to say
        const now = list.reduce((n, p) => n + roomOf(p), 0);
        if (!worth(now - gain, now)) { done(); left.push(...fresh.map((p) => p.n)); if (left.length >= 4096) sayLeft(); continue; }
        const parts = [], at = [], hard = new Set(fresh.map((p) => p.n)); let size = 0, whole = true;
        for (const p of list) { let b = pressed.get(p.n), how = 'h'; if (!b || b.length >= roomOf(p)) { how = p.stored ? (hard.has(p.n) && p.how === 'q' ? 'h' : p.how) : null; try { b = Buffer.from(await read(nameOf('pack', pack), p.at, p.at + roomOf(p))); if (sha(p.stored ? grow(b, p) : b) !== p.hash) whole = false; } catch { whole = false; } } if (!whole) break; at.push([p.n, packs + 1, size, b.length, how, p]); parts.push(b); size += b.length; }
        done(); if (!whole) continue;
        const name = nameOf('pack', packs + 1); space.place.direct = true; try { await write(name, Buffer.concat(parts, size)); } finally { space.place.direct = false; } packs++;
        for (const [, , a, len, how, p] of at) { const b = await read(name, a, a + len); if (sha(len < p.size ? grow(b, { size: p.size, how }) : b) !== p.hash) throw new Error('what was compressed did not come back as it was: it stays as it is'); }
        say(['repacked', at.map(([n, k, a, len, how]) => [n, k, a, len, ...(how ? [how] : [])])]); say(['checked', [packs]]); const slow = at.filter(([n, , , , how]) => how === 'd' && hard.has(n)).map(([n]) => n); if (slow.length) say(['tried', slow]); await store.flush(); saved += gain;
        if (!awake()) await store.drop();
      }
      sayLeft(); await store.flush();
      return saved;
    },
    /** look after it: check, lay together, give back. `awake()` true: someone is reading, so stop. `room`: bytes it may take meanwhile */
    async rest({ awake = () => false, room = Infinity, all = false, tell = () => {} } = {}) {
      await store.flush(); let dropped = await store.drop();
      const { bad } = await store.check(all, tell, awake), P = state.pieces, bytes = (l) => l.reduce((n, p) => n + roomOf(p), 0);
      // what neither the present nor the past that is kept (pieces.mjs `KEEPING`) is made of is let go, for good. Only once the last backup finished and was whole: before that, pieces without a name may be ones it is still to name
      const used = state.wanted(), idle = state.passed && !awake() ? state.held().filter((p) => !used.has(p.n)) : [];
      if (idle.length) { leaveTool(space.out); say(['freed', idle.map((p) => p.n)]); await store.flush(); dropped += await store.drop(); }   // the tool first: the one beside the backup must be able to read what is written now
      const squeezed = await store.squeeze(awake, room);
      const blocks = (pack, at, size) => { const out = []; for (let b = Math.floor(at / CHUNK); b * CHUNK < at + size; b++) out.push(`${pack}/${b}`); return out; };
      const cost = (front, reads) => { const to = new Map(); let o = 0; for (const n of front) { to.set(n, blocks('new', o, roomOf(P[n]))); o += roomOf(P[n]); } return misses(reads, (n) => to.get(n) || blocks(P[n].pack, P[n].at, roomOf(P[n])), HELD); };
      const best = awake() ? null : better(state.reads.filter((n) => !P[n].freed), { cost, moving: (front) => 2 * bytes(front.map((n) => P[n])) / CHUNK });
      const front = (best?.front || []).map((n) => P[n]).filter((p) => !state.lost.has(p.n)), fits = bytes(front) <= room, list = fits ? front : [], moving = new Set(list), left = new Map();
      for (const p of state.held()) if (!moving.has(p)) (left.get(p.pack) || left.set(p.pack, []).get(p.pack)).push(p);
      // a pack is emptied when that gives back more bytes than it moves: what is left in it is read once and written once. Most given back for the moving first, as far as there is room
      const packed = [...left].map(([pack, l]) => ({ l, size: bytes(l), back: (rows.get(nameOf('pack', pack))?.size || 0) - bytes(l) })).filter((x) => x.back > 2 * x.size && !x.l.some((p) => state.lost.has(p.n))).sort((x, y) => y.back / y.size - x.back / x.size);
      let taken = bytes(list), full = !fits; for (const x of packed) if (taken + x.size <= room) { list.push(...x.l); taken += x.size; } else full = true;
      space.place.plainly = 0; const moved = list.length ? await store.move(list, awake) : 0;
      if (space.one && !awake()) await space.one.tidy(awake);
      const stopped = awake(); if (!stopped) say(['slept', new Date().toISOString()]); await store.flush();
      return { squeezed, freed: bytes(idle), bad: state.lost.size, found: bad.length, way: best?.way || null, moved, dropped, stopped, noRoom: full, fromDrive: space.place.plainly === 0 };   // fromDrive false: what was moved was read back, but perhaps from this computer's memory
    },
  };
  return store;
}

/** where its journal lies, and: does it hold saves that the log has not got yet? Then it was cut off while in use, and only opening it as a disk puts them in */
const soonAt = (space) => (space.one ? space.one.journal : path.join(space.out, 'soon')), cutOff = (space, store) => leftIn(soonAt(space), store.state.soon?.n || 0);
const behind = () => final(new Error('this drive was cut off while it was in use, and its last saves are not in yet: open it once as a disk, and close it'));

export async function backup(src, out, passphrase, { log = () => {}, all = false, ...opts } = {}) {
  if (!isPhr(out)) fs.mkdirSync(out, { recursive: true });
  const space = await open(out, passphrase, opts); let store = null;
  try {
    let id = space.bigFolders.all()[0]?.id;
    if (!id) {
      const at = await space.big.addPlace({ kind: 'folder', config: { ref: 'drive' } });
      id = await space.bigFolders.create({ name: path.basename(path.resolve(src)), ws: 'drive', at });
    }
    store = await openStore(space, id); if (cutOff(space, store)) throw behind(); let left = 0, dated = false; const { state } = store, tops = new Set([...state.made.keys()].map((p) => p.split('/')[0]));
    let here = null; try { here = fs.readdirSync(src); } catch { /* the walk says so */ }
    if (here && tops.size && !here.some((n) => tops.has(n))) throw final(new Error(`nothing in ${src} is on this drive. Is the right one plugged in? To keep something else, use a new folder`));   // else all of it would count as deleted, and be let go
    const buf = Buffer.alloc(MAX), date = () => { if (!dated) { dated = true; store.say(['at', new Date().toISOString(), false]); } }; if (state.live) date();   // from here on it is a folder taken in, not a change by hand
    let told = Date.now(), done = 0, errors, read = 0, turn = performance.now();
    const tell = (line) => { if (Date.now() - told > 10000) { told = Date.now(); log(line()); } };
    for (let again = false; ; again = true) {   // a second time only for pieces that did not come back: they are kept again from the folder itself
    errors = []; const seen = new Set();
    for (const e of walk(src, errors)) {
      seen.add(e.p);
      if (performance.now() - turn > TURN) { await new Promise((r) => setImmediate(r)); turn = performance.now(); }
      if (state.mine.has(e.p)) { if (!again) left++; continue; }   // changed on the open drive since: that is the newer one
      const was = state.made.get(e.p), note = { t: e.t, mtime: e.mtime, mode: e.mode, ...(e.link !== undefined ? { link: e.link } : {}) };
      if (was && was.size === (e.t === 'f' ? e.size : 0) && JSON.stringify(was.note) === JSON.stringify(note) && !(state.lost.size && was.recipe.some((n) => state.lost.has(n)))) continue;
      const whole = crypto.createHash('sha256'), recipe = [];
      let size = 0;
      if (e.t === 'f') {
        let fd; try { fd = await reader(path.join(src, e.p), e.size); } catch (x) { errors.push(`${e.p}: ${x.code}`); continue; }
        let why = null;
        try {
          const fill = async (have) => { for (let n; have < MAX && (n = await fd.read(buf, have, MAX - have)) > 0;) have += n; return have; };
          for (let have = 0; ;) {
            try { have = await fill(have); } catch (x) { why = x.code; break; }
            if (!have) break;
            const end = cutAt(buf, have), b = buf.subarray(0, end);
            whole.update(b); recipe.push(await store.keep(b)); size += end; done += end;
            buf.copy(buf, 0, end, have); have -= end;
            tell(() => { const s = state.sizes(); return `${(done / 1e9).toFixed(1)} GB read, ${(s.kept / 1e9).toFixed(1)} GB kept`; });
          }
          const now = await fd.stat();
          if (!why && (size !== e.size || Math.round(now.mtimeMs) !== e.mtime)) why = 'it changed while it was being read';
        } finally { await fd.close(); }
        if (why) { errors.push(`${e.p}: ${why}`); continue; }
      }
      date(); store.say(['made', e.p, { size, hash: e.t === 'f' ? whole.digest('base64') : '', recipe, note }]);
      if (store.waiting >= ENTRIES) await store.send();
    }
    if (!errors.length) for (const p of [...state.made.keys()]) if (!seen.has(p) && !state.mine.has(p)) { date(); store.say(['gone', p]); }   // only when the whole folder could be seen
    await store.flush();
    log('kept. Now reading it back.');
    const r = await store.check(all && !again, (n, of) => tell(() => `${n} of ${of} pieces read back`));
    read += r.read;
    if (r.bad.length && !again) { log(`${r.bad.length} pieces did not come back as they were. Keeping them again.`); continue; }
    if (state.lost.size) for (const [name, m] of state.made) if (m.recipe.some((n) => state.lost.has(n))) errors.push(`${name}: a piece of it did not come back as it was`);
    break;
    }
    if (!errors.length && !state.passed) store.say(['pass', new Date().toISOString()]);
    await store.flush();
    leaveTool(out);
    return { items: state.made.size, read, left, ...state.sizes(), errors };
  } finally { await store?.idle(); await shut(space); }
}

/** times and permissions, as far as this disk keeps them */
const dress = (file, { t, mode, mtime }) => { try { if (t === 'f') fs.chmodSync(file, mode | 0o200); fs.utimesSync(file, new Date(), new Date(mtime)); } catch { /* the bytes are what counts */ } };

export async function restore(out, into, passphrase, { only = '', keepFree = 0, asOf = null, ...opts } = {}) {
  if (!there(out)) throw new Error('there is no Hyphae folder or .phr file there');
  const space = await open(out, passphrase, opts);
  try {
    fs.mkdirSync(into, { recursive: true });
    if (fs.readdirSync(into).length) throw new Error('restore into an empty folder');
    const id = space.bigFolders.all()[0]?.id;
    if (!id) throw new Error('this drive is empty');
    const store = await openStore(space, id), errors = [], then = asOf === null ? null : store.state.asOf(asOf), all = [...(then?.made || store.state.made)].filter(([p]) => !only || p === only || p.startsWith(`${only}/`)), of = (t) => all.filter(([, m]) => m.note.t === t);
    const to = (p) => { if (p.split('/').some((s) => !s || s === '.' || s === '..')) throw new Error(`unsafe name on this drive: ${p}`); return path.join(into, ...p.split('/').map((s) => nameFor(s))); };
    if (!then && cutOff(space, store)) errors.push(`${behind().message}: what follows is from before them`);
    if (then) for (const p of then.gaps) if (!only || p === only || p.startsWith(`${only}/`)) errors.push(`${p}: that version was let go${then.made.has(p) ? '; an older one is there' : ''}`);
    if (!all.length && then) throw new Error(errors.length ? 'what was there then was let go' : 'nothing was there then');
    if (!all.length) throw new Error(only ? `there is no ${only} on this drive` : 'this drive is empty');
    const need = all.reduce((n, [, m]) => n + m.size, 0), disk = fs.statfsSync(into), free = disk.bavail * disk.bsize;
    if (need + keepFree > free) throw new Error(`the files need ${(need / 1e9).toFixed(1)} GB and there is ${(free / 1e9).toFixed(1)} GB free there`);
    // what this disk cannot hold (a link, a file over 4 GB, two names it takes for one) is said, and the rest goes on
    const each = (p, go) => { try { go(); } catch (e) { if (e.code === 'ENOSPC' || !e.code) throw e; errors.push(`${p}: ${e.code}`); } };
    for (const [p] of of('d')) each(p, () => fs.mkdirSync(to(p), { recursive: true }));
    for (const [p, m] of of('f')) {
      const file = to(p), h = crypto.createHash('sha256');
      let fd = null, why = null;
      each(p, () => { fs.mkdirSync(path.dirname(file), { recursive: true }); fd = fs.openSync(file, 'wx'); });
      if (fd === null) continue;
      try { let i = 0; for await (const b of store.bytes(m)) { if (!m.hash && sha(b) !== store.state.pieces[m.recipe[i++]].hash) throw new Error('a piece of it is damaged'); h.update(b); for (let at = 0; at < b.length;) at += fs.writeSync(fd, b, at); } } catch (e) { if (e.code === 'ENOSPC') throw e; why = e.code || e.message; } finally { fs.closeSync(fd); }
      if (!why && m.hash && h.digest('base64') !== m.hash) why = 'it does not match the original';
      if (why) { fs.rmSync(file); errors.push(`${p}: ${why}`); continue; }   // a wrong file is never left as if it were right
      dress(file, m.note);
    }
    // links last, so nothing is ever written through one; one whose folder is itself a link is refused
    const root = fs.realpathSync(into);
    for (const [p, m] of of('l')) {
      const file = to(p), dir = path.dirname(file);
      fs.mkdirSync(dir, { recursive: true });
      if (fs.realpathSync(dir) !== path.join(root, path.relative(into, dir))) throw new Error(`unsafe link on this drive: ${p}`);
      each(p, () => fs.symlinkSync(m.note.link, file));
    }
    for (const [p, m] of of('d').reverse()) dress(to(p), m.note);
    return { restored: all.length - errors.length, errors, finished: !!store.state.passed };
  } finally { await shut(space); }
}

/** the drive's files as a disk at `at`. What is changed there is kept, and what was there before stays in the past. `asOf` (ms): as it was then, read-only. -> { close, ... } */
export async function show(out, at, passphrase, { mounting = mount, unmounting = unmount, quiet = QUIET, asOf = null, flux = false, title = path.basename(at), diskless = false, live: how = {}, soon = false, owners = null, port = 0, look = (at) => fs.promises.readdir(at), tell = console.error, ...opts } = {}) {
  if (!there(out)) throw new Error('there is no Hyphae folder or .phr file there');
  await clearDead(at); fs.mkdirSync(at, { recursive: true });
  if (fs.readdirSync(at).length) throw final(new Error('open it on an empty folder'));
  const space = await open(out, passphrase, opts); let served = null;
  try {
    const id = space.bigFolders.all()[0]?.id; if (!id) throw new Error('this drive is empty');
    const store = await openStore(space, id);
    if (asOf === null && !sameLog(out)) leaveTool(out);   // the tool on the drive must be able to read what is written from here on
    let last = Date.now(), seen = [], resting = null, closing = false, unchecked = store.state.held().some((p) => !p.tried || !store.state.checked.has(p.pack)), tidy = false;
    const disk = () => { const d = fs.statfsSync(out); return { size: d.blocks * d.bsize, free: d.bavail * d.bsize }; };
    const saw = (n) => { last = Date.now(); if (seen.at(-1) !== n) seen.push(n); if (seen.length > 2 * ENTRIES) seen = seen.slice(-ENTRIES); };
    const living = { room: () => disk().free, touch: () => { last = Date.now(); unchecked = true; }, saw, tell, inStore: turns(), ...(asOf === null && (soon || space.one || cutOff(space, store)) ? { journal: makeSoon(soonAt(space), store.state.soon?.secret || crypto.randomBytes(32).toString('hex')) } : {}), ...how }, live = asOf !== null ? null : makeLive(store, living);
    const note = async () => { if (seen.length) { store.say(['at', new Date().toISOString(), store.state.live]); store.say(['read', seen]); seen = []; } await store.flush(); }, alone = live ? live.alone : (go) => go();
    const bytesOf = async (m, from, to) => { const parts = []; for await (const b of store.bytes(m, from, to, saw)) parts.push(b); return parts.length === 1 ? parts[0] : Buffer.concat(parts); };
    served = await serve([...(asOf === null ? store.state.made : store.state.asOf(asOf).made)], async (m, from, to) => { return bytesOf(m, from, to); }, { name: path.basename(at), live, disk, owners, port }); if (living.journal) await live.redo(served.redo);
    let mounted = true; try { await mounting(served, at, { write: !!live }); } catch (e) { if (!diskless) throw e; mounted = false; tell(`no disk here (${e.message}): the window alone`); }
    // macOS asks once for each app whether it may open files on a "network volume", and holds the first look until someone answers: say so, and wait
    const held = setTimeout(() => tell('Waiting to open the drive. If macOS asks to let this app open files on a network volume, that is this drive: choose Allow.'), 3000);
    if (mounted) try { if ((await look(at)).length === 0 && store.state.made.size) throw new Error('the disk came up empty'); } catch (e) { await unmounting(at, true).catch(() => {}); if (!diskless) throw e; mounted = false; tell(`no disk here (${e.message}): the window alone`); } finally { clearTimeout(held); }   // macOS was told no, or nobody answered: the files still open from the window
    clearTimeout(held);
    const open = new Map(live ? [['', { live, served, folder: mounted ? at : null }]] : []), lineTurn = turns();   // the lines of time that are open, each with its own changes; a disk of its own when asked
    // nobody reading for a while, and enough read since it last slept: it looks after itself, and stops when someone reads
    const timer = setInterval(() => {
      if (resting || closing || [...open.values()].some((l) => (!living.journal && l.live.waiting) || l.live.broken) || Date.now() - last < quiet) return;
      if (!seen.length && store.state.fresh < ENOUGH && !unchecked && !tidy) return;
      const began = last;   // with a journal something is always waiting: it is put away first, or the drive would only ever grow while it is open
      resting = (living.journal && live.waiting ? live.settled() : Promise.resolve()).then(() => last !== began || closing ? null : alone(async () => { await note(); if (store.state.fresh >= ENOUGH || unchecked || tidy) { const r = await store.rest({ awake: () => closing || last !== began, room: disk().free - PACK }); if (r.found) tell(`${r.found} pieces did not come back as they were written. Look at the drive: it may be failing.`); if (!r.stopped) unchecked = tidy = false; } })).catch((e) => { clearInterval(timer); console.error(`it could not look after itself: ${e.message}`); }).finally(() => { resting = null; });
    }, Math.min(5000, quiet));
    // Flux Capacitor (app/flux-capacitor.mjs): its door is a file beside the disk that only this person can read
    const thens = new Map(), door = `${at} - Flux Capacitor.html`; let past = null;
    /** a line, open for changes; with `disk`, as a disk beside the first */
    const lineAt = (id, wantDisk = false) => lineTurn(async () => {
      if (closing) throw new Error('the drive is being closed'); const L = store.state.lines.get(id); if (!L || L.closed !== null) throw new Error('that line of time is not there'); let l = open.get(id);
      if (!l) { const mine = makeLive(store.on(id), living.journal ? { ...living, journal: null, through: () => live.fresh() } : living);   // the journal is the first line's alone
        l = { live: mine, served: await serve([...L.made], bytesOf, { name: L.name, live: mine, disk }), folder: null }; open.set(id, l); }
      if (wantDisk && !l.folder) { const to = `${at} ~ ${L.name}`; await clearDead(to); fs.mkdirSync(to, { recursive: true }); if (fs.readdirSync(to).length) throw new Error(`${to} already holds files`); await mounting(l.served, to, { write: true }); l.folder = to; }
      return l;
    });
    const closeLine = (id, force) => lineTurn(async () => { const l = open.get(id); if (!l) return; if (l.folder) { await unmounting(l.folder, force); try { fs.rmdirSync(l.folder); } catch { /* it stays, empty */ } l.folder = null; } open.delete(id); try { await l.live.close(); } finally { await l.served.close(); } });
    const nowAt = () => store.say(['at', new Date().toISOString(), true]), both = async (from, into) => { const S = store.state.lines, a = S.get(from), b = S.get(into); if (!a || !b || a.closed !== null || b.closed !== null) throw new Error('that line of time is not there'); await drive.settled(from); await drive.settled(into); return [a, b]; };
    const drive = !flux || !live ? null : {
        /** split a line off `from` as it was at `t` (null: now), whole or one folder of it -> its id */
        async split({ from = '', at: t = null, in: dir = '', name }) {
          const S = store.state.lines; if (!S.has(from) || S.get(from).closed !== null) throw new Error('that line of time is not there'); await drive.settled(from); name = name.normalize('NFC').trim();
          if (!name || name.length > 60 || name.startsWith('.') || [...name].some((c) => c < ' ' || '/\\:*?"<>|'.includes(c))) throw new Error('give it a short name without / \\ : * ? " < > |'); if (name.toLowerCase() === 'main' || [...S.values()].some((L) => L.closed === null && L.name.toLowerCase() === name.toLowerCase())) throw new Error('there is a line with that name already');
          const then = t === null ? { made: S.get(from).made, gaps: [] } : store.state.asOf(t, S.get(from)); if (dir && !then.made.has(dir) && ![...then.made.keys()].some((p) => p.startsWith(`${dir}/`))) throw new Error('that folder was not there then');
          const id = crypto.randomBytes(6).toString('hex'); live.whole(); nowAt(); store.say(['line+', id, { name, from, at: t, in: dir }]); await alone(() => store.flush()); return { id, older: then.gaps.filter((p) => !dir || p.startsWith(`${dir}/`)).length };
        },
        compare: async (from, into) => compare(...await both(from, into), store.state.acts),
        async merge(from, into, chosen) {
          const [a, b] = await both(from, into), { goal, only } = together(a, b, chosen, a.name || 'main', store.state.acts), l = await lineAt(into), changed = only.size ? await l.served.become('', goal, only) : 0; await l.live.settled();
          nowAt(); store.say(['merged', from, into]); await alone(() => store.flush()); return changed;
        },
        /** let a line go, or take it up again */
        async letGo(id, closed = true) {
          const L = store.state.lines.get(id); if (!L?.parent) throw new Error('that line of time is not there'); if (closed) await closeLine(id); else { if ([...L.made.values()].some((m) => !store.state.whole(m))) throw new Error('its files were let go'); if ([...store.state.lines.values()].some((x) => x !== L && x.closed === null && x.name.toLowerCase() === L.name.toLowerCase())) throw new Error('there is a line with that name already'); }
          live.whole(); nowAt(); store.say(['line-', id, closed]); await alone(() => store.flush()); tidy = true;
        },
        lineDisk: async (id) => (await lineAt(id, true)).folder,
        name: title, finished: !!store.state.passed, folder: mounted ? at : null, open: mounted ? async (f, id = '') => openFile(path.join((await lineAt(id, true)).folder, ...f.split('/'))) : null, state: store.state, bytes: bytesOf, room: disk,
        /** does this piece come back from the drive as it was written */
        async prove(n) { last = Date.now(); const { size, hash } = store.state.pieces[n], parts = []; for await (const b of store.bytes({ recipe: [n], size }, 0, size)) parts.push(b); return sha(Buffer.concat(parts)) === hash; },
        become: async (prefix, then, id = '') => (await lineAt(id)).served.become(prefix, then), settled: async (id = '') => open.get(id)?.live.settled(), folderOf: (id) => open.get(id)?.folder || null,
        keep: (how) => alone(async () => { live.whole(); store.say(['keeping', how]); await store.flush(); tidy = true; }),
        async disk(t, id = '') {
          const w = new Date(t), two = (n) => String(n).padStart(2, '0'), to = `${at}${id ? ` ~ ${store.state.lines.get(id).name}` : ''} ${w.getFullYear()}-${two(w.getMonth() + 1)}-${two(w.getDate())} ${two(w.getHours())}.${two(w.getMinutes())}.${two(w.getSeconds())}`; if (thens.has(to)) return to;
          await clearDead(to); fs.mkdirSync(to, { recursive: true }); if (fs.readdirSync(to).length) throw new Error(`${to} already holds files`);
          const s = await serve([...store.state.asOf(t, store.state.lines.get(id)).made], bytesOf, { name: path.basename(to) }); try { await mounting(s, to); } catch (e) { await s.close(); throw e; } thens.set(to, s); return to;
        },
      };
    if (drive && flux !== 'given') {
      past = await makeFlux(drive);
      fs.rmSync(door, { force: true }); fs.writeFileSync(door, `<!doctype html><meta charset="utf-8"><title>Flux Capacitor</title><meta http-equiv="refresh" content="0;url=${past.url}#flux">`, { mode: 0o600 });
    }
    const leave = async (force) => { for (const [to, s] of thens) { await unmounting(to, force); await s.close(); thens.delete(to); try { fs.rmdirSync(to); } catch { /* it stays, empty */ } } if (past) { await past.close(); past = null; fs.rmSync(door, { force: true }); } };
    return { drive, flux: past && { url: past.url, door }, items: store.state.made.size, finished: !!store.state.passed, store, live, served, bytesOf, disk, tidy: () => { tidy = true; }, async close(force = false) {
      for (const id of [...open.keys()]) if (id) await closeLine(id, force).catch((e) => { if (!force) throw e; });   // first: one still in use keeps the drive open
      if (mounted) await unmounting(at, force); await leave(force); closing = true; clearInterval(timer); await resting; let lost = null; if (live) await live.close().catch((e) => { lost = e; }); await served.close();   // unmounting hands over what the computer still held
      if (lost) { await shut(space).catch(() => {}); if (!force) throw final(new Error(`the last changes could not be written: ${lost.message}`)); return; }
      if (there(out)) await note().catch(() => {});   // what was read is worth knowing, never worth an error
      await shut(space).catch((e) => { if (!force) throw e; }); } };   // still in use: unmount refuses, and it stays
  } catch (e) { if (served) await served.close(); await shut(space); throw e; }
}

/** a file in the program it belongs to. One that would itself run is only shown where it lies */
const openFile = async (f) => {
  const s = await fs.promises.stat(f), runs = (s.mode & 0o111 && !path.extname(f)) || ['.command', '.app', '.pkg', '.dmg', '.sh', '.tool', '.terminal', '.workflow', '.scpt', '.jar', '.desktop', '.run', '.appimage', '.webloc', '.inetloc', '.fileloc'].includes(path.extname(f).toLowerCase()), mac = process.platform === 'darwin';
  await promisify(execFile)(mac ? '/usr/bin/open' : 'xdg-open', mac ? [...(runs ? ['-R'] : []), f] : [runs ? path.dirname(f) : f], { timeout: 20000 });
};
/** a page in a window without a browser around it, where Chrome is there to do that; else in the browser */
function openWindow(door) {
  const chrome = '/Applications/Google Chrome.app', [cmd, args] = process.platform === 'darwin' ? (fs.existsSync(chrome) ? ['/usr/bin/open', ['-na', chrome, '--args', `--app=${pathToFileURL(door)}`]] : ['/usr/bin/open', [door]]) : process.platform === 'win32' ? ['explorer', [door]] : ['xdg-open', [door]];
  spawn(cmd, args, { stdio: 'ignore', detached: true }).on('error', () => console.log(`Open this file in a browser: ${door}`)).unref();
}
/** the drive as a window: locked until the passphrase is typed there. Opened twice, it is the same window's page again. -> { url, door, again, done, close } */
export async function appWindow(out, { home = path.join(os.homedir(), 'Hyphae'), window = openWindow, every = 3000, ...opts } = {}) {
  out = fs.realpathSync(out); const one = isPhr(out), card = one ? out : path.join(out, 'drive.json'), { id } = one ? cardOf(out) : JSON.parse(fs.readFileSync(card, 'utf8')), name = path.basename(out, '.phr'), at = path.join(home, `${name} ${id.slice(0, 4)}`), door = path.join(home, `.${id}.html`);
  fs.mkdirSync(home, { recursive: true });
  const was = /url=(http:[^"]+)"/.exec(fs.existsSync(door) ? fs.readFileSync(door, 'utf8') : '')?.[1];   // regex-ok: our own file
  if (was && await fetch(`${was}api/drive`, { signal: AbortSignal.timeout(3000) }).then((r) => r.ok, () => false)) { window(door); return { url: was, door, again: true, done: Promise.resolve(), close: async () => {} }; }
  let disk = null, ended = null, opening = null; const done = new Promise((ok) => { ended = ok; });
  const page = await makeFlux(null, { lock: { name,
    async open(pass) { try { disk = await (opening = show(out, at, pass, { ...opts, flux: 'given', title: name, diskless: true })); } catch (e) { throw /passphrase|decrypt|unlock/i.test(e.message) ? new Error('That is not the passphrase of this drive.') : e; } finally { opening = null; } return disk.drive; },   // regex-ok: our own message
    async shut() { const d = disk; await d.close().catch((e) => { if (/busy/i.test(e.message)) throw new Error('A file on it is still in use. Close it there, then lock it again.'); throw e; }); disk = null; } } });   // regex-ok: umount's own message
  fs.rmSync(door, { force: true }); fs.writeFileSync(door, `<!doctype html><meta charset="utf-8"><title>Hyphae</title><meta http-equiv="refresh" content="0;url=${page.url}">`, { mode: 0o600 });
  const end = async (force) => { clearInterval(timer); if (!disk && opening) { await unmount(at, true).catch(() => {}); disk = await opening.catch(() => null); }   /* macOS may still be asking: do not wait for that */ if (disk) { const d = disk; await d.close(force); disk = null; } await page.close(); fs.rmSync(door, { force: true }); ended(); };
  const timer = setInterval(() => { if (!fs.existsSync(card)) end(true).catch(() => ended()); }, every);   // pulled out
  window(door); return { url: page.url, door, again: false, done, close: () => end(false) };
}

/** a drive that is not open anywhere: work(store) on it, then it is closed */
export async function withStore(out, passphrase, opts, work) {
  if (!there(out)) throw new Error('there is no Hyphae folder or .phr file there');
  const space = await open(out, passphrase, opts);
  try { const id = space.bigFolders.all()[0]?.id; if (!id) throw new Error('this drive is empty'); const store = await openStore(space, id); if (cutOff(space, store)) throw behind(); return await work(store); } finally { await shut(space); }
}
/** look after it: every piece read back, what is read together laid together, room given back */
export const sleep = (out, passphrase, { tell, all = true, ...opts } = {}) => withStore(out, passphrase, opts, async (store) => {
  const disk = fs.statfsSync(out), r = await store.rest({ all, tell, room: disk.bavail * disk.bsize - PACK });
  return { ...r, dropped: r.dropped + await store.drop() };
});

/** the drive's files at `at`, the best way this computer has: a disk made as it is read, or else normal files. -> { way, tried, errors, close } */
export async function use(out, at, passphrase, { keepFree = LANES.keepFree, mounting, ...opts } = {}) {
  const r = await firstWay([
    { name: 'disk', go: () => show(out, at, passphrase, { ...opts, ...(mounting ? { mounting } : {}) }) },
    { name: 'files', go: () => restore(out, at, passphrase, { ...opts, keepFree }) },
  ]);
  return { way: r.way, tried: r.tried, flux: r.value.flux || null, errors: r.value.errors || [], finished: r.value.finished, close: r.way === 'disk' ? r.value.close : async () => {} };
}

/** the sealed drives among these disks: on a disk itself or in a folder at its top */
export function sealedIn(disks) {
  const list = (d) => { try { return fs.readdirSync(d, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => path.join(d, e.name)); } catch { return []; } };
  const id = (d) => { try { const c = JSON.parse(fs.readFileSync(path.join(d, 'drive.json'), 'utf8')); return c.v === 1 && /^[0-9a-f-]{36}$/.test(c.id) ? c.id : null; } catch { return null; } };   // regex-ok: a uuid
  return disks.flatMap((v) => [v, ...list(v)]).map((d) => ({ dir: d, id: id(d) })).filter((d) => d.id);
}

/** open every sealed drive as it comes, close it as it goes. One that did not open is left alone until it is plugged in again. -> { look, start, stop } */
export function watch({ disks = drives, home, passphrase, opened = () => {}, every = 3000, log = () => {}, using = (d, a, p) => use(d, a, p, { flux: true }) }) {
  const here = new Map(); let going = null, stopped = false, timer = null, first = true;
  const look = () => (going ||= (async () => {
    const now = new Map(sealedIn(disks()).map((d) => [d.dir, d]));
    for (const [dir, had] of here) if (!now.has(dir)) { here.delete(dir); if (had.close) await had.close(true).catch((e) => log(`${dir}: ${e.message}`)); log(`${dir} is gone`); }
    if (first || [...now.keys()].some((dir) => !here.has(dir))) for (const at of await clearDead(home).catch((e) => { log(`what a crash left could not be cleared: ${e.message}`); return []; })) log(`${at} was left by a crash, and is cleared`);
    first = false;
    for (const [dir, d] of now) if (!here.has(dir)) {
      const at = path.join(home, `${path.basename(dir) || 'Drive'} ${d.id.slice(0, 4)}`), it = {}; here.set(dir, it);
      if (fs.existsSync(at) && fs.readdirSync(at).length) { log(`${dir}: ${at} already holds files from before. They are left as they are, and may be older than the drive`); continue; }
      try { const pass = await passphrase(d); if (!pass) continue; const r = await using(dir, at, pass); it.close = r.close; opened(d, pass); for (const e of r.errors) log(`not there: ${e}`); log(`${dir} is open at ${at}${r.way === 'files' ? ' as normal files' : ''}`); } catch (e) { log(`${dir} did not open: ${e.message}`); }
    }
  })().finally(() => { going = null; }));
  const tick = async () => { await look(); if (!stopped) timer = setTimeout(tick, every); };
  return { look, start: tick, async stop() { stopped = true; clearTimeout(timer); await going; for (const it of here.values()) if (it.close) await it.close(); here.clear(); } };
}

/** the tool on the drive knows the same log as this one */
const sameLog = (out) => { if (isPhr(out)) return true; const f = path.join('hyphae', 'pieces.mjs'); try { return fs.readFileSync(path.join(out, 'tool', 'app', f), 'utf8') === fs.readFileSync(path.join(app, f), 'utf8'); } catch { return false; } };
/** the code a restore needs, beside the backup: nothing secret is in it */
function leaveTool(out) {
  if (isPhr(out)) return;   // a file has nothing beside it: Foldbase opens it
  const tool = path.join(out, 'tool'); if (path.resolve(tool, 'app') === path.resolve(app) || fs.existsSync(path.join(out, 'no-tool'))) return;   // this is that tool, or one that Foldbase itself keeps and opens (app/box-files.mjs)
  fs.cpSync(app, path.join(tool, 'app'), { recursive: true, filter: (f) => fs.statSync(f).isDirectory() ? !['test', 'node_modules'].includes(path.basename(f)) : /\.(mjs|js|json)$/.test(f) });   // regex-ok: file extensions
  fs.mkdirSync(path.join(tool, 'tools'), { recursive: true });
  for (const f of ['seal-drive.mjs', 'virtual-drive.mjs', 'devices.mjs']) { const from = path.join(path.dirname(fileURLToPath(import.meta.url)), f), to = path.join(tool, 'tools', f); if (from !== to) fs.copyFileSync(from, to); }
  // for whoever finds the drive: what it is, and something to double-click. Beside the backup, and with the tool so that it can pass them on
  const start = path.join(path.dirname(fileURLToPath(import.meta.url)), 'drive-start');
  for (const to of [out, path.join(tool, 'tools', 'drive-start')]) fs.cpSync(start, to, { recursive: true, filter: (f) => path.basename(f) !== 'Foldbase.app' || !fs.existsSync(path.join(to, 'Foldbase.app', 'Contents', 'Frameworks')) });   // the whole Foldbase.app (desktop/pack-drive.mjs) is not written over by the small one
}

/** the popup. The passphrase comes back on a pipe: never in an argument, a file or the screen. */
const me = fileURLToPath(import.meta.url);
const untilStopped = (close) => new Promise((gone) => { for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => close().then(gone, () => console.log('Something is still using it. Close it there, then press Ctrl+C again.'))); });

async function main(args) {
  const when = args.indexOf('--at'), asOf = when < 0 ? null : Date.parse(args.splice(when, 2)[1]); if (Number.isNaN(asOf)) throw new Error('--at needs a time, like "2026-12-26 14:00"');
  const look = args.includes('--flux'); let [cmd, a, b, flag] = args.filter((x) => x !== '--flux');
  if (cmd === 'keep') cmd = 'backup';   // the files live there: it is their place, not a second copy. `backup` is the older word for the same
  if (cmd === 'always' && ['on', 'off'].includes(a)) return console.log(always(a === 'on', process.execPath, me));
  if (cmd === 'watch') {
    const w = watch({ home: path.join(os.homedir(), 'Hyphae'), log: (l) => console.log(`${new Date().toISOString()} ${l}`), opened: ({ id, dir }, pass) => { if (!recall(id)) offerToKeep(id, path.basename(dir), pass); }, async passphrase({ id, dir }) {
      const kept = recall(id); if (kept) return kept;
      const pass = ask(`Passphrase for ${path.basename(dir)}`); return pass;
    } });
    await w.start(); return untilStopped(() => w.stop());
  }
  if (cmd === 'app' && a) {
    const w = await appWindow(a, args.includes('--no-window') ? { window: () => {} } : {}); console.log(`${w.again ? 'already open' : 'open'}: ${w.door}`);
    return Promise.race([w.done, ...(w.again ? [] : [untilStopped(() => w.close())])]);
  }
  if (cmd === 'sleep' && a) {
    const r = await sleep(a, ask('Passphrase for this drive'));
    if (r.bad) throw new Error(`${r.bad} pieces are damaged. Run keep again from the folder they came from to put them right.`);
    console.log(`all pieces whole. ${r.squeezed ? `${(r.squeezed / 1e9).toFixed(2)} GB saved by compressing. ` : ''}${r.freed ? `${(r.freed / 1e9).toFixed(2)} GB of deleted files let go. ` : ''}${r.moved ? `${(r.moved / 1e9).toFixed(2)} GB laid together` : r.noRoom ? 'No room to move anything' : 'Nothing worth moving'}.${r.moved && !r.fromDrive ? ' It was read back, but this computer cannot say whether from the drive or from its own memory.' : ''}`); return;
  }
  if (!['backup', 'restore', 'mount', 'open'].includes(cmd) || !a || !b) throw new Error('use: seal-drive.mjs keep <folder> <out>, restore <out> <folder> [part], open <out> <folder>, mount <out> <folder>, sleep <out>, watch, or always on|off. --at "2026-12-26 14:00": restore, open or mount it as it was then. --flux: open Flux Capacitor too');
  const inside = path.relative(path.resolve(a), path.resolve(b));
  if (cmd === 'backup' && !inside.startsWith('..') && !path.isAbsolute(inside)) throw new Error('it cannot go inside the folder being kept');
  const pass = ask('Passphrase for this drive');
  if (cmd === 'backup' && !there(b)) {
    if (pass.length < 12) throw new Error('use at least 12 characters; several words are best');
    if (ask('Type it again. If you lose it, the files cannot be opened.') !== pass) throw new Error('the two did not match');
  }
  if (cmd === 'mount' || cmd === 'open') {
    const d = cmd === 'mount' ? { way: 'disk', errors: [], ...await show(a, b, pass, { asOf, flux: true }) } : await use(a, b, pass, { asOf, flux: true });
    if (d.errors.length) throw new Error(`NOT complete:\n${d.errors.join('\n')}`);
    if (!d.finished) console.log('Not everything was moved in, so newer files may be missing.');
    if (d.way === 'files') { console.log(`normal files at ${path.resolve(b)} (no disk: ${d.tried[0].why})`); return; }
    console.log(`open at ${path.resolve(b)}. Leave this window open; press Ctrl+C to take it away.${d.flux ? `\nFlux Capacitor, to go back in time: ${d.flux.door}` : ''}`);
    if (look && d.flux) spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [d.flux.door], { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
    return untilStopped(() => d.close());
  }
  const r = cmd === 'restore' ? await restore(a, b, pass, { only: flag || '', asOf }) : await backup(a, b, pass, { log: console.log, all: flag === '--all' }), gb = (n) => `${(n / 1e9).toFixed(2)} GB`;
  if (r.errors.length) throw new Error(`NOT complete:\n${r.errors.join('\n')}`);
  if (cmd === 'restore') console.log(`restored ${r.restored} items${r.finished ? '' : '. Not everything was moved in, so newer files may be missing'}`);
  else console.log(`verified: ${r.items} items, ${gb(r.things)} of files kept in ${gb(r.kept)}; ${r.read} pieces read back`);
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2)).then(() => process.exit(0), (e) => { console.error(e.message); process.exit(1); });
