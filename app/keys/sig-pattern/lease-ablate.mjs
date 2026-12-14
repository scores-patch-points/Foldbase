// lease-ablate.mjs: which of the things an outside agent was given actually made a difference to what it did? SIG·Pattern: it keeps a record of what a pattern of use turned on, so the owner can close the rest.
//
// THE QUESTION, IN BATESON'S TERMS: a difference is information only if it makes a difference. A field the owner opened (free text, the part most likely to hold a name) made a difference to a task if the task's OUTCOME is
// different when the field is withheld. If it is not, nothing the agent did turned on it, and a lease that still opens it gives away what bought nothing.
//
// HOW (a measured procedure, no typed-in line):
//   1. Run the task `replicates` times with everything open. Each key of the outcome that is the same in every run is STABLE; one that varies is NOISY (the baseline's own variation is the null: what a run differs by
//      when nothing was changed).
//   2. Withhold the units one at a time, in sorted order, KEEPING each one withheld if the outcome is unchanged with it and everything withheld before it. So what is proposed is tested together, not one at a time: two fields
//      that each stand in for the other are not both dropped. The result is a sufficient narrowing, not the smallest: another order could close a different set.
//   3. A unit is CLOSED only if every STABLE key is unchanged with it and everything before it withheld; if a stable key moved, the unit is NEEDED and stays open. A NOISY key is NOT tested: with a few replicates its
//      variation cannot be told from an effect (a counter takes a new value on every run), so it is left out of the verdict and LISTED in the result (`noisy`). The closure holds for the stable keys only; make the
//      outcome steadier (drop the timestamp, round the reading) if a noisy key is what the owner cares about. If EVERY key is noisy nothing is closed. Nothing is closed that was not shown to make no difference.
//   The count of replicates is a BUDGET, not a line: the claim is "unchanged in every replicate", so more replicates only make it stricter. It is at least 2 because one run cannot show a variation. The result says how many
//   runs it cost and how many replicates stood behind each answer.
//
// WHAT IT DOES NOT CLAIM (typed gaps):
//   - NO EVIDENCE IS NOT NO DIFFERENCE. A field that matters only on a task the battery did not run reads as closable. `run` must be the whole battery the lease is for, and the answer holds for that battery.
//   - THE OUTCOME IS THE OWNER'S STAKE. What counts as the task's result (the rows chosen, the numbers reported, the checks passed) is what the owner says the agent is for; it is passed in, not guessed. This does not
//     grade an agent's prose: an outcome that is a string is language, which the reader reads (nexus rule 8), so a string is refused unless the key is declared an identifier (`exact`) and compared as one, never read.
//   - IT ONLY TIGHTENS. It proposes the fields and files to close; `narrowFrom` turns that into a narrower lease (agent-lease.mjs `narrow`), which cannot open anything the lease did not. Widening is the owner's grant.
//   - IT RUNS THE TASK AGAIN. Against a provider that is not the person's own, each run sends data out again: run it on a recorded trace or a local model, or accept that cost. Not decided here.
//   - NOT WIRED to any door or screen. It is a measurement a person or a script runs.
import { narrow } from '../def-pattern/agent-lease.mjs';

export class AblateError extends Error { constructor(code, message) { super(message); this.name = 'AblateError'; this.code = code; } }
const fail = (code, message) => { throw new AblateError(code, message); };

const canon = (v) => (v && typeof v === 'object' ? (Array.isArray(v) ? `[${v.map(canon).join(',')}]` : `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canon(v[k])}`).join(',')}}`) : JSON.stringify(v) ?? 'undefined');
const scalarOk = (v) => v === null || typeof v === 'number' || typeof v === 'boolean' || v === undefined;

/** an outcome: a plain object whose values are numbers, booleans, null, or lists and objects of those. A string value is language and is refused, unless its key is declared an identifier. */
function checked(outcome, exact) {
  if (!outcome || typeof outcome !== 'object' || Array.isArray(outcome)) fail('OUTCOME', 'the outcome of a run is a plain object of what the task produced');
  const walk = (v, key, top) => {
    if (typeof v === 'string') { if (top && exact.has(key)) return; fail('READER', `the outcome key "${key}" holds a string: that is language, and only the reader reads language. Pass what it produced instead (a number, a choice, a count), or name the key in \`exact\` if it holds an identifier compared exactly`); }
    if (Array.isArray(v)) { for (const x of v) walk(x, key, false); return; }
    if (v && typeof v === 'object') { for (const k of Object.keys(v)) walk(v[k], key, false); return; }
    if (!scalarOk(v) && typeof v !== 'string') fail('OUTCOME', `the outcome key "${key}" holds something that is not data`);
  };
  for (const k of Object.keys(outcome)) walk(outcome[k], k, true);
  return outcome;
}
const seen = (runs) => { const m = new Map(); for (const o of runs) for (const k of Object.keys(o)) { (m.get(k) || m.set(k, new Set()).get(k)).add(canon(o[k])); } for (const o of runs) for (const k of m.keys()) if (!(k in o)) m.get(k).add('undefined'); return m; };
const sameSet = (a, b) => a.size === b.size && [...a].every((x) => b.has(x));

