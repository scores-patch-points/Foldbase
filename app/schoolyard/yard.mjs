// yard.mjs: serves the schoolyard's exercise pages on this computer. Nothing else is here.
//   node app/schoolyard/yard.mjs [port]      prints the base address
import http from 'node:http';
import { EXERCISES } from './pages.mjs';

export function startYard(port = 0) {
  const server = http.createServer((req, res) => {
    const id = String(req.url || '/').split('?')[0].replace(/^\/+/, '');
    const ex = EXERCISES.find((x) => x.id === id);
    if (!ex) { res.writeHead(404, { 'content-type': 'text/plain' }); res.end('no such exercise'); return; }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(ex.html);
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve({ server, url: `http://127.0.0.1:${server.address().port}` })));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { url } = await startYard(Number(process.argv[2]) || 8897);
  console.log(`the schoolyard is at ${url}`);
  for (const x of EXERCISES) console.log(`  ${url}/${x.id}   goal: ${x.goal}`);
}
