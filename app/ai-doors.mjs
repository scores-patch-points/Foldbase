// ai-doors.mjs: the owner's rule. What is stored in pharos may hold personal information; that is what it is for. It does not go to an AI model OFF the person's devices.
// Always on; it does not wait for release signing. It does not lean on the personal-info scan (screen.mjs), which misses names and addresses: a model off the device gets
// no call at all from the app, and an outside assistant gets only what the gate lets out under a lease (connect/keeper.mjs).
// Two exceptions (owner, 2026-12-27): the coding agent's frontier door (agent-frontier.mjs) sends only folded, Gary-read, sealed content
// (agent-egress.mjs: secrets and addresses replaced by stand-ins and put back here) to an encrypted address; and AI Chat's external model
// (own-model.mjs) sends notes only as an outside assistant would get them: through the gate, as EOT, read by Gary (hyphae/ai-eot.mjs). The question is the person's own words. `sealed: true` marks those doors.
// codenode/ (coding on this node, off unless EODB_CODE=1) also asks Claude, sealed by the same stand-ins (agent-egress.mjs).
// Code and prose still leave readable there: only secrets, addresses, long numbers and home paths are stood in for.
// And (owner, 2026-12-28) foldcode in a browser (fold-web/) calls the maker of the model whose key the person pasted. It sends the
// project held in that page, nothing from pharos, sealed by the same stand-ins. Code and prose leave readable.
// What it cannot see: a program on this computer that passes what it is given to somewhere else.

/** is this address a program on this same computer? Anything unreadable is not. */
export function onDevice(url, base) {
  try { const h = new URL(url, base).hostname; return h === 'localhost' || h === '[::1]' || h.endsWith('.localhost') || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h); } catch { return false; }   // regex-ok: a loopback address
}
/** Ollama answers at this computer's address for some models that run on its makers' servers: it lists them with a remote_host, and their tag ends in "cloud" */
export const farModel = (m) => { const name = typeof m === 'string' ? m : String(m?.name || m?.model || ''); return !!(m && (m.remote_host || m.remote_model)) || name.toLowerCase().endsWith('cloud'); };
export const encrypted = (url, base) => { try { const u = new URL(url, base); return u.protocol === 'https:' || /\.onion$/i.test(u.hostname); } catch { return false; } };   // regex-ok: an onion host
export const mayCall = (url, { base, model = '' } = {}) => onDevice(url, base) && !farModel(model);
export function refuseOffDevice(url, { sealed = false, ...opts } = {}) {
  if (mayCall(url, opts)) return;
  if (sealed && encrypted(url, opts.base)) return;   // the agent's sealed frontier door seals before sending (agent-frontier.mjs refuses without a sealer)
  throw new Error('that AI model is not on this computer, and what is stored here is not sent off your devices');
}
