// owner-delete.mjs: which devices may delete for the owner, and what is out of one's own view.
//
// DELETE FOR THE OWNER. Only the device that made the Foldbase says so (engine markMine, after comparing a code). It says it in the clear, because every other device has to honour the owner's
// deletion: `dev=` { device: <full key>, deletes }. What makes that a mark is the SIGNATURE of the maker's key, never a name or a field. A device is then believed only for an entry that the very key
// named by the mark signed, under its own name. Taking the mark back lists what that device had already deleted (`kept`), so those deletions stay made.
//
// HIDE AND REMOVE. Neither touches anything anybody else sees: they only say what this screen leaves out.
import * as W from './writers.mjs';

const plain = (b) => !!b && typeof b === 'object' && !Array.isArray(b) && !(b instanceof Uint8Array);
export const sayHidden = (space, of, on) => space.append('hide+', { of, on });
export const sayDeletes = (space, device, deletes, kept = []) => space.append('dev=', { device, deletes, ...(kept.length ? { kept } : {}) });
/** the device a writer's name belongs to (the tab part dropped) */
export const deviceName = (by) => String(by).split('.').slice(0, String(by).startsWith('guest.') ? 2 : 1).join('.');

/** device key -> { on, kept:Set } from the maker's marks among `entries`. `capTrue(body)`: that grant's signature holds */
export function deleters(log, entries, roots, capTrue) {
  const marks = entries.filter((e) => e.kind === 'device-set' && plain(e.body) && 'deletes' in e.body && typeof e.body.device === 'string'), out = new Map();
  if (!marks.length) return out;
  const makers = new Set(Object.keys(roots));
  for (const e of entries) {
    const c = e.body;
    if (e.kind !== 'capability' || !plain(c) || !roots[c.grantedBy] || String(c.writer).startsWith('guest.')) continue;
    try { if (capTrue(c)) makers.add(c.subject); } catch { /* not a grant */ }
  }
  const signed = W.signersOf(log, entries, new Set(marks.map((e) => e.id)));
  const made = marks.filter((e) => (signed.get(e.id) || []).some((k) => makers.has(k))).sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
  for (const e of made) {
    const d = out.get(e.body.device) || { on: false, kept: new Set() };
    d.on = e.body.deletes === true;
    if (Array.isArray(e.body.kept)) for (const id of e.body.kept) d.kept.add(id);
    out.set(e.body.device, d);
  }
  return out;
}

/** may `key`'s entry `e` delete for the owner: the key is named (or was, when it wrote this), and the name it wrote under is its own */
export const deletesFor = (marks, key, e) => { const d = marks.get(key); return !!d && (d.on || d.kept.has(e.id)) && W.nameOf(key, e.by); };

/** the ids of `view` that are out of sight: each id in `ids`, and whatever is the same thing (another version of a contact or an event, a file grown from a hidden one) */
export function outOfSight(view, ids) {
  const out = new Set(ids); if (!out.size) return out;
  const same = (e) => e.body && typeof e.body.id === 'string' && (e.op === 'ct+' || e.op === 'ct-out+' || e.op === 'cal+') ? `${e.op}|${e.body.id}` : null;
  const things = new Set();
  for (const e of view) if (out.has(e.id)) { const k = same(e); if (k) things.add(k); }
  for (const e of view) {
    const k = same(e); if (k && things.has(k)) out.add(e.id);
    else if (e.op === 'file+' && e.body && e.body.prev && out.has(e.body.prev)) out.add(e.id);
  }
  return out;
}

/** which `hide+` entries of `view` are this person's: the last word on each target wins. `mine(e)`: that entry is this person's own */
export function hiddenBy(view, mine) {
  const last = new Map();
  for (const e of view) if (e.op === 'hide+' && e.body && typeof e.body.of === 'string' && mine(e)) last.set(e.body.of, e.body.on !== false);
  return new Set([...last].filter(([, on]) => on).map(([of]) => of));
}