/**
 * `units`: what could be closed, as strings (a lease's `unitsOf`). `run(opened)`: the task, given the units left open, returning its outcome (async ok). `replicates`: runs per condition, at least 2. `exact`: outcome keys that hold identifiers.
 * -> { replicates, runs, stable, noisy, steps: [{ unit, verdict: 'closed'|'needed', changed }], close, keep, why }. `noisy` is what was NOT tested.
 */
export async function ablate({ units, run, replicates, exact = [] } = {}) {
  if (!Array.isArray(units) || units.some((u) => typeof u !== 'string' || !u) || new Set(units).size !== units.length) fail('UNITS', 'units are a list of distinct names');
  if (typeof run !== 'function') fail('RUN', 'pass the task as run(opened) -> outcome');
  if (!Number.isInteger(replicates) || replicates < 2) fail('REPLICATES', 'at least 2 replicates: one run cannot show how much a run varies on its own');
  const ex = new Set(exact); let runs = 0;
  const batch = async (opened) => { const out = []; for (let i = 0; i < replicates; i++) { runs++; out.push(checked(await run([...opened]), ex)); } return seen(out); };
  const sorted = [...units].sort();
  const base = await batch(sorted);
  const stable = [...base].filter(([, v]) => v.size === 1).map(([k]) => k).sort(), noisy = [...base].filter(([, v]) => v.size > 1).map(([k]) => k).sort();
  const steps = [], close = [], keep = [];
  if (!stable.length) {
    for (const unit of sorted) { steps.push({ unit, verdict: 'needed', changed: [] }); keep.push(unit); }
    return { replicates, runs, stable, noisy, steps, close, keep, why: noisy.length ? 'every key of the outcome varies between runs with nothing changed, so no difference can be told from that variation' : 'the outcome has no keys' };
  }
  const withheld = new Set();
  for (const unit of sorted) {
    const trial = new Set(withheld).add(unit), after = await batch(sorted.filter((u) => !trial.has(u)));
    const changed = stable.filter((k) => !(after.has(k) && sameSet(after.get(k), base.get(k))));
    if (changed.length) { steps.push({ unit, verdict: 'needed', changed }); keep.push(unit); }
    else { steps.push({ unit, verdict: 'closed', changed: [] }); close.push(unit); withheld.add(unit); }
  }
  return { replicates, runs, stable, noisy, steps, close, keep, why: close.length ? `the stable keys were unchanged with these withheld together${noisy.length ? `; ${noisy.length} noisy key(s) were not tested` : ''}` : 'every unit made a difference on a stable key' };
}

export const FIELD = 'field:', FILE = 'file:';
/** the units of a lease: each field and file it opens, prefixed so a field and a file of one name are not mixed up */
export const unitsOf = (lease) => [...lease.open.fields.map((f) => FIELD + f), ...lease.open.files.map((p) => FILE + p)];

/** the narrower lease an ablation proposes: what it closed is no longer open. Returns { lease, ends } (agent-lease.mjs `narrow`), or null if it closed nothing. It can only tighten. */
export function narrowFrom(lease, result, { now } = {}) {
  const gone = new Set(result.close);
  if (!gone.size) return null;
  return narrow(lease, { fields: lease.open.fields.filter((f) => !gone.has(FIELD + f)), files: lease.open.files.filter((p) => !gone.has(FILE + p)), ...(now === undefined ? {} : { now }), why: `narrowed: ${result.close.length} closed, outcome unchanged in ${result.replicates} replicates` });
}
