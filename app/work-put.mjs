// work-put.mjs: put commands in the queue of this person's devices, from the command line, through the node that is already running here (headless.mjs --work-run).
//   node app/work-put.mjs --dir ./node [--files a,b/c] [--each 'test/*.test.mjs' | --each-of list.txt] [--out folder] [--minutes 20] [--quiet] -- 'node --test {}'
// One run for each name, `{}` standing for it, all of them at the same time over the devices that have room; without --each, one run. The files named are taken from this folder, and nothing else goes along.
// --out: the files each run made or changed are brought back into that folder. Nothing there is written over: where two runs made different files of one name, the second has the run's number after its name.
//   node app/work-put.mjs --dir ./node --show          the jobs asked for here        --wait <its number>    what came of one, when it is over        --forget <its number>
// A JOB IS NOT LOST WITH THIS PROGRAM, NOR WITH THE NODE. Its number is made here and said once the node has written the job down; stop this, or the node, and it goes on: when the node is back this asks again by itself, and asking twice
// under one number is asking once. The answer is kept by the node until it has been printed.
// It prints what each run printed (--quiet: only of those that did not end with 0) and ends with 0 when all of them did.
//
// THE DOOR. A socket in the node's folder that only this user of the computer can open (mode 600): no port. Typed gaps: a run asked for cannot be called off, only its answer forgotten; asks again every 2 s; Windows is not done.
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { pack, place, askRun, runsBy } from './work-run.mjs';

const MOST = 80 << 20;
/** a socket's name can be about 100 letters: a long folder gets one in this user's own temporary folder */
const doorOf = (dir) => { const at = path.join(fs.realpathSync(dir), 'work.sock'); return at.length < 100 ? at : path.join(os.tmpdir(), `foldbase-${crypto.createHash('sha256').update(at).digest('hex').slice(0, 16)}.sock`); };
export async function listenPut(w, dir) {
  const at = doorOf(dir); fs.rmSync(at, { force: true });
  const srv = net.createServer({ allowHalfOpen: true }, (s) => {
    const got = []; let size = 0; s.on('error', () => {}); s.on('data', (b) => { size += b.length; if (size > MOST) s.destroy(); else got.push(b); });
    const say = (m) => { if (!s.destroyed) s.write(`${JSON.stringify(m)}\n`); };
    s.on('end', async () => {
      try {
        const b = Buffer.concat(got), n = b.indexOf(10); if (n < 0) return s.destroy(); const m = JSON.parse(b.subarray(0, n).toString()), lump = b.subarray(n + 1), id = String(m.id);
        if (m.op === 'show') say({ jobs: w.jobs() }); else if (m.op === 'got') { w.release(id); say({ ok: true }); }
        else {
          if (m.op === 'put' && lump.length !== m.size) return s.destroy();   // cut off on the way: it asks again
          const runs = m.op === 'wait' ? runsBy(w, id) : askRun(w, { id, hold: true, command: String(m.command), each: m.each, minutes: m.minutes, bring: !!m.bring, lump: lump.length ? new Uint8Array(lump) : null });
          if (!runs) say({ error: `no job ${id} here` }); else { let no = null; runs.catch((e) => { no = e; }); await null; await null; await null; if (!no) say({ taken: id }); say({ runs: (await runs).map((r) => (r.files ? { ...r, files: Buffer.from(r.files).toString('base64') } : r)) }); }
        }
      } catch (e) { say({ error: String((e && e.message) || e) }); } s.end();
    });
  });
  const was = process.umask(0o177); try { await new Promise((ok, no) => { srv.once('error', no); srv.listen(at, ok); }); } finally { process.umask(was); } srv.unref(); return at;
}
/** one question to the node: -> the lines it says, as they come; an error with `asked` when it had been reached */
const ask = (dir, m, lump, on) => new Promise((ok, no) => {
  let s, bits = [], reached = false; try { s = net.connect({ path: doorOf(dir), allowHalfOpen: true }); } catch (e) { return no(e); }
  s.on('error', (e) => no(Object.assign(e, { asked: reached }))); s.on('connect', () => { reached = true; }); s.on('data', (b) => { let n; while ((n = b.indexOf(10)) >= 0) { const l = Buffer.concat([...bits, b.subarray(0, n)]); bits = []; b = b.subarray(n + 1); try { on(JSON.parse(l.toString())); } catch (e) { no(e); } } bits.push(b); });
  s.on('close', () => ok()); s.on('end', () => s.end()); s.write(`${JSON.stringify(m)}\n`); if (lump) s.write(lump); s.end();
});
export const jobsAt = async (dir) => { let all = []; await ask(dir, { op: 'show' }, null, (m) => { all = m.jobs; }); return all; }, forget = (dir, id) => ask(dir, { op: 'got', id }, null, () => {});
/** put runs in, or (`wait`: a number) ask after them: what came of them. Through a node that is stopped and started again. onTaken(id): it is written down; onGone(): the node is away, and this waits for it. keep(runs): what is to be done with them before the node lets go of them; false: it is not to */
export async function putRuns(dir, { command, each = null, minutes, lump = null, wait = null, bring = false, keep = () => {}, onTaken = () => {}, onGone = () => {} } = {}) {
  if (lump && lump.length > MOST) throw new Error('the files are too large to send');
  const id = wait || crypto.randomBytes(12).toString('hex'); let taken = !!wait, sent = !!wait, away = false;
  for (;;) {
    let end = null; const hear = (m) => { if (m.taken) { if (!taken) onTaken(id); taken = sent = true; away = false; } else end = m; };
    try { await ask(dir, taken ? { op: 'wait', id } : { op: 'put', id, command, each, minutes, bring, size: lump ? lump.length : 0 }, taken ? null : lump, hear); sent = true; }
    catch (e) { if (!e.code) throw e; sent ||= e.asked; if (!sent) throw ['ENOENT', 'ECONNREFUSED'].includes(e.code) ? new Error('no node with --work-run is running on that folder') : e; }
    if (end && end.error) throw new Error(end.error); if (end) { for (const r of end.runs) if (r.files) r.files = new Uint8Array(Buffer.from(r.files, 'base64')); if (await keep(end.runs, id) !== false) await forget(dir, id).catch(() => {}); return end.runs; }
    if (!away) { away = true; onGone(id); } await new Promise((r) => setTimeout(r, 2000));
  }
}

