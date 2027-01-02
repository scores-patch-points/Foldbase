// shared.mjs: one waiting call over shared memory. In it: [0] 1 once answered, [1] how long the answer is; the answer from byte 16. One longer than there is room for is asked for again, with room enough
const ROOM = 1 << 18;
/** the worker's side: S = { port, sab }. It sleeps until the number says it is answered, AND LOOKS AGAIN WHEN WOKEN: the kernel first writes the number and then rings; a worker that saw the number before the ring is already in its next
 * call when the last one's ring comes, and would take the old answer for the new one (seen 2027-01-02: a log read as a list of files) */
export function waited(S, body) {
  const wait = (m, move = []) => { const head = new Int32Array(m.sab, 0, 2); Atomics.store(head, 0, 0); S.port.postMessage(m, move); while (Atomics.load(head, 0) === 0) Atomics.wait(head, 0, 0); return head[1]; };
  let sab = (S.sab ??= new SharedArrayBuffer(16 + ROOM)); const n = wait({ op: 'sys', body: body.buffer, sab }, [body.buffer]);
  if (n > sab.byteLength - 16) { sab = new SharedArrayBuffer(16 + n); wait({ op: 'rest', sab }); }
  const out = new Uint8Array(n); out.set(new Uint8Array(sab, 16, n)); return out;
}
/** the kernel's side, for one worker: hear(message) → whether it was one of these; `serve` gives the answer, `inTurn` runs one at a time */
export function answering(serve, inTurn) {
  let rest = null;
  const give = (sab, out) => { const head = new Int32Array(sab, 0, 2); if (out.byteLength <= sab.byteLength - 16) new Uint8Array(sab, 16).set(new Uint8Array(out)); else rest = out; head[1] = out.byteLength; Atomics.store(head, 0, 1); Atomics.notify(head, 0); };
  return (m) => { if (m.op === 'sys') { inTurn(async () => give(m.sab, await serve(m.body))); return true; } if (m.op === 'rest') { const out = rest; rest = null; give(m.sab, out); return true; } return false; };
}
