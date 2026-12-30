// reach.mjs: this computer as a place the space can be reached at from anywhere, set up with nothing to configure: a small blind relay of its own, on this computer only, and a tunnel that gives it a
// public https address. Used by the desktop app (desktop/reach.cjs). Node only.
//
// WHAT IS PUBLIC is that relay and nothing else, and it is a program of its own in a sandbox (reach-door.mjs, reach-box.mjs): it holds sealed bytes in memory and can reach nothing of this computer. It takes only the
// boxes this app has named to it (`allow`). It is NOT app/serve.mjs, which holds the bridges to mail and passwords. Nothing is opened on the router. Where it cannot be shut in, there is no server.
// WHO CARRIES IT: a tunnel company ends the https, so it sees what any relay's host sees: sealed bytes, sizes, times, each caller's address and the pass of a box. It is never shown a secret that starts a box.
// WHAT IT IS NOT: a promise. Both tunnels are free, need no account and may stop; the address is a new one each time; and it answers only while this computer is on, awake and online with the app open.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import http from 'node:http';
import { spawn as nodeSpawn, execFile } from 'node:child_process';
import { canSeal, openDoor, sealTunnel } from './reach-box.mjs';

const MOST_BOXES = 20;   // typed gap: hand-set, as the door's own
const START_MS = 45_000, CHECK_MS = 60_000, MISSES = 3, WAITS = [5_000, 15_000, 60_000, 300_000];

/** cloudflared, pinned: this version, these files, nothing newer by itself. sha256 as GitHub's release page gave them on 2026-12-24. */
export const CLOUDFLARED = {
  version: '2026.12.2',
  files: {
    'darwin-arm64': { name: 'cloudflared-darwin-arm64.tgz', sha256: '9a01239dc2fbdb1af4b7ea7230db612069ae2e6a2ca4466ee70e18b04b7156e3' },
    'darwin-x64': { name: 'cloudflared-darwin-amd64.tgz', sha256: 'f64432dc7b116f78f70853900cc2bb2fd8bc2d9b38acd704b23dcdce2cacfa97' },
    'linux-x64': { name: 'cloudflared-linux-amd64', sha256: '758796d8fdea3c095a6899865e50a7a80b99d12d63a6e0e881ac14dcb1da51c2' },
    'linux-arm64': { name: 'cloudflared-linux-arm64', sha256: '4dcab96c353485a9b7f3919c2762f2875560553469460c821a696b6f16e2d947' },
    'win32-x64': { name: 'cloudflared-windows-amd64.exe', sha256: '6957105acaf646bd45a85f651057bde93738a7124dc41d6324f8abfe530a7264' },
  },
};
/** the pinned cloudflared, from this folder or fetched into it once. A file that is not exactly the pinned one is never run. */
export async function getCloudflared(dir, { fetcher = fetch, at = `${process.platform}-${process.arch}`, pinned = CLOUDFLARED } = {}) {
  const f = pinned.files[at]; if (!f) throw new Error(`no tunnel program is known for this computer (${at})`);
  const home = path.join(dir, `cloudflared-${pinned.version}`), bin = path.join(home, at.startsWith('win32') ? 'cloudflared.exe' : 'cloudflared'), sum = `${bin}.sha256`;
  const hash = (b) => crypto.createHash('sha256').update(b).digest('hex');
  try { if (fs.readFileSync(sum, 'utf8') === hash(fs.readFileSync(bin))) return bin; } catch { /* not here yet */ }
  const r = await fetcher(`https://github.com/cloudflare/cloudflared/releases/download/${pinned.version}/${f.name}`, { signal: AbortSignal.timeout(180_000) }); if (!r.ok) throw new Error(`the tunnel program could not be fetched (${r.status})`);
  const bytes = Buffer.from(await r.arrayBuffer()); if (hash(bytes) !== f.sha256) throw new Error('the tunnel program that arrived is not the one expected: it was not kept');
  fs.rmSync(home, { recursive: true, force: true }); fs.mkdirSync(home, { recursive: true, mode: 0o700 });
  if (f.name.endsWith('.tgz')) {
    const tgz = path.join(home, 'get.tgz'); fs.writeFileSync(tgz, bytes);
    await new Promise((ok, no) => execFile('tar', ['-xzf', tgz, '-C', home, 'cloudflared'], (e) => (e ? no(e) : ok()))); fs.rmSync(tgz);
  } else fs.writeFileSync(bin, bytes);
  fs.chmodSync(bin, 0o700); fs.writeFileSync(sum, hash(fs.readFileSync(bin)), { mode: 0o600 }); return bin;
}

