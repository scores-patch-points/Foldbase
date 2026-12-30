// wayback.mjs: put one page in the Wayback Machine without an account, from this computer. Desktop app only (desktop/reach.cjs). The page is shown at a public address that exists only while it is being saved.
// This computer -> a free tunnel, Cloudflare's or localhost.run's (reach.mjs's, in their sandbox) -> archive.org. The tunnel's company and archive.org can read the page, and once saved everybody can, for good.
// THE PERSON PRESSES SAVE, on archive.org's own form. Asked by a program it answered "suspected abusive bot traffic" (2026-12-30), and that is its say: nothing here asks it to save, and a refusal is not taken elsewhere.
// All that is asked is its public index, seldom, whether the copy is there. An early miss is cached, so with a new number each time (archiveo's gateway, 2026-11-24).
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
/** the slow one first: a page is small, it needs nothing fetched, and its address was there in 3 s, where Cloudflare's new names did not come alive within a minute (both measured 2026-12-30) */
const ORDER = [...TUNNELS].sort((a, b) => !!b.slow - !!a.slow);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** wait until the index has a copy of `address`, and read it back -> the copy's address. `alive()` false stops it */
export async function capture(address, expected, { fetcher = fetch, forMs = 1_200_000, everyMs = 15_000, alive = () => true } = {}) {
  const ask = async (url) => { const r = await fetcher(url, { signal: AbortSignal.timeout(60_000) }); if (r.status === 429) throw Object.assign(new Error('archive.org is refusing to be asked from here right now. If you pressed Save there, use the link it showed you.'), { final: true }); return r; };
  let stamp = '', missed = 0; const q = encodeURIComponent(address);
  for (let i = 1, end = Date.now() + forMs; !stamp; i++) {
    if (!alive()) throw new Error('Stopped.'); if (Date.now() > end) throw new Error('It was not saved in time. Press Save again.');
    const no = crypto.randomBytes(4).toString('hex');
    try {
      const c = await ask(`${WEB}/cdx/search/cdx?output=json&limit=1&fl=timestamp&url=${q}&_=${no}`), rows = c.ok ? await c.json().catch(() => null) : null; stamp = rows?.[1]?.[0] || '';
      if (!stamp && i % 2 === 0) { const a = await ask(`${API}/wayback/available?url=${q}&_=${no}`), j = a.ok ? await a.json().catch(() => null) : null; stamp = j?.archived_snapshots?.closest?.available ? j.archived_snapshots.closest.timestamp : ''; }
      missed = 0;
    } catch (e) { if (e.final) throw e; if (++missed >= 6) throw new Error('archive.org stopped answering. Try again later.'); }
    if (!/^\d{14}$/.test(stamp)) { stamp = ''; await wait(everyMs); }   // regex-ok: a time stamp
  }
  for (let i = 0; i < 5; i++) {
    if (i) await wait(everyMs);
    try { const got = await ask(`${WEB}/web/${stamp}id_/${address}`); if (got.ok) { if (Buffer.from(await got.arrayBuffer()).equals(expected)) return `${WEB}/web/${stamp}/${address}`; throw Object.assign(new Error('The saved copy is not the same as the page.'), { final: true }); } } catch (e) { if (e.final) throw e; }
  }
  throw new Error('It was saved, but could not be read back yet.');
}

/** the page as the outside sees it. The name was made a moment ago, and a resolver asked too early says for minutes that there is none; some networks answer every look-up from such a memory (measured 2026-12-30).
 *  So a fresh name is not looked up at all: Cloudflare answers for all of these names at the same addresses, those of the domain itself, and tells them apart by the name asked for in the connection, whose certificate is checked as ever */
