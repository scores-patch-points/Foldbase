// traffic.mjs: every connection this process makes or receives, and those of the programs it starts, for Heimdall's Network list (heimdall-ui.js). Node only.
//
// WHERE IT COMES FROM. Known, public sources, so that anyone can check it, and none of them needs telling about a new part of the app:
//   node:diagnostics_channel   Node's own notices of each socket: net.client.socket, net.server.socket, udp.socket (fetch, http, tls, WebSocket and mail all come down to one)
//   Electron's webRequest      the desktop window and its tabs, which are Chromium's and not Node's (desktop/main.cjs)
//   osquery (osquery.io)       the programs started from here (IPFS, ssh, OpenCode ...), looked at every LOOK_MS; where it is not installed, the system's lsof
// CHECKED. osquery's or lsof's list of this process's own sockets is made by the system, not by us. One that is there and not in our record is put on the list as "not recorded by Foldbase", and counted.
// THE RECORD is Zeek's conn.log (docs.zeek.org/logs/conn.html), one JSON line for each connection, with Zeek's names and values. What Zeek has no name for begins with `foldbase.`.
// KEPT: addresses, who, when, how much. Never a path, a header or a word of what was sent. In memory only, unless the person saves it: it begins again when Foldbase is started again. A private tab's addresses are not kept even here.
// NOT SEEN: a connection of a started program that opens and closes between two looks; one of a program that has left this one's family; anything of other apps.
import dc from 'node:diagnostics_channel';
import fs from 'node:fs';
import os from 'node:os';
import { isIP } from 'node:net';
import { randomBytes } from 'node:crypto';
import { execFile } from 'node:child_process';
import { lookAtTunnels } from './tunnels.mjs';

const MOST = 3000, KEEP = 20_000, LOOK_MS = 15_000;   // typed gaps: addresses told apart (the rest are counted together, never dropped); connections kept one by one (how many older ones went is said); how often the programs are looked at
export const isLocal = (host) => { const h = String(host).toLowerCase().replace(/^\[|\]$/g, '').replace(/^::ffff:/, ''); return h === 'localhost' || h.endsWith('.localhost') || h === '::1' || /^127(\.\d+){3}$/.test(h); };   // regex-ok: loopback addresses
const plain = (h) => String(h || '').replace(/^::ffff:/, '').replace(/^\[|\]$/g, '');   // regex-ok: an IPv4 address written as IPv6, brackets
const uid = () => `C${randomBytes(12).toString('base64url').replace(/[-_]/g, 'x')}`;   // regex-ok: Zeek's ids are letters and digits

