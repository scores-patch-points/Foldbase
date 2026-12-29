// worker.mjs: a peer that reads the log and acts — stigmergy, not orchestration. No one schedules anything; a worker
// folds the pharos, finds triggers that are due and unclaimed, claims them (a claim is itself an entry), runs the graph,
// and writes the results back as entries. Any number of workers can run — on one device or across the devices that share
// the space — and the log's causal structure is the only coordination.
//
//   await workerPass(space, { fetch });    // sync, act on due triggers + unhandled events, sync back — one pass
//   dueTriggers(space, now)                 // poll/schedule triggers this worker would act on
//   unhandledEvents(space)                  // webhook events no device has run yet
//
// TEMPORALITY IS CAUSAL, NOT A CLOCK. Every entry the pharos weaves records `seen` — the frontier of what its writer had
// observed (its lightcone). A claim is coordinated by causality, not a timestamp: a claim is *satisfied* once a run entry
// causally references it (`of`), and *superseded* once a later claim at the same address has it in its ancestry. So we know
// not just WHEN a device wanted to act, but WHAT WORLD it believed it was acting in — and a concurrent double-claim (two
// devices that had not yet seen each other) surfaces as a conflict on the shared address, deterministically ordered by id.

import { deadSet } from './history.mjs';
import * as Rel from './relational.mjs';
import { slotOf } from './once.mjs';
import { items } from './places.mjs';

const NOW = () => Date.now();
const view = (space) => space.view();
const entries = (space, op) => view(space).filter((e) => e.op === op);
/** definitions and triggers that still stand: turning one off is a retraction */
const standing = (space, op) => { const all = view(space), dead = deadSet(all); return all.filter((e) => e.op === op && !dead.has(e.id)); };
/** `only`: the trigger ENTRY ids this runner may act on (a page that was not told to run everyone's automations) */
const triggersFor = (space, only) => standing(space, 'auto-trigger+').filter((t) => !only || only.has(t.id));

function fieldMatch(f, v) {
  for (const part of String(f).split(',')) {
    const p = part.trim();
    if (p === '*') return true;
    if (p.startsWith('*/')) { const n = Number(p.slice(2)); if (n && v % n === 0) return true; }
    else if (p.includes('-')) { const [a, b] = p.split('-').map(Number); if (v >= a && v <= b) return true; }
    else if (Number(p) === v) return true;
  }
  return false;
}
export function cronMatches(expr, d) {
  const parts = String(expr).trim().split(/\s+/);
  if (parts.length !== 5) return false;
  return fieldMatch(parts[0], d.getMinutes()) && fieldMatch(parts[1], d.getHours()) && fieldMatch(parts[2], d.getDate()) && fieldMatch(parts[3], d.getMonth() + 1) && fieldMatch(parts[4], d.getDay());
}

/** every entry by id, housekeeping included: the view leaves some out, and a trail of `seen` that passes through one would stop there */
const everything = (space) => new Map((space.raw ? space.raw() : view(space)).map((e) => [e.id, e]));

/** the causal ancestors of an entry (its `seen` and `of`, transitively) — its past lightcone. */
function ancestorsOf(byId, id) {
  const seen = new Set(), st = [id];
  while (st.length) {
    const cur = byId.get(st.pop()); if (!cur) continue;
    for (const p of [...(cur.of || []), ...(cur.seen || [])]) if (byId.has(p) && !seen.has(p)) { seen.add(p); st.push(p); }
  }
  return seen;
}

/** the causal claim state: which claim addresses are currently held by an unsatisfied, unsuperseded claim. */
export function activeClaims(space) {
  const byId = everything(space);
  const satisfied = new Set();
  for (const r of entries(space, 'auto-run+')) for (const id of (r.of || [])) satisfied.add(id);
  const byKey = new Map();
  for (const c of entries(space, 'auto-claim+')) {
    const b = c.body || {};
    const key = b.event ? `${b.trigger}\u0000${b.event}` : b.trigger;
    if (!key) continue;
    (byKey.get(key) || byKey.set(key, []).get(key)).push(c);
  }
  const active = new Set();
  for (const [key, list] of byKey) {
    for (const c of list) {
      if (satisfied.has(c.id)) continue;
      const superseded = list.some((o) => o.id !== c.id && ancestorsOf(byId, o.id).has(c.id));
      if (!superseded) { active.add(key); break; }
    }
  }
  return active;
}

