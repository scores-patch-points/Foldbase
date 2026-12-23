// ai-doors.mjs: the owner's rule. What is stored in pharos may hold personal information; that is what it is for. It does not go to an AI model OFF the person's devices.
// STAGED FOR LAUNCH: the rule bites only once release signers are named (release.mjs, RELEASING.md).
// It does not lean on the personal-info scan (screen.mjs), which misses names and addresses: a model off the device gets no call at all, and an outside
// assistant gets the gated default below (stand-ins for personal fields, no free text).
import { enforced } from './release.mjs';

/** is this address a program on this same computer? Anything unreadable is not. */
export function onDevice(url, base) {
  try { const h = new URL(url, base).hostname; return h === 'localhost' || h === '[::1]' || h.endsWith('.localhost') || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h); } catch { return false; }   // regex-ok: a loopback address
}
export const mayCall = (url, { on = enforced(), base } = {}) => !on || onDevice(url, base);
export function refuseOffDevice(url, opts) { if (!mayCall(url, opts)) throw new Error('that AI model is not on this computer, and what is stored here is not sent off your devices'); }
