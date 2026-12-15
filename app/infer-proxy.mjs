// infer-proxy.mjs: the models of a space, answered as an Ollama on this computer. A program that talks to Ollama (the Ask chat does: The Fold's chat reaches its
// model at FOLD_MOUTH_URL, with /api/tags, /api/show and /api/chat) can be pointed here instead, and what it asks is run by whichever device of the space serves
// that model (infer.mjs). Neither The Fold nor the vendored chat changes; the only thing that moves is an address.
//
//   node app/headless.mjs --dir D --join LINK --infer-proxy [11435]          this device joins the space and answers as an Ollama on 127.0.0.1:11435
//   ASK_MOUTH=gemma2:2b FOLD_MOUTH_URL=http://127.0.0.1:11435 APP=app node app/serve-reader.mjs     the Ask chat, speaking through the space's models
//
// THIS IS A DOOR WITH NO KEY, SO IT IS SHUT TO EVERYTHING BUT A PROGRAM ON THIS COMPUTER. It listens on a loopback address only (asking for another is refused
// at start), answers only the host names of that address (a web page that has been tricked into resolving a name to 127.0.0.1 is not answered), and answers
// nothing a browser sent: a browser always says where a page came from (Origin, Sec-Fetch-Site), a program that talks to Ollama never does.
//
// WHAT IT COSTS IN PRIVACY, SAID PLAINLY. Everything asked through it becomes an entry of the space (infer.mjs), sealed to the one device that runs the model:
// that device reads it, the other members see who asked whom, the model, when and how long, and the log keeps the sealed copy. The Ask chat's own reader runs
// "local only: nothing the chat is told goes out"; pointing its model here is the one thing that sends the passages it is working with to another device. Start
// this only where the devices that serve models may read what you ask it about.
//
// Streaming is not offered by the space, so a request that asks for it gets the whole answer as the first line and the end as the second.
//
// AGENT TOOLS. The same address answers OpenCode and anything else that speaks the OpenAI chat API (/v1) or Ollama's with tools. What they send is folded
// before a model sees it (agent-fold.mjs), and tool calls are asked for as structured output (agent-door.mjs). That work carries the files and command
// output the agent has read, so it goes through only when whoever starts this door says it may (`agents`, --infer-agents). Listing the models is always
// answered. A plain /api/chat with no tools is passed on as it came: that is the Ask chat's door, and The Fold has already built its prompt.

import http from 'node:http';
import { ask, nodesFor, serving, T } from './infer.mjs';
import { agentTurn, sharedModels, fromOpenai, openaiResponse, openaiStream, ollamaMessage, WHAT_IS_KEPT } from './agent-door.mjs';

const LOOPBACK = new Set(['127.0.0.1', '::1', 'localhost']);
const MAX_BODY = 16_000_000;   // typed gap: bytes of a request body the proxy reads (an agent sends its whole transcript each step; what goes on is folded and far smaller)

const send = (res, status, body, type = 'application/json') => {
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' });
  res.end(typeof body === 'string' ? body : JSON.stringify(body) + '\n');   // a line, as Ollama sends one: a reader that splits on newlines would otherwise never see it
};
const gone = (name) => `model "${name}" is not served by any device of the space`;
const STATUS = { NO_NODE: 404, NO_SEAL: 502, TOO_LONG: 413, BAD_MESSAGES: 400, BAD_FORMAT: 400, EMPTY: 400, TIMEOUT: 504, NODE_FAILED: 502 };
const closedTo = `this door carries no agent work until whoever runs it says it may. ${WHAT_IS_KEPT} To allow it, start it with --infer-agents.`;
/** what counts say of one folded request (never its words) */
const counted = (r) => ({ received: r.received, sent: r.sent, window: r.window, steps: r.steps, repeated: r.repeated, inFull: r.inFull.length, named: r.named.length });

/**
 * the proxy as an http.Server, not yet listening. `onAsk({ model, ms, node, error, folded })` hears of each request once it ends, without its words.
 * `waitMs` is how long a request waits for a device of the space before it answers 504 (and withdraws what it asked). `agents`: agent tools' work may go
 * into the space.
 */