/** a name made a moment ago is asked of public resolvers until it is there, and only then of the computer: one that looks too early is told there is none, and remembers that for minutes. Where those cannot be asked, it waits. */
async function named(host, ms) {
  const r = new dns.Resolver({ timeout: 2000, tries: 1 }); r.setServers(['1.1.1.1', '8.8.8.8']);
  for (const until = Date.now() + ms; Date.now() < until;) { try { if ((await r.resolve4(host)).length) { await new Promise((x) => setTimeout(x, 2000)); return; } } catch { /* not yet, or not to be asked */ } await new Promise((x) => setTimeout(x, 1000)); }
}
const NOWHERE = process.platform === 'win32' ? 'NUL' : '/dev/null';
/** the ways to a public address, in the order they are tried. Each: name, operator, and command(target, dir) -> { cmd, args, env }, and the address it prints. `target` is the door's socket. */
export const TUNNELS = [
  // the quick one first. A program fetched once, exactly the pinned one, and run where it can touch nothing but the door
  {
    name: 'Cloudflare', operator: 'cloudflare', fresh: true, needs: { ports: [443, 7844], serves: true }, address: /https:\/\/(?!api\.)[a-z0-9-]+\.trycloudflare\.com\b/,   // regex-ok: address format
    // its settings are a file of our own (the person's are neither read nor used), which names the door's socket: the command line can only name a port, so the one there is never used
    command: async (target, dir, kept = dir) => { const cmd = await getCloudflared(kept), file = path.join(dir, 'cloudflared.json'); fs.writeFileSync(file, JSON.stringify({ ingress: [{ service: `unix:${target}` }] }), { mode: 0o600 });
      return { cmd, args: ['tunnel', '--config', file, '--no-autoupdate', '--protocol', 'http2', '--url', 'http://127.0.0.1:1'], env: { HOME: dir } }; },
  },
  // needs nothing fetched, and is slow (measured 2026-12-24: 60 KB sent in 15 s): for when the first is down
  {
    name: 'localhost.run', operator: 'localhost.run', slow: true, needs: { ports: [22] }, address: /https:\/\/(?:[a-z0-9-]+\.)+lhr\.(?:life|rocks|pro)\b/,   // regex-ok: address format
    // the computer's own ssh. None of the person's settings, keys or name go with it: no config file, no agent, no identity, a user name that says nothing
    command: async (target, dir) => ({ cmd: '/usr/bin/ssh', args: ['-F', NOWHERE, '-T', '-o', 'BatchMode=yes', '-o', 'IdentityAgent=none', '-o', 'IdentityFile=none', '-o', 'IdentitiesOnly=yes', '-o', 'StrictHostKeyChecking=accept-new',
      '-o', `UserKnownHostsFile="${path.join(dir, 'known_hosts')}"`, '-a', '-x', '-o', 'ExitOnForwardFailure=yes', '-o', 'ServerAliveInterval=30', '-o', 'ServerAliveCountMax=3', '-o', 'ConnectTimeout=15', '-R', `80:${target}`, 'nokey@localhost.run'] }),
  },
];

/**
 * createReach({ dir }) -> { start, stop, allow, status }. `start` brings the relay up, then tries each tunnel until an address answers AND is seen to lead to this very relay; it watches that and begins again when it
 * is lost. `onChange(status)` is told of every change; `status().url` is the address, or '' while there is none.
 */