/** the last run entry for each trigger id (or automation name), from the run history. */
function lastRunByTrigger(space) {
  const last = new Map();
  for (const r of entries(space, 'auto-run+')) {
    const b = r.body || {};
    const key = b.triggerId || b.auto;
    if (!key) continue;
    const prev = last.get(key);
    if (!prev || (b.ts || 0) >= (prev.ts || 0)) last.set(key, { ts: b.ts || 0, id: r.id });
  }
  return last;
}

/** the triggers that are switched on, as their log entries */
export const liveTriggers = (space) => triggersFor(space, null);

/** poll/schedule triggers due now, that no live claim covers. */
export function dueTriggers(space, now = NOW(), only = null) {
  const active = activeClaims(space);
  const lastRun = lastRunByTrigger(space);
  const out = [];
  for (const t of triggersFor(space, only)) {
    const b = t.body || {};
    if (b.type !== 'poll' && b.type !== 'schedule' && b.type !== 'daily') continue;
    if (!b.once && active.has(b.id)) continue;   // a `once` trigger is settled by its claim (once.mjs), which lapses; an entry claim would hold it for ever
    const last = lastRun.get(b.id) || { ts: 0 };
    let due = false;
    if (b.type === 'poll') due = (b.intervalMs || 0) > 0 && (now - last.ts) >= (b.intervalMs || 0);
    else if (b.type === 'daily') {   // once a day from that time on: a device that was asleep then catches up the same day
      const [hh, mm] = String(b.at || '').split(':').map(Number), slot = new Date(now); slot.setHours(hh, mm, 0, 0);
      due = Number.isFinite(slot.getTime()) && now >= slot.getTime() && slot.getTime() >= (b.from || 0) && last.ts < slot.getTime();
    }
    else if (b.type === 'schedule') { const d = new Date(now); due = cronMatches(b.cron, d) && new Date(last.ts).getMinutes() !== d.getMinutes(); }
    if (due) out.push(t);
  }
  return out;
}

/** automation definitions by name (and id). */
export function automations(space) {
  const byName = new Map(), byId = new Map();
  for (const e of standing(space, 'auto+')) {
    const b = e.body || {};
    if (!Array.isArray(b.nodes) || (b.name != null && typeof b.name !== 'string')) continue;   // from anyone who may write here
    const guestE = String(e.by).startsWith('guest.');
    const g = { ...b, eid: e.id, by: e.by };
    // a guest-authored graph must not shadow a founder's graph by the same name
    if (b.name) { const prev = byName.get(b.name); if (!prev || guestE === String(prev.by || '').startsWith('guest.') || !guestE) byName.set(b.name, g); }
    byId.set(e.id, g);
  }
  return { byName, byId };
}

/** a graph written by a guest runs without this host's bridge credentials */
const ctxForGraph = (ctx, graph) => {
  if (!graph || !String(graph.by || '').startsWith('guest.')) return ctx;
  const { bridgeToken, jobs, ...rest } = ctx;
  return rest;
};

/** webhook events no device has run yet: an event is "handled" once a run entry references its id. */
export function unhandledEvents(space) {
  const handled = new Set();
  for (const r of entries(space, 'auto-run+')) if (r.body && r.body.eventId) handled.add(r.body.eventId);
  return entries(space, 'auto-event+').filter((e) => e.body && !handled.has(e.id));
}

// WHAT A YES IS TO. Switching an automation on is a yes to its steps and to when it runs, as they were then. What a trigger names (an entry, or a name) can come to mean other steps later, written by somebody else,
// so what it names decides nothing: a runner acts by itself only on steps that match what its person switched on, or that the owner wrote, trigger and steps both.
const inOrder = (v) => (Array.isArray(v) ? v.map(inOrder) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, inOrder(v[k])])) : v);
/** a fingerprint of when `trigger` fires and what `graph` then does. Where a step sits on the canvas is no part of it. */
export async function stepsOf(trigger, graph) {
  const t = trigger || {}, g = graph || {};
  const said = JSON.stringify(inOrder({
    when: { type: t.type || null, tb: t.tb || null, at: t.at || null, every: t.intervalMs || null, cron: t.cron || null, path: t.path || null, ...(t.once ? { once: true } : {}) },
    nodes: (g.nodes || []).map((n) => ({ id: n.id, type: n.type, fields: n.fields || {} })), edges: g.edges || [],
  }));
  return [...new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(said)))].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * may a runner act on trigger entry `t` with these steps? `approved`: { [trigger entry id]: fingerprint }, what the person switched on at this device. `owners`: also what the owner's devices wrote.
 * A runner given neither (a server, a headless worker) acts on what the owner wrote and on nothing else.
 */
