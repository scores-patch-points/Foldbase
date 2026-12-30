// wayback.mjs: put one page in the Wayback Machine without an account, from this computer. Desktop app only (desktop/reach.cjs). The page is shown at a public address that exists only while it is being saved.
// Nothing of ours is on the way: this computer -> a free Cloudflare tunnel (reach.mjs's, pinned and in its sandbox) -> archive.org. Cloudflare and archive.org can read the page, and once saved everybody can, for good.
// The steps, and why each is as it is, were measured by archiveo's gateway (2026-11-24): the save form takes an anonymous POST; the short GET address is dropped; an early miss is cached, so the index is asked with a new number each time.
// WHAT IS SHOWN is one fixed page in memory at one address. The server answers nothing else and reads no file.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import https from 'node:https';
import dns from 'node:dns';
import crypto from 'node:crypto';
import { spawn as nodeSpawn } from 'node:child_process';
import { TUNNELS } from './reach.mjs';
import { canSeal, sealTunnel } from './reach-box.mjs';

const WEB = 'https://web.archive.org', API = 'https://archive.org';
export const MOST = 2 * 1024 * 1024;   // typed gap: hand-set
const NAME = /^[a-z0-9][a-z0-9-]{0,80}$/;   // regex-ok: a file name we made
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** ask for `address` to be saved, wait until the index has it, and read it back -> the saved copy's address. `alive()` false stops it */
export async function capture(address, expected, { fetcher = fetch, forMs = 600_000, everyMs = 4000, alive = () => true } = {}) {
  const ask = (url, o = {}) => fetcher(url, { signal: AbortSignal.timeout(60_000), ...o });
  const r = await ask(`${WEB}/save`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ url: address, capture_all: 'on' }).toString() });
  if (r.status === 429) throw new Error('archive.org is taking no more saves right now. Try again later.'); if (!r.ok) throw new Error(`archive.org would not save it (${r.status}).`);
  let stamp = '', missed = 0; const q = encodeURIComponent(address);
  for (let i = 1, end = Date.now() + forMs; !stamp; i++) {
    if (!alive()) throw new Error('Stopped.'); if (Date.now() > end) throw new Error('archive.org did not save it in time. Try again later.');
    const no = crypto.randomBytes(4).toString('hex');
    try {
      const c = await ask(`${WEB}/cdx/search/cdx?output=json&limit=1&fl=timestamp&url=${q}&_=${no}`), rows = c.ok ? await c.json().catch(() => null) : null; stamp = rows?.[1]?.[0] || '';
      if (!stamp && i % 2 === 0) { const a = await ask(`${API}/wayback/available?url=${q}&_=${no}`), j = a.ok ? await a.json().catch(() => null) : null; stamp = j?.archived_snapshots?.closest?.available ? j.archived_snapshots.closest.timestamp : ''; }
      missed = 0;
    } catch (e) { if (++missed >= 6) throw new Error('archive.org stopped answering. Try again later.'); }
    if (!/^\d{14}$/.test(stamp)) { stamp = ''; await wait(Math.min(10_000, everyMs * (1 + i / 12))); }   // regex-ok: a time stamp
  }
  for (let i = 0; i < 5; i++) {
    if (i) await wait(everyMs);
    try { const got = await ask(`${WEB}/web/${stamp}id_/${address}`); if (got.ok) { if (Buffer.from(await got.arrayBuffer()).equals(expected)) return `${WEB}/web/${stamp}/${address}`; throw Object.assign(new Error('The saved copy is not the same as the page.'), { final: true }); } } catch (e) { if (e.final) throw e; }
  }
  throw new Error('It was saved, but could not be read back yet.');
}

/** the page as the outside sees it. The name was made a moment ago, and the computer's own lookup may say for minutes that there is none: public resolvers are asked, as archive.org's crawler would */
const outside = new dns.Resolver({ timeout: 3000, tries: 1 }); outside.setServers(['1.1.1.1', '8.8.8.8']);
export const see = (url) => new Promise((ok, no) => {
  const lookup = (host, o, cb) => outside.resolve4(host, (e, l) => (e ? dns.lookup(host, o, cb) : o.all ? cb(null, l.map((address) => ({ address, family: 4 }))) : cb(null, l[0], 4)));
  const q = https.get(url, { lookup, agent: false, timeout: 10_000 }, (a) => { const p = []; let n = 0; a.on('data', (b) => { if ((n += b.length) > MOST + 1024) return q.destroy(new Error('too much')); p.push(b); }); a.on('end', () => ok({ ok: a.statusCode === 200, bytes: Buffer.concat(p) })); a.on('error', no); }); q.on('timeout', () => q.destroy(new Error('no answer'))); q.on('error', no);
});

/** savePage({ dir, name, html }) -> { done, stop }. `done` -> { url }. The public address is gone when it settles, whatever happened */
export function savePage({ dir, name, html, tunnel = TUNNELS[0], spawn = nodeSpawn, seal = sealTunnel, fetcher = fetch, can = canSeal, startMs = 60_000, look = see, ...pace }) {
  let child = null, server = null, stopped = false, home = '';
  const stop = () => { stopped = true; const c = child; child = null; if (c) { try { c.stdin.end(); } catch { /* gone */ } setTimeout(() => { if (c.exitCode === null && c.signalCode === null) c.kill('SIGKILL'); }, 1500).unref(); } if (server) { server.close(); server.closeAllConnections(); server = null; } if (home) { fs.rmSync(home, { recursive: true, force: true }); home = ''; } };
  const run = async () => {
    const no = can(); if (no) throw new Error(no); if (!NAME.test(name)) throw new Error('that is not a page name');
    const body = Buffer.from(html, 'utf8'), at = `/${name}`; if (!body.length || body.length > MOST) throw new Error('The page is too large.');
    home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fbw-'))); const sock = path.join(home, 's');
    server = http.createServer((q, a) => { if (q.url !== at || !['GET', 'HEAD'].includes(q.method)) { a.writeHead(404); return a.end(); } a.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': body.length, 'Cache-Control': 'no-store, no-transform', 'Referrer-Policy': 'no-referrer' }); a.end(q.method === 'HEAD' ? undefined : body); });
    await new Promise((ok, bad) => { server.once('error', bad); server.listen(sock, ok); });
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); const plain = await tunnel.command(sock, home, dir); if (stopped) throw new Error('Stopped.');
    const { cmd, args } = seal(plain.cmd, plain.args, sock, home, tunnel.needs), c = child = spawn(cmd, args, { cwd: '/', stdio: ['pipe', 'pipe', 'pipe'], env: { PATH: '/usr/bin:/bin', HOME: home, ...plain.env } }); c.stdin.on('error', () => {});
    const origin = await new Promise((ok, bad) => { let said = ''; const t = setTimeout(() => bad(new Error('No public address could be had. Try again.')), startMs), hear = (b) => { const m = tunnel.address.exec(said += b); if (m) { clearTimeout(t); ok(m[0]); } said = said.slice(-2000); }; c.stdout.on('data', hear); c.stderr.on('data', hear); c.once('error', bad); c.once('exit', () => { clearTimeout(t); bad(new Error('No public address could be had. Try again.')); }); });
    let up = false; for (const end = Date.now() + startMs; !up && !stopped && Date.now() < end;) { try { const r = await look(origin + at); up = r.ok && r.bytes.equals(body); } catch { /* not yet */ } if (!up) await wait(1000); }
    if (!up) throw new Error('The page could not be shown to archive.org. Try again.');
    return { url: await capture(origin + at, body, { fetcher, alive: () => !stopped, ...pace }) };
  };
  return { done: run().finally(stop), stop };
}
