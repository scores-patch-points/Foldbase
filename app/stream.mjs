// stream.mjs: play a file that is kept on another node. A local address answers byte ranges, as a video player asks for them, and only the pieces
// that cover what is asked are fetched. It listens on this machine only, under a path nobody else is told, and it keeps no copy of the file.
//
//   const local = await serveRemoteFiles(space);
//   video.src = local.url(hash);            // or open local.page(hash)
import http from 'node:http';
import crypto from 'node:crypto';

const STEP = 512 * 1024;   // typed gap: a hand-set number of bytes read ahead of what has been sent

export function serveRemoteFiles(space, { port = 0, host = '127.0.0.1', onFetch } = {}) {
  const secret = crypto.randomBytes(16).toString('hex'), files = new Map();
  const fileOf = (hash) => files.get(hash) || files.set(hash, space.openRemoteFile(hash, { onFetch }).catch((e) => { files.delete(hash); throw e; })).get(hash);
  const server = http.createServer(async (req, res) => {
    const [first, ...rest] = new URL(req.url, 'http://local').pathname.split('/').filter(Boolean);
    if (first !== secret) { res.writeHead(404); return res.end(); }
    const play = rest[0] === 'play', hash = rest[play ? 1 : 0];
    try {
      const f = await fileOf(hash);
      if (!f.live()) { files.delete(hash); throw Object.assign(new Error('the file was deleted'), { gap: 'deleted' }); }
      if (play) {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        return res.end(`<!doctype html><meta charset="utf-8"><title>stream</title><body style="margin:0;background:#111"><video src="/${secret}/${hash}" controls autoplay muted style="width:100%;height:100vh"></video>`);
      }
      const asked = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');   // regex-ok: the HTTP Range header
      let from = 0, to = f.size - 1;
      if (asked && asked[1]) { from = Number(asked[1]); if (asked[2]) to = Math.min(to, Number(asked[2])); }
      else if (asked && asked[2]) from = Math.max(0, f.size - Number(asked[2]));
      if (from > to) { res.writeHead(416, { 'content-range': `bytes */${f.size}` }); return res.end(); }
      res.writeHead(asked ? 206 : 200, { 'content-type': f.type || 'application/octet-stream', 'accept-ranges': 'bytes', 'content-length': to - from + 1, ...(asked ? { 'content-range': `bytes ${from}-${to}/${f.size}` } : {}) });
      if (req.method === 'HEAD') return res.end();
      for (let at = from; at <= to && !res.destroyed; at += STEP) {
        if (!res.write(await f.read(at, Math.min(to + 1, at + STEP)))) await new Promise((r) => { const done = () => { res.off('drain', done); res.off('close', done); r(); }; res.on('drain', done); res.on('close', done); });
      }
      res.end();
    } catch (e) {
      if (res.headersSent) return res.destroy();
      res.writeHead(e.gap === 'unknown-file' ? 404 : e.gap === 'deleted' ? 410 : 502); res.end(e.message);
    }
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      const base = `http://${host}:${server.address().port}/${secret}`;
      resolve({ url: (hash) => `${base}/${hash}`, page: (hash) => `${base}/play/${hash}`, close: () => new Promise((r) => { server.close(() => r()); server.closeAllConnections(); }) });
    });
  });
}
