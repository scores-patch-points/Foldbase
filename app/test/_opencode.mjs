// a stand-in for the OpenCode program: serve.mjs starts it in the box, as it does the real one. It takes only the password it was given,
// answers /api/info itself, and hands every other request on to `up`, a server in the test that records or answers.
import fs from 'node:fs';
import path from 'node:path';

export function fakeOpencode(dir, { up = '' } = {}) {
  const bin = path.join(dir, 'opencode');
  fs.writeFileSync(bin, `#!${process.execPath}
const http = require('node:http'), a = process.argv.slice(2), at = Number(a[a.indexOf('--port') + 1]), up = ${JSON.stringify(up)};
http.createServer((q, r) => {
  if (q.headers.authorization !== 'Basic ' + Buffer.from('opencode:' + process.env.OPENCODE_SERVER_PASSWORD).toString('base64')) return r.writeHead(401).end('{}');
  if (q.url === '/api/info') return r.end(JSON.stringify({ version: '2.5.1', authed: true }));
  if (!up) return r.writeHead(404).end();
  const go = http.request(up + q.url, { method: q.method, headers: q.headers }, (x) => { r.writeHead(x.statusCode, x.headers); x.pipe(r); });
  go.on('error', () => r.writeHead(502).end()); q.pipe(go);
}).listen(at, '127.0.0.1');
`, { mode: 0o755 });
  return bin;
}
