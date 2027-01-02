// What a worker remembers of the disk is what is there (native/node/seen.mjs): after any waiting call of its own, and once the news has come; a worker that never lets go still sees what others did
import test from 'node:test'; import assert from 'node:assert/strict';
const B = globalThis.Buffer; const fs = await import('../native/node/fs.mjs'); const { Changes, Seen, LOOKS, touched, marked, listed } = await import('../native/node/seen.mjs'); globalThis.Buffer = B;
let s = 20270102; const rnd = (n) => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) % n; }, pick = (a) => a[rnd(a.length)];
const truth = (fn, p) => { try { if (fn === 'existsSync') return fs.isLink(p) || fs.existsSync(p); if (fn === 'lstatSync' && fs.isLink(p)) return 'link'; if (fn === 'readdirSync') return fs.readdirSync(p); const x = fs.statSync(p); return [x.size, x.isFile()]; } catch (e) { return e.code; } };
function world(n) {
  const all = [], K = new Changes((m) => all.forEach((w) => w.mail.push(m)));
  const call = (w, fn, args) => { const seq = w.seen.seq; let out, err; const names = fn === 'news' ? [] : touched(fn, args, fs.norm), there = () => names.map((k) => listed(globalThis.__fs, k)), stood = there(); try { if (LOOKS.has(fn)) { out = truth(fn, args[0]); if (out === 'ENOENT') throw Object.assign(new Error(out), { code: out }); } else if (fn === 'renameSync') fs.renameAny(...args); else if (fn === 'unlinkSync') fs.unlinkAny(...args); else if (fn !== 'news') fs[fn](...args); } catch (e) { err = e; } finally { K.add(...marked(names, stood, there())); } w.asked++; w.seen.hear(K.since(seq)); if (err) throw err; return out; };
  for (let i = 0; i < n; i++) { const w = { mail: [], asked: 0, t: 0 }; w.seen = new Seen(() => w.t, (f) => w.later.push(f)); w.later = []; w.call = (fn, ...a) => call(w, fn, a); w.look = (fn, p) => { try { return w.seen.get(fs.norm(p), fn, () => call(w, fn, [p]), () => call(w, 'news', [])); } catch (e) { return e.code; } }; w.read = () => { for (const m of w.mail.splice(0)) w.seen.hear(m); }; all.push(w); }
  return all;
}
const same = (w, why) => { for (const [p, m] of w.seen.held) for (const [fn, h] of m) assert.deepEqual(h.error ? h.error.code : h.value, truth(fn, p), `${why}: ${fn} ${p}`); };
test('four workers, one log: nothing remembered is out of date', async () => {
  const W = world(4), files = ['/inst/run/hub/talk/a', '/inst/run/hub/talk/b', '/inst/run/hub/c', '/inst/run/hub/talk/deep/d', '/inst/run/lock'], dirs = ['/inst/run/hub', '/inst/run/hub/talk', '/inst/run', '/inst/run/hub/talk/deep', '/']; let looked = 0;
  for (let k = 0; k < 20000; k++) {
    const w = pick(W), p = pick(files), q = pick(files), r = rnd(20);
    if (r < 13) { w.look(pick([...LOOKS]), rnd(3) ? p : pick(dirs)); looked++; }
    else if (r < 15) { try { w.call(...pick([['appendFileSync', p, 'x'], ['writeFileSync', p, 'yy'], ['unlinkSync', p], ['symlinkSync', 'me', p], ['renameSync', p, q], ['mkdirSync', p + '.dir'], ['truncateSync', p, 1], ['copyFileSync', p, q]])); } catch { /* as a disk refuses */ } same(w, 'after a waiting call'); }
    else if (r < 18) { await null; await null; w.read(); } else { await null; await null; for (const x of W) { x.read(); same(x, 'after the news'); } }
  }
  const asked = W.reduce((n, w) => n + w.asked, 0); assert.ok(looked > 12000 && asked < looked, `${asked} asked for ${looked} looks`);
});
test('one that never lets go and goes on looking sees it after a quarter of a second; one that looks while nothing changes does not ask', () => {
  const [a, b] = world(2); a.look('existsSync', '/inst/run/new'); b.call('writeFileSync', '/inst/run/new', 'x'); assert.equal(a.look('existsSync', '/inst/run/new'), false); a.t = 300; assert.equal(a.look('existsSync', '/inst/run/new'), true);
  const n = a.asked; for (let i = 0; i < 1000; i++) { a.look('existsSync', '/inst/run/new'); for (const f of a.later.splice(0)) f(); a.t += 5; } assert.equal(a.asked, n);
});
test('whoever is given the lock sees the log as it is', () => { const [a, b] = world(2); b.call('writeFileSync', '/inst/run/log', '1'); assert.deepEqual(a.look('statSync', '/inst/run/log'), [1, true]); b.call('appendFileSync', '/inst/run/log', '23'); a.call('symlinkSync', 'a', '/inst/run/log.lock'); assert.deepEqual(a.look('statSync', '/inst/run/log'), [3, true]); });
