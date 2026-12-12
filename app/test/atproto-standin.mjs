// A stand-in for an ATProto drop box (the Foldbase ATProto drop profile, app/atproto.mjs): a small HTTP server holding
// sealed records under hash names. A record past its expiry is refused on put and never returned; what it holds is
// readable as-is, so tests can check the PDS learns nothing (sealed, hash-named; the DID is long-lived by design).
import http from 'node:http';

const readJson = (req) => new Promise((resolve) => { const b = []; req.on('data', (d) => b.push(d)); req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(b).toString('utf8') || '{}')); } catch { resolve(null); } }); });
const send = (res, code, obj) => { const b = JSON.stringify(obj); res.writeHead(code, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(b) }); res.end(b); };

export async function startAtprotoDrop({ now = () => Math.floor(Date.now() / 1000) } = {}) {
  const records = new Map(); let refusing = false, accepted = 0, n = 0;
  const server = http.createServer(async (req, res) => {
    if (refusing) { res.writeHead(503); res.end('away'); return; }
    const u = new URL(req.url, 'http://x');
    if (req.method === 'POST' && u.pathname === '/xrpc/org.foldbase.intro.put') {
      const b = await readJson(req);
      if (!b || typeof b.d !== 'string' || !Number.isFinite(b.exp) || typeof b.ct !== 'string') return send(res, 400, { error: 'a record needs { d, exp, ct }' });
      if (b.exp <= now()) return send(res, 400, { error: 'expired' });
      const id = 'r' + (++n); records.set(id, { id, d: b.d, exp: b.exp, ct: b.ct }); accepted++;
      return send(res, 200, { id });
    }
    if (req.method === 'GET' && u.pathname === '/xrpc/org.foldbase.intro.query') {
      const d = u.searchParams.get('d') || '';
      const out = [...records.values()].filter((e) => e.d === d && e.exp > now()).sort((a, b) => b.exp - a.exp);
      return send(res, 200, out);
    }
    res.writeHead(404); res.end('not found');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    stored: () => [...records.values()],
    accepted: () => accepted,
    away() { refusing = true; },
    back() { refusing = false; },
    close: () => new Promise((r) => server.close(r)),
  };
}
