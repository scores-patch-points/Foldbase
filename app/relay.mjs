// relay.mjs: a blind object store for a space's encrypted segments. It speaks three calls (list, get, create-only put), keeps bytes in memory, and has no idea
// what they are: clients seal everything before it arrives. Each space has its own box here, opened by a pass (box.mjs): without one nothing can be listed,
// read or put, apart from a shared file by its exact name and a one-time pairing drop. A demo and test relay: nothing persists, and CORS is open so any page
// may use it. Any server that offers the same calls can take its place; the share link carries the address, not this code.
//   node app/relay.mjs [port] [host]            EODB_RELAY_KEY=<secret> to take new spaces only from whoever holds it
import http from 'node:http';
import { PASS_HEADER, KEY_HEADER, boxOf, isFileName, isOwner, NO_PASS, OWNER_ONLY } from './box.mjs';

const PAIR_MAX = 4096, PAIR_MS = 10 * 60 * 1000;

/** the relay calls over memory, shared with serve.mjs. handle(req, res, url, send) is false when the address is not one of them. */
export function relayCalls({ maxBytes = 8 * 1024 * 1024, ownerKey = '' } = {}) {
  const boxes = new Map();   // box -> Map(name -> bytes)
  const files = new Map();   // file object name -> the first bytes put under it, for a reader who has only a file link
  const pairs = new Map();   // one-time pairing drops: collected once, within ten minutes, never listed
  const read = (req, max, send, then) => {
    const chunks = []; let n = 0, dead = false;
    req.on('data', (c) => { n += c.length; if (n > max) { dead = true; send(413, 'too large'); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { if (!dead) then(Buffer.concat(chunks)); });
  };
  async function answer(req, res, drop, name, send) {
    const box = await boxOf(req.headers[PASS_HEADER]), owner = await isOwner(req.headers[KEY_HEADER], ownerKey);
    const refuse = (code, why) => { req.resume(); send(code, why); };
    const mayStart = () => !ownerKey || owner || boxes.has(box);
    res.setHeader('cache-control', 'no-store');
    if (drop) {
      for (const [k, v] of pairs) if (v.expires < Date.now()) pairs.delete(k);
      if (req.method === 'GET') { const v = pairs.get(drop); pairs.delete(drop); return v ? send(200, v.body, 'application/octet-stream') : send(404, 'gone'); }
      if (req.method !== 'PUT') return refuse(405, 'method not allowed');
      if (!mayStart()) return refuse(403, OWNER_ONLY);
      return read(req, PAIR_MAX, send, (body) => { if (pairs.has(drop)) return send(409, 'taken'); pairs.set(drop, { body, expires: Date.now() + PAIR_MS }); send(201, 'created'); });
    }
    if (name === null) {
      if (req.method !== 'GET') return refuse(405, 'method not allowed');
      return box ? send(200, JSON.stringify([...(boxes.get(box)?.keys() || [])]), 'application/json') : refuse(401, NO_PASS);
    }
    if (req.method === 'GET') {
      if (!box && !isFileName(name)) return refuse(401, NO_PASS);
      const b = box ? boxes.get(box)?.get(name) : files.get(name);
      return b ? send(200, b, 'application/octet-stream') : send(404, 'no such object');
    }
    // the only thing that is ever removed is a content key (a key/ object), by whoever holds the space's pass: everything else stays as it was put
    if (req.method === 'DELETE' && name.startsWith('key/')) { if (!box) return refuse(401, NO_PASS); boxes.get(box)?.delete(name); return send(200, 'gone'); }
    if (req.method !== 'PUT') return refuse(405, 'method not allowed');
    if (!box) return refuse(401, NO_PASS);
    if (!mayStart()) return refuse(403, OWNER_ONLY);
    read(req, maxBytes, send, (body) => {
      const mine = boxes.get(box) || new Map(), have = mine.get(name);
      if (have) return Buffer.compare(have, body) === 0 ? send(200, 'same') : send(409, 'exists with different bytes');
      mine.set(name, body); boxes.set(box, mine); if (isFileName(name) && !files.has(name)) files.set(name, body);
      send(201, 'created');
    });
  }
  return {
    boxes, files,
    /** everything held, by name, whichever box it is in: for tests that check what a relay can see */
    get store() { const all = new Map(); for (const b of boxes.values()) for (const [n, v] of b) if (!all.has(n)) all.set(n, v); return all; },
    handle(req, res, u, send) {
      const drop = /^\/pair\/([0-9a-f]{32})$/.exec(u.pathname), object = /^\/o(?:\/(.+))?$/.exec(u.pathname);   // regex-ok: path
      if (!drop && !object) return false;
      let name = null; try { if (object && object[1] !== undefined) name = decodeURIComponent(object[1]); } catch { send(400, 'bad name'); return true; }
      answer(req, res, drop && drop[1], name, send).catch(() => { if (!res.headersSent) send(500, 'could not do that'); });
      return true;
    },
  };
}

export function startRelay({ port = 0, host = '127.0.0.1', maxBytes, ownerKey } = {}) {
  const calls = relayCalls({ maxBytes, ownerKey });
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, PUT, DELETE, OPTIONS', 'access-control-allow-headers': '*', 'access-control-max-age': '600' };
  const server = http.createServer((req, res) => {
    const send = (code, body, type = 'text/plain') => { res.writeHead(code, { ...cors, 'content-type': type }); res.end(body); };
    if (req.method === 'OPTIONS') return send(204, '');
    const u = new URL(req.url, 'http://x');
    if (req.method === 'GET' && u.pathname === '/health') return send(200, 'ok');
    if (!calls.handle(req, res, u, send)) send(404, 'not found');
  });
  return new Promise((resolve) => server.listen(port, host, () => resolve({ server, files: calls.files, get store() { return calls.store; }, url: `http://${host}:${server.address().port}`, close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(r); }) })));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const ownerKey = process.env.EODB_RELAY_KEY || '';
  const r = await startRelay({ port: Number(process.argv[2] || 8853), host: process.argv[3] || '127.0.0.1', ownerKey });
  console.log(`blind relay listening on ${r.url} (memory only; stores sealed bytes, never reads them${ownerKey ? '; new spaces only with the owner key' : ''})`);
}