export function makeTraffic({ now = () => Date.now(), most = MOST, keep = KEEP, nets = () => os.networkInterfaces() } = {}) {
  const rows = new Map(), live = new Set(), log = [], since = now(); let windowSeen = false, programs = null, way = { tunnels: [], proxies: [] }, gone = 0, missed = 0, checkedAt = 0;
  function row({ host, who, dir = 'Out', how, secure = null, via = '' }) {
    let key = [who, dir, host, how].join(' ');
    if (!rows.has(key) && rows.size >= most) { host = 'other addresses'; how = 'Several'; secure = null; key = [who, dir, host].join(' '); }
    let r = rows.get(key); if (!r) rows.set(key, r = { key, host, who, dir, how, secure, via, local: isLocal(host), n: 0, out: 0, in: 0, stopped: 0, sized: false, first: now(), last: 0 });
    if (r.secure !== secure && secure !== null) r.secure = r.secure === null ? secure : r.secure && secure;   // one open connection among encrypted ones is said
    if (via) r.via = via; r.last = now(); return r;
  }
  const add = (what, { n = 1, out = 0, in: got = 0, stopped = 0, sized = true } = {}) => { const r = row(what); r.n += n; r.out += out; r.in += got; r.stopped += stopped; r.sized ||= sized; return r; };
  const write = (e) => { log.push(e); if (log.length > keep) { log.shift(); gone++; } return e; };
  /** the tunnel that holds this address of ours */
  function through(address) { if (!address || isLocal(address)) return ''; const a = plain(address), t = way.tunnels.find((x) => x.addresses.includes(a)); if (t) return t.kind; const card = Object.entries(nets()).find(([, l]) => (l || []).some((x) => x.address === a)); return card ? way.tunnels.find((x) => x.card === card[0])?.kind || '' : ''; }
  /** one line of conn.log. The one who opened it is `orig` */
  const conn = ({ proto = 'tcp', secure, who, host, via, from, to, out, state, local }) => ({ _path: 'conn', ts: now() / 1000, uid: uid(), 'id.orig_h': from[0], 'id.orig_p': from[1], 'id.resp_h': to[0], 'id.resp_p': to[1], proto, ...(secure ? { service: 'ssl' } : {}), conn_state: state, local_orig: out || local, local_resp: !out || local, 'foldbase.who': who, ...(host && host !== to[0] ? { 'foldbase.host': host } : {}), ...(via ? { 'foldbase.via': via } : {}) });

  /** one socket: on the list from its first attempt, and its bytes as they pass. Bytes are what the program wrote and read, before TLS */
  function socket(s, dir) {
    const x = { s, r: null, c: null, out: 0, in: 0, name: '', far: ['', 0], met: false }; live.add(x); const out = dir === 'Out';
    const start = () => {
      if (x.r || !x.far[0]) return; const host = x.name || x.far[0], secure = !!s.encrypted; x.r = add({ host, who: 'Foldbase', dir, how: secure ? 'TLS' : 'TCP', secure }); const near = [plain(s.localAddress), s.localPort || 0];
      x.c = write(conn({ secure, who: 'Foldbase', host, from: out ? near : x.far, to: out ? x.far : near, out, state: 'S0', local: isLocal(x.far[0]) }));
    };
    const met = () => { if (s.remoteAddress) x.far = [plain(s.remoteAddress), s.remotePort]; start(); if (!x.c || !s.remoteAddress) return; x.met = true; x.c.conn_state = 'S1'; x.c[out ? 'id.orig_h' : 'id.resp_h'] = plain(s.localAddress); x.c[out ? 'id.orig_p' : 'id.resp_p'] = s.localPort; x.c[out ? 'id.resp_h' : 'id.orig_h'] = x.far[0]; const via = through(s.localAddress); if (via) { x.r.via = via; x.c['foldbase.via'] = via; } };
    x.measure = () => { if (!x.r) return; const o = s.bytesWritten || 0, i = s.bytesRead || 0; x.c.duration = Math.round(now() - x.c.ts * 1000) / 1000; x.c[out ? 'orig_bytes' : 'resp_bytes'] = o; x.c[out ? 'resp_bytes' : 'orig_bytes'] = i; if (o === x.out && i === x.in) return; x.r.out += o - x.out; x.r.in += i - x.in; x.out = o; x.in = i; x.r.last = now(); };
    s.on('lookup', (_e, _a, _f, host) => { if (host) x.name = host; }); s.on('connectionAttempt', (ip, port) => { if (!isIP(ip)) return; x.far = [plain(ip), port]; start(); }); s.once('connect', met); if (!out) met(); else if (s.remoteAddress) met();
    s.once('close', () => { if (x.name && !x.far[0] && !s.remoteAddress && s.errored?.syscall === 'getaddrinfo') x.far = [x.name, 0]; start(); const bad = s.errored; if (x.r) { x.measure(); if (!x.met) x.r.stopped++; x.c.conn_state = x.met ? (bad ? 'OTH' : 'SF') : bad && bad.code === 'ECONNREFUSED' ? 'REJ' : 'S0'; } live.delete(x); });
  }
  const flows = new Map();   // UDP has no connection: one line for each pair of ends, as Zeek has it
  function udp(s) {
    const send = s.send, ask = (f) => { try { return f(); } catch { return null; } };
    const flow = (dir, far, port, size) => {
      const here = ask(() => s.address()) || { address: '', port: 0 }, out = dir === 'Out', key = [here.port, far, port].join(' '), via = through(here.address); add({ host: far, who: 'Foldbase', dir, how: 'UDP', via }, out ? { out: size } : { in: size });
      let f = flows.get(key); if (!f) { f = { out, c: write(conn({ proto: 'udp', who: 'Foldbase', host: far, via, from: out ? [plain(here.address), here.port] : [far, port], to: out ? [far, port] : [plain(here.address), here.port], out, state: 'S0', local: isLocal(far) })) }; f.c.orig_bytes = f.c.resp_bytes = 0; flows.set(key, f); }
      const mine = f.out === out; f.c[mine ? 'orig_bytes' : 'resp_bytes'] += size; if (!mine) f.c.conn_state = 'SF'; f.c.duration = Math.round(now() - f.c.ts * 1000) / 1000; if (flows.size > most) flows.delete(flows.keys().next().value);
    };
    s.send = function (...a) {
      const m = a[0], size = typeof m === 'string' ? Buffer.byteLength(m) : Array.isArray(m) ? m.reduce((n, b) => n + (b.length || 0), 0) : m?.byteLength || 0, far = ask(() => s.remoteAddress());
      const host = a.slice(1).find((v) => typeof v === 'string') || far?.address || 'localhost', nums = a.slice(1).filter((v) => typeof v === 'number');
      if (ask(() => s.address())) flow('Out', host, far?.port || nums.at(-1) || 0, size); return send.apply(this, a);   // before it has a port, Node keeps the message and calls send again: counted then
    };
    s.on('message', (m, from) => flow('In', plain(from.address), from.port, m.length));
  }
  /** from the desktop window's record (net-status.cjs): a request, or the answer's size. Chromium tells of requests, not of sockets: Zeek's http.log, without its uri */
  function fromWindow(e) {
    windowSeen = true; const who = e.kind === 'web' ? e.place || 'Browser tab' : 'Foldbase', hidden = who === 'Private tab', what = { host: hidden ? 'not kept' : e.target, who, how: 'Web', secure: hidden ? null : e.secure ?? null, via: who === 'Tab, through Tor' ? 'Tor' : '' }, answer = e.dir === 'in';
    write({ _path: 'http', ts: now() / 1000, uid: uid(), host: what.host, ...(e.bytes ? { [answer ? 'response_body_len' : 'request_body_len']: e.bytes } : {}), 'foldbase.who': who, ...(e.verdict === 'deny' ? { 'foldbase.stopped': true } : {}) });
    if (e.verdict === 'deny') return add(what, { n: 0, stopped: 1, sized: false }); return add(what, { ...(answer ? { n: 0, in: e.bytes || 0 } : { out: e.bytes || 0 }), sized: !!e.bytes });   // no size said: not measured, never 0
  }
  const known = new Map();
  /** what the system lists for the programs started from here (each connection once, for as long as it stays) and, for this process itself, whatever our own record has not */
  function fromSystem(list, self, by) {
    const seen = new Set(); programs = by; checkedAt = now();
    const own = new Set([...log, ...[...live].map((x) => x.c)].filter((c) => c && c._path === 'conn').flatMap((c) => [`${c['id.orig_p']} ${c['id.resp_p']}`, `${c['id.resp_p']} ${c['id.orig_p']}`]));
    for (const c of list) {
      const mine = c.pid === self; if (mine && own.has(`${c.at[1]} ${c.far[1]}`)) continue; const who = mine ? 'Foldbase, not recorded by itself' : c.name, id = [c.pid, ...c.at, ...c.far, c.how].join(' '), via = through(c.at[0]), what = { host: c.far[0], who, how: c.how, via }; seen.add(id);
      if (known.has(id)) { row(what); known.get(id).duration = Math.round(now() - known.get(id).ts * 1000) / 1000; continue; }
      if (mine) missed++; add(what, { sized: false }); known.set(id, write(conn({ proto: c.how.toLowerCase(), who, via, from: [c.at[0], Number(c.at[1])], to: [c.far[0], Number(c.far[1])], out: true, state: 'OTH', local: isLocal(c.far[0]) })));   // OTH: seen in the middle. Who opened it is not known: it is put down as ours
    }
    for (const id of known.keys()) if (!seen.has(id)) known.delete(id);
  }
  return {
    socket, udp, fromWindow, fromSystem, add, blind: () => { programs = false; }, setWay: (w) => { way = w; },
    snapshot: () => { for (const x of live) if (x.measure) x.measure(); return { since, window: windowSeen, programs, missed, checkedAt, way, kept: log.length, gone, rows: [...rows.values()].map((r) => ({ ...r })) }; },
    /** the record, as JSON lines */
    record: () => { for (const x of live) x.measure(); return log.map((c) => JSON.stringify(c)).join('\n') + (log.length ? '\n' : ''); },
  };
}

