// infer-proxy.mjs: the models of a space, answered as an Ollama on this computer. A program that talks to Ollama (the Ask chat does: The Fold's chat reaches its
// model at FOLD_MOUTH_URL, with /api/tags, /api/show and /api/chat) can be pointed here instead, and what it asks is run by whichever device of the space serves
// that model (infer.mjs). Neither The Fold nor the vendored chat changes; the only thing that moves is an address.
//
//   node app/headless.mjs --dir D --join LINK --infer-proxy [11435]          this device joins the space and answers as an Ollama on 127.0.0.1:11435
//   ASK_MOUTH=gemma2:2b FOLD_MOUTH_URL=http://127.0.0.1:11435 APP=app node app/vendor/chat/serve-reader.mjs     the Ask chat, speaking through the space's models
//
// THIS IS A DOOR WITH NO KEY, SO IT IS SHUT TO EVERYTHING BUT A PROGRAM ON THIS COMPUTER. It listens on a loopback address only (asking for another is refused
// at start), answers only the host names of that address (a web page that has been tricked into resolving a name to 127.0.0.1 is not answered), and answers
// nothing a browser sent: a browser always says where a page came from (Origin, Sec-Fetch-Site), a program that talks to Ollama never does.
//
// WHAT IT COSTS IN PRIVACY, SAID PLAINLY. Everything asked through it becomes an entry of the space (infer.mjs): every member reads it, and the log keeps it. The
// Ask chat's own reader runs "local only: nothing the chat is told goes out"; pointing its model here is the one thing that sends the passages it is working with
// to the space's other devices. Start this only for a space whose members may read what you ask it about.
//
// Streaming is not offered by the space, so a request that asks for it gets the whole answer as the first line and the end as the second.

import http from 'node:http';
import { ask, nodesFor, serving, T } from './infer.mjs';

const LOOPBACK = new Set(['127.0.0.1', '::1', 'localhost']);
const MAX_BODY = 1_000_000;   // typed gap: bytes of a request body the proxy reads (a request the space would carry is far smaller)

const send = (res, status, body, type = 'application/json') => {
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' });
  res.end(typeof body === 'string' ? body : JSON.stringify(body) + '\n');   // a line, as Ollama sends one: a reader that splits on newlines would otherwise never see it
};
const gone = (name) => `model "${name}" is not served by any device of the space`;

/**
 * the proxy as an http.Server, not yet listening. `onAsk({ model, ms, node, error })` hears of each request once it ends, without its words.
 * `waitMs` is how long a request waits for a device of the space before it answers 504 (and withdraws what it asked).
 */
export function ollamaProxy(space, { waitMs = T.waitMs, onAsk = () => {} } = {}) {
  const server = http.createServer(async (req, res) => {
    const port = server.address().port, host = String(req.headers.host || '').toLowerCase();
    if (![`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`].includes(host) || req.headers.origin || req.headers['sec-fetch-site']) {
      return send(res, 403, { error: 'this answers programs on this computer, not web pages' });
    }
    const path = new URL(req.url, 'http://127.0.0.1').pathname;
    try {
      if (req.method === 'GET' && path === '/') return send(res, 200, 'Foldbase is serving the models of a space as an Ollama\n', 'text/plain; charset=utf-8');
      if (req.method === 'GET' && path === '/api/tags') {
        const names = [...new Set(serving(space).flatMap((n) => n.models))].sort();
        return send(res, 200, { models: names.map((name) => ({ name, model: name, size: 0 })) });
      }
      if (req.method !== 'POST' || (path !== '/api/show' && path !== '/api/chat')) return send(res, 404, { error: 'not served here' });

      let raw = '', big = false;
      for await (const c of req) { raw += c; if (raw.length > MAX_BODY) { big = true; break; } }
      if (big) { res.writeHead(413, { connection: 'close' }); return res.end(); }
      let body; try { body = JSON.parse(raw || '{}'); } catch { return send(res, 400, { error: 'not JSON' }); }
      if (!body || typeof body !== 'object') return send(res, 400, { error: 'not an object' });
      const model = String(body.model || body.name || '');
      if (!model) return send(res, 400, { error: 'model is required' });

      if (path === '/api/show') {
        if (!nodesFor(space, model).length) return send(res, 404, { error: gone(model) });
        return send(res, 200, { capabilities: ['completion'], details: { parameter_size: '' }, model_info: {} });   // a node lists only what can write text (infer.mjs ollama())
      }

      // /api/chat. A client that goes away takes its request back: the devices of the space are not left to answer no one.
      const stop = new AbortController(); res.on('close', () => { if (!res.writableEnded) stop.abort(); });
      const o = body.options && typeof body.options === 'object' ? body.options : {}, t0 = Date.now();
      let got;
      try {
        got = await ask(space, { messages: body.messages, model, temperature: o.temperature, seed: o.seed, maxTokens: o.num_predict, format: body.format, waitMs, signal: stop.signal });
      } catch (e) {
        onAsk({ model, ms: Date.now() - t0, error: e.code || 'ERROR' });
        if (e.code === 'ABORTED') return;
        const status = { NO_NODE: 404, TOO_LONG: 413, BAD_MESSAGES: 400, BAD_FORMAT: 400, EMPTY: 400, TIMEOUT: 504, NODE_FAILED: 502 }[e.code] || 500;
        return send(res, status, { error: e.code === 'NO_NODE' ? `${gone(model)}; start one with --infer` : String(e.message).slice(0, 200) });
      }
      onAsk({ model, ms: Date.now() - t0, node: got.node });
      const made = new Date().toISOString();
      if (body.stream === false) return send(res, 200, { model, created_at: made, message: { role: 'assistant', content: got.text }, done: true, done_reason: 'stop' });
      res.writeHead(200, { 'content-type': 'application/x-ndjson', 'cache-control': 'no-store' });   // Ollama streams unless told not to
      res.write(JSON.stringify({ model, created_at: made, message: { role: 'assistant', content: got.text }, done: false }) + '\n');
      res.end(JSON.stringify({ model, created_at: made, message: { role: 'assistant', content: '' }, done: true, done_reason: 'stop' }) + '\n');
    } catch (e) {
      if (!res.headersSent) send(res, 500, { error: 'the proxy failed' }); else res.end();
    }
  });
  return server;
}

/** start it. Resolves to { url, port, close }. Refuses any address that is not this computer's own. */
export async function listenProxy(space, { port = 11435, host = '127.0.0.1', ...opts } = {}) {
  if (!LOOPBACK.has(host)) throw new Error(`the proxy has no key, so it listens on this computer only (127.0.0.1), not on "${host}"`);
  const server = ollamaProxy(space, opts);
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, host, resolve); });
  const bound = server.address().port;
  return { url: `http://${host.includes(':') ? `[${host}]` : host}:${bound}`, port: bound, close: () => new Promise((r) => { server.closeAllConnections(); server.close(r); }) };
}
