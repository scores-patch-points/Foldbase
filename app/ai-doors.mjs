// ai-doors.mjs: the owner's rule. What is stored in pharos may hold personal information; that is what it is for. It does not go to an AI model OFF the person's devices.
// Always on; it does not wait for release signing. It does not lean on the personal-info scan (screen.mjs), which misses names and addresses: a model off the device gets
// no call at all from the app, and an outside assistant gets only what the gate lets out under a lease (connect/keeper.mjs).
// What it cannot see: a program on this computer that passes what it is given to somewhere else.

/** is this address a program on this same computer? Anything unreadable is not. */
export function onDevice(url, base) {
  try { const h = new URL(url, base).hostname; return h === 'localhost' || h === '[::1]' || h.endsWith('.localhost') || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h); } catch { return false; }   // regex-ok: a loopback address
}
/** Ollama answers at this computer's address for some models that run on its makers' servers: it lists them with a remote_host, and their tag ends in "cloud" */
export const farModel = (m) => { const name = typeof m === 'string' ? m : String(m?.name || m?.model || ''); return !!(m && (m.remote_host || m.remote_model)) || name.toLowerCase().endsWith('cloud'); };
export const mayCall = (url, { base, model = '' } = {}) => onDevice(url, base) && !farModel(model);
export function refuseOffDevice(url, opts) { if (!mayCall(url, opts)) throw new Error('that AI model is not on this computer, and what is stored here is not sent off your devices'); }
