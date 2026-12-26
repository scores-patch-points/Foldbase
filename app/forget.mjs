// forget.mjs: which entries of the log are only traces, and no longer change anything. A kind says so itself (`trace` on its descriptor, hyphae/kinds.mjs and kinds.mjs); a kind that does not say, or that this
// version does not know, is kept. What a person made carries no `trace`, so it is never here. The answer is worked out from what is held and nothing else: no clock, no message from anybody.
//   trace: { newest: (body) => number }         one lane per writer and address: all but the greatest go
//   trace: { finished: (entries, ctx) => ids }  a group that goes whole once it is over
// A signature goes with the last entry it vouches for.
export function forgettable(ents, { kinds, counted, sent = () => true, epoch = null }) {
  const gone = new Set(), groups = new Map(), byWriter = new Map(), ours = (e) => counted.has(e.id) && sent(e) && !(e.basis && e.basis.br);
  for (const e of ents) {
    const op = kinds.kindOp[e.kind], d = op && kinds.descriptor(op), t = d && d.trace;
    if (!t || !ours(e)) continue;
    if (t.newest) {
      const n = t.newest(e.body || {}); if (!Number.isFinite(n)) continue; if (t.now && !t.now(e.body || {}, { epoch })) { gone.add(e.id); continue; }
      const k = `${e.kind}\u0000${e.addr}\u0000${e.by}`, had = byWriter.get(k);   // the same writer's own later word, never another's
      if (!had) byWriter.set(k, { n, e }); else if (n >= had.n) { gone.add(had.e.id); byWriter.set(k, { n, e }); } else gone.add(e.id);
    } else if (t.finished) (groups.get(t.finished) || groups.set(t.finished, []).get(t.finished)).push(e);
  }
  for (const [finished, list] of groups) for (const id of finished(list, { ents, counted })) gone.add(id);
  for (const e of ents) if (e.kind === 'signature' && sent(e) && e.body && Array.isArray(e.body.ids) && e.body.ids.length && e.body.ids.every((id) => gone.has(id) || (id !== e.id && kinds.goneBefore && kinds.goneBefore(id)))) gone.add(e.id);
  return gone;
}

/** What lets something else go must stay itself: a step that arrives after its run's $done was let go would never go, and two devices would end with different logs (found by test).
 *  A run's steps are over when the run is ($done) and a later run of the same trigger is too. What a step sent out stays (places.mjs tells where copies went), and a model's prompt and answer; so do the run and the event it answered (worker.mjs) */
const KEEP_STEP = new Set(['send', 'model']);   // a step that sent something out; a model's prompt and answer, which a person may read
export function finishedSteps(steps, { ents, counted }) {
  const runs = new Map(), done = new Set(), last = new Map(), out = [];
  for (const e of ents) if (e.kind === 'auto-run' && counted.has(e.id) && e.body) runs.set(e.body.id, e);
  for (const s of steps) { const r = runs.get(s.body.run); if (r && s.body.node === '$done' && s.by === r.by) done.add(s.body.run); }   // only the runner says its run is over
  const key = (r) => `${r.by.split('.').slice(0, 2).join('.')}\u0000${r.body.triggerId || r.body.auto || r.body.id}`;
  for (const [id, r] of runs) if (done.has(id)) { const p = last.get(key(r)); if (!p || (r.body.ts || 0) >= (p.body.ts || 0)) last.set(key(r), r); }
  for (const s of steps) { const r = runs.get(s.body.run); if (r && s.by === r.by && done.has(s.body.run) && last.get(key(r)).body.id !== s.body.run && !KEEP_STEP.has(s.body.type) && s.body.node !== '$done') out.push(s.id); }
  return out;
}
