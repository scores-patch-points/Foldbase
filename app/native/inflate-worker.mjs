onmessage = (boot) => { boot.data.port.onmessage = async ({ data: { format, data, out, flag } }) => {
  const f = new Int32Array(flag);
  try { const b = new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream(format))).arrayBuffer()); if (b.length <= out.byteLength) new Uint8Array(out).set(b); f[1] = b.length; Atomics.store(f, 0, 1); }
  catch { Atomics.store(f, 0, 2); }
  Atomics.notify(f, 0);
}; };
