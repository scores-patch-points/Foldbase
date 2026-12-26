// file-gateway.mjs: the space's files as REAL files a real program can open.
//
// A localhost WebDAV volume over what this device may read right now. Finder mounts it (Go > Connect to Server),
// the files appear as files, and a program like Adobe opens them normally — while every byte is fetched on demand
// through openRemoteFile (range reads, piece cache, nothing kept here) and decrypted locally. What crosses to a
// relay stays sealed. Nothing here writes to the log.
//
// WRITES ARE VERSIONS. PUT weaves a new file+ entry (the old bytes stay under their hash: every save is a new
// version, signed and synced like any other write). DELETE tombstones. LOCK is a real server-side exclusive lock.
// Guests and mirrors are refused at the door; hidden names (.DS_Store and kin) never reach the log.
//
// REVOCATION STICKS. Every open re-checks the live view: a tombstoned file vanishes from the listing and its reads
// fail, because openRemoteFile refuses what is dead or erased. Lose access and there is nothing left to use — not a
// policy, a missing key and a missing source.
//
// This composes with Proteus rather than repeating it: Proteus serves virtual edits it computes; this serves the
// source files the space holds. A wedding video lives here as sealed pieces; the edit lives there as a recipe.
//
//   const gw = await serveFiles(space);   // Finder: Go > Connect to Server > gw.webdav
//   // Adobe opens gw.webdav + '/wedding.mp4' and scrubs; only the ranges it reads ever cross.
import { deadSet } from './history.mjs';

/** Node-only modules load where they run (a localhost server for real programs), never at module top: this file is imported by
 *  engine.mjs, which also runs in a browser, so the top-level graph must stay browser-safe. Anything Node-only below runs only
 *  inside serveFiles, which a browser never calls. */
const nodeHttp = () => import('node:http').then((m) => m.default || m);
/* universal bytes: the same calls work in a browser tab and in Node, so no branch below needs to know where it runs */
const randomHex = (n) => [...globalThis.crypto.getRandomValues(new Uint8Array(n))].map((x) => x.toString(16).padStart(2, '0')).join('');
const uuid = () => globalThis.crypto.randomUUID();
const sha256hex = async (data) => [...new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', data))].map((x) => x.toString(16).padStart(2, '0')).join('');
const byteLength = (s) => new TextEncoder().encode(s).length;
const concatBytes = (chunks) => { let n = 0; for (const c of chunks) n += c.length; const out = new Uint8Array(n); let at = 0; for (const c of chunks) { out.set(c, at); at += c.length; } return out; };

/** the biggest single save the gateway takes. A typed gap: big enough for video, small enough to bound one weave. */
export const MAX_PUT = 4 * 1024 * 1024 * 1024;
/** a lock nobody refreshes dies after this long. A typed gap: Finder and Adobe both re-lock rather than hold. */
export const LOCK_TIMEOUT_MS = 10 * 60 * 1000;

/** in-memory exclusive locks: path -> { token, expires }. Lost on restart, which only fails safe (locked opens). */
export function makeLocks(now = () => Date.now()) {
  const held = new Map();
  const get = (p) => { const l = held.get(p); if (l && l.expires <= now()) held.delete(p); return held.get(p) || null; };
  return {
    get,
    lock(p, timeoutMs) {
      if (get(p)) return null;
      const token = 'opaquelocktoken:' + uuid();
      held.set(p, { token, expires: now() + Math.min(timeoutMs || LOCK_TIMEOUT_MS, LOCK_TIMEOUT_MS) });
      return held.get(p);
    },
    unlock(p, token) { const l = get(p); if (!l || l.token !== token) return false; held.delete(p); return true; },
    touch(p, timeoutMs) { const l = get(p); if (!l) return null; l.expires = now() + Math.min(timeoutMs || LOCK_TIMEOUT_MS, LOCK_TIMEOUT_MS); return l; },
    tokenOf: (p) => { const l = get(p); return l && l.token; },
  };
}

/** the lock token a client offers in an If header, or null. Only the (token) form is read; anything else is no token. */
export function ifToken(req) {
  const m = /\(<([^<>]+)>\)/.exec(req.headers['if'] || '');
  return m ? m[1] : null;
}

/** names the log must never carry: anything hidden. Finder writes .DS_Store on sight; the shared log is not its trash. */
export const isHiddenName = (name) => String(name).split('/').some((seg) => seg.startsWith('.'));

/** read a body up to MAX_PUT; over it the connection dies with 413 and nothing is woven. */
export function readBody(req, res) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0, done = false;
    req.on('data', (c) => {
      if (done) return;
      size += c.length;
      if (size > MAX_PUT) { done = true; res.writeHead(413); res.end(); req.destroy(); reject(Object.assign(new Error('too large'), { status: 413 })); return; }
      chunks.push(c);
    });
    req.on('end', () => { if (!done) { done = true; resolve(concatBytes(chunks)); } });
    req.on('error', (e) => { if (!done) { done = true; reject(e); } });
    req.on('close', () => { if (!done) { done = true; reject(Object.assign(new Error('client went away'), { status: 499 })); } });
  });
}