/** [{ pid, up, name }] -> pid -> name, for what was started from `root`, and not Chromium's own helpers: what they carry is the window's, seen by fromWindow */
export function family(all, root) { const out = new Map(), walk = (up) => { for (const p of all) if (p.up === up && !out.has(p.pid) && p.pid !== root && !p.name.includes('Helper')) { out.set(p.pid, p.name); walk(p.pid); } }; walk(root); return out; }
export const psList = (text) => text.split('\n').map((l) => l.trim().split(/\s+/)).filter((p) => p.length > 2).map(([pid, up, ...name]) => ({ pid: +pid, up: +up, name: name.join(' ').split('/').pop().replace(/^\(|\)$/g, '') }));   // regex-ok: ps columns; ps writes an ended program in brackets
const ends = (v) => { const i = v.lastIndexOf(':'); return [plain(v.slice(0, i)), v.slice(i + 1)]; };
/** `lsof -F pPn` -> the connections with a far end */
export function lsofList(text, names) {
  const out = []; let pid = 0, how = '';
  for (const l of text.split('\n')) { const v = l.slice(1); if (l[0] === 'p') pid = +v; else if (l[0] === 'P') how = v; else if (l[0] === 'n' && v.includes('->') && names.has(pid)) { const [at, far] = v.split('->'); out.push({ pid, name: names.get(pid), at: ends(at), far: ends(far), how }); } }
  return out;
}
/** osquery's process_open_sockets -> the same */
export const osqueryList = (rows, names) => rows.filter((r) => names.has(+r.pid) && +r.remote_port > 0 && ['6', '17'].includes(String(r.protocol))).map((r) => ({ pid: +r.pid, name: names.get(+r.pid), at: [plain(r.local_address), r.local_port], far: [plain(r.remote_address), r.remote_port], how: String(r.protocol) === '6' ? 'TCP' : 'UDP' }));

