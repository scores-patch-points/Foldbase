// remote-end.mjs: log in to a computer of your own from another of your devices, and control it. This is the computer's end, and the end of the device that asks.
//
// WHO CAN GET IN. Two locks, one behind the other, and neither opens the other:
//   1. the line (home-line.mjs, FOR.control): both ends must be active devices of the SAME account, each proved with its own device key. No other person's device can ask or be asked;
//      there is no address, code or master key that opens somebody else's.
//   2. the computer's own login: its own SSH server, or its own screen sharing, asks for its user name and its password or key. They go sealed from one device to the other.
//      Foldbase does not check them, keep them, write them down or have a way round them.
// WHO CAN TURN IT ON. Only someone at the computer, with `remote.mjs on`: it is a file beside the node (remote.json), never an entry in the log, so no other device can switch it on by syncing.
//
// WAYS IN (each named when it is turned on):
//   ssh     this computer's SSH server. The other end is the ordinary ssh program, so scp, sftp, keys and passwords all work
//   screen  this computer's own screen sharing (VNC)
//   term    a terminal in a browser: the same SSH server asks for the same login here, and only its screen travels
// Everything else on the computer is out of reach: a line names a way in, never an address or a port.
//
// WHILE SOMEONE IS IN: this computer says so when a session starts and ends, `status` lists who, `off` ends them all within a second, and so does removing that device from the account.
// Each session is one line in remote-log.jsonl on this computer: when, which device, which way, how long. Never what was typed, and never the login name.
//
// Typed gaps: Windows has no asking end yet (a Unix socket is used). The computer's SSH server sees every login come from 127.0.0.1, so its own per-address limits count all devices as one:
// MOST below is what slows guessing. The sign that someone is in is a passing notice, not a light that stays on.
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { homeEnd, homeThrough } from './home-line.mjs';
import { openPty } from './term-pty.mjs';
import { wireRequired, ONLY_WIRE } from './hyphae/wire-end.mjs';

export const WAYS = { ssh: 22, screen: 5900, term: 22 };
/** sessions at once, and tries by one device in ten minutes (an SSH server takes a few passwords a try). Typed in */
export const MOST = { atOnce: 4, tries: 12, windowMs: 10 * 60_000 };
/** a socket's whole path holds about 100 letters: a node in a deeper folder has its socket in ~/.foldbase, under a name made from that folder */
const sockOf = (dir) => { const at = path.join(path.resolve(dir), 'remote.sock'); return Buffer.byteLength(at) <= 100 ? at : path.join(os.homedir(), '.foldbase', `remote-${createHash('sha256').update(at).digest('hex').slice(0, 12)}.sock`); };
const files = (dir) => ({ set: path.join(dir, 'remote.json'), log: path.join(dir, 'remote-log.jsonl'), sock: sockOf(dir), now: path.join(dir, 'remote-now.json') });

