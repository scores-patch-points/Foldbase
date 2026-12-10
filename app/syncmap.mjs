// syncmap.mjs: how far in step this device is with each other device of the space, read from the log and nothing else. Pure: no DOM, no clock decides anything.
//
// THE EVIDENCE. Every entry records `seen`, the frontier its writer had observed when it wrote it. So everything a device wrote proves, for good, what it
// had seen by then: the entries it wrote and all of their ancestors. That is the most this device can know of another device's state, and it is a LOWER bound:
// a device that has received more since it last wrote has not said so yet. A device that never writes says nothing and is shown as unheard; a view-only mirror writes almost nothing by design, so it is not measured at all.
//
//   behind    what I hold that its words do not show it had seen          ("lag": a count of entries, not of minutes)
//   missing   what its words point at that I do not hold                  (ids that held entries name but no held entry carries)
//
//   in-sync    lag 0, missing 0      it had seen everything I hold, and I hold everything it named
//   behind     lag > 0, missing 0    it has not shown it saw some of what I hold: it needs my newer entries
//   ahead      lag 0, missing > 0    it named entries I do not hold: I need its newer entries
//   diverged   both                  it named entries I lack, and some of mine are not shown seen by it: we may each have changed what the other has not got
//   unheard    no entry of its own   nothing to read (a device the space has let in that has never written)
//   mirror     may not write         a view-only device writes nothing, so how much it has seen cannot be read from here: it is not measured, never called behind
//
// WHAT THIS CANNOT KNOW. A device's words can be read only through entries I hold: where one of them points at an entry I lack, what lies behind it is out of
// reach, so a device that is ahead of me may have seen more of mine than its words let me prove (its lag is then an upper bound; syncing settles it). And a
// device that has written things nobody I have heard from has seen is invisible until something I hold names them. Every verdict is "as far as the log shows".
//
// No line is typed in: no "stale after N minutes". The time a device was last heard is shown as data, and the verdict is only ever about entries.

/** the device a writer name belongs to (the tab part is dropped; a guest keeps its `guest.` prefix, as the engine's peers() reads it) */
export const deviceOf = (writer) => String(writer).split('.').slice(0, String(writer).startsWith('guest.') ? 2 : 1).join('.');

const when = (e) => { const t = Date.parse(e.at || e.ts); return Number.isFinite(t) ? t : null; };

/** every id reachable backwards (through `seen` and `of`) from `starts`, the starts included, among the held entries */
export function ancestors(byId, starts) {
  const out = new Set(), stack = [];
  for (const s of starts) if (byId.has(s) && !out.has(s)) { out.add(s); stack.push(s); }
  while (stack.length) {
    const e = byId.get(stack.pop());
    for (const p of [...(e.seen || []), ...(e.of || [])]) if (byId.has(p) && !out.has(p)) { out.add(p); stack.push(p); }
  }
  return out;
}

/**
 * the map. `entries` are the held entries as the core holds them ({ id, by, seen, of, at, kind }), every kind: a device's signature entries prove what it had
 * seen as well as its data does. `isApp(entry)` says which count as the person's own changes when numbers are shown (default: all).
 * `known` names devices the space has let in, so one that has never written is shown (as unheard) and not left out. `names` maps a device id to what the person calls it. `report` is the engine's report().share (routes, pending...), `routes` its network().routes.
 */
