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
