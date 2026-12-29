// owner-delete.mjs: how one's other devices delete, and what is out of one's own view.
//
// DELETE FROM ANOTHER OF ONE'S DEVICES. No third party may learn which devices are one person's, so nothing in the shared log says it, and such a device writes nothing there when it deletes.
// The device that made the Foldbase gives each device it marked (engine markMine, after comparing a code) a secret, in its sealed list. The secret opens a box of its own at the relays, which nobody
// else can name or read. The marked device leaves there what it wants deleted; the maker takes it, writes the deletion under its OWN key, and empties the box. What others see is the maker deleting.
// Typed gap: with no web relay among the places there is nowhere for the box, and the ask stays on the device that made it.
//
// HIDE AND REMOVE. Neither touches anything anybody else sees: they only say what this screen leaves out.
import * as N from './net.mjs';
import * as core from './vendor/pharos/core.mjs';
import { deadSet } from './history.mjs';

const te = new TextEncoder(), td = new TextDecoder(), hex = (b) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
export const sayHidden = (space, of, on) => space.append('hide+', { of, on });
/** the device a writer's name belongs to (the tab part dropped) */
export const deviceName = (by) => String(by).split('.').slice(0, String(by).startsWith('guest.') ? 2 : 1).join('.');
/** what the secret for a marked device is called in the sealed list */
export const askName = (pub) => `ask:${pub}`;
export const newAskSecret = () => hex(crypto.getRandomValues(new Uint8Array(32)));
export const newAskId = () => `ask:${hex(crypto.getRandomValues(new Uint8Array(12)))}`;
const relaysOf = (routes) => [...new Set((routes || []).map((r) => (String(r).startsWith('relay:') ? String(r).slice(6) : String(r).startsWith('http') ? String(r).split('#')[0] : '')).filter(Boolean))].slice(0, 3);

/** the box `secret` opens, at each web relay of `routes`. Its objects are `key/…`: the one kind a relay lets be removed */
export function askBox(secret, routes) {
  const of = (what) => hex(core.sha256(te.encode(`foldbase-ask/1|${what}|${secret}`))), boxes = relaysOf(routes).map((r) => N.httpCarrier(r, { spaceKey: of('box') }));
  const name = (id) => `key/ask-${of(id).slice(0, 32)}`, each = (work) => Promise.all(boxes.map((b) => work(b).catch(() => null)));
  const del = (n) => each((b) => b.del(n));
  return {
    del,
    drop: (id) => del(name(id)),
    /** leave `ask` ({ id, ... }) wherever it is not already */
    async put(ask) {
      const n = name(ask.id), bytes = await N.sealBytes(await N.importKey(of('seal')), 'foldbase-ask/1', n, te.encode(JSON.stringify(ask)));
      await each(async (b) => { if (!(await b.list()).includes(n)) await b.putNew(n, bytes); });
    },
    /** every ask left here: [{ name, ask }], oldest first */
    async take() {
      const key = await N.importKey(of('seal')), got = new Map();
      await each(async (b) => {
        for (const n of await b.list()) {
          if (got.has(n) || !n.startsWith('key/ask-')) continue;
          const sealed = await b.get(n), plain = sealed && await N.openBytes(key, 'foldbase-ask/1', n, sealed);
          if (plain) try { got.set(n, { name: n, ask: JSON.parse(td.decode(plain)) }); } catch { /* not an ask */ }
        }
      });
      return [...got.values()].sort((a, b) => a.ask.at - b.ask.at);
    },
  };
}

/** both sides of an ask, over the engine's own `o`. A marked device (`o.secret()`) keeps what it may not write and leaves it in its box; the maker takes what was left for each device it marked and does it */
export async function asking(o) {
  let asks = [], busy = Promise.resolve(); const asked = new Map();
  try { const v = await o.store.getSecret('owner-asks'); if (v) asks = JSON.parse(td.decode(v)); } catch { /* none */ }
  const keep = () => { o.changed(); o.store.putSecret('owner-asks', te.encode(JSON.stringify(asks))).catch(() => {}); };
  const mine = (t) => !!t && deviceName(t.by) === deviceName(o.writer());

  /** a withdrawal or an erasure this device may not write itself: kept, and left for the maker. null: an ordinary one, written here as any other */
  function intercept(op, body) {
    if ((op !== 'retract' && op !== 'tomb+') || !o.secret()) return null;
    let of = String(body && body.of), why = body && body.why;
    const said = (id) => ({ id, op, body: { ...body, of }, writer: o.writer(), ts: Date.now() });
    if (of.startsWith('ask:') && op === 'retract') {   // taking back an ask: before it is done it is dropped, after it is done the maker is asked to restore
      if (asks.some((a) => a.id === of)) { asks = asks.filter((a) => a.id !== of); keep(); askBox(o.secret(), o.routes()).drop(of).catch(() => {}); return said(of); }
      const done = asked.get(of), view = done ? o.view() : [], dead = deadSet(view), theirs = view.find((x) => x.op === 'retract' && x.body.of === done && !dead.has(x.id)); if (!theirs) return said(of);
      of = theirs.id; why = 'restore';
    }
    if (op === 'retract' && o.about(of).every(mine)) return null;
    const a = { id: newAskId(), op, of, at: Date.now(), ...(why ? { why } : {}), ...(body.kind ? { kind: String(body.kind) } : {}) };
    asks.push(a); keep(); queueMicrotask(() => { tend().catch(() => {}); });
    return said(a.id);
  }
  /** the maker's side of one ask. false: what it is about has not arrived, so it stays where it was left */
  function carryOut(a) {
    if (!a || (a.op !== 'retract' && a.op !== 'tomb+') || typeof a.of !== 'string') return true;
    const about = o.about(a.of); if (about.some((t) => !t)) return false;
    if (about.some((t) => o.barred(t.kind))) return true;
    const view = o.view();
    if (a.op === 'retract') { if (!deadSet(view).has(a.of)) o.append('retract', { of: a.of, why: String(a.why || 'retract') }); }
    else if (!view.some((x) => x.op === 'tomb+' && x.body.of === a.of)) o.append('tomb+', { of: a.of, kind: String(a.kind || '') });
    return true;
  }
  async function pass() {
    if (!o.ready()) return;
    if (!o.maker()) {
      const secret = o.secret(); if (!secret || !asks.length) return;
      const view = o.view(), gone = deadSet(view), erased = new Set(view.filter((x) => x.op === 'tomb+').map((x) => x.body.of));
      const done = asks.filter((a) => (a.op === 'tomb+' ? erased : gone).has(a.of));
      if (done.length) { for (const a of done) asked.set(a.id, a.of); asks = asks.filter((a) => !done.includes(a)); keep(); }
      const box = askBox(secret, o.routes()); for (const a of asks) await box.put(a);
      return;
    }
    for (const secret of o.secretsOfMine()) {
      const box = askBox(secret, o.routes());
      for (const { name, ask } of await box.take()) if (carryOut(ask)) { await o.settle(); await box.del(name); }
    }
  }
  /** after a sync pass, one at a time */
  function tend() { const next = busy.then(pass); busy = next.catch(() => {}); return next; }
  /** the ids this screen already leaves out, before the maker has done it */
  const pending = () => asks.filter((a) => o.get(a.of)?.kind !== 'retract').map((a) => a.of);
  return { intercept, tend, pending };
}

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