export function syncMap({ entries = [], self = '', known = [], readOnly = [], names = {}, isApp = () => true, report = null, routes = [], shown = 5, only = null } = {}) {
  // `only`: the devices that are the person's OWN (this one, and the mirrors they linked). When it is given nobody else is listed and nobody else's id leaves this function: another person's device is not
  // the person's to see, and the map must not be a way to learn who else is in a space.
  const mineOnly = only ? new Set(only) : null, hide = (d) => (!mineOnly || mineOnly.has(d) ? d : null);
  const byId = new Map(entries.map((e) => [e.id, e]));
  const app = entries.filter(isApp), appIds = new Set(app.map((e) => e.id));
  const nameOf = (d) => names[d] || names[String(d).replace(/^guest\./, '')] || '';
  const byDevice = new Map();
  for (const e of entries) { const d = deviceOf(e.by); (byDevice.get(d) || byDevice.set(d, []).get(d)).push(e); }

  // ids that held entries name and no held entry carries: the entries I know exist and do not have
  const named = new Map();   // missing id -> the devices whose entries name it
  for (const e of entries) for (const p of [...(e.seen || []), ...(e.of || [])]) if (!byId.has(p)) (named.get(p) || named.set(p, new Set()).get(p)).add(deviceOf(e.by));

  // heads: held entries no other held entry names, of any kind (a signature joins what it signs). More than one means the history is forked right now: concurrent writes that no later entry has joined
  const referenced = new Set();
  for (const e of entries) for (const p of [...(e.seen || []), ...(e.of || [])]) referenced.add(p);
  const heads = entries.filter((e) => !referenced.has(e.id));

  const readOnlySet = new Set(readOnly), devices = [];
  const ids = mineOnly ? new Set([...mineOnly].filter(Boolean)) : new Set([...byDevice.keys(), ...known, ...(self ? [self] : [])]);
  for (const device of ids) {
    const mine = byDevice.get(device) || [], theirsApp = mine.filter(isApp);
    const known = ancestors(byId, mine.map((e) => e.id));   // all it had seen, as far as its own words prove
    const isSelf = device === self;
    const lagged = isSelf ? [] : app.filter((e) => !known.has(e.id));   // this device holds everything it holds: it has no lag behind itself
    const newest = mine.reduce((a, e) => (!a || (when(e) || 0) >= (when(a) || 0) ? e : a), null);
    const missingIds = [...named].filter(([, who]) => who.has(device)).map(([id]) => id);
    const level = isSelf ? 'self' : readOnlySet.has(device) ? 'mirror' : !mine.length ? 'unheard' : lagged.length && missingIds.length ? 'diverged' : lagged.length ? 'behind' : missingIds.length ? 'ahead' : 'in-sync';
    devices.push({
      device, name: nameOf(device), self: isSelf, level,
      writes: theirsApp.length, heardAt: newest ? when(newest) : null, heardId: newest ? newest.id : null,
      seen: app.length - lagged.length, of: app.length, share: app.length ? (app.length - lagged.length) / app.length : 1,
      lag: lagged.length, lagging: lagged.slice(-shown).reverse().map((e) => ({ id: e.id, by: hide(deviceOf(e.by)), at: when(e), kind: e.kind })),
      missing: missingIds.length,
    });
  }
  devices.sort((a, b) => (b.self - a.self) || a.device.localeCompare(b.device));

  const others = devices.filter((d) => !d.self), measured = others.filter((d) => d.level !== 'mirror'), heard = measured.filter((d) => d.level !== 'unheard');
  const count = (l) => measured.filter((d) => d.level === l).length;
  const share = report || {};
  const counts = { inSync: count('in-sync'), behind: count('behind'), ahead: count('ahead'), diverged: count('diverged'), unheard: count('unheard'), mirrors: others.length - measured.length };
  const linked = !!report, down = linked && !share.byHand && share.routes > 0 && share.routesUp === 0;
  const level = !others.length ? 'solo' : share.removed ? 'removed' : down ? 'offline' : !measured.length ? 'mirrors' : counts.diverged ? 'diverged' : counts.ahead ? 'ahead' : counts.behind ? 'behind' : heard.length ? 'in-sync' : 'unheard';

  return {
    self, level, counts, entries: app.length,
    heads: heads.map((e) => ({ id: e.id, by: hide(deviceOf(e.by)), at: when(e) })),
    forked: heads.length > 1,
    missing: named.size,
    devices,
    network: linked ? { routes: share.routes || 0, up: share.routesUp || 0, last: share.last || null, error: share.error || null, pending: share.pending || 0, quarantined: share.quarantined || 0, alone: !!share.alone, removed: !!share.removed, byHand: !!share.byHand, unsynced: share.unsynced || 0 } : null,
    routes: routes.map((r) => ({ uri: r.uri, scheme: r.scheme, ok: !!r.ok, error: r.error || null, at: r.at || null })),
  };
}
