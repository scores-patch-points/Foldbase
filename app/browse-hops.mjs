// browse-hops.mjs: who may carry a person's browsing. The owner, 25 Dec 2026: "only be able to use our own devices to assist with browsing for now".
// A hop is one of: a relay on the hand-kept list (relays.mjs), this computer, or one of the person's own devices, active in their account (hyphae/account.mjs).
// Nothing else: no route, list, log entry, link or other device can add one. route-policy.mjs refuses any route that names a browsing hop.
import { RELAYS, checked } from './relays.mjs';

const HERE = ['localhost', '127.0.0.1'];
const hostOf = (at) => { try { return new URL(at).hostname.replace(/\.$/, ''); } catch { return ''; } };   // regex-ok: the dot a host name may end with
/** a relay's address that may carry browsing: on the hand-kept list (as wss://), or on this computer */
export function relayHop(at, list = RELAYS) {
  let u; try { u = new URL(at); } catch { return false; }
  const host = hostOf(at); if (HERE.includes(host)) return true;
  let hosts; try { hosts = new Set(checked(list).map((r) => r.host)); } catch { return false; }
  return u.protocol === 'wss:' && hosts.has(host);
}
/** the person's own devices, from their account (account-store.mjs devices()): active, and not a recovery key */
export const ownDevices = (list) => (list || []).filter((d) => d.status === 'active' && !d.recovery).map((d) => d.pub);
/** a device that may be the way out: one of `own`, and not this one */
export const ownHop = (pub, own, me) => typeof pub === 'string' && pub !== me && Array.isArray(own) && own.includes(pub);
export const NOT_OURS = 'Only our relays and your own devices carry your browsing.';
