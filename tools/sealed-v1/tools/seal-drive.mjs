#!/usr/bin/env node
// seal-drive.mjs: a folder, sealed onto a drive under a passphrase asked in a popup (macOS). Contents and names are sealed; the rough total size and times are not.
//   node seal-drive.mjs backup <folder> <out>    seals, then checks every byte against the folder. Run again to resume.
//   node seal-drive.mjs verify <folder> <out>
//   node seal-drive.mjs restore <out> <folder>
// Parts stay under 4 GB (FAT32). Not kept: extended attributes, owners, hard links.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { makeCask, openCask } from '../app/hyphae/cask.mjs';

const CHUNK = 4 * 1024 * 1024, PART = 1024 * 1024 * 1024;
const SKIP = new Set(['.Spotlight-V100', '.Trashes', '.fseventsd', '.TemporaryItems', '.DocumentRevisions-V100']);   // macOS's own, at the top of a drive
const partName = (n, ext) => `part-${String(n).padStart(6, '0')}.${ext}`;
const enc = (o) => Buffer.from(JSON.stringify(o));

/** every entry under root, folders before what they hold; what cannot be read is reported, never skipped in silence */
function* walk(root, errors, rel = '') {
  let names;
  try { names = fs.readdirSync(path.join(root, rel)).sort(); } catch (e) { errors.push(`${rel || '.'}: ${e.code}`); return; }
  for (const name of names) {
    if (!rel && SKIP.has(name)) continue;
    const p = rel ? `${rel}/${name}` : name;
    let s;
    try { s = fs.lstatSync(path.join(root, p)); } catch (e) { errors.push(`${p}: ${e.code}`); continue; }
    const t = s.isDirectory() ? 'd' : s.isFile() ? 'f' : s.isSymbolicLink() ? 'l' : null;
    if (!t) { errors.push(`${p}: not a file, folder or link`); continue; }
    yield { p, t, size: t === 'f' ? s.size : 0, mtime: Math.round(s.mtimeMs), mode: s.mode & 0o777, ...(t === 'l' ? { link: fs.readlinkSync(path.join(root, p)) } : {}) };
    if (t === 'd') yield* walk(root, errors, p);
  }
}

const writeWhole = (file, bytes) => { const fd = fs.openSync(`${file}.tmp`, 'w'); fs.writeSync(fd, bytes); fs.fsyncSync(fd); fs.closeSync(fd); fs.renameSync(`${file}.tmp`, file); };
const readSeal = (out) => JSON.parse(fs.readFileSync(path.join(out, 'seal.json'), 'utf8'));
const parts = (out) => fs.readdirSync(out).filter((f) => /^part-\d+\.idx$/.test(f)).map((f) => Number(f.slice(5, -4))).sort((a, b) => a - b);   // regex-ok: our own file names
const index = async (cask, out, n) => JSON.parse(Buffer.from(await cask.open(`idx${n}`, 0, fs.readFileSync(path.join(out, partName(n, 'idx'))))));
const same = (a, b) => !!a && a.t === b.t && a.size === b.size && a.mtime === b.mtime && a.link === b.link;

