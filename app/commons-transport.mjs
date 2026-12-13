// commons-transport.mjs: which peers to dial first. Trust first, speed second. And when to flee to Tor.
//
// Same-account peers (this person's own devices) come first: direct is fastest and there is no privacy cost, since the same owner already holds the keys,
// the log and the identity (hiding IPs from yourself buys nothing). Everyone else keeps the existing order (fastest/healthiest first via manyCarrier);
// Tor is for strangers, hostile networks and onion-only routes, not for talking to yourself.
//
// Fleeing to Tor is defensive, not default: the fast path is tried first, Tor only when it fails or the way is known blocked. Never without a Tor daemon
// to go through, never against an explicit user no. Every decision names why (auditable), and a flee is reversible — when direct answers again, it wins again.
export function preferDirectForSelf(peers, selfAccount) {
  const list = [...(peers || [])];
  const rank = new Map(list.map((p, i) => [p, i]));
  const same = (p) => p && p.account !== undefined && p.account !== null && p.account === selfAccount;
  return list.sort((a, b) => (same(b) - same(a)) || (rank.get(a) - rank.get(b)));
}

/**
 * order direct peers for dialing: same-account devices first (the caller names them via myDevices, matched against peer id or node),
 * then by stigmergic reluctance (low first — good actors and strangers before the backed-off), stable otherwise. Never drops anyone:
 * the most reluctant is still dialled last, not refused. Pure: the engine calls it with live data, tests drive it with fakes.
 */
export function orderDirectPeers(peers, { myDevices = [], reluctanceOf = () => 0 } = {}) {
  const list = [...(peers || [])];
  const mine = new Set(myDevices || []);
  const isMine = (p) => { const id = p && (p.id ?? p.node ?? p); return typeof id === 'string' && (mine.has(id) || (typeof id === 'string' && id.startsWith('d:') && mine.has(id.slice(2)))); };
  const rank = new Map(list.map((p, i) => [p, i]));
  const rel = (p) => { try { const r = reluctanceOf(p && (p.id ?? p.node ?? p)); return typeof r === 'number' && Number.isFinite(r) ? r : 0; } catch { return 0; } };
  return list.sort((a, b) => (isMine(b) - isMine(a)) || (rel(a) - rel(b)) || (rank.get(a) - rank.get(b)));
}

/**
 * when to flee to Tor: defensive, audited, reversible. Never without a Tor daemon to go through, never against an explicit user no.
 * Direct is always tried first (fastest wins); Tor only when direct fails, the way is known blocked, or the user forces it.
 * `userPref`: 'always' (Tor for everything) | 'auto' (flee on failure/block, the default) | 'never' (no Tor even if direct fails).
 */
export function shouldFleeToTor({ directFailed = false, censored = false, torAvailable = false, userPref = 'auto' } = {}) {
  if (userPref === 'never') return { flee: false, why: 'user-disabled' };
  if (userPref === 'always') return torIfAvailable(torAvailable, 'user-forced');
  if (!torAvailable) return { flee: false, why: 'no-tor' };
  if (directFailed) return { flee: true, why: 'direct-failed' };
  if (censored) return { flee: true, why: 'censored' };
  return { flee: false, why: 'direct-ok' };
}
const torIfAvailable = (torAvailable, why) => (torAvailable ? { flee: true, why } : { flee: false, why: 'no-tor' });
