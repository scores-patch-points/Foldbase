// sleep.mjs: the consolidation pass, run between rounds. It reads the experience log and induces
// LESSONS from it - one referent (a concept) at a time - then keeps them in the same log:
//   - a control that worked for a concept on more than one site, or many times, becomes a lesson
//     (the concept's own line, applied on any site that has no line of its own yet);
//   - a concept with several controls that worked leads with the strongest; the others are not rejected,
//     since a control that reached the goal is not wrong for being seen less;
//   - a control rejected on every site that tried it, with no success, is rejected for the concept everywhere.
// Strength is counts, not weights: every confirmation adds one. Nothing is ever deleted - a later
// line supersedes an earlier one, and the strongest reading wins when the log is read.
//
//   node app/schoolyard/sleep.mjs [hints file]      prints what it induced

import fs from 'node:fs';
import { createRequire } from 'node:module';

const { idOf, conceptOf } = createRequire(import.meta.url)('../../desktop/drive-agent.cjs');   // one naming of controls and of concepts

const siteOf = (goal) => String(goal || '').includes(' :: ') ? String(goal).split(' :: ')[0] : '';

/** read the log into what was tried: Map<concept, { wins: Map<control, {sites:Set, n}>, losses: Map<control, {sites:Set, n}> }> */
export function experiences(lines) {
  const out = new Map();
  const slot = (c) => { if (!out.has(c)) out.set(c, { wins: new Map(), losses: new Map() }); return out.get(c); };
  const add = (map, control, site) => { const t = idOf(control); if (!t) return; const x = map.get(t) || { sites: new Set(), n: 0, control: { text: control.text || control.aria, ...(control.where && control.where !== 'page' ? { where: control.where } : {}) } }; x.n++; x.sites.add(site); map.set(t, x); };
  for (const x of lines) {
    if (!x || !x.control) continue;
    const concept = x.concept || conceptOf(String(x.goal || '').split(' :: ').pop()), site = siteOf(x.goal);
    if (x.lesson || x.kind) continue;   // what sleep itself wrote is not a new experience
    add(x.rejected ? slot(concept).losses : slot(concept).wins, x.control, site);
  }
  return out;
}

/** induce lessons from experiences: [{ concept, control, strength, sites, kind: 'lesson' | 'reject' }] */
export function induce(exp) {
  const out = [];
  for (const [concept, { wins, losses }] of exp) {
    const ranked = [...wins].sort((a, b) => b[1].n - a[1].n || b[1].sites.size - a[1].sites.size);
    if (ranked.length) {
      const [control, x] = ranked[0];
      // a lesson needs more than one sighting: the same control twice, or on two sites
      if (x.n >= 2 || x.sites.size >= 2) out.push({ concept, control: x.control, strength: x.n + x.sites.size, sites: [...x.sites], kind: 'lesson' });
      // the others also worked (another site's name for the same thing): being seen less is not being wrong, so they are left alone
    }
    for (const [control, y] of losses) if (!wins.has(control) && y.n >= 2) out.push({ concept, control: y.control, strength: y.n, sites: [...y.sites], kind: 'reject' });
  }
  return out;
}

/** read the log file, induce, append the lessons, and say what happened. Strength is accumulated on read, never rewritten. */
export function sleep(file, fsLike = fs) {
  let raw = ''; try { raw = fsLike.readFileSync(file, 'utf8'); } catch { return { lessons: [], rejects: [], lines: 0 }; }
  const lines = raw.split('\n').filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
  const found = induce(experiences(lines)), lessons = found.filter((x) => x.kind === 'lesson'), rejects = found.filter((x) => x.kind === 'reject');
  // said once: what an earlier sleep wrote is not written again while nothing has been tried on that concept since (slept twice over one log, the second adds nothing)
  const told = (x) => JSON.stringify([x.kind, x.control, x.strength, x.sites]), since = new Map();
  for (const l of lines) { if (!l?.control) continue; const c = l.concept || conceptOf(String(l.goal || '').split(' :: ').pop()); if (l.lesson || l.kind) (since.get(c) ?? since.set(c, new Set()).get(c)).add(told(l)); else since.delete(c); }
  const fresh = found.filter((x) => !since.get(x.concept)?.has(told(x)));
  for (const x of fresh) fsLike.appendFileSync(file, JSON.stringify({ ...x, goal: `${x.sites[0] || ''} :: ${x.concept}`, rejected: x.kind === 'reject', at: new Date().toISOString() }) + '\n');
  return { lessons, rejects, lines: lines.length, wrote: fresh.length };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const file = process.argv[2] || `${process.env.HOME}/.foldbase/schoolyard-hints.jsonl`;
  const r = sleep(file);
  console.log(`slept over ${r.lines} lines of experience:`);
  for (const x of r.lessons) console.log(`  lesson  ${x.concept} -> ${JSON.stringify(x.control.text)}  strength ${x.strength}  from ${x.sites.join(', ')}`);
  for (const x of r.rejects) console.log(`  reject  ${x.concept} x ${JSON.stringify(x.control.text)}  (${x.strength})`);
}
