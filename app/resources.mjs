// resources.mjs: what a device can lend the others (processor, memory, graphics, disk, models), and lending it. Nothing about a device is written until
// the person shares it: the log is read by every member of the space.
//
//   node-res=   { device, shares: ['gpu' | 'storage'], ...the figures of what is shared }   one address per device; the newest stands. { device, off: true } takes it back.
//   Sharing storage is the engine's own: the device is made a 'server', which keeps every file and says so in the log (engine.setNodeRole).
//   infer-node= / infer+ / infer-claim+ / infer-done+   running a model for another device (infer.mjs)
import { deadSet } from './history.mjs';
import { deviceOf, read, serve, ollama } from './infer.mjs';

export { ask, serving } from './infer.mjs';

const GB = 1024 ** 3;

/** device -> what it last said it has. Only entries that count are read, and the device is the signed writer, never a field of the body. */
export function resourcesIn(log) {
  const dead = deadSet(log), out = new Map();
  for (const e of log) {
    if (e.op !== 'node-res=' || !e.ok || !e.body || dead.has(e.id)) continue;
    const device = deviceOf(e.writer);
    if (e.body.off) out.delete(device); else out.set(device, e.body);
  }
  return out;
}

/** the graphics chip, out of the long string a browser gives for it */
export function gpuName(renderer) {
  let s = String(renderer || '');
  const at = s.indexOf('Renderer: ');
  if (at >= 0) s = s.slice(at + 10); else if (s.startsWith('ANGLE (')) s = s.split(', ')[1] || s;
  return s.split(',')[0].split(' Direct3D')[0].trim().slice(0, 80);
}
function graphics(doc) {
  try {
    const gl = doc.createElement('canvas').getContext('webgl');
    const x = gl && gl.getExtension('WEBGL_debug_renderer_info');
    return gl ? gpuName(gl.getParameter(x ? x.UNMASKED_RENDERER_WEBGL : gl.RENDERER)) : '';
  } catch { return ''; }
}

/** what this device has. The desktop app reads the machine; a browser only says what it lets a page know (`rough` memory, `allowed` storage). */
export async function detect({ nav = globalThis.navigator, doc = globalThis.document, host = globalThis.foldbaseHost } = {}) {
  const out = { cores: (nav && nav.hardwareConcurrency) || 0, cpu: '', memory: 0, rough: false, gpu: graphics(doc), free: 0, total: 0, allowed: false };
  try {
    const s = host && host.system ? await host.system() : null;
    if (s) Object.assign(out, { cores: s.cores || out.cores, cpu: s.cpu || '', memory: s.memory || 0, free: s.free || 0, total: s.total || 0 });
  } catch { /* an older desktop app: the browser's own word stands */ }
  if (!out.memory && nav && nav.deviceMemory) { out.memory = nav.deviceMemory * GB; out.rough = true; }
  if (!out.total) {
    try { const e = await nav.storage.estimate(); out.total = e.quota || 0; out.free = Math.max(0, (e.quota || 0) - (e.usage || 0)); out.allowed = true; } catch { /* a browser that will not say */ }
  }
  return out;
}

const round = (n) => Math.round((n || 0) / GB) * GB;
/** what is said about a device: only the figures of what it shares (disk to the nearest gigabyte, so a restart writes nothing new) */
export function offerOf(info, shares = {}) {
  const out = { shares: Object.keys(shares).filter((k) => shares[k]).sort() };
  if (shares.gpu) Object.assign(out, { cores: info.cores, cpu: info.cpu, memory: info.memory, rough: !!info.rough, gpu: info.gpu });
  if (shares.storage) Object.assign(out, { free: round(info.free), total: round(info.total), allowed: !!info.allowed });
  return out;
}

/** say what this device shares, when that differs from what its newest entry says. Sharing nothing takes the description back. */
export async function announce(space, info, shares) {
  const me = deviceOf(space.writer), offer = offerOf(info, shares), mine = resourcesIn(space.view()).get(me);
  if (!offer.shares.length) { if (!mine) return false; space.append('node-res=', { device: me, off: true }); }
  else {
    const body = { device: me, ...offer };
    if (mine && JSON.stringify(mine) === JSON.stringify(body)) return false;
    space.append('node-res=', body);
  }
  await space.settle();
  return true;
}

/** the models a runtime on this computer offers, or [] when there is none to be found */
export async function localModels(generate = ollama({})) {
  try { return await generate.models(); } catch { return []; }
}

/** answer the space's requests with this computer's own models while it stays open. Returns a function that stops and takes the offer back. */
export function serveModels(space, { generate = ollama({}), from = null, passMs, onPass = () => {}, onError = () => {} } = {}) {
  const stop = serve(space, { generate, from, ...(passMs ? { passMs } : {}), onPass, onError });
  return async () => {
    stop();
    const me = deviceOf(space.writer);
    if (((read(space).nodes.get(me) || {}).models || []).length) { space.append('infer-node=', { device: me, models: [], def: '' }); await space.settle(); }
  };
}