const STEP = 512 * 1024;   // typed gap: a hand-set number of bytes read ahead of what has been sent
const esc = (s) => String(s).replace(/&(?!amp;|lt;|gt;|quot;)/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const href = (base, name) => base + '/' + encodeURIComponent(name);

/** the files this device may read now: latest live file+ entry per name. Dead (tombstoned) names are gone. */
export function listFiles(space) {
  const view = space.viewAll(), dead = deadSet(view), out = new Map();
  for (const e of view) {
    if (e.op !== 'file+' || !e.body || typeof e.body.hash !== 'string' || dead.has(e.id)) continue;
    out.set(String(e.body.name || e.body.hash), { name: String(e.body.name || e.body.hash), hash: e.body.hash, size: Number(e.body.size) || 0, type: e.body.type || 'application/octet-stream', id: e.id, at: e.at || e.ts || null });
  }
  return [...out.values()];
}

const multi = (items) => '<?xml version="1.0" encoding="utf-8"?><D:multistatus xmlns:D="DAV:">' + items.map((x) => '<D:response><D:href>' + esc(x.href) + '</D:href><D:propstat><D:prop>' + x.prop + '</D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>').join('') + '</D:multistatus>';
const fileProp = (f, h) => '<D:displayname>' + esc(f.name) + '</D:displayname><D:getcontentlength>' + f.size + '</D:getcontentlength><D:getcontenttype>' + esc(f.type) + '</D:getcontenttype><D:resourcetype/><D:getetag>"' + f.hash.slice(0, 16) + '"</D:getetag>';
const dirProp = (h) => '<D:displayname>' + esc(h) + '</D:displayname><D:resourcetype><D:collection/></D:resourcetype>';

/** serve this space's files as a mountable WebDAV volume on this machine only. Token in the path, like stream.mjs. */
export async function serveFiles(space, { port = 0, host = '127.0.0.1', onFetch, readOnly = false } = {}) {
  const http = await nodeHttp();
  const secret = randomHex(16), opens = new Map(), locks = makeLocks(), dirs = new Set();
  const fileOf = (hash) => {
    const hit = opens.get(hash);
    if (hit) return hit;
    const p = space.openRemoteFile(hash, { onFetch }).catch((e) => { opens.delete(hash); throw e; });
    opens.set(hash, p);
    return p;
  };
  const server = http.createServer(async (req, res) => {
    let url;
    try { url = new URL(req.url, 'http://local'); } catch (e) { res.writeHead(400); return res.end(); }
    const parts = url.pathname.split('/').filter(Boolean);
    if (parts[0] !== secret) { res.writeHead(404); return res.end(); }
    const name = parts.slice(1).map(decodeURIComponent).join('/');
    const base = '/' + secret;
    const dav = '1,2';
    const isCollection = (p, files) => dirs.has(p) || files.some((f) => f.name.startsWith(p + '/'));
    const members = (p, files) => {
      const prefix = p ? p + '/' : '', seen = new Map();
      for (const f of files) {
        if (!f.name.startsWith(prefix)) continue;
        const rest = f.name.slice(prefix.length), slash = rest.indexOf('/');
        if (slash < 0) seen.set(f.name, { file: f });
        else { const d = p ? p + '/' + rest.slice(0, slash) : rest.slice(0, slash); if (!seen.has(d)) seen.set(d, { dir: d }); }
      }
      for (const d of dirs) if (p ? (d.startsWith(prefix) && !d.slice(prefix.length).includes('/')) : !d.includes('/')) if (!seen.has(d)) seen.set(d, { dir: d });
      return [...seen.values()];
    };
    const lockXml = (path, l) => '<D:lockdiscovery><D:activelock><D:locktype><D:write/></D:locktype><D:lockscope><D:exclusive/></D:lockscope><D:depth>infinity</D:depth><D:timeout>Second-' + Math.max(1, Math.round((l.expires - Date.now()) / 1000)) + '</D:timeout><D:locktoken><D:href>' + esc(l.token) + '</D:href></D:locktoken><D:lockroot><D:href>' + esc(base + '/' + path.split('/').map(encodeURIComponent).join('/')) + '</D:href></D:lockroot></D:activelock></D:lockdiscovery>';
    const mtime = (f) => { const t = Date.parse(f.at || ''); return Number.isNaN(t) ? '' : '<D:getlastmodified>' + new Date(t).toUTCString() + '</D:getlastmodified>'; };
    const fileProp2 = (f, l) => fileProp(f) + mtime(f) + (l ? lockXml(f.name, l) : '');
    const dirProp2 = (h, p, l) => dirProp(h) + (l ? lockXml(p, l) : '');
    // readOnly: the maker's own server started without --write. Guests and mirrors are read-only too.
    const guest = () => { if (readOnly) return true; try { return space.role === 'guest'; } catch (e) { return false; } };
    const lockedOut = (p) => { const l = locks.get(p); return l && ifToken(req) !== l.token; };
    try {
      if (req.method === 'OPTIONS') {
        res.writeHead(200, { DAV: dav, Allow: 'OPTIONS,GET,HEAD,PROPFIND,PUT,DELETE,LOCK,UNLOCK,MOVE,MKCOL', 'Content-Length': '0' });
        return res.end();
      }
      const files = listFiles(space);
      if (req.method === 'PROPFIND') {
        const depth = req.headers.depth || '1';
        const items = [];
        const coll = !name ? true : isCollection(name, files);
        if (!name || coll) {
          if (name && !isCollection(name, files)) { res.writeHead(404); return res.end(); }
          items.push({ href: base + (name ? '/' + name.split('/').map(encodeURIComponent).join('/') + '/' : '/'), prop: dirProp2(name || 'files', name, locks.get(name || '')) });
          if (depth !== '0') for (const m of members(name, files)) items.push(m.file ? { href: href(base, m.file.name), prop: fileProp2(m.file, locks.get(m.file.name)) } : { href: href(base, m.dir) + '/', prop: dirProp2(m.dir.split('/').pop(), m.dir, locks.get(m.dir)) });
        } else {
          const f = files.find((x) => x.name === name);
          if (!f) { res.writeHead(404); return res.end(); }
          items.push({ href: href(base, f.name), prop: fileProp2(f, locks.get(f.name)) });
        }
        const body = multi(items);
        res.writeHead(207, { 'Content-Type': 'application/xml; charset=utf-8', 'Content-Length': byteLength(body) });
        return res.end(body);
      }
      if (req.method === 'LOCK') {
        if (guest()) { res.writeHead(403); return res.end('this link is read-only'); }
        const l = locks.get(name);
        if (l && ifToken(req) !== l.token) { res.writeHead(423); return res.end(); }
        const m = /Second-(\d+)/i.exec(req.headers.timeout || '');
        const ms = m ? Math.min(parseInt(m[1], 10) * 1000, LOCK_TIMEOUT_MS) : LOCK_TIMEOUT_MS;
        const got = l ? locks.touch(name, ms) : locks.lock(name, ms);
        if (!got) { res.writeHead(423); return res.end(); }
        const token = got.token;
        const cur = got;
        const body = '<?xml version="1.0" encoding="utf-8"?><D:prop xmlns:D="DAV:">' + lockXml(name, cur) + '</D:prop>';
        res.writeHead(200, { 'Content-Type': 'application/xml; charset=utf-8', 'Lock-Token': '<' + token + '>', 'Content-Length': byteLength(body) });
        return res.end(body);
      }
      if (req.method === 'UNLOCK') {
        const token = ifToken({ headers: { if: req.headers['lock-token'] || '' } }) || /<([^<>]+)>/.exec(req.headers['lock-token'] || '')?.[1];
        const all = [];
        for (const p of [...dirs, ...files.map((f) => f.name), '']) all.push(p);
        const hit = all.find((p) => locks.tokenOf(p) === token);
        if (!token || !hit || !locks.unlock(hit, token)) { res.writeHead(409); return res.end(); }
        res.writeHead(204); return res.end();
      }
      if (req.method === 'MKCOL') {
        if (guest()) { res.writeHead(403); return res.end('this link is read-only'); }
        if (!name || isHiddenName(name)) { res.writeHead(name ? 403 : 405); return res.end(); }
        if (files.some((f) => f.name === name) || isCollection(name, files)) { res.writeHead(405); return res.end(); }
        const parent = name.includes('/') ? name.slice(0, name.lastIndexOf('/')) : '';
        if (parent && !isCollection(parent, files)) { res.writeHead(409); return res.end(); }
        dirs.add(name);
        res.writeHead(201); return res.end();
      }
      if (req.method === 'PUT') {
        if (guest()) { res.writeHead(403); return res.end('this link is read-only'); }
        if (!name || isCollection(name, files)) { res.writeHead(!name ? 405 : 409); return res.end(); }
        if (isHiddenName(name)) { res.writeHead(403); return res.end('hidden names stay out of the log'); }
        if (lockedOut(name)) { res.writeHead(423); return res.end(); }
        let bytes;
        try { bytes = await readBody(req, res); } catch (e) { if (!res.headersSent) { res.writeHead(e.status || 502); res.end(String((e && e.message) || e)); } return; }
        const data = new Uint8Array(bytes);
        const type = (req.headers['content-type'] || '').split(';')[0].trim() || 'application/octet-stream';
        const hash = await sha256hex(data);
        const existed = files.some((f) => f.name === name);
        try {
          space.blobs.put(hash, data, type, { again: true });
          space.append('file+', { hash, name, size: data.length, type });
          await space.settle();
        } catch (e) {
          if (e && /READ_ONLY/.test(String((e && e.message) || e))) { res.writeHead(403); return res.end('this device cannot write'); }
          res.writeHead(502); return res.end(String((e && e.message) || e));
        }
        res.writeHead(existed ? 204 : 201, { ETag: '"' + hash.slice(0, 16) + '"' });
        return res.end();
      }
      if (req.method === 'DELETE') {
        if (guest()) { res.writeHead(403); return res.end('this link is read-only'); }
        if (!name) { res.writeHead(405); return res.end(); }
        if (lockedOut(name)) { res.writeHead(423); return res.end(); }
        const f = files.find((x) => x.name === name);
        if (f) {
          try { space.append('retract', { of: f.id }); await space.settle(); }
          catch (e) { res.writeHead(502); return res.end(String((e && e.message) || e)); }
          res.writeHead(204); return res.end();
        }
        if (isCollection(name, files)) {
          if (members(name, files).length) { res.writeHead(409); return res.end('not empty'); }
          dirs.delete(name);
          res.writeHead(204); return res.end();
        }
        res.writeHead(404); return res.end();
      }
      if (req.method === 'MOVE') {
        if (guest()) { res.writeHead(403); return res.end('this link is read-only'); }
        let dest = null;
        try { const u = new URL(req.headers.destination || '', 'http://local'); dest = u.pathname.split('/').filter(Boolean); } catch (e) { dest = null; }
        if (!dest || dest[0] !== secret) { res.writeHead(400); return res.end(); }
        const to = dest.slice(1).map(decodeURIComponent).join('/');
        if (!name || !to || isCollection(name, files)) { res.writeHead(!name || !to ? 400 : 405); return res.end('collections do not move'); }
        if (isHiddenName(to)) { res.writeHead(403); return res.end('hidden names stay out of the log'); }
        if (lockedOut(name) || (files.some((f) => f.name === to) || isCollection(to, files)) && lockedOut(to)) { res.writeHead(423); return res.end(); }
        const f = files.find((x) => x.name === name);
        if (!f) { res.writeHead(404); return res.end(); }
        const clash = files.some((x) => x.name === to) || isCollection(to, files);
        if (clash && (req.headers.overwrite || 'T').toUpperCase() === 'F') { res.writeHead(412); return res.end(); }
        try {
          space.append('file+', { hash: f.hash, name: to, size: f.size, type: f.type });
          space.append('retract', { of: f.id });
          await space.settle();
        } catch (e) { res.writeHead(502); return res.end(String((e && e.message) || e)); }
        res.writeHead(clash ? 204 : 201); return res.end();
      }
      if (!name || isCollection(name, files)) {   // GET / or a folder: a human listing with the same names Adobe sees
        const body = '<!doctype html><meta charset="utf-8"><title>files</title><ul>' + members(name, files).map((m) => m.file ? '<li><a href="' + esc(href(base, m.file.name)) + '">' + esc(m.file.name) + '</a> (' + m.file.size + ')</li>' : '<li><a href="' + esc(href(base, m.dir)) + '/">' + esc(m.dir) + '/</a></li>').join('') + '</ul>';
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': byteLength(body) });
        return res.end(req.method === 'HEAD' ? '' : body);
      }
      const f = files.find((x) => x.name === name);
      if (!f) { res.writeHead(404); return res.end(); }
      const h = await fileOf(f.hash);
      if (!h.live()) { opens.delete(f.hash); throw Object.assign(new Error('the file was deleted'), { gap: 'deleted' }); }
      const asked = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');   // regex-ok: the HTTP Range header
      let from = 0, to = h.size - 1;
      if (asked && asked[1]) { from = Number(asked[1]); if (asked[2]) to = Math.min(to, Number(asked[2])); }
      else if (asked && asked[2]) from = Math.max(0, h.size - Number(asked[2]));
      if (from > to) { res.writeHead(416, { 'Content-Range': 'bytes */' + h.size }); return res.end(); }
      res.writeHead(asked ? 206 : 200, { 'Content-Type': f.type, 'Accept-Ranges': 'bytes', 'Content-Length': to - from + 1, ETag: '"' + f.hash.slice(0, 16) + '"', ...(asked ? { 'Content-Range': 'bytes ' + from + '-' + to + '/' + h.size } : {}) });
      if (req.method === 'HEAD') return res.end();
      for (let at = from; at <= to && !res.destroyed; at += STEP) {
        if (!res.write(await h.read(at, Math.min(to + 1, at + STEP)))) await new Promise((r) => { const done = () => { res.off('drain', done); res.off('close', done); r(); }; res.on('drain', done); res.on('close', done); });
      }
      res.end();
    } catch (e) {
      if (res.headersSent) return res.destroy();
      res.writeHead(e.gap === 'unknown-file' ? 404 : e.gap === 'deleted' ? 410 : 502);
      res.end(e.message);
    }
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      const base = 'http://' + host + ':' + server.address().port + '/' + secret;
      resolve({
        base, webdav: base,
        file: (name) => base + '/' + encodeURIComponent(name),
        close: () => new Promise((r) => { server.close(() => r()); server.closeAllConnections(); }),
      });
    });
  });
}
