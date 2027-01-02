// a thread is a worker that runs the file it is given, with workerData and messages both ways (boot.mjs says to a worker that it is one)
import { S } from './sys.mjs';
import { Emitter } from './events.mjs';
const T = globalThis.__thread ?? null;
export const isMainThread = !T, workerData = T?.data ?? null, threadId = T ? 1 : 0;
export const parentPort = T ? T.port : null;
export class Worker extends Emitter {
  constructor(file, { workerData: data = null, env } = {}) {
    super(); const ch = new MessageChannel(), w = this.w = new globalThis.Worker(new URL('../boot.mjs', import.meta.url), { type: 'module' });
    S.port.postMessage({ op: 'port', port: ch.port1 }, [ch.port1]);
    const at = file instanceof URL ? decodeURIComponent(file.pathname) : String(file).replace(/^file:\/\//, '');
    w.postMessage({ port: ch.port2, pid: process.pid, env: { ...(env ?? process.env) }, argv: ['node', at], thread: { data } }, [ch.port2]);
    w.onmessage = ({ data: m }) => { if (m.t === 'say') this.emit('message', m.m); else if (m.t === 'err') console.error(m.s); else if (m.t === 'crash') { this.emit('error', new Error(m.why)); this.terminate(); } else if (m.t === 'exit') this.terminate(m.code); };
    w.onerror = (e) => { this.emit('error', new Error(e.message)); this.terminate(1); };
  }
  postMessage(m, move = []) { this.w?.postMessage({ t: 'say', m }, move); }
  terminate(code = 0) { if (this.w) { this.w.terminate(); this.w = null; this.emit('exit', code); } return Promise.resolve(code); }
}
export default { isMainThread, workerData, parentPort, threadId, Worker };
