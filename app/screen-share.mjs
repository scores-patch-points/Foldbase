// screen-share.mjs: dead-simple remote desktop (view-only). A device puts sealed screen frames where its peers can read them; a viewer shows the newest.
// No control channel on purpose: seeing is safe to share widely, driving is not (that would need who-may-drive-what, a grant question, not a transport one).
// Frames are versioned route objects (`screen/<device>/<seq>`), not log entries: ephemeral, overwritable history, pruned to the newest few. The capture source
// is injected (a browser calls getDisplayMedia then canvas.toBlob; a test hands bytes): this module only moves bytes it is given, sealed, to named places.
export function frameName(deviceId, seq) {
  if (!deviceId || typeof deviceId !== 'string' || !Number.isSafeInteger(seq) || seq < 0) return null;
  return `screen/${deviceId}/${seq}`;
}
export function parseFrameName(name) {
  const m = /^screen\/([^/]+)\/(\d+)$/.exec(String(name || ''));
  if (!m) return null;
  return { deviceId: m[1], seq: Number(m[2]) };
}

/** put one frame: sealed bytes under a versioned name. Returns the name, or throws what the route threw. */
export async function putFrame(carrier, deviceId, jpegBytes, seq) {
  const name = frameName(deviceId, seq);
  if (!name) throw new Error('a frame needs a device and a sequence number');
  if (!(jpegBytes instanceof Uint8Array) || !jpegBytes.length) throw new Error('a frame needs bytes');
  await carrier.putNew(name, jpegBytes);
  return name;
}

/** the newest frame for a device, or null if there is none or none opens. Tries newest first; a damaged one falls through to the one before. */
export async function latestFrame(carrier, deviceId, { open = async (b) => b } = {}) {
  let names = [];
  try { names = (await carrier.list()).filter((n) => typeof n === 'string' && n.startsWith(`screen/${deviceId}/`)); } catch { return null; }
  const seqs = names.map((n) => parseFrameName(n)).filter(Boolean).sort((a, b) => b.seq - a.seq);
  for (const s of seqs) {
    const name = `screen/${deviceId}/${s.seq}`;
    try { const b = await carrier.get(name); if (!b || !b.length) continue; const plain = await open(b); if (plain && plain.length) return { name, seq: s.seq, bytes: plain }; } catch { continue; }
  }
  return null;
}

/** keep only the newest `keep` frames for a device; older versions are deleted. Returns how many were removed. */
export async function pruneFrames(carrier, deviceId, keep = 3) {
  let names = [];
  try { names = (await carrier.list()).filter((n) => typeof n === 'string' && n.startsWith(`screen/${deviceId}/`)); } catch { return 0; }
  const seqs = names.map((n) => parseFrameName(n)).filter(Boolean).sort((a, b) => b.seq - a.seq);
  let removed = 0;
  for (const s of seqs.slice(Math.max(0, keep))) { try { if (typeof carrier.del === 'function') await carrier.del(`screen/${deviceId}/${s.seq}`); removed++; } catch { /* already gone is gone */ } }
  return removed;
}
