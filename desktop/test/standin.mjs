// Stand-ins for the observation test, all on this machine: a SOCKS5 proxy where Tor would be, which notes every address it is asked for; and "bait"
// listeners on this machine's own addresses, which only a connection that went round the proxy can reach.
import net from 'node:net';
import http from 'node:http';
import dgram from 'node:dgram';

const listen = (server, host, port = 0) => new Promise((res, rej) => { server.once('error', rej); server.listen(port, host, () => res(server.address().port)); });

/** a web server that answers anything, to anyone; `?to=<address>` redirects there */
export async function webTarget(host = '127.0.0.1') {
  const seen = [], sockets = new Set();
  const server = http.createServer((q, r) => {
    seen.push(`${q.headers.host} ${q.url}`);
    const to = new URL(q.url, 'http://x').searchParams.get('to');
    if (to) { r.writeHead(302, { location: to, 'access-control-allow-origin': '*' }); return r.end(); }
    r.writeHead(200, { 'content-type': q.url.endsWith('.mp4') ? 'video/mp4' : 'text/plain', 'access-control-allow-origin': '*' }); r.end('hello');
  });
  server.on('upgrade', (q, s) => { seen.push(`${q.headers.host} ${q.url} upgrade`); s.end(); });
  const hits = [];
  server.on('connection', (s) => { hits.push(s.remoteAddress); sockets.add(s); s.on('error', () => {}); s.on('close', () => sockets.delete(s)); });
  const port = await listen(server, host);
  return { port, seen, hits, close: () => { for (const s of sockets) s.destroy(); server.close(); } };
}

/** SOCKS5, no password, CONNECT only. `route(host, port)` gives a local port to join the connection to, or nothing to refuse it. */
export async function socks(route, at = 0) {
  const asked = [], sockets = new Set();
  const server = net.createServer((c) => {
    sockets.add(c); c.on('error', () => {}); c.on('close', () => sockets.delete(c));
    let step = 0, buf = Buffer.alloc(0);
    const refuse = (code) => { c.end(Buffer.from([5, code, 0, 1, 0, 0, 0, 0, 0, 0])); };
    const hear = (d) => {
      buf = Buffer.concat([buf, d]);
      if (step === 0) {
        if (buf.length < 2 || buf.length < 2 + buf[1]) return;
        if (buf[0] !== 5) { asked.push({ host: 'NOT SOCKS5' }); return c.destroy(); }
        buf = buf.subarray(2 + buf[1]); step = 1; c.write(Buffer.from([5, 0]));
      }
      if (step !== 1 || buf.length < 5) return;
      const atyp = buf[3];
      const length = atyp === 3 ? 7 + buf[4] : atyp === 1 ? 10 : 22;
      if (buf.length < length) return;
      const host = atyp === 3 ? buf.toString('utf8', 5, 5 + buf[4]) : atyp === 1 ? [...buf.subarray(4, 8)].join('.') : buf.subarray(4, 20).toString('hex');
      const port = buf.readUInt16BE(length - 2), rest = buf.subarray(length);
      asked.push({ atyp, host, port });
      step = 2; c.removeListener('data', hear);
      const to = route(host, port);
      if (!to) return refuse(5);
      const up = net.connect(to, '127.0.0.1', () => { c.write(Buffer.from([5, 0, 0, 1, 0, 0, 0, 0, 0, 0])); if (rest.length) up.write(rest); c.pipe(up); up.pipe(c); });
      sockets.add(up); up.on('error', () => c.destroy()); up.on('close', () => sockets.delete(up));
    };
    c.on('data', hear);
  });
  const port = await listen(server, '127.0.0.1', at);
  return { port, asked, close: () => { for (const s of sockets) s.destroy(); server.close(); } };
}

/** where a STUN request sent straight out would land */
export async function udpBait() {
  const hits = [], socket = dgram.createSocket('udp4');
  socket.on('message', (m, from) => hits.push(from.address));
  await new Promise((res) => socket.bind(0, '0.0.0.0', res));
  return { port: socket.address().port, hits, close: () => socket.close() };
}

/** a port with nothing listening on it */
export async function deadPort() { const s = net.createServer(); const port = await listen(s, '127.0.0.1'); await new Promise((r) => s.close(r)); return port; }
