// this worker's line to the kernel: a call that waits
export const S = globalThis.__sys ??= { port: null, sab: null };
export function call(msg) {
  S.sab ??= new SharedArrayBuffer(1 << 20);
  const head = new Int32Array(S.sab, 0, 4);
  Atomics.store(head, 0, 0); S.port.postMessage({ ...msg, sab: S.sab });
  if (Atomics.wait(head, 0, 0, 120000) === 'timed-out') throw new Error(`the kernel did not answer ${msg.fn ?? msg.op}`);
  const type = head[1], n = head[2];
  if (n > S.sab.byteLength - 16) { S.sab = new SharedArrayBuffer(n + 16 + (1 << 16)); const h = new Int32Array(S.sab, 0, 4); h[1] = type; Atomics.store(h, 0, 0); S.port.postMessage({ op: 'more', sab: S.sab }); Atomics.wait(h, 0, 0, 120000); }
  const bytes = new Uint8Array(S.sab, 16, n).slice(); if (S.sab.byteLength > 1 << 22) S.sab = null; // a large answer's room is not kept
  if (type === 1) return Buffer.from(bytes.buffer);
  const x = JSON.parse(new TextDecoder().decode(bytes));
  if (type === 3) { const e = new Error(x.message); e.code = x.code; throw e; }
  return x;
}
