// A SENT FILE IN PIECES OVER SEVERAL RELAYS, as a torrent goes: each piece at two places and not at all of them, gathered from whichever answer, checked, kept across a restart.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { randomBytes, createHash } from 'node:crypto';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';

const cells = JSON.parse(fs.readFileSync(new URL('../vendor/pharos/cells.json', import.meta.url), 'utf8'));
const sha = (b) => createHash('sha256').update(b).digest('hex');
const BIG = 75_000;   // anything larger is a piece of the file (the smallest is 128 KB), not a part of the log (64 KB)

/** a relay behind a front that counts pieces, and can be 'gone', or spoil or stop giving them */
async function fronted() {
  const relay = await startRelay({ port: 0 }), at = new URL(relay.url), front = { gone: false, up: 0, given: 0, spoil: 0, give: Infinity };
  const server = http.createServer((req, res) => {
    if (front.gone) return res.destroy();
    if (req.method === 'PUT' && Number(req.headers['content-length']) > BIG) front.up += Number(req.headers['content-length']);
    const up = http.request({ host: at.hostname, port: at.port, path: req.url, method: req.method, headers: req.headers }, (r) => {
      const parts = []; r.on('data', (d) => parts.push(d)); r.on('end', () => {
        const body = Buffer.concat(parts);
        if (req.method === 'GET' && body.length > BIG) {
          if (front.given >= front.give) return res.destroy();
          front.given++;
          if (front.spoil > 0) { front.spoil--; body[body.length >> 1] ^= 1; }
        }
        res.writeHead(r.statusCode, r.headers); res.end(body);
      });
    });
    up.on('error', () => res.destroy()); req.pipe(up);
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  front.route = `relay:http://127.0.0.1:${server.address().port}`;
  front.close = async () => { server.closeAllConnections(); server.close(); await relay.close(); };
  return front;
}

test('pieces are spread, survive a place going, a spoiled piece and a restart midway', { timeout: 150_000 }, async () => {
  const fronts = await Promise.all([fronted(), fronted(), fronted(), fronted()]), opened = [];
  const open = async (o) => { const s = await openSpace({ cells, autosync: false, holdEverything: true, copies: 2, ...o }); opened.push(s); return s; };
  const mine = { name: 'a', backend: B.memoryBackend(), blobBackend: B.memoryBackend() }, theirs = { name: 'b', backend: B.memoryBackend(), blobBackend: B.memoryBackend() };
  try {
    const A = await open(mine), link = await A.share({ routes: fronts.map((f) => f.route) });
    let J = await open({ ...theirs, join: link }); await A.syncOnce(); await J.syncOnce();
    const bytes = randomBytes(4_000_000), hash = sha(bytes); await A.blobs.put(hash, bytes, 'application/octet-stream');
    A.append('file+', { ws: 'w1', hash, name: 'f.bin', size: bytes.length, type: 'application/octet-stream' }); await A.settle();
    assert.equal(await A.sendNow(hash), true);
    await A.syncOnce();   // the ordinary pass after does not copy every piece everywhere
    const up = fronts.reduce((n, f) => n + f.up, 0);
    assert.ok(up < bytes.length * 2.6, `${(up / bytes.length).toFixed(1)} times the file went up`);
    assert.ok(fronts.filter((f) => f.up > 0).length >= 3, 'over several places');
    // one place goes, another spoils a piece, and the others stop answering part way: the app is closed
    fronts[0].gone = true; fronts[1].spoil = 1; for (const f of fronts) { f.give = 2; f.given = 0; }
    await J.takeNow(() => J.blobs.has(hash));
    assert.ok(!J.blobs.has(hash), 'not opened while it is not whole');
    const had = fronts.reduce((n, f) => n + f.given, 0); await J.blobs.settled(); await J.settle(); J.close();
    for (const f of fronts) { f.give = Infinity; f.given = 0; }
    J = await open(theirs);
    for (let i = 0; i < 4 && !J.blobs.has(hash); i++) await J.takeNow(() => J.blobs.has(hash));
    assert.equal(J.blobs.has(hash) && sha(J.blobs.get(hash).bytes), hash, 'whole, and the same bytes');
    const after = fronts.reduce((n, f) => n + f.given, 0), pieces = A.blobs.units(hash).length;
    assert.ok(had > 2 && after <= pieces - had + 3, `had ${had} of ${pieces}, then fetched ${after}: what was had before the restart is not fetched again`);
  } finally { for (const s of opened) s.close(); await Promise.all(fronts.map((f) => f.close())); }
});