if (process.argv[1] && fs.existsSync(process.argv[1]) && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const a = process.argv.slice(2), cut = a.indexOf('--'), f = {}, command = cut < 0 ? '' : a.slice(cut + 1).join(' '); for (let i = 0; i < (cut < 0 ? a.length : cut); i++) if (a[i].startsWith('--')) f[a[i].slice(2)] = a[i + 1] && !a[i + 1].startsWith('--') ? a[++i] : true;
  if (typeof f.dir === 'string' && (f.show || typeof f.forget === 'string')) {
    try { if (f.show) { const all = await jobsAt(f.dir); for (const j of all) console.log(`${j.id}  ${j.over ? 'over, not fetched' : j.parts ? `${j.done} of ${j.parts} done` : 'kept by another device now'}  ${(j.about && j.about.command) || ''}`); if (!all.length) console.log('no jobs'); } else await forget(f.dir, f.forget); process.exit(0); } catch (e) { console.error(e.message); process.exit(2); }
  }
  if ((!command && typeof f.wait !== 'string') || typeof f.dir !== 'string') { console.error("node app/work-put.mjs --dir <the node's folder> [--files a,b] [--each 'test/*.mjs' | --each-of list.txt] [--out folder] [--minutes 20] [--quiet] -- 'node --test {}'    or    --show    --wait <number> [--out folder]    --forget <number>"); process.exit(2); }
  if (f.out === true) { console.error('--out takes a folder'); process.exit(2); }
  try {
    let each = null; if (typeof f['each-of'] === 'string') each = fs.readFileSync(f['each-of'], 'utf8').split('\n').map((l) => l.trim()).filter(Boolean);
    else if (typeof f.each === 'string') { const at = path.dirname(f.each), [head, ...tail] = path.basename(f.each).split('*'), end = tail.join('*'); if (at.includes('*') || end.includes('*')) throw new Error('--each takes one * and only in the last part; for more, write the names in a file and use --each-of'); each = fs.readdirSync(at).filter((n) => (tail.length ? n.length >= head.length + end.length && n.startsWith(head) && n.endsWith(end) : n === head)).sort().map((n) => path.join(at, n)); }
    if (each && !each.length) throw new Error('there is nothing to do it for');
    const lump = typeof f.files === 'string' ? pack('.', f.files.split(',')) : null, t = Date.now(); if (lump?.left.length) console.error(`left behind (keys, settings, links): ${lump.left.slice(0, 8).join(', ')}${lump.left.length > 8 ? ` and ${lump.left.length - 8} more` : ''}`);
    const runs = await putRuns(f.dir, { command, each, minutes: Number(f.minutes) || undefined, lump: lump && lump.bytes, wait: typeof f.wait === 'string' ? f.wait : null, bring: !!f.out,
      keep: (all, id) => { if (!all.some((r) => r.files)) return true; if (!f.out) { console.error(`it made files, and they are kept: --wait ${id} --out <folder>`); return false; } all.forEach((r, i) => { if (r.files) r.placed = place(r.files, f.out, i + 1); }); return true; }, onTaken: (id) => console.error(`job ${id}: it goes on if this is stopped (--wait ${id})`), onGone: () => console.error('the node does not answer: the job is kept, and this waits for it') }), bad = runs.filter((r) => r.code !== 0 || r.unbrought);
    for (const r of f.quiet ? bad : runs) console.log(`== ${r.of || command}: ${r.state !== 'done' ? `${r.state}: ${r.error || ''}` : r.late ? 'ended: out of time' : `ended with ${r.code}, ${(r.ms / 1000).toFixed(1)} s`}${r.placed ? `, made ${r.placed.slice(0, 8).join(', ')}${r.placed.length > 8 ? ` and ${r.placed.length - 8} more` : ''}` : ''}${r.unbrought ? `; what it made is not brought back: ${r.unbrought}` : ''}\n${r.out || ''}`);
    console.log(`${runs.length - bad.length} of ${runs.length} well, in ${((Date.now() - t) / 1000).toFixed(1)} s`); process.exitCode = bad.length ? 1 : 0;
  } catch (e) { console.error(e.message); process.exitCode = 2; }
}
