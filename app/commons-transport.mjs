// commons-transport.mjs: which peers to dial first. Trust first, speed second.
//
// Same-account peers (this person's own devices) come first: direct is fastest and there is no privacy cost, since the same owner already holds the keys,
// the log and the identity (hiding IPs from yourself buys nothing). Everyone else keeps the existing order (fastest/healthiest first via manyCarrier);
// Tor is for strangers, hostile networks and onion-only routes, not for talking to yourself.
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