export function createReach({ dir, tunnels = TUNNELS, onChange = () => {}, spawn = nodeSpawn, fetcher = fetch, door = openDoor, seal = sealTunnel, startMs = START_MS, checkMs = CHECK_MS, waits = WAITS } = {}) {
  let on = false, server = null, child = null, url = '', by = null, error = '', tries = 0, next = 0, timer = null, misses = 0, run = 0; const boxes = new Set(), named_ = new Map(), seen = new Set();
  const status = () => ({ on, can: !canSeal(), url, by: by && by.name, operator: by && by.operator, error, slow: !!(by && by.slow), near: near ? near.at : '', boxes: boxes.size });
  /** the app's own way to the door, on 127.0.0.1 and behind a secret in its path, so that what this computer sends does not go out through the tunnel and back. It passes requests on to the door and does nothing else. */
  let near = null;
  async function openNear() {
    const secret = crypto.randomBytes(24).toString('hex'), s = http.createServer((q, a) => {
      if (!server || !q.url.startsWith(`/${secret}/`)) { a.writeHead(404); a.end(); return; }
      const to = /^\d+$/.test(server.sock) ? { host: '127.0.0.1', port: server.sock } : { socketPath: server.sock };   // regex-ok: a port
      const up = http.request({ ...to, path: q.url.slice(secret.length + 1), method: q.method, headers: q.headers }, (r) => { a.writeHead(r.statusCode, r.headers); r.pipe(a); });
      up.on('error', () => { if (!a.headersSent) a.writeHead(502); a.end(); }); a.on('close', () => up.destroy()); q.pipe(up);
    });
    await new Promise((ok, no) => { s.once('error', no); s.listen(0, '127.0.0.1', ok); }); near = { at: `http://127.0.0.1:${s.address().port}/${secret}`, close: () => { s.close(); s.closeAllConnections(); } };
  }
  const tell = () => { try { onChange(status()); } catch { /* the listener's own */ } };
  const kill = () => { const c = child; child = null; if (c) { try { c.stdin.end(); setTimeout(() => { if (c.exitCode === null && c.signalCode === null) c.kill('SIGKILL'); }, 1500).unref(); } catch { /* gone */ } } };
  /** does this address answer, and is it this relay that does? The nonce is seen arriving here. */
  async function leadsHere(address) {
    const nonce = crypto.randomBytes(16).toString('hex'); seen.add(nonce);
    try { const r = await fetcher(`${address}/health?here=${nonce}`, { redirect: 'error', signal: AbortSignal.timeout(10_000) }); return r.ok && (await r.text()) === 'ok' && !seen.has(nonce); } catch { return false; } finally { seen.delete(nonce); }
  }
  async function attempt(tunnel, mine) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const plain = await tunnel.command(server.sock, dir), { cmd, args } = seal(plain.cmd, plain.args, server.sock, dir, tunnel.needs), env = plain.env; if (!on || mine !== run) return '';
    const c = child = spawn(cmd, args, { cwd: '/', stdio: ['pipe', 'pipe', 'pipe'], env: { PATH: '/usr/bin:/bin', HOME: dir, ...env } }); c.stdin.on('error', () => {});
    let said = ''; const address = await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error(`${tunnel.name} gave no address in time`)), startMs);
      const hear = (b) => { const all = said + b, m = tunnel.address.exec(all); said = all.slice(-300); if (m) { clearTimeout(t); resolve(m[0]); } };
      c.stdout.on('data', hear); c.stderr.on('data', hear);
      c.once('error', (e) => { clearTimeout(t); reject(new Error(`${tunnel.name} could not be started: ${e.message}`)); });
      c.once('exit', () => { clearTimeout(t); reject(new Error(`${tunnel.name} ended before it gave an address`)); });
    });
    if (tunnel.fresh) await named(new URL(address).hostname, Math.min(20_000, startMs));
    for (const until = Date.now() + startMs; Date.now() < until && on && mine === run && child === c;) { if (await leadsHere(address)) { c.once('exit', () => { if (child === c && mine === run) lost(`${tunnel.name} ended`); }); if (c.exitCode === null && c.signalCode === null) return address; break; } await new Promise((r) => setTimeout(r, Math.min(2000, startMs / 5))); }
    throw new Error(`the address from ${tunnel.name} does not lead here`);
  }
  async function go() {
    const mine = run; clearTimeout(timer); if (!on) return;
    if (!server) { on = false; await api.start(); return; }   // the door itself had ended: a new one, which proves itself again
    for (let i = 0; i < tunnels.length; i++) {
      const t = tunnels[(next + i) % tunnels.length];
      try { const a = await attempt(t, mine); if (!on || mine !== run) return; if (!a) continue; url = a; by = t; error = ''; tries = 0; misses = 0; next = tunnels.indexOf(t); tell(); watch(mine); return; }
      catch (e) { if (!on || mine !== run) return; kill(); error = String(e.message || e); }
    }
    again();
  }
  const again = () => { if (!on) return; tell(); timer = setTimeout(go, waits[Math.min(tries++, waits.length - 1)]); };
  const lost = (why) => { run++; kill(); clearTimeout(timer); url = ''; next = (next + 1) % tunnels.length; error = why; again(); };   // the other way is tried first next time
  function watch(mine) {
    clearTimeout(timer); timer = setTimeout(async () => {
      if (!on || mine !== run) return;
      misses = (await leadsHere(url)) ? 0 : misses + 1; if (!on || mine !== run) return;
      if (misses >= MISSES) lost('the address stopped answering'); else watch(mine);
    }, checkMs);
  }
  const api = {
    status,
    async start() {
      if (on) return status(); on = true; run++; tries = 0; error = '';
      try { server = await door({ onHere: (n) => seen.delete(n), onGone: () => { if (on) { server = null; lost('the server ended'); } } }); server.allow([...boxes]); if (!near) await openNear(); } catch (e) { on = false; error = String(e.message || e); tell(); return status(); }
      tell(); go(); return status();
    },
    async stop() { on = false; run++; clearTimeout(timer); kill(); url = ''; by = null; error = ''; if (near) { near.close(); near = null; } const s = server; server = null; if (s) await s.close(); tell(); },
    /** the boxes (box.mjs boxOf) of this app's own spaces: no other is taken. `space` tells one space's from another's: naming a space's boxes again replaces only that space's. */
    allow(list, space = '') { named_.set(space, list.filter((b) => /^[0-9a-f]{64}$/.test(b))); boxes.clear(); for (const l of named_.values()) for (const b of l) if (boxes.size < MOST_BOXES) boxes.add(b); if (server) server.allow([...boxes]); return boxes.size; },   // regex-ok: hex format
  };
  return api;
}