const OSQUERY = ['/usr/local/bin/osqueryi', '/opt/homebrew/bin/osqueryi', '/usr/bin/osqueryi', '/opt/osquery/bin/osqueryi', 'C:\\Program Files\\osquery\\osqueryi.exe'];
const run = (cmd, args) => new Promise((r) => { const c = execFile(cmd, args, { timeout: 10_000, maxBuffer: 16 << 20, windowsHide: true }, (e, out) => r({ pid: c.pid, out: e && !out && e.code !== 1 ? null : String(out || '') })); });   // lsof ends with 1 when it found nothing
/** one look at the system -> { list, by } or null */
export async function lookAtSystem(self = process.pid, osquery = OSQUERY.find((f) => fs.existsSync(f))) {
  if (osquery) try {
    const ask = async (sql) => JSON.parse((await run(osquery, ['--json', sql])).out), [procs, socks] = await Promise.all([ask('select pid, parent as up, name from processes'), ask("select pid, protocol, local_address, local_port, remote_address, remote_port from process_open_sockets where remote_port != 0 and family in (2, 10, 23, 30)")]);
    const names = family(procs.map((p) => ({ pid: +p.pid, up: +p.up, name: p.name })), self); names.set(self, 'Foldbase'); return { list: osqueryList(socks, names), by: 'osquery' };
  } catch { /* the system's own tools, then */ }
  if (process.platform === 'win32') return null; const ps = await run('ps', ['-axo', 'pid=,ppid=,comm=']); if (ps.out === null) return null;
  const names = family(psList(ps.out), self); names.delete(ps.pid); names.set(self, 'Foldbase'); const got = await run('lsof', ['-nP', '-i', '-a', '-p', [...names.keys()].join(','), '-F', 'pPn']); return got.out === null ? null : { list: lsofList(got.out, names), by: 'lsof' };
}

export const traffic = makeTraffic();
let watching = false;
/** begin, once for this process */
export function watchTraffic(t = traffic, { everyMs = LOOK_MS } = {}) {
  if (watching) return; watching = true;
  dc.subscribe('net.client.socket', ({ socket }) => t.socket(socket, 'Out')); dc.subscribe('net.server.socket', ({ socket }) => t.socket(socket, 'In')); dc.subscribe('udp.socket', ({ socket }) => t.udp(socket));
  const look = async () => { t.setWay(await lookAtTunnels()); const s = await lookAtSystem(); if (s) t.fromSystem(s.list, process.pid, s.by); else t.blind(); };
  let busy = false; const tick = () => { if (busy) return; busy = true; look().catch(() => t.blind()).finally(() => { busy = false; }); }; setInterval(tick, everyMs).unref(); setTimeout(tick, 1000).unref();
}