export async function backup(src, out, passphrase, { chunk = CHUNK, part = PART, rounds, log = () => {} } = {}) {
  fs.mkdirSync(out, { recursive: true });
  let cask;
  if (fs.existsSync(path.join(out, 'seal.json'))) cask = await openCask(passphrase, readSeal(out));
  else { cask = await makeCask(passphrase, rounds); writeWhole(path.join(out, 'seal.json'), enc(cask.seal)); }
  fs.rmSync(path.join(out, 'done'), { force: true });
  const held = new Map();
  for (const n of parts(out)) for (const e of await index(cask, out, n)) held.set(e.p, e);
  let no = Math.max(0, ...parts(out)) + 1, fd = null, count = 0, bytes = 0, entries = [], total = 0, told = Date.now();
  const bin = () => path.join(out, partName(no, 'bin'));
  const close = async () => {
    if (fd === null) return;
    fs.fsyncSync(fd); fs.closeSync(fd); fd = null;
    fs.renameSync(`${bin()}.tmp`, bin());
    writeWhole(path.join(out, partName(no, 'idx')), await cask.lock(`idx${no}`, 0, enc(entries)));
    no += 1; count = 0; bytes = 0; entries = [];
  };
  const put = async (head, data) => {
    if (bytes >= part) await close();
    if (fd === null) fd = fs.openSync(`${bin()}.tmp`, 'w');
    const h = enc(head), plain = Buffer.alloc(4 + h.length + data.length);
    plain.writeUInt32BE(h.length, 0); h.copy(plain, 4); data.copy(plain, 4 + h.length);
    const box = await cask.lock(`bin${no}`, count++, plain), len = Buffer.alloc(4);
    len.writeUInt32BE(box.length, 0);
    for (const b of [len, box]) for (let at = 0; at < b.length;) at += fs.writeSync(fd, b, at);
    bytes += 4 + box.length;
  };
  const errors = [], buf = Buffer.alloc(chunk);
  for (const e of walk(src, errors)) {
    if (same(held.get(e.p), e)) continue;
    if (e.t !== 'f') await put({ ...e, off: 0, last: true }, Buffer.alloc(0));
    else {
      let from;
      try { from = fs.openSync(path.join(src, e.p), 'r'); } catch (x) { errors.push(`${e.p}: ${x.code}`); continue; }
      try {
        for (let off = 0; ;) {
          const n = fs.readSync(from, buf, 0, chunk, off), last = off + n >= e.size || n === 0;
          await put({ ...e, off, last }, buf.subarray(0, n));
          off += n; total += n;
          if (Date.now() - told > 5000) { told = Date.now(); log(`${(total / 1e9).toFixed(1)} GB sealed`); }
          if (last) break;
        }
      } finally { fs.closeSync(from); }
    }
    entries.push(e);
  }
  await close();
  if (!errors.length) writeWhole(path.join(out, 'done'), await cask.lock('done', 0, enc({ parts: parts(out) })));
  return { errors };
}

/** every record of a sealed folder, in order */
async function* records(cask, out) {
  for (const n of parts(out)) {
    const fd = fs.openSync(path.join(out, partName(n, 'bin')), 'r');
    try {
      const len = Buffer.alloc(4);
      for (let i = 0, at = 0; fs.readSync(fd, len, 0, 4, at) === 4; i++) {
        const box = Buffer.alloc(len.readUInt32BE(0));
        if (fs.readSync(fd, box, 0, box.length, at + 4) !== box.length) throw new Error(`part ${n} is cut short`);
        at += 4 + box.length;
        const plain = Buffer.from(await cask.open(`bin${n}`, i, box)), h = plain.readUInt32BE(0);
        yield { head: JSON.parse(plain.subarray(4, 4 + h)), data: plain.subarray(4 + h) };
      }
    } finally { fs.closeSync(fd); }
  }
}

/** an out folder that finished, and still has every part it finished with */
async function finished(out, passphrase) {
  const cask = await openCask(passphrase, readSeal(out));
  if (!fs.existsSync(path.join(out, 'done'))) throw new Error('this backup did not finish: run backup again');
  const done = JSON.parse(Buffer.from(await cask.open('done', 0, fs.readFileSync(path.join(out, 'done')))));
  if (String(done.parts) !== String(parts(out))) throw new Error('parts are missing from this backup');
  return cask;
}

const hashOf = (file) => { const h = crypto.createHash('sha256'), b = Buffer.alloc(CHUNK), fd = fs.openSync(file, 'r'); try { for (let n; (n = fs.readSync(fd, b, 0, b.length, null)) > 0;) h.update(b.subarray(0, n)); } finally { fs.closeSync(fd); } return h.digest('hex'); };

export async function verify(src, out, passphrase) {
  const cask = await finished(out, passphrase), got = new Map(), open = new Map();
  for await (const { head, data } of records(cask, out)) {
    if (head.off === 0) open.set(head.p, { h: crypto.createHash('sha256'), size: 0 });
    const f = open.get(head.p);
    if (!f || f.size !== head.off) continue;
    f.h.update(data); f.size += data.length;
    if (head.last) { got.set(head.p, { ...head, size: head.t === 'f' ? f.size : 0, hash: f.h.digest('hex') }); open.delete(head.p); }
  }
  const errors = [];
  let checked = 0;
  for (const e of walk(src, errors)) {
    const b = got.get(e.p);
    if (!b || b.t !== e.t || b.size !== e.size || b.link !== e.link) errors.push(`${e.p}: not in the backup as it is now`);
    else if (e.t === 'f' && hashOf(path.join(src, e.p)) !== b.hash) errors.push(`${e.p}: differs`);
    checked++;
  }
  return { checked, errors };
}

