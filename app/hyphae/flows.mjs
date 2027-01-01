// flows.mjs: hyphae's eye on this device's network: which programs send and take, how much, and to which address. Foldbase only shows it (Heimdall). On a Mac; Linux and Windows are a typed gap. It only watches: it stops nothing and opens nothing that is sent.
// The Mac's own `nettop` counts it, without admin rights. Every few seconds it says what has changed since the last time, connections that ended in between included.
// THE RECORD STAYS ON THIS MAC: a file for each day in ~/.hyphae/traffic, for this person's account alone (0600), never in a space's log or the account's. Each line is an update of the one
// before it (`of`), named by its own hash. It is not sealed: a key kept beside it would protect nothing. Any program that runs as this person can read it.
// WHAT IT CANNOT SAY: which site a browser was on (only the address), what was sent, or a connection of a kind nettop does not count.
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawn as realSpawn, execFile } from 'node:child_process';
import { makeLoad } from './load.mjs';

const EVERY = 1, GONE = 'connections that have ended';   // typed gap: set by hand. nettop says nothing of a program that came and went between two looks: at 5 s a download of 9 MB in 0.4 s was not seen at all
const near = new net.BlockList(), here = new net.BlockList();
for (const [a, n] of [['10.0.0.0', 8], ['172.16.0.0', 12], ['192.168.0.0', 16], ['169.254.0.0', 16], ['224.0.0.0', 4], ['255.255.255.255', 32]]) near.addSubnet(a, n, 'ipv4');
for (const [a, n] of [['fe80::', 10], ['fc00::', 7], ['ff00::', 8]]) near.addSubnet(a, n, 'ipv6');
here.addSubnet('127.0.0.0', 8, 'ipv4'); here.addAddress('::1', 'ipv6');
/** the far end of one of nettop's lines: an address, or what kind of near place it is, or '' for one that is only listening */
export function farOf(line) {
  const far = line.split('<->')[1]; if (!far || far.startsWith('*')) return ''; const six = line.startsWith('tcp6') || line.startsWith('udp6');
  const cut = far.lastIndexOf(six ? '.' : ':'), ip = (cut < 0 ? far : far.slice(0, cut)).split('%')[0], v = net.isIP(ip); if (!v) return '';
  const k = v === 6 ? 'ipv6' : 'ipv4'; return here.check(ip, k) ? 'this Mac' : near.check(ip, k) ? 'your own network' : ip;
}
/** one look: [{ proc: 'name.pid', in, out, to: Map(address -> [in, out]) }], from nettop's lines */
export function readLook(lines) {
  const out = []; let p = null;
  for (const l of lines) {
    const end = l.replace(/,$/, '').split(','), b = Number(end.pop()) || 0, a = Number(end.pop()) || 0, name = end.join(',');   // regex-ok: nettop's own columns
    if (name.includes('<->')) { const far = p && (a || b) && farOf(name); if (far) { const t = p.to.get(far) || [0, 0]; p.to.set(far, [t[0] + a, t[1] + b]); } } else if (name) out.push(p = { proc: name, in: a, out: b, to: new Map() });
  }
  return out;
}
/** a program's name from where it is on the disk: the app it belongs to, else the file's own name */
export const nameOf = (file) => { const parts = String(file).split('/'), app = parts.find((x) => x.endsWith('.app')); return app ? app.slice(0, -4) : parts.at(-1); };
const dayOf = (at) => { const d = new Date(at); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((x) => String(x).padStart(2, '0')).join('-'); };
const isDay = (f) => f.endsWith('.jsonl'), lineOf = (s) => { try { return JSON.parse(s); } catch { return null; } };