export const see = (url, { fresh = false } = {}) => new Promise((ok, no) => {
  const lookup = (host, o, cb) => dns.lookup(fresh ? host.split('.').slice(-2).join('.') : host, o, cb);
  const q = https.get(url, { lookup, agent: false, timeout: 10_000 }, (a) => { const p = []; let n = 0; a.on('data', (b) => { if ((n += b.length) > MOST + 1024) return q.destroy(new Error('too much')); p.push(b); }); a.on('end', () => ok({ ok: a.statusCode === 200, bytes: Buffer.concat(p) })); a.on('error', no); }); q.on('timeout', () => q.destroy(new Error('no answer'))); q.on('error', no);
});

/** savePage({ dir, name, html }) -> { shown, done, stop }. `shown` -> the address to give archive.org; `done` -> { url }, once the person has pressed Save there. The public address is gone when it settles, whatever happened. A tunnel whose address does not come alive is left for the next one */
export function savePage({ dir, name, html, tunnels = ORDER, spawn = nodeSpawn, seal = sealTunnel, fetcher = fetch, can = canSeal, startMs = 45_000, look = see, ...pace }) {
  let child = null, server = null, stopped = false, home = '', tell; const seen = new Promise((ok) => { tell = ok; });
  const drop = () => { const c = child; child = null; if (c) { try { c.stdin.end(); } catch { /* gone */ } setTimeout(() => { if (c.exitCode === null && c.signalCode === null) c.kill('SIGKILL'); }, 1500).unref(); } };
  const stop = () => { stopped = true; drop(); if (server) { server.close(); server.closeAllConnections(); server = null; } if (home) { fs.rmSync(home, { recursive: true, force: true }); home = ''; } };
  /** -> the address strangers reach the page at, seen to answer with exactly the page */
  async function shown(tunnel, sock, at, body) {
    const plain = await tunnel.command(sock, home, dir); if (stopped) throw new Error('Stopped.');
    const { cmd, args } = seal(plain.cmd, plain.args, sock, home, tunnel.needs), c = child = spawn(cmd, args, { cwd: '/', stdio: ['pipe', 'pipe', 'pipe'], env: { PATH: '/usr/bin:/bin', HOME: home, ...plain.env } }); c.stdin.on('error', () => {});
    const origin = await new Promise((ok, bad) => { let said = ''; const none = () => bad(new Error('no address')), t = setTimeout(none, startMs), hear = (b) => { const m = tunnel.address.exec(said += b); if (m) { clearTimeout(t); ok(m[0]); } said = said.slice(-2000); }; c.stdout.on('data', hear); c.stderr.on('data', hear); c.once('error', none); c.once('exit', () => { clearTimeout(t); none(); }); });
    for (const end = Date.now() + startMs; !stopped && c.exitCode === null && Date.now() < end;) { try { const r = await look(origin + at, tunnel); if (r.ok && r.bytes.equals(body)) return origin + at; } catch { /* not yet */ } await wait(1000); }
    throw new Error('not reached');
  }
  const run = async () => {
    const no = can(); if (no) throw new Error(no); if (!NAME.test(name)) throw new Error('that is not a page name');
    const body = Buffer.from(html, 'utf8'), at = `/${name}`; if (!body.length || body.length > MOST) throw new Error('The page is too large.');
    home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fbw-'))); const sock = path.join(home, 's');
    server = http.createServer((q, a) => { if (q.url !== at || !['GET', 'HEAD'].includes(q.method)) { a.writeHead(404); return a.end(); } a.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': body.length, 'Cache-Control': 'no-store, no-transform', 'Referrer-Policy': 'no-referrer' }); a.end(q.method === 'HEAD' ? undefined : body); });
    await new Promise((ok, bad) => { server.once('error', bad); server.listen(sock, ok); }); fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    let address = ''; for (const t of tunnels) { if (stopped) break; try { address = await shown(t, sock, at, body); break; } catch { drop(); } }
    if (stopped) throw new Error('Stopped.'); if (!address) throw new Error('The page could not be shown to archive.org. Try again later, or use an account.');
    tell(address); return { url: await capture(address, body, { fetcher, alive: () => !stopped, ...pace }) };
  };
  const done = run().finally(stop), first = Promise.race([seen, done.then(() => '')]); first.catch(() => {}); return { shown: first, done, stop };
}
