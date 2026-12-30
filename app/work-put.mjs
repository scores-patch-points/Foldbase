// work-put.mjs: put commands in the queue of this person's devices, from the command line, through the node that is already running here (headless.mjs --work-run).
//   node app/work-put.mjs --dir ./node [--files a,b/c] [--each 'test/*.test.mjs' | --each-of list.txt] [--minutes 20] [--quiet] -- 'node --test {}'
// One run for each name, `{}` standing for it, all of them at the same time over the devices that have room; without --each, one run. The files named are taken from this folder, and nothing else goes along.
// It prints what each run printed (--quiet: only of those that did not end with 0) and ends with 0 when all of them did.
//
// THE DOOR. A socket in the node's folder that only this user of the computer can open (mode 600): no port. Typed gaps: a run asked for is not called off by stopping this program; Windows is not done.
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { pack, askRun } from './work-run.mjs';

const MOST = 80 << 20;
/** a socket's name can be about 100 letters: a long folder gets one in this user's own temporary folder */
const doorOf = (dir) => { const at = path.join(fs.realpathSync(dir), 'work.sock'); return at.length < 100 ? at : path.join(os.tmpdir(), `foldbase-${crypto.createHash('sha256').update(at).digest('hex').slice(0, 16)}.sock`); };
export async function listenPut(w, dir) {
  const at = doorOf(dir); fs.rmSync(at, { force: true });
  const srv = net.createServer({ allowHalfOpen: true }, (s) => {
    const got = []; let size = 0; s.on('error', () => {}); s.on('data', (b) => { size += b.length; if (size > MOST) s.destroy(); else got.push(b); });
    s.on('end', async () => { let say; try { const b = Buffer.concat(got), n = b.indexOf(10), m = JSON.parse(b.subarray(0, n).toString()), lump = b.subarray(n + 1); say = { runs: await askRun(w, { command: String(m.command), each: m.each, minutes: m.minutes, lump: lump.length ? new Uint8Array(lump) : null }) }; } catch (e) { say = { error: String((e && e.message) || e) }; } s.end(JSON.stringify(say)); });
  });
  const was = process.umask(0o177); try { await new Promise((ok, no) => { srv.once('error', no); srv.listen(at, ok); }); } finally { process.umask(was); } srv.unref(); return at;
}
export const putRuns = (dir, { command, each = null, minutes, lump = null }) => new Promise((ok, no) => {
  const s = net.connect({ path: doorOf(dir), allowHalfOpen: true }), got = []; s.on('error', (e) => no(['ENOENT', 'ECONNREFUSED'].includes(e.code) ? new Error('no node with --work-run is running on that folder') : e)); s.on('data', (b) => got.push(b));
  s.on('end', () => { s.end(); let m; try { m = JSON.parse(Buffer.concat(got).toString()); } catch { return no(new Error('the node stopped before the runs were over')); } if (m.error) no(new Error(m.error)); else ok(m.runs); });
  s.write(`${JSON.stringify({ command, each, minutes })}\n`); if (lump) s.write(lump); s.end();
});

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const a = process.argv.slice(2), cut = a.indexOf('--'), f = {}, command = cut < 0 ? '' : a.slice(cut + 1).join(' '); for (let i = 0; i < (cut < 0 ? a.length : cut); i++) if (a[i].startsWith('--')) f[a[i].slice(2)] = a[i + 1] && !a[i + 1].startsWith('--') ? a[++i] : true;
  if (!command || typeof f.dir !== 'string') { console.error("node app/work-put.mjs --dir <the node's folder> [--files a,b] [--each 'test/*.mjs' | --each-of list.txt] [--minutes 20] [--quiet] -- 'node --test {}'"); process.exit(2); }
  try {
    let each = null; if (typeof f['each-of'] === 'string') each = fs.readFileSync(f['each-of'], 'utf8').split('\n').map((l) => l.trim()).filter(Boolean);
    else if (typeof f.each === 'string') { const at = path.dirname(f.each), [head, ...tail] = path.basename(f.each).split('*'), end = tail.join('*'); if (at.includes('*') || end.includes('*')) throw new Error('--each takes one * and only in the last part; for more, write the names in a file and use --each-of'); each = fs.readdirSync(at).filter((n) => (tail.length ? n.length >= head.length + end.length && n.startsWith(head) && n.endsWith(end) : n === head)).sort().map((n) => path.join(at, n)); }
    if (each && !each.length) throw new Error('there is nothing to do it for');
    const lump = typeof f.files === 'string' ? pack('.', f.files.split(',')) : null, t = Date.now(); if (lump?.left.length) console.error(`left behind (keys, settings, links): ${lump.left.slice(0, 8).join(', ')}${lump.left.length > 8 ? ` and ${lump.left.length - 8} more` : ''}`);
    const runs = await putRuns(f.dir, { command, each, minutes: Number(f.minutes) || undefined, lump: lump && lump.bytes }), bad = runs.filter((r) => r.code !== 0);
    for (const r of f.quiet ? bad : runs) console.log(`== ${r.of || command}: ${r.state !== 'done' ? `${r.state}: ${r.error || ''}` : r.late ? 'ended: out of time' : `ended with ${r.code}, ${(r.ms / 1000).toFixed(1)} s`}\n${r.out || ''}`);
    console.log(`${runs.length - bad.length} of ${runs.length} well, in ${((Date.now() - t) / 1000).toFixed(1)} s`); process.exitCode = bad.length ? 1 : 0;
  } catch (e) { console.error(e.message); process.exitCode = 2; }
}