export async function mayAct(space, t, graph, { approved = null, owners = !approved } = {}) {
  if (!graph) return false;
  if (approved && approved[t.id] && approved[t.id] === await stepsOf(t.body, graph)) return true;
  if (!owners || typeof space.owner !== 'function') return false;
  const who = space.owner(), def = view(space).find((e) => e.id === graph.eid);
  return !!def && who.wrote(t) && who.wrote(def);
}

// by entry id first; by name, the newest definition of that name that the owner wrote, so that somebody else's of the same name neither runs nor stands in the way
const resolveGraph = (space, auto) => {
  const { byName, byId } = automations(space);
  if (byId.has(auto)) return byId.get(auto);
  if (typeof space.owner === 'function') {
    const who = space.owner();
    let found = null;
    for (const e of standing(space, 'auto+')) if (e.body && e.body.nodes && e.body.name === auto && who.wrote(e)) found = { ...e.body, eid: e.id, by: e.by };
    if (found) return found;
  }
  return byName.get(auto);
};

/** claim each due poll/schedule trigger, run its automation, record. The claim `of`-references the trigger; the run `of`-references the claim. */
export async function tick(space, ctx = {}, { now = NOW(), approved = null, owners = !approved } = {}) {
  const due = dueTriggers(space, now);
  const ran = [], skipped = [], errors = [];
  for (const t of due) {
    const b = t.body || {};
    const graph = resolveGraph(space, b.auto);
    if (!graph) { skipped.push({ trigger: b.id, why: `no automation "${b.auto}"` }); continue; }
    if (!await mayAct(space, t, graph, { approved, owners })) { skipped.push({ trigger: b.id, why: NOT_SAID_YES }); continue; }
    const missing = (graph.nodes || []).filter((n) => n.type === 'job' && !(ctxForGraph(ctx, graph).jobs || {})[n.fields && n.fields.name]);
    if (missing.length) { skipped.push({ trigger: b.id, why: 'another device does this job' }); continue; }
    let turn = null;
    if (b.once) {
      const once = ctx.once || (space.once && space.once.bind(space));
      if (!once) { skipped.push({ trigger: b.id, why: 'nowhere to claim it' }); continue; }
      try { turn = await once({ id: b.id, slot: slotOf(b, now), leaseMs: b.leaseMs || LEASE_MS }); }
      catch (e) { errors.push({ trigger: b.id, error: String(e && e.message || e) }); continue; }
      if (!turn.ok) { skipped.push({ trigger: b.id, why: turn.why }); continue; }
    }
    const claim = space.append('auto-claim+', { trigger: b.id, worker: space.writer, at: now }, [t.id]);
    try {
      const r = await space.runAutomation({ ...graph, trigger: { type: b.type, cron: b.cron, intervalMs: b.intervalMs, path: b.path } }, { ...ctxForGraph(ctx, graph), unattended: true, triggerId: b.id, claimId: claim.id });
      if (turn && r.ok) await turn.done();
      ran.push({ trigger: b.id, claim: claim.id, runId: r.runId, ok: r.ok });
    } catch (e) { errors.push({ trigger: b.id, error: String(e && e.message || e) }); }
  }
  return { ran, skipped, errors };
}

const LEASE_MS = 30 * 60_000;   // typed gap: how long a `once` job may take before another device may try
const NOT_SAID_YES = 'nobody here switched on these steps';

/** claim and run each unhandled webhook event that matches a trigger. */
export async function processEvents(space, ctx = {}, { now = NOW(), approved = null, owners = !approved } = {}) {
  const active = activeClaims(space);
  const triggers = triggersFor(space, null);
  const ran = [], skipped = [], errors = [];
  for (const e of unhandledEvents(space)) {
    const b = e.body;
    for (const t of triggers) {
      const tb = t.body || {};
      if (tb.type !== 'webhook' || tb.path !== b.path) continue;
      if (active.has(`${tb.id}\u0000${e.id}`)) continue;
      const graph = resolveGraph(space, tb.auto);
      if (!graph) { skipped.push({ event: e.id, why: `no automation "${tb.auto}"` }); continue; }
      if (!await mayAct(space, t, graph, { approved, owners })) { skipped.push({ event: e.id, why: NOT_SAID_YES }); continue; }
      const claim = space.append('auto-claim+', { trigger: tb.id, event: e.id, worker: space.writer, at: now }, [t.id]);
      try {
        const r = await space.runAutomation({ ...graph, trigger: { type: 'webhook', path: b.path } }, { ...ctxForGraph(ctx, graph), unattended: true, triggerId: tb.id, eventId: e.id, claimId: claim.id, triggerData: { path: b.path, body: b.body, headers: b.headers } });
        ran.push({ trigger: tb.id, event: e.id, claim: claim.id, runId: r.runId, ok: r.ok });
      } catch (err) { errors.push({ event: e.id, error: String(err && err.message || err) }); }
    }
  }
  return { ran, skipped, errors };
}

