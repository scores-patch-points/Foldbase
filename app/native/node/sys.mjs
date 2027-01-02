// this worker's line to the kernel: a call that waits. Where the page may share memory (elinor/sw.js sets the headers for it) the worker sleeps on a shared number until the kernel has written the answer beside it: some hundredths of a
// thousandth of a second. Elsewhere the wait is a request that does not return until answered (native/sw.js carries it): some thousandths of a second each, and it works in every browser.
import { Seen } from './seen.mjs';
import { waited } from './shared.mjs';
export const S = globalThis.__sys ??= { port: null };
/** what this worker has seen of the disk (seen.mjs) */
export const seen = (globalThis.__seen ??= new Seen());
const URL_ = new URL('../__sys', import.meta.url).href, text = new TextEncoder(), read = new TextDecoder();
/** a number for a process: no two alike, whoever gives it, and none that an earlier visit's log still names */
export const newPid = () => 1000 + (crypto.getRandomValues(new Uint32Array(1))[0] >>> 2);
export function call(msg) {
  const parts = [], mark = (a) => (a instanceof Uint8Array ? { $b: parts.push(a) - 1 } : a), m = { ...msg, seq: seen.seq };
  if (m.args) m.args = m.args.map(mark); if (m.data) m.data = mark(m.data);
  m.sizes = parts.map((p) => p.byteLength);
  const head = text.encode(JSON.stringify(m)), body = new Uint8Array(4 + head.length + parts.reduce((a, p) => a + p.byteLength, 0));
  new DataView(body.buffer).setUint32(0, head.length); body.set(head, 4);
  let at = 4 + head.length; for (const p of parts) { body.set(p, at); at += p.byteLength; }
  const all = globalThis.crossOriginIsolated && S.port ? waited(S, body) : requested(body, msg), type = all[0], n = new DataView(all.buffer).getUint32(1), bytes = all.subarray(5 + n); seen.hear(n ? JSON.parse(read.decode(all.subarray(5, 5 + n))) : null);
  if (type === 1) return Buffer.from(bytes.slice().buffer);
  const out = JSON.parse(read.decode(bytes));
  if (type === 3) { const e = new Error(out.message); e.code = out.code; throw e; }
  return out;
}
function requested(body, msg) { const x = new XMLHttpRequest(); x.open('POST', URL_, false); x.responseType = 'arraybuffer'; x.send(body); if (x.status !== 200) throw new Error(`the kernel did not answer ${msg.fn ?? msg.op} (${x.status})`); return new Uint8Array(x.response); }