export function makeWatch({ dir = path.join(os.homedir(), '.hyphae', 'traffic'), spawn = realSpawn, now = Date.now, platform = process.platform, programs = null } = {}) {
  const flag = path.join(dir, 'on'), lock = path.join(dir, 'watching'), can = platform === 'darwin', names = new Map();
  let child = null, day = '', sum = new Map(), told = new Map(), wait = new Map(), head = null, problem = '';
  const files = () => { try { return fs.readdirSync(dir).filter(isDay).sort(); } catch { return []; } };
  const entries = (d) => { try { return fs.readFileSync(path.join(dir, `${d}.jsonl`), 'utf8').split('\n').map(lineOf).filter(Boolean); } catch { return []; } };
  const add = (m, who, to, a, b, at) => { const k = `${who}\n${to}`, r = m.get(k) || { who, to, in: 0, out: 0, at: 0 }; r.in += a; r.out += b; r.at = Math.max(r.at, at); m.set(k, r); return r; };
  const fold = (d) => { const m = new Map(); for (const e of entries(d)) if (e.body?.k === 'mac') for (const r of e.body.rows) add(m, r.who, r.to, r.in, r.out, e.ts); return m; };
  const last = () => { const f = files().at(-1); return f ? entries(f.slice(0, -6)).at(-1)?.id || null : null; };
  function write(body, at = now()) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); head ||= last(); const e = { op: 'app=', ts: at, of: head ? [head] : [], body: { by: os.hostname(), app: 'mac', ...body } }; e.id = createHash('sha256').update(JSON.stringify(e)).digest('hex').slice(0, 32);
    fs.appendFileSync(path.join(dir, `${dayOf(at)}.jsonl`), JSON.stringify(e) + '\n', { mode: 0o600 }); head = e.id;
  }
  const flush = (at = now()) => { if (!wait.size) return; write({ k: 'mac', rows: [...wait.values()].map(({ who, to, in: a, out: b }) => ({ who, to, in: a, out: b })) }, at); for (const k of wait.keys()) { const s = sum.get(k); if (s) told.set(k, s.in + s.out); } wait = new Map(); };
  /** written when a program reaches an address for the first time today, or has doubled what it moved there since that was last written: not for each look */
  function took(look, at = now()) {
    const d = dayOf(at); if (d !== day) { if (wait.size) flush(at - EVERY * 1000); day = d; sum = fold(d); told = new Map([...sum].map(([k, r]) => [k, r.in + r.out])); }
    let due = false;
    for (const p of look) {
      let a = p.in, b = p.out; const who = names.get(p.proc) || p.proc.slice(0, p.proc.lastIndexOf('.')), put = (to, x, y) => { if (!x && !y) return; add(wait, who, to, x, y, at); const s = add(sum, who, to, x, y, at); due ||= s.in + s.out >= 2 * (told.get(`${who}\n${to}`) || 0); };
      for (const [to, [x, y]] of p.to) { put(to, x, y); a -= x; b -= y; } put(GONE, Math.max(0, a), Math.max(0, b));
    }
    if (due) flush(at);
  }
  const ask = programs || (() => new Promise((ok) => execFile('/bin/ps', ['-axo', 'pid=,comm='], { maxBuffer: 1 << 24 }, (e, out) => ok(new Map(String(out || '').split('\n').map((l) => l.trim()).filter(Boolean).map((l) => { const i = l.indexOf(' '); return [l.slice(0, i), l.slice(i + 1).trim()]; }))))));
  async function learn(look) { if (look.every((p) => names.has(p.proc))) return; const on = await ask(); for (const p of look) if (!names.has(p.proc)) { const f = on.get(p.proc.slice(p.proc.lastIndexOf('.') + 1)); if (f) names.set(p.proc, nameOf(f)); } }
  /** one watcher on this Mac, however many of Foldbase's servers run */
  function take() {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    for (let i = 0; i < 2; i++) { try { fs.writeFileSync(lock, String(process.pid), { flag: 'wx', mode: 0o600 }); return true; } catch { let pid = 0; try { pid = Number(fs.readFileSync(lock, 'utf8')); } catch { continue; } if (pid && pid !== process.pid) try { process.kill(pid, 0); return false; } catch (e) { if (e.code === 'EPERM') return false; } fs.rmSync(lock, { force: true }); } } return false;
  }
  const free = () => { try { if (Number(fs.readFileSync(lock, 'utf8')) === process.pid) fs.rmSync(lock, { force: true }); } catch { /* not ours */ } };
  function run() {
    if (!can || child || !take()) return; problem = ''; let rest = '', block = null, first = true, line = Promise.resolve();
    const c = child = spawn('/usr/bin/nettop', ['-x', '-n', '-d', '-L', '0', '-s', String(EVERY), '-J', 'bytes_in,bytes_out'], { stdio: ['pipe', 'pipe', 'ignore'] }); c.unref?.(); c.stdout.unref?.(); c.stdin?.unref?.(); c.stdin?.on?.('error', () => {});   // its input is held open: with none, nettop asks for it without end and takes a whole processor (measured: 18.3 s of 20, against 0.5)
    c.stdout.setEncoding('utf8');
    c.stdout.on('data', (s) => { const L = (rest + s).split('\n'); rest = L.pop(); for (const l of L) if (l.startsWith(',bytes_in')) {
      if (block && !first) { const look = readLook(block), at = now(); line = line.then(() => learn(look)).then(() => { if (child === c) took(look, at); }).catch((e) => { problem = e.message; }); } if (block) first = false; block = [];   // the first look is everything since each program began, so it is not today's
    } else if (block) block.push(l); });
    const over = (e) => { if (child !== c) return; child = null; free(); try { flush(); } catch { /* said below */ } problem = e?.message || 'The Mac stopped counting.'; }; c.on('error', over); c.on('close', () => over());
  }
  process.on('exit', () => { if (child) { try { flush(); } catch { /* the last moments are lost */ } child.kill(); } free(); });
  const on = () => fs.existsSync(flag);
  return {
    can, on, took, flush,
    /** as it was left: on again when the server starts, if the person had it on */
    resume() { if (can && on()) run(); },
    start() { if (!can) return; fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); if (!on()) { fs.writeFileSync(flag, '', { mode: 0o600 }); write({ k: 'watch', on: true }); } run(); },
    stop() { fs.rmSync(flag, { force: true }); const c = child; child = null; if (c) c.kill(); free(); flush(); write({ k: 'watch', on: false }); },
    /** every day's record is taken off this disk; that it was, and when, stays */
    forget() { for (const f of files()) fs.rmSync(path.join(dir, f)); sum = new Map(); told = new Map(); wait = new Map(); head = null; write({ k: 'forgot' }); },
    look() { if (on() && !child) run(); else if (!on() && child) { const c = child; child = null; c.kill(); free(); flush(); } const d = dayOf(now()); return { can, on: on(), problem: on() && !child && !fs.existsSync(lock) ? problem : '', rows: [...(child && day === d ? sum : fold(d)).values()] }; },
  };
}