/** rows a person (or a form, or an import) added to a watched table after the trigger was set, not yet run. Rows an automation wrote do not count,
 *  so automations cannot set each other off in a circle. "After" is causal: whatever the trigger had already seen is not new. */
export function newRows(space, only = null) {
  const triggers = triggersFor(space, only).filter((t) => t.body && (t.body.type === 'row' || t.body.type === 'file'));
  if (!triggers.length) return [];
  const all = view(space), dead = deadSet(all), byId = everything(space);
  const done = new Set(entries(space, 'auto-run+').map((r) => r.body && r.body.eventId && `${r.body.triggerId}\u0000${r.body.eventId}`));
  const out = [];
  for (const t of triggers) {
    const before = ancestorsOf(byId, t.id);
    for (const e of all) {
      const b = e.body || {};
      if (before.has(e.id) || dead.has(e.id)) continue;
      const file = t.body.type === 'file';
      if (file ? e.op !== 'file+' || !b.hash || b.derived : (e.op !== 'row+' && e.op !== 'rows+') || b.tb !== t.body.tb || (b.src && b.src.by === 'automation')) continue;
      for (const row of file ? [{ id: b.hash }] : e.op === 'row+' ? [b] : b.rows || []) {
        const event = `${e.id}:${row.id}`;
        if (!done.has(`${t.body.id}\u0000${event}`)) out.push({ trigger: t, event, rowId: row.id });
      }
    }
  }
  return out;
}

export async function processRows(space, ctx = {}, { now = NOW(), approved = null, owners = !approved } = {}) {
  const waiting = newRows(space);
  const ran = [], skipped = [], errors = [];
  if (!waiting.length) return { ran, skipped, errors };
  const active = activeClaims(space);
  for (const { trigger: t, event, rowId } of waiting) {
    const tb = t.body;
    if (active.has(`${tb.id}\u0000${event}`)) continue;
    const graph = resolveGraph(space, tb.auto);
    if (graph && !await mayAct(space, t, graph, { approved, owners })) { skipped.push({ event, why: NOT_SAID_YES }); continue; }
    let data = null;
    if (tb.type === 'file') { const file = items(space, { what: 'uploaded files' }).find((i) => i.key === `file:${rowId}`); if (file) data = { file }; }
    else {
      const table = Rel.materialize(view(space)).tables.find((x) => x.id === tb.tb);
      const row = table && table.rows.find((r) => r.id === rowId);
      if (row) data = { row: Object.fromEntries(table.columns.map((c) => [c.name, row.v[c.id]])) };
    }
    if (!graph || !data) { skipped.push({ event, why: graph ? 'it is gone' : `no automation "${tb.auto}"` }); continue; }
    const claim = space.append('auto-claim+', { trigger: tb.id, event, worker: space.writer, at: now }, [t.id]);
    try {
      const r = await space.runAutomation({ ...graph, trigger: { type: tb.type } }, { ...ctxForGraph(ctx, graph), unattended: true, triggerId: tb.id, eventId: event, claimId: claim.id, triggerData: data });
      ran.push({ trigger: tb.id, event, claim: claim.id, runId: r.runId, ok: r.ok });
    } catch (err) { errors.push({ event, error: String(err && err.message || err) }); }
  }
  return { ran, skipped, errors };
}

/** one coordinated pass: pull peers' entries, act on due triggers + unhandled events, publish results. */
export async function workerPass(space, ctx = {}, opts = {}) {
  if (space.syncOnce) { try { await space.syncOnce(); } catch { /* offline; act on the local log */ } }
  const t = await tick(space, ctx, opts);
  const e = await processEvents(space, ctx, opts);
  const r = await processRows(space, ctx, opts);
  if (space.syncOnce) { try { await space.syncOnce(); } catch { /* offline; the next pass publishes */ } }
  return { poll: t.ran, pollSkipped: t.skipped, events: [...e.ran, ...r.ran], eventSkipped: [...e.skipped, ...r.skipped], errors: [...t.errors, ...e.errors, ...r.errors] };
}
