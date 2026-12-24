// carrier-http.mjs: serve any carrier as a mailbox server on THIS computer.
//
// A carrier here is the app's usual three calls plus an optional fourth, written for a server:
//     list()          -> [{ name, size? }]  (or just names)         every object that is there
//     get(name)       -> bytes | null                               null when there is none
//     put(name, bytes) -> 'created' | 'exists'                      create-only: the same name is never overwritten
//     del(name)       -> true | false                               optional; without it a delete answers 501
// A call may throw an error with httpStatus 503 (and `say`) when the carrier is not ready yet: the page is told to try again, at once, instead of being held until it gives up.
// This file turns that into the calls the app already makes to a mailbox (app/mailbox/mailbox.mjs: GET /v1/list, GET / PUT / DELETE /v1/objects/<name>), with a token, the
// browser's permission checks (including the one Chrome makes before a public page may reach this computer), a cap on object size and one change to a name at a time. So a route is
//
//     mailbox:http://127.0.0.1:<port>#<token>
//
// and nothing in the app has to know what is behind it. Used by rclone-bridge.mjs (a cloud, through rclone) and reticulum/mailbox-bridge.mjs (a Reticulum link).
import http from 'node:http';
import crypto from 'node:crypto';

export const MAX_OBJECT = 64 * 1024 * 1024;   // typed gap: the largest object taken, as the mailbox server's cap

const NAME_RE = /^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/;   // regex-ok: object name format (as mailbox.mjs)
export const validName = (name) => !!name && name.length <= 512 && !name.startsWith('.') && !name.includes('..') && !name.includes('//') && NAME_RE.test(name);
const constEq = (a, b) => { const x = Buffer.from(String(a || '')), y = Buffer.from(String(b || '')); return x.length === y.length && crypto.timingSafeEqual(x, y); };

