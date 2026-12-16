// custody.mjs: a belief rests on perceptions with a chain of custody (PLAN.md). A perception is her own look at the thing
// made (the opened event, read field by field). It counts only if it points at the expectation she wrote before acting,
// that expectation has the act that put the value in the box, and the run is the one named. A belief is about a referent
// (what a box names, read through the marks of its label), never about how the label is spelt.
import { weigh } from './past.mjs';

const FIELD = { name: 'title', place: 'where', guest: 'guests' };   // the names the event window gives its fields
/** after the new event was opened and read: one perception for each part she put somewhere, tied to its expectation */
export function perceive({ cube, did, text, event, seen }) {
  const lines = String(text || '').split('\n');
  for (const [part, link] of Object.entries(did.chain || {})) {
    if (!FIELD[part] || !text) continue;
    const line = lines.find((l) => l.toLocaleLowerCase().startsWith(FIELD[part])) || '';
    cube.check(link.def, { part, method: 'opened-event', referent: { event, part, box: link.box }, perceived: line.split(': ').slice(1).join(': ').trim(), right: !!seen?.[part] }, 'Figure');
  }
}

/** -> { perceptions: [{ source, part, box, placeholder, right }], dropped: { reason: count } } from the log, chained ones only */
export function chains(log, run) {
  const h = log.open('default', { writer: 'prentice' });
  const all = log.recent(h, { kinds: ['prentice-def-figure', 'prentice-con-figure', 'prentice-eva-figure'] }).filter((e) => String(e.addr).startsWith(`run:${run}:`));
  const at = (e) => Number(String(e.addr).split(':').pop());
  const byId = new Map(all.map((e) => [e.id, e]));
  const out = [], dropped = {};
  const drop = (why) => { dropped[why] = (dropped[why] || 0) + 1; };
  for (const e of all.filter((x) => x.kind === 'prentice-eva-figure' && x.body?.method === 'opened-event')) {
    const def = byId.get(e.of?.[0]);
    if (!def) { drop('no expectation'); continue; }
    if (def.body?.part !== e.body.part) { drop('expectation is about another part'); continue; }
    const con = all.find((c) => c.kind === 'prentice-con-figure' && at(c) > at(def) && at(c) < at(e) && c.body?.box === def.body.box && c.body?.part === def.body.part && c.body?.took && c.body?.value === def.body.holds);
    if (!con) { drop('no act between'); continue; }
    out.push({ source: e.id, event: e.body.referent?.event || '', n: at(e), part: e.body.part, box: def.body.box, placeholder: def.body.placeholder || '', right: !!e.body.right });
  }
  return { perceptions: out, dropped };
}

/** -> Map "part|key" -> state (the ground she stands on), with .sources (the perceptions each rests on) and .changes: what each
 *  perception did to the ground, in order [{ key, from, to, figure }] (the Pattern: the change a figure made to the next ground).
 *  keysOf(perception) says what the claim is about (the label, or the marks it names). */
export function beliefs(perceptions, keysOf, { scramble = null } = {}) {
  const ordered = [...perceptions].sort((a, b) => a.n - b.n);
  let rights = ordered.map((p) => p.right);
  if (scramble) { rights = [...rights]; for (let i = rights.length - 1; i > 0; i--) { const j = Math.floor(scramble() * (i + 1)); [rights[i], rights[j]] = [rights[j], rights[i]]; } }
  const said = new Map(), state = new Map(), changes = [];
  ordered.forEach((p, i) => {
    for (const k of keysOf(p)) {
      const key = `${p.part}|${k}`, pages = said.get(key) ?? said.set(key, new Map()).get(key);
      pages.set(p.source, rights[i] ? 'affirm' : 'deny');
      const to = weigh(pages).state, from = state.get(key) ?? null;
      if (to !== from) changes.push({ key, from, to, figure: p.source });
      state.set(key, to);
    }
  });
  const states = new Map(state);
  states.sources = new Map([...said].map(([key, pages]) => [key, [...pages.keys()]]));
  states.changes = changes;
  return states;
}

/** the ground she is about to stand on, and how each perception changed it, written to the log: a settled claim is Ground
 *  (it points at the perceptions it rests on); each change is a Pattern (it points at the figure that made it) */
export function keepBeliefs(cube, states, arm) {
  let n = 0;
  for (const [key, state] of states) if (state === 'held' || state === 'refused') { cube.record('DEF', { claim: key, state, arm }, 'Ground', states.sources.get(key) || []); n++; }
  for (const c of states.changes || []) cube.record('REC', { claim: c.key, from: c.from, to: c.to, arm }, 'Pattern', [c.figure]);
  return n;
}

/** choose a box by the marks its label names: a mark held to belong to the part counts for the box, one refused counts against.
 *  The box with the most and nothing against wins alone; boxes with more against than for are left out; else `otherwise`. */
export function standOnMarks(states, marksOf, otherwise) {
  return async (part, fields) => {
    const score = (f) => [...marksOf(f)].reduce((n, m) => n + (states.get(`${part}|${m}`) === 'held' ? 1 : states.get(`${part}|${m}`) === 'refused' ? -1 : 0), 0);
    const scores = fields.map(score), top = Math.max(...scores, 0);
    if (top > 0 && scores.filter((s) => s === top).length === 1) return fields[scores.indexOf(top)];
    return otherwise(part, fields.filter((_f, i) => scores[i] >= 0));
  };
}