export async function restore(out, into, passphrase) {
  const cask = await finished(out, passphrase);
  fs.mkdirSync(into, { recursive: true });
  if (fs.readdirSync(into).length) throw new Error('restore into an empty folder');
  const at = (p) => { if (p.split('/').some((s) => !s || s === '.' || s === '..')) throw new Error(`unsafe name in backup: ${p}`); return path.join(into, p); };
  const links = new Map(), dirs = new Map();
  for await (const { head, data } of records(cask, out)) {
    const to = at(head.p);
    if (head.t === 'd') { fs.mkdirSync(to, { recursive: true }); dirs.set(to, head); continue; }
    if (head.t === 'l') { links.set(to, head.link); continue; }
    fs.mkdirSync(path.dirname(to), { recursive: true });
    if (head.off === 0) fs.rmSync(to, { force: true });
    fs.appendFileSync(to, data);
    if (head.last) { fs.chmodSync(to, head.mode | 0o200); fs.utimesSync(to, new Date(), new Date(head.mtime)); }
  }
  // links last, so nothing is ever written through one; one whose folder is itself a link is refused
  const root = fs.realpathSync(into);
  for (const [to, target] of links) {
    fs.mkdirSync(path.dirname(to), { recursive: true });
    if (fs.realpathSync(path.dirname(to)) !== path.join(root, path.relative(into, path.dirname(to)))) throw new Error(`unsafe link in backup: ${to}`);
    fs.symlinkSync(target, to);
  }
  for (const [to, d] of [...dirs].reverse()) fs.utimesSync(to, new Date(), new Date(d.mtime));
}

/** the popup. The passphrase comes back on a pipe: never in an argument, a file or the screen. */
function ask(text) {
  const script = `text returned of (display dialog ${JSON.stringify(text)} default answer "" with hidden answer with title "Hyphae" with icon caution)`;
  return execFileSync('osascript', ['-e', script], { encoding: 'utf8' }).replace(/\n$/, '');   // regex-ok: the newline osascript adds
}

/** the pieces a restore needs, copied beside the backup, unsealed: code only */
function leaveTool(out) {
  const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  for (const f of ['tools/seal-drive.mjs', 'app/hyphae/cask.mjs', 'app/keys/ins-figure/cask.mjs', 'app/keys/kdf.mjs']) {
    fs.mkdirSync(path.join(out, 'tool', path.dirname(f)), { recursive: true });
    fs.copyFileSync(path.join(repo, f), path.join(out, 'tool', f));
  }
}

async function main([cmd, a, b]) {
  if (!['backup', 'verify', 'restore'].includes(cmd) || !a || !b) throw new Error('use: seal-drive.mjs backup|verify <folder> <out>, or restore <out> <folder>');
  const out = cmd === 'restore' ? a : b;
  let pass = ask('Passphrase for this backup');
  if (cmd === 'backup' && !fs.existsSync(path.join(out, 'seal.json'))) {
    if (pass.length < 12) throw new Error('use at least 12 characters; several words are best');
    if (ask('Type it again. If you lose it, the backup cannot be opened.') !== pass) throw new Error('the two did not match');
  }
  if (cmd === 'restore') { await restore(a, b, pass); console.log('restored'); return; }
  if (cmd === 'backup') {
    if (!path.relative(path.resolve(a), path.resolve(b)).startsWith('..')) throw new Error('the backup cannot go inside the folder being backed up');
    const r = await backup(a, b, pass, { log: console.log });
    if (r.errors.length) throw new Error(`NOT complete. Could not read:\n${r.errors.join('\n')}`);
    leaveTool(b);
    console.log('sealed. Now checking every byte.');
  }
  const r = await verify(a, b, pass);
  if (r.errors.length) throw new Error(`NOT verified:\n${r.errors.join('\n')}`);
  console.log(`verified: ${r.checked} items match`);
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2)).catch((e) => { console.error(e.message); process.exit(1); });
