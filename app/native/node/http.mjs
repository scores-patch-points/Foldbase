// a server that listens on this machine's address listens at the kernel, which hands it the requests other workers send there
import { S } from './sys.mjs';
import { Emitter } from './events.mjs';
export function createServer(handler) {
  return { listen(port, host, cb) {
    globalThis.__serve = ({ id, method, path, body }) => {
      const req = new Emitter(); Object.assign(req, { url: path, method, headers: { host: `127.0.0.1:${port}`, 'content-type': 'application/json' }, destroy() {} });
      req[Symbol.asyncIterator] = async function* () { if (body) yield Buffer.from(body); };
      const out = []; let status = 200;
      const res = { writeHead(s) { status = s; return res; }, write(x) { out.push(String(x)); }, end(x) { if (x !== undefined) out.push(String(x)); S.port.postMessage({ op: 'response', id, status, body: out.join('') }); } };
      handler(req, res); queueMicrotask(() => { if (body) req.emit('data', Buffer.from(body)); req.emit('end'); });
    };
    S.port.postMessage({ op: 'listen', at: String(port) }); cb?.(); return this;
  }, close() {}, on() { return this; }, unref() { return this; } };
}
export default { createServer };
