// a server that listens on this machine's address listens at the kernel, which hands it the requests other workers and the page send there; what it writes goes back as it is written
import { S } from './sys.mjs';
import { Emitter } from './events.mjs';
const bytes = (x) => (typeof x === 'string' ? new TextEncoder().encode(x) : new Uint8Array(x));
export function createServer(handler) {
  return { listen(port, host, cb) {
    if (typeof host === 'function') { cb = host; host = null; }
    const open = new Map();
    globalThis.__gone = ({ id }) => { const r = open.get(id); open.delete(id); if (r) { r.res.destroyed = r.req.destroyed = true; r.req.emit('close'); r.res.emit('close'); } };
    globalThis.__serve = ({ id, method, path, body, type }) => {
      const data = body == null ? null : Buffer.from(bytes(body)), req = new Emitter(); Object.assign(req, { url: path, method, headers: { host: `127.0.0.1:${port}`, 'content-type': type ?? 'application/json', 'content-length': String(data?.length ?? 0) }, destroyed: false, socket: new Emitter(), destroy() {} });
      req[Symbol.asyncIterator] = async function* () { if (data) yield data; };
      const res = new Emitter(); let status = 200, type_ = '', sent = false; const say = (m) => S.port.postMessage({ op: 'response', id, ...m }), head = () => { if (!sent) { sent = true; say({ status, type: type_ }); } };
      Object.assign(res, { destroyed: false, writableEnded: false, socket: req.socket, get headersSent() { return sent; }, set statusCode(s) { status = s; }, setHeader(k, v) { if (/^content-type$/i.test(k)) type_ = v; }, flushHeaders: head,
        writeHead(s, h = {}) { status = s; for (const [k, v] of Object.entries(h)) res.setHeader(k, v); return res; },
        write(x) { head(); if (!res.destroyed) say({ chunk: bytes(x) }); return true; },
        end(x) { if (res.writableEnded) return res; head(); if (x !== undefined && x !== '') say({ chunk: bytes(x) }); res.writableEnded = true; open.delete(id); say({ end: true }); res.emit('finish'); res.emit('close'); return res; } });
      open.set(id, { req, res }); handler(req, res); queueMicrotask(() => { if (data) req.emit('data', data); req.emit('end'); });
    };
    S.port.postMessage({ op: 'listen', at: String(port) }); cb?.(); return this;
  }, close() {}, on() { return this; }, once() { return this; }, unref() { return this; }, address() { return null; } };
}
export default { createServer };