let ONE = null; export const theWatch = () => (ONE ||= makeWatch());
/** asked only by a page opened on this Mac itself: this is never sent to another device, also not to one that is paired */
const own = (req) => { const far = req.socket.remoteAddress || '', h = String(req.headers.host || '').replace(/:\d+$/, ''); return ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(far) && ['localhost', '127.0.0.1', '[::1]'].includes(h) && !req.headers['x-forwarded-for'] && !req.headers.forwarded; };   // regex-ok: a port
export async function macRoute(req, res, what, say, w = theWatch(), dns = import('node:dns/promises'), load = makeLoad({ make: false })) {
  if (req.method !== 'POST') return say(res, 405, { error: 'method' }); if (!own(req)) return say(res, 403, { error: 'Shown only on the Mac itself.' });
  if (what === 'mac-on') w.start(); else if (what === 'mac-off') w.stop(); else if (what === 'mac-forget') w.forget();
  else if (what === 'mac-name') {   // asked for by a press, for one program: the question goes to the name server this Mac uses already
    let all = ''; for await (const c of req) { all += c; if (all.length > 4096) return say(res, 413, { error: 'too much' }); } const who = lineOf(all)?.who, L = w.look().rows.filter((r) => r.who === who && net.isIP(r.to)).sort((a, b) => b.in + b.out - a.in - a.out).slice(0, 12), { reverse } = await dns;
    return say(res, 200, { names: Object.fromEntries(await Promise.all(L.map(async (r) => [r.to, (await reverse(r.to).catch(() => []))[0] || '']))) });
  } else if (what !== 'mac-look') return say(res, 404, { error: 'not found' });
  return say(res, 200, { ...w.look(), device: await load.how().catch(() => null) });
}