/** start the server. `name` is what /health says it is. `place` (letters) is put in the route as /at/<place>, where other computers reach the same store through bridges of their own (net.mjs routeSalt says why). `cors` lists the page addresses that may use it. `onClose` runs when it stops. Resolves { server, token, port, url, route, close }. */
export function serveCarrier({ carrier, name = 'bridge', place = '', token = '', port = 0, host = '127.0.0.1', cors = [], maxObject = MAX_OBJECT, log = () => {}, onClose = () => {} } = {}) {
  token = token || crypto.randomBytes(24).toString('hex');
  const allowed = new Set(cors.filter(Boolean));
  const locks = new Map();
  const alone = async (key, fn) => { const before = locks.get(key) || Promise.resolve(), mine = before.catch(() => {}).then(fn); locks.set(key, mine); try { return await mine; } finally { if (locks.get(key) === mine) locks.delete(key); } };   // one change to a name at a time

  const send = (res, code, body, headers = {}) => { const raw = typeof body === 'string' || Buffer.isBuffer(body) || body instanceof Uint8Array, b = raw ? Buffer.from(body) : JSON.stringify(body); res.writeHead(code, { 'content-type': raw ? 'application/octet-stream' : 'application/json', 'cache-control': 'no-store', ...headers }); res.end(b); };
  const readBody = (req, cap) => new Promise((resolve, reject) => {
    const parts = []; let n = 0;
    req.on('data', (d) => { n += d.length; if (n > cap) { reject(Object.assign(new Error('too large'), { status: 413 })); req.destroy(); return; } parts.push(d); });
    req.on('end', () => resolve(Buffer.concat(parts))); req.on('error', reject);
  });
  // what the carrier said went wrong goes to the log; the page is told only that storage failed, or the carrier's own `say`
  const failed = (res, e, cors1, what) => {
    if (e && e.status === 413) return send(res, 413, { error: 'too large' }, cors1);
    if (e && e.httpStatus === 503) return send(res, 503, { error: e.say || 'not ready yet' }, { ...cors1, 'retry-after': '3' });   // a carrier that is not ready yet: the caller is told to try again, at once, and not left waiting
    log(`${name}: ${what} failed: ${e && e.message}`); return send(res, 502, { error: (e && e.say) || 'storage failed' }, cors1);
  };

  const server = http.createServer(async (req, res) => {
    const origin = req.headers.origin, ok = origin && allowed.has(origin);
    const cors1 = ok ? { 'access-control-allow-origin': origin, vary: 'Origin' } : {};
    try {
      const url = new URL(req.url, 'http://x'); if (place && url.pathname.startsWith(`/at/${place}/`)) url.pathname = url.pathname.slice(place.length + 4);
      if (req.method === 'OPTIONS') {   // the page's permission check, including the one Chrome makes before a public page may reach this computer
        return send(res, 204, '', ok ? { ...cors1, 'access-control-allow-methods': 'GET, PUT, DELETE, OPTIONS', 'access-control-allow-headers': 'authorization, content-type', 'access-control-max-age': '600', ...(req.headers['access-control-request-private-network'] === 'true' ? { 'access-control-allow-private-network': 'true' } : {}) } : {});
      }
      if (url.pathname === '/health') return send(res, 200, { ok: true, bridge: name }, cors1);
      const given = /^Bearer (.+)$/.exec(req.headers.authorization || '')?.[1];   // regex-ok: an HTTP header's shape
      if (!constEq(given, token)) return send(res, 401, { error: 'token required' }, cors1);

      if (req.method === 'GET' && url.pathname === '/v1/list') {
        let list; try { list = await carrier.list(); } catch (e) { return failed(res, e, cors1, 'list'); }
        const prefix = url.searchParams.get('prefix') || '';
        const objects = list.map((x) => (typeof x === 'string' ? { name: x } : x)).filter((x) => x && validName(x.name) && x.name.startsWith(prefix)).map((x) => ({ name: x.name, ...(Number.isFinite(x.size) ? { size: x.size } : {}) }));
        return send(res, 200, { objects }, cors1);
      }
      const m = /^\/v1\/objects\/(.+)$/.exec(url.pathname);   // regex-ok: a URL path
      if (m) {
        let key; try { key = m[1].split('/').map(decodeURIComponent).join('/'); } catch (e) { return send(res, 400, { error: 'bad name' }, cors1); }
        if (!validName(key)) return send(res, 400, { error: 'bad name' }, cors1);
        if (req.method === 'GET') {
          let bytes; try { bytes = await carrier.get(key); } catch (e) { return failed(res, e, cors1, 'get'); }
          return bytes == null ? send(res, 404, { error: 'not found' }, cors1) : send(res, 200, bytes, cors1);
        }
        if (req.method === 'PUT') {
          if (Number(req.headers['content-length'] || 0) > maxObject) return send(res, 413, { error: 'too large' }, cors1);
          const body = await readBody(req, maxObject);
          return await alone(key, async () => {
            let r; try { r = await carrier.put(key, body); } catch (e) { return failed(res, e, cors1, 'put'); }
            return r === 'exists' ? send(res, 409, { error: 'exists' }, cors1) : send(res, 201, { ok: true }, cors1);
          });
        }
        if (req.method === 'DELETE') {
          if (typeof carrier.del !== 'function') return send(res, 501, { error: 'this place does not delete' }, cors1);
          return await alone(key, async () => {
            let gone; try { gone = await carrier.del(key); } catch (e) { return failed(res, e, cors1, 'delete'); }
            return send(res, gone ? 200 : 404, { ok: !!gone }, cors1);
          });
        }
      }
      return send(res, 404, { error: 'not found' }, cors1);
    } catch (e) {
      if (e && e.status === 413) return send(res, 413, { error: 'too large' }, cors1);
      log(`${name}: error: ${e && e.message}`); return send(res, 500, { error: 'bridge error' }, cors1);
    }
  });
  return new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, host, () => {
    const p = server.address().port;
    resolve({ server, token, port: p, url: `http://${host}:${p}`, route: `mailbox:http://${host}:${p}${place ? `/at/${place}` : ''}#${token}`, close: () => new Promise((r) => { server.close(async () => { try { await onClose(); } finally { r(); } }); server.closeAllConnections?.(); }) });
  }); });
}
