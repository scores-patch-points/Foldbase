// commons.mjs: the Cartographer (CON·Pattern). The COMMONS is the web of who one account shares pockets with. It is DERIVED, never stored or synced: a fold over
// the pockets an account is in, read through the account records (account.mjs) that say whose nodes are whose.
//
//   - Nobody creates or joins a commons. There is no "commons" record anywhere, so there is nothing to leak, back up or fall out of step.
//   - It is private to the account that derives it. Who you share pockets with is sensitive, so this function is given the pockets of ONE account (its own) and
//     returns that account's view. A pocket the account is not in is ignored even if it is handed in, so a caller cannot learn another account's links through it.
//   - An account sees its own commons, plus (overlap) what another account shares with it through pockets they are both in. Nothing reaches a friend of a friend:
//     the commons stops at one hop, which is the plan's default and the only thing a pocket's own members can honestly compute.
//   - A pocket's members are POCKET NODES, keys of the pocket's own. They belong to an account only through a `bind` record (account.mjs), and only while the device
//     they are bound to is active. A pocket never sees a device key, so it cannot match one person's nodes across pockets; the account does that privately.
//
// A node that no account claims (a device from before accounts existed) is reported as `unclaimed`, never given an account of its own: inventing one
// would put a person on the map that nobody signed for. A node that two accounts both list as active is `contested` and counts for neither.

/** which account has this pocket node bound to an active device: { acct } for exactly one, { contested:[acct...] } for several, {} for none. `states` is a Map or array of fold() results. */
export function accountOf(states, pub) {
  const hits = [...(states instanceof Map ? states.values() : states)].filter((s) => s.pocketNodes.get(pub)?.status === 'active').map((s) => s.acct);
  if (hits.length === 1) return { acct: hits[0] };
  return hits.length ? { contested: hits.sort() } : {};
}

/**
 * the commons of account `me`.
 * @param me      the account id whose view this is
 * @param states  fold() results for the accounts that can be read from here (at least `me`'s)
 * @param pockets [{ id, nodes: [pub...] }]: pockets, each with the pocket node keys that are members. Only those that hold an active node of `me` are used.
 * @returns { accounts: Map<acct, { pockets:[id...] }>, unclaimed:[{pocket, node}], contested:[{pocket, node, accounts}], pockets:[id...] }
 */
export function commons(me, states, pockets) {
  const all = states instanceof Map ? [...states.values()] : [...states];
  const mine = all.find((s) => s.acct === me);
  if (!mine) throw new Error('the commons of an account is derived from its own record: it is not among the states given');
  const out = { accounts: new Map(), unclaimed: [], contested: [], pockets: [] };
  for (const p of pockets || []) {
    const nodes = [...new Set(p.nodes || [])];
    if (!nodes.some((n) => mine.pocketNodes.get(n)?.status === 'active')) continue;   // not my pocket: not part of my view
    out.pockets.push(p.id);
    for (const n of nodes) {
      const who = accountOf(all, n);
      if (who.contested) { out.contested.push({ pocket: p.id, node: n, accounts: who.contested }); continue; }
      if (!who.acct) { out.unclaimed.push({ pocket: p.id, node: n }); continue; }
      if (who.acct === me) continue;
      const row = out.accounts.get(who.acct) || out.accounts.set(who.acct, { pockets: [] }).get(who.acct);
      if (!row.pockets.includes(p.id)) row.pockets.push(p.id);
    }
  }
  out.pockets.sort(); for (const row of out.accounts.values()) row.pockets.sort();
  return out;
}

/** the pockets two accounts both belong to, as `me` sees them: what `other` shares with `me` through common pockets and nothing past that */
export const overlap = (view, other) => view.accounts.get(other)?.pockets ?? [];
