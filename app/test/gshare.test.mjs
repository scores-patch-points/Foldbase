// Sharing a sealed file through the person's own Drive, against a stand-in for Drive's calls (the real service needs the person's own app ID and sign-in).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import * as G from '../gshare.mjs';

const files = new Map(), perms = []; let serial = 0, failPermission = false;
const drive = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x'); if (req.headers.authorization !== 'Bearer ok') { res.writeHead(401); return res.end(); }
  const chunks = []; req.on('data', (c) => chunks.push(c)); req.on('end', () => {
    const json = (o, code = 200) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (req.method === 'POST' && u.pathname === '/upload/drive/v3/files') {
      const all = Buffer.concat(chunks), edge = Buffer.from(`--${/boundary=(.+)$/.exec(req.headers['content-type'])[1]}`);
      const a = all.indexOf('\r\n\r\n') + 4, meta = JSON.parse(all.subarray(a, all.indexOf(edge, a) - 2)), b = all.indexOf('\r\n\r\n', all.indexOf(edge, a)) + 4, id = `f${++serial}`;
      assert.equal(meta.parents, undefined, 'it goes in the person\'s own Drive, not in the hidden app folder (which cannot be shared)');
      files.set(id, { name: meta.name, body: Buffer.from(all.subarray(b, all.lastIndexOf(edge) - 2)) }); return json({ id, webViewLink: `https://drive.google.com/file/d/${id}/view?usp=drivesdk` });
    }
    const p = /^\/drive\/v3\/files\/(\w+)\/permissions$/.exec(u.pathname);
    if (req.method === 'POST' && p) { if (failPermission) return json({ error: { message: 'no' } }, 403); perms.push([p[1], JSON.parse(Buffer.concat(chunks).toString())]); return json({ id: 'perm' }); }
    const one = /^\/drive\/v3\/files\/(\w+)$/.exec(u.pathname);
    if (req.method === 'DELETE' && one) { if (!files.has(one[1])) return json({}, 404); files.delete(one[1]); res.writeHead(204); return res.end(); }
    res.writeHead(404); res.end();
  });
});
const api = await new Promise((r) => drive.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${drive.address().port}`)));
after(() => { drive.closeAllConnections(); drive.close(); });

test('a sealed file goes in the person\'s own Drive, set so anyone with the link can view it, and only the locked bytes are there', async () => {
  const sealed = new Uint8Array(3000).map((_, i) => (i * 7) & 255), r = await G.share({ token: 'ok', name: 'foldbase-2026-12-09.fbs', bytes: sealed, api });
  assert.ok(r.id && r.link.startsWith('https://drive.google.com/file/d/')); const f = files.get(r.id);
  assert.equal(f.name, 'foldbase-2026-12-09.fbs'); assert.deepEqual([...f.body], [...sealed], 'exactly the bytes sent: nothing added, nothing readable');
  assert.deepEqual(perms.at(-1), [r.id, { role: 'reader', type: 'anyone' }], 'view only, for anyone with the link: never edit');
});

test('stopping deletes the file, and stopping what is already gone is fine', async () => {
  const r = await G.share({ token: 'ok', name: 'x.fbs', bytes: new Uint8Array(10), api }); assert.ok(files.has(r.id));
  await G.stop({ token: 'ok', id: r.id, api }); assert.ok(!files.has(r.id)); await G.stop({ token: 'ok', id: r.id, api });
});

test('a file that could not be shared is not left in the Drive, and a refused sign-in says so', async () => {
  failPermission = true; const before = files.size;
  await assert.rejects(G.share({ token: 'ok', name: 'y.fbs', bytes: new Uint8Array(10), api }), (e) => e.status === 403);
  assert.equal(files.size, before, 'it was deleted again: not shared means not left behind'); failPermission = false;
  await assert.rejects(G.share({ token: 'wrong', name: 'z.fbs', bytes: new Uint8Array(10), api }), (e) => e.status === 401);
});

test('the shares this device made are remembered, newest first, and forgotten when stopped', () => {
  const mem = new Map(); globalThis.localStorage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
  try {
    G.remember({ id: 'a', name: 'one', at: 1 }); G.remember({ id: 'b', name: 'two', at: 2 }); G.remember({ id: 'a', name: 'one again', at: 3 });
    assert.deepEqual(G.shares().map((x) => x.id), ['a', 'b']); assert.equal(G.shares()[0].name, 'one again'); assert.deepEqual(G.forget('a').map((x) => x.id), ['b']);
  } finally { delete globalThis.localStorage; }
});
