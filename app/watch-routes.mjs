// watch-routes.mjs: the owner's side of watch links, behind the same key as the other /prepare/* routes (serve.mjs puts them there; this file does no authentication of its own).
//   POST   /prepare/link                  body { sha256, title? } or { name, size, mtime, title? }  -> { token, path, url?, expires, title, state, reach, bases, fix? }   409 { error: 'not-held' } if this computer keeps no copy
//   GET    /prepare/links                 { links: [{ token, path, url?, sha256, title, created, expires, views, lastSeen?, revoked?, state }], reach, bases, fix? }
//   DELETE /prepare/link?token=<token>    { revoked: true, link }   the link stops opening; its record stays
// The visitor's side is /w/<token> (watch-serve.mjs). Where a link can be opened from is a fact about THIS server, said plainly with each link: `reach` is 'public' (EODB_PUBLIC_ORIGIN names an address that
// reaches it), 'network' (it listens on this computer's network: EODB_HOST), or 'local' (only this computer), and `bases` lists the addresses to put in front of `path`. Nothing here opens the server wider.
import os from 'node:os';
import { createLink, listLinks, revokeLink, WatchError } from './watch-links.mjs'; import { loadIndex, uploadKey } from './prepare-held.mjs';

const HASH = /^[0-9a-f]{64}$/;   // regex-ok: a sha256 is not language
const LOOPBACK = new Set(['127.0.0.1', '::1', 'localhost']);
const tidy = (u) => String(u).replace(/\/+$/, '');   // regex-ok: a trailing slash on an address, not language
/** where this server can be reached from, as far as it can tell from how it was started */
export function reachOf(env, req) {
  const out = [], port = req?.socket?.localPort;
  if (env.EODB_PUBLIC_ORIGIN) out.push({ url: tidy(env.EODB_PUBLIC_ORIGIN), how: 'public' });
  const host = env.EODB_HOST || '127.0.0.1';
  if (!LOOPBACK.has(host) && port) {
    if (host !== '0.0.0.0' && host !== '::') out.push({ url: `http://${host.includes(':') ? `[${host}]` : host}:${port}`, how: 'network' });
    else for (const list of Object.values(os.networkInterfaces())) for (const a of list || []) if (a.family === 'IPv4' && !a.internal) out.push({ url: `http://${a.address}:${port}`, how: 'network' });
  }
  const reach = out.some((b) => b.how === 'public') ? 'public' : out.length ? 'network' : 'local';
  return { reach, bases: out, ...(reach === 'local' ? { fix: 'this server answers on this computer only: start it with EODB_HOST=0.0.0.0 so other devices on this network can open the link, or put a tunnel in front of it and set EODB_PUBLIC_ORIGIN to its address' } : {}) };
}
const shape = (l, r) => ({ ...l, path: `/w/${l.token}`, ...(r.bases[0] ? { url: `${r.bases[0].url}/w/${l.token}` } : {}) });
const readJson = (req, limit = 4096) => new Promise((resolve) => { const b = []; let n = 0, big = false; req.on('data', (d) => { n += d.length; if (n > limit) big = true; else b.push(d); }); req.on('end', () => { if (big) return resolve({ error: 'too big' }); try { resolve({ value: JSON.parse(Buffer.concat(b).toString('utf8') || '{}') }); } catch { resolve({ error: 'not JSON' }); } }); req.on('error', () => resolve({ error: 'read failed' })); });

/** returns true when it answered; `say(res, code, body, headers)` is serve.mjs's own JSON answer */
export function makeLinkRoutes({ env = process.env } = {}) {
  return async function route(req, res, u, say) {
    const r = reachOf(env, req);
    if (u.pathname === '/prepare/links') { if (req.method !== 'GET') { say(res, 405, { error: 'method' }); return true; } say(res, 200, { links: listLinks(env).map((l) => shape(l, r)), reach: r.reach, bases: r.bases, ...(r.fix ? { fix: r.fix } : {}) }); return true; }
    if (u.pathname !== '/prepare/link') return false;
    if (req.method === 'DELETE') { const l = revokeLink(env, u.searchParams.get('token') || ''); if (!l) { say(res, 404, { error: 'no such link' }); return true; } say(res, 200, { revoked: true, link: shape(l, r) }); return true; }
    if (req.method !== 'POST') { say(res, 405, { error: 'method' }); return true; }
    const b = await readJson(req); if (b.error || !b.value || typeof b.value !== 'object' || Array.isArray(b.value)) { say(res, 400, { error: b.error || 'a JSON object is expected' }); return true; }
    const v = b.value; let sha = typeof v.sha256 === 'string' ? v.sha256.toLowerCase() : null;
    if (!sha && typeof v.name === 'string') sha = loadIndex(env)[uploadKey(v.name, Number(v.size) || 0, v.mtime ?? 0)] || null;
    if (!sha || !HASH.test(sha)) { say(res, 409, { error: 'not-held', why: 'this computer has not received that video: send it first' }); return true; }
    try { const l = createLink(env, { sha256: sha, title: typeof v.title === 'string' ? v.title : '' }); say(res, 200, { ...shape(l, r), reach: r.reach, bases: r.bases, ...(r.fix ? { fix: r.fix } : {}) }); } catch (e) { if (e instanceof WatchError) { say(res, 409, { error: e.code, why: e.message }); } else throw e; }
    return true;
  };
}