export function ollamaProxy(space, { waitMs, onAsk = () => {}, agents = false } = {}) {
  const started = new Date().toISOString(), details = { parent_model: '', format: '', family: '', families: [], parameter_size: '', quantization_level: '' };
  const listed = () => sharedModels(space);
  /** one folded step for an agent: -> the turn, or null when an error was already sent */
  const step = async (res, model, asked, fail) => {
    const stop = new AbortController(); res.on('close', () => { if (!res.writableEnded) stop.abort(); });
    const t0 = Date.now();
    try {
      const turn = await agentTurn(space, { ...asked, model, signal: stop.signal, ...(waitMs ? { waitMs } : {}) });
      onAsk({ model, ms: Date.now() - t0, node: turn.node, folded: counted(turn.report) });
      return turn;
    } catch (e) {
      onAsk({ model, ms: Date.now() - t0, error: e.code || 'ERROR' });
      if (e.code !== 'ABORTED') fail(STATUS[e.code] || 500, e.code === 'NO_NODE' ? `${gone(model)}; start one with --infer` : String(e.message).slice(0, 200));
      return null;
    }
  };
  const server = http.createServer(async (req, res) => {
    const port = server.address().port, host = String(req.headers.host || '').toLowerCase();
    if (![`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`].includes(host) || req.headers.origin || req.headers['sec-fetch-site']) {
      return send(res, 403, { error: 'this answers programs on this computer, not web pages' });
    }
    const path = new URL(req.url, 'http://127.0.0.1').pathname;
    try {
      if (req.method === 'GET' && path === '/') return send(res, 200, 'Foldbase is serving the models of a space as an Ollama\n', 'text/plain; charset=utf-8');
      // every field a client may insist on is there (OpenCode's Ollama provider checks each), and says nothing this door does not know
      if (req.method === 'GET' && path === '/api/tags') {
        return send(res, 200, { models: listed().map((m) => ({ name: m.model, model: m.model, modified_at: started, size: 0, digest: `space:${m.model}:${m.window || 0}`, details })) });
      }
      if (req.method === 'GET' && (path === '/v1/models' || path.startsWith('/v1/models/'))) {
        const data = listed().map((m) => ({ id: m.model, object: 'model', created: 0, owned_by: 'foldbase-space', ...(m.window ? { context_window: m.window } : {}) }));
        if (path === '/v1/models') return send(res, 200, { object: 'list', data });
        const one = data.find((m) => m.id === decodeURIComponent(path.slice('/v1/models/'.length)));
        return one ? send(res, 200, one) : send(res, 404, { error: { message: 'no device of the space serves that model', type: 'invalid_request_error' } });
      }
      if (req.method !== 'POST' || !['/api/show', '/api/chat', '/v1/chat/completions'].includes(path)) return send(res, 404, { error: 'not served here' });

      let raw = '', big = false;
      for await (const c of req) { raw += c; if (raw.length > MAX_BODY) { big = true; break; } }
      if (big) { res.writeHead(413, { connection: 'close' }); return res.end(); }
      let body; try { body = JSON.parse(raw || '{}'); } catch { return send(res, 400, { error: 'not JSON' }); }
      if (!body || typeof body !== 'object') return send(res, 400, { error: 'not an object' });
      const model = String(body.model || body.name || '');
      if (!model) return send(res, 400, { error: 'model is required' });

      if (path === '/api/show') {
        const m = listed().find((x) => x.model === model);
        if (!m) return send(res, 404, { error: gone(model) });
        // a node lists only what can write text (infer.mjs ollama()); tool calls are this door's own (structured output), so every such model takes tools
        return send(res, 200, { modified_at: started, details, template: '', capabilities: ['completion', 'tools'], model_info: m.window ? { 'space.context_length': m.window } : {} });
      }

      if (path === '/v1/chat/completions') {
        const fail = (code, message) => send(res, code, { error: { message, type: code < 500 ? 'invalid_request_error' : 'server_error' } });
        if (!agents) return fail(403, closedTo);
        const turn = await step(res, model, fromOpenai(body), fail);
        if (!turn) return;
        if (!body.stream) return send(res, 200, openaiResponse(turn, model));
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
        return res.end(openaiStream(turn, model, { includeUsage: !!body.stream_options?.include_usage }));
      }

      if (Array.isArray(body.tools) && body.tools.length) {
        if (!agents) return send(res, 403, { error: closedTo });
        const o = body.options && typeof body.options === 'object' ? body.options : {};
        const turn = await step(res, model, { messages: body.messages, tools: body.tools, temperature: o.temperature, seed: o.seed, maxTokens: o.num_predict }, (code, message) => send(res, code, { error: message }));
        if (!turn) return;
        const made = new Date().toISOString(), message = ollamaMessage(turn), usage = turn.usage ? { prompt_eval_count: turn.usage.in, eval_count: turn.usage.out } : {};
        if (body.stream === false) return send(res, 200, { model, created_at: made, message, done: true, done_reason: 'stop', ...usage });
        res.writeHead(200, { 'content-type': 'application/x-ndjson', 'cache-control': 'no-store' });
        res.write(JSON.stringify({ model, created_at: made, message, done: false }) + '\n');
        return res.end(JSON.stringify({ model, created_at: made, message: { role: 'assistant', content: '' }, done: true, done_reason: 'stop', ...usage }) + '\n');
      }

      // /api/chat. A client that goes away takes its request back: the devices of the space are not left to answer no one.
      const stop = new AbortController(); res.on('close', () => { if (!res.writableEnded) stop.abort(); });
      const o = body.options && typeof body.options === 'object' ? body.options : {}, t0 = Date.now();
      let got;
      try {
        got = await ask(space, { messages: body.messages, model, temperature: o.temperature, seed: o.seed, maxTokens: o.num_predict, format: body.format, ...(waitMs ? { waitMs } : {}), signal: stop.signal });
      } catch (e) {
        onAsk({ model, ms: Date.now() - t0, error: e.code || 'ERROR' });
        if (e.code === 'ABORTED') return;
        return send(res, STATUS[e.code] || 500, { error: e.code === 'NO_NODE' ? `${gone(model)}; start one with --infer` : String(e.message).slice(0, 200) });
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