const isPort = (n) => Number.isInteger(n) && n > 0 && n < 65536;
/** what this computer lets its person's other devices do: { on, ways, sshPort? }. No file, a broken one, or anything unknown in it: off */
export function settings(dir) {
  try { const o = JSON.parse(fs.readFileSync(files(dir).set, 'utf8')), ways = Array.isArray(o.ways) ? o.ways.filter((w) => Object.hasOwn(WAYS, w)) : []; return { on: o.on === true && ways.length > 0, ways, ...(isPort(o.sshPort) ? { sshPort: o.sshPort } : {}) }; }
  catch { return { on: false, ways: [] }; }
}
const put = (file, o) => { const t = `${file}.${process.pid}`; fs.writeFileSync(t, JSON.stringify(o) + '\n', { mode: 0o600 }); fs.renameSync(t, file); };
export function turnOn(dir, ways, { sshPort } = {}) {
  const no = ways.filter((w) => !Object.hasOwn(WAYS, w)); if (!ways.length || no.length) throw new Error(`name the ways in: ${Object.keys(WAYS).join(', ')}`);
  if (sshPort !== undefined && !isPort(sshPort)) throw new Error('that is not a port');
  put(files(dir).set, { on: true, ways: [...new Set(ways)], ...(sshPort ? { sshPort } : {}) });
}
export const turnOff = (dir) => { const { sshPort } = settings(dir); put(files(dir).set, { on: false, ways: [], ...(sshPort ? { sshPort } : {}) }); };   // where the SSH server is stays known
export const inNow = (dir) => { try { const o = JSON.parse(fs.readFileSync(files(dir).now, 'utf8')); process.kill(o.pid, 0); return o.sessions; } catch { return []; } };
export const history = (dir) => { try { return fs.readFileSync(files(dir).log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };

/** the notice on this computer's own screen. The words are arguments, never part of a script */
export function notice(text, run = spawn) {
  const go = (cmd, args) => { try { const c = run(cmd, args, { stdio: 'ignore' }); c.on('error', () => {}); c.unref?.(); } catch { /* no screen here */ } };
  if (process.platform === 'darwin') go('/usr/bin/osascript', ['-e', 'on run a', '-e', 'display notification (item 1 of a) with title "Foldbase"', '-e', 'end run', text]);
  else if (process.platform === 'linux') go('notify-send', ['Foldbase', text]);
}

/** the login for `term`: this computer's own SSH server asks. The ssh program is told to offer nothing of its own (no key, no agent, no settings file, no escape key), so only what the person types can open it */
export const loginArgs = (user, port) => ['-F', '/dev/null', '-tt', '-e', 'none', ...['PubkeyAuthentication=no', 'GSSAPIAuthentication=no', 'HostbasedAuthentication=no', 'PreferredAuthentications=keyboard-interactive,password', 'NumberOfPasswordPrompts=3',
  'StrictHostKeyChecking=no', 'UserKnownHostsFile=/dev/null', 'GlobalKnownHostsFile=/dev/null', 'LogLevel=ERROR', 'ClearAllForwardings=yes', 'ForwardAgent=no', 'ControlMaster=no', 'ControlPath=none'].flatMap((o) => ['-o', o]), '-p', String(port), '-l', user, '--', '127.0.0.1'];

const answers = (port, ms = 3000) => new Promise((r) => { const s = net.connect(port, '127.0.0.1'), done = (v) => { clearTimeout(t); s.destroy(); r(v); }, t = setTimeout(() => done(false), ms); s.on('connect', () => done(true)); s.on('error', () => done(false)); });
const plug = (port, { data, end }) => new Promise((resolve) => {
  const s = net.connect(port, '127.0.0.1'); let up = false;
  s.on('connect', () => { up = true; resolve({ send: (u8) => s.write(u8), close: () => s.destroy() }); });
  s.on('data', (d) => data(new Uint8Array(d))); s.on('error', () => { if (!up) resolve(null); }); s.on('close', () => { if (up) end(); });
});
/** a terminal that outlives its line, for a device that asks for that (`keep`): a phone that is locked or changes network loses the line, and an installation must not stop with it */
export const KEEP = { ms: 30 * 60_000, ring: 256 * 1024 };   // typed gap: hand-set. How long a login waits for its device to come back, and how much of what was shown meanwhile is kept, in memory only
const isMark = (t) => typeof t === 'string' && /^[0-9a-f]{32}$/.test(t);   // regex-ok: a mark's hex format

/**
 * the computer's end. It waits at the relay only while settings(dir) says on, and looks again every `lookMs`.
 * cfg: { dir, relay, acct, me, sign, own, nameOf?(pub), ports?, tell?(text), WS?, lookMs?, againMs?, clock? } -> { stop(), look() }
 */
export function remoteEnd(cfg) {
  const { dir, relay, acct, me, sign, own, nameOf = () => '', ports = WAYS, tell = notice, WS, lookMs = 1000, againMs, clock = Date.now, wireOnly = wireRequired, keepMs = KEEP.ms, asks = (user, port) => ({ shell: 'ssh', args: loginArgs(user, port) }) } = cfg, f = files(dir);   // asks: what asks for the login; another only in tests
  const live = new Set(), tries = new Map(), kept = new Map(); let end = null;   // kept: device and its mark -> a terminal
  const shown = () => { try { put(f.now, { pid: process.pid, sessions: [...live].map((s) => ({ since: s.since, device: s.dev, name: s.name, way: s.way })) }); } catch { /* the folder is gone */ } };
  const dial = async (what, { data, end: hang, dev }) => {
    const [way, user] = what.split(' '), set = settings(dir), now = clock(), lately = (tries.get(dev) || []).filter((t) => now - t < MOST.windowMs);
    if (wireOnly()) return { no: ONLY_WIRE };
    if (!set.on || !set.ways.includes(way) || (way === 'term') !== !!user) return { no: 'That way in is not turned on there.' };
    if (lately.length >= MOST.tries) return { no: 'Too many tries. Wait ten minutes.' };
    const mayReturn = way === 'term' && [...kept.values()].some((t) => t.s.dev === dev && t.user === user);
    if (live.size >= MOST.atOnce && !mayReturn) return { no: 'Too many people are in already.' };
    const port = way !== 'screen' && set.sshPort || ports[way], on = () => !wireOnly() && settings(dir).ways.includes(way) && own().includes(dev);
    if (!mayReturn && !await answers(port)) return { no: way === 'screen' ? 'Screen sharing is off on that computer.' : 'Its SSH server is off. Turn on Remote Login there.' };
    if (way === 'term') return termLine({ user, port, dev, on, data, hang });
    const s = session(dev, way); tries.set(dev, [...lately, now]);
    const far = await plug(port, { data, end: () => { s.done(); hang(); } });
    if (!far) { s.done(); return { no: 'It could not be opened there.' }; }
    s.cut = (why) => { s.done(why); far.close(); hang(); }; s.up();
    if (!on()) { s.cut('turned off'); return null; }   // turned off while it was opening
    return { send: far.send, close: () => { s.done(); far.close(); } };
  };
  /** one who is in: shown, told of on this computer's screen, and written down when it is over */
  function session(dev, way) {
    const s = { since: new Date(clock()).toISOString(), dev, name: String(nameOf(dev) || '').slice(0, 60) || dev.slice(0, 8), way, over: false }; live.add(s);
    s.up = () => { s.open = true; shown(); tell(`${s.name} connected to this computer (${way}). To end it: remote off`); };
    s.done = (why) => {
      if (s.over) return; s.over = true; live.delete(s); shown(); if (!s.open) return;
      try { fs.appendFileSync(f.log, JSON.stringify({ since: s.since, until: new Date(clock()).toISOString(), device: dev, name: s.name, way, ...(why ? { ended: why } : {}) }) + '\n', { mode: 0o600 }); } catch { /* the folder is gone */ }
      tell(`${s.name} is no longer connected to this computer.`);
    };
    return s;
  }
  /** one login in a terminal: what it says goes to the line there is now, and the last of it is remembered for the next */
  async function termOpen({ user, port, dev, mark }) {
    const now = clock(), lately = (tries.get(dev) || []).filter((t) => now - t < MOST.windowMs); if (live.size >= MOST.atOnce) return null; tries.set(dev, [...lately, now]);
    const s = session(dev, 'term'), t = { s, user, mark, line: null, said: '', timer: null }, key = `${dev} ${mark}`;
    const finish = (why, code = null) => { if (s.over) return; clearTimeout(t.timer); if (mark) kept.delete(key); s.done(why); if (code !== null) t.line?.say({ exit: code }); t.line?.hang(); t.line = null; t.said = ''; };
    const env = { PATH: '/usr/bin:/bin:/usr/local/bin', TERM: 'xterm-256color', LANG: process.env.LANG || 'C.UTF-8', HOME: '/' };
    const pty = await openPty({ ...asks(user, port), cwd: '/', env, onData: (d) => { if (mark) t.said = (t.said + d).slice(-KEEP.ring); t.line?.say({ d }); }, onExit: (code) => finish('', code ?? 0) });
    if (!pty) { s.done(); return null; }
    t.end = s.cut = (why) => { pty.kill('SIGHUP'); finish(why); }; t.pty = pty; if (mark) kept.set(key, t); s.up(); return t;
  }
  /** a line that came for a terminal. Its first word says whether it is back for one (`keep`, a mark only that device and this computer know), and an older page says nothing of it: then the login ends with its line */
  function termLine({ user, port, dev, on, data, hang }) {
    const line = { say: (o) => data(new TextEncoder().encode(JSON.stringify(o) + '\n')), hang }; let t = null, buf = '', gone = false, step = Promise.resolve(); const dec = new TextDecoder();
    const leave = () => { if (!t || t.line !== line) return; t.line = null; if (!t.mark) return t.end(); t.timer = setTimeout(() => t.end('did not come back'), keepMs); t.timer.unref?.(); };
    const take = async (o) => {
      if (gone && !t) return;
      if (!t) {
        const mark = isMark(o.keep) ? o.keep : '', had = mark && kept.get(`${dev} ${mark}`);
        if (had && had.user === user) { t = had; clearTimeout(t.timer); const was = t.line; t.line = line; was?.say({ taken: 1 }); was?.hang(); line.say({ again: 1, d: t.said }); }
        else { if (!await answers(port)) { line.say({ d: 'Its SSH server is off. Turn on Remote Login there.\r\n', exit: -1 }); return hang(); } t = await termOpen({ user, port, dev, mark }); if (!t) { line.say({ d: 'It could not be opened there.\r\n', exit: -1 }); return hang(); } t.line = line; if (t.said) line.say({ d: t.said }); }
        if (!on()) return t.end('turned off');
        if (gone) return leave();
      }
      if (t.line !== line) return;
      if (o.bye) return t.end();
      if (typeof o.d === 'string') t.pty.write(o.d); else if (Array.isArray(o.sz)) t.pty.resize(...o.sz.map((n) => Math.min(500, Math.max(1, Number(n) | 0))));
    };
    const quiet = setTimeout(() => { step = step.then(() => (t ? null : take({}))).catch(() => hang()); }, 1000); quiet.unref?.();   // typed gap: hand-set. A page from before marks says nothing until it is asked for a login
    return { close: () => { gone = true; clearTimeout(quiet); leave(); }, send: (u8) => {
      buf += dec.decode(u8, { stream: true }); if (buf.length > 1 << 20) return hang();
      for (let i; (i = buf.indexOf('\n')) >= 0;) { let o = null; try { o = JSON.parse(buf.slice(0, i)); } catch { /* not ours */ } buf = buf.slice(i + 1); if (o && typeof o === 'object') step = step.then(() => take(o)).catch(() => hang()); }
    } };
  }
  const look = () => {
    const set = settings(dir), mine = own(), on = set.on && mine.includes(me) && !wireOnly();
    for (const s of live) if (s.cut && (!on || !set.ways.includes(s.way) || !mine.includes(s.dev))) s.cut(!mine.includes(s.dev) ? 'device removed' : 'turned off');
    if (on && !end) end = homeEnd({ relay, acct, me, sign, own, dial, use: 'control', ...(WS ? { WS } : {}), ...(againMs ? { againMs } : {}) });
    if (!on && end) { end.stop(); end = null; }
  };
  shown(); look(); const timer = setInterval(look, lookMs);
  return { look, stop() { clearInterval(timer); for (const s of live) s.cut?.('node stopped'); end?.stop(); end = null; try { fs.unlinkSync(f.now); } catch { /* not there */ } } };
}

/** which of the person's devices is meant: its exact name, or the start of its key (8 or more). Never a guess between two */
export function whichDevice(list, said) {
  const s = String(said || ''), hits = list.filter((d) => !d.self && d.status === 'active' && !d.recovery && (d.name === s || s.length >= 8 && d.pub.startsWith(s)));
  if (hits.length !== 1) throw new Error(hits.length ? `more than one of your devices is called ${s}: use the letters shown beside it` : `none of your devices is called ${s}`);
  return hits[0];
}
const WHY = { off: 'It did not answer. Is it on, and turned on for this?', other: 'Something else answered for that computer. Nothing was sent to it.', account: 'That computer is not in your account.' };

/**
 * the asking end: a socket in the node's folder that only this computer's user can open. remote.mjs says which device and which way in one line; the node, which holds this device's key,
 * makes the line and joins them. cfg: { dir, relay, acct, me, sign, own, devices(), WS? } -> { stop() }
 */
export async function remoteAsk(cfg) {
  const { dir, relay, acct, me, sign, own, devices, WS, wireOnly = wireRequired } = cfg, at = files(dir).sock;
  if (process.platform === 'win32') throw new Error('not on Windows yet');
  if (Buffer.byteLength(at) > 100) throw new Error(`the folder's name is too long for a socket: ${at}`);
  fs.mkdirSync(path.dirname(at), { recursive: true, mode: 0o700 }); fs.chmodSync(dir, 0o700); try { fs.unlinkSync(at); } catch { /* none left over */ }
  const socks = new Set(), server = net.createServer((c) => {
    socks.add(c); c.on('close', () => socks.delete(c)); c.on('error', () => {});
    const say = (o) => c.write(JSON.stringify(o) + '\n'), no = (error) => c.end(JSON.stringify({ error }) + '\n');
    let head = Buffer.alloc(0);
    const first = (d) => {
      head = Buffer.concat([head, d]); const i = head.indexOf(10); if (i < 0) { if (head.length > 4096) c.destroy(); return; }
      c.off('data', first); c.pause(); let q = {}; try { q = JSON.parse(head.subarray(0, i)); } catch { /* refused below */ }
      if (q.list) return c.end(JSON.stringify({ devices: devices().filter((x) => !x.recovery) }) + '\n');
      let to; try { to = whichDevice(devices(), q.device); } catch (e) { return no(e.message); }
      if (!['ssh', 'screen'].includes(q.way)) return no('ssh or screen');
      if (wireOnly()) return no(ONLY_WIRE);
      let why = null; const Hop = homeThrough({ relay, acct, home: to.pub, me, sign, own, use: 'control', missed: (w, said) => { why = said || WHY[w]; }, ...(WS ? { WS } : {}) }), h = new Hop(`x/${q.way}`), rest = head.subarray(i + 1);
      h.onopen = () => { say({ ok: true, device: to.pub }); if (rest.length) h.send(rest); c.on('data', (b) => h.send(b)); c.resume(); };
      h.onmessage = (e) => c.write(Buffer.from(e.data)); h.onerror = () => no(why || WHY.off); h.onclose = () => c.end();
      c.on('close', () => h.close());
    };
    c.on('data', first);
  });
  const was = process.umask(0o177); try { await new Promise((ok, bad) => { server.once('error', bad); server.listen(at, ok); }); } finally { process.umask(was); }
  return { stop() { for (const c of socks) c.destroy(); server.close(); try { fs.unlinkSync(at); } catch { /* gone with it */ } } };
}
/** one line to the node on this computer: -> { answer, socket } */
export function askNode(dir, q) {
  return new Promise((resolve, reject) => {
    const c = net.connect(files(dir).sock); let head = Buffer.alloc(0);
    c.on('error', () => reject(new Error(`no node is running here with --remote (${dir})`))); c.on('connect', () => c.write(JSON.stringify(q) + '\n'));
    const read = (d) => { head = Buffer.concat([head, d]); const i = head.indexOf(10); if (i < 0) return; c.off('data', read); c.pause(); const o = JSON.parse(head.subarray(0, i)); if (o.error) { c.destroy(); return reject(new Error(o.error)); } if (head.length > i + 1) c.unshift(head.subarray(i + 1)); resolve({ answer: o, socket: c }); };
    c.on('data', read); c.on('end', () => reject(new Error('the node hung up')));
  });
}
