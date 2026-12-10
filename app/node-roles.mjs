// node-roles.mjs: every job a device can have in a network, read off the cube (vendor/pharos/cells.json: 9 operators x 3 grains = 27 cells), and the named roles built from those jobs.
//
// WHAT IS DERIVED AND WHAT IS WRITTEN
//   Derived from the cube, never typed: for each of the 27 jobs, what it works on (the domain: Existence, Structure or Interpretation) and whether it needs the key. Interpretation always does: to
//   read what a thing MEANS you must be able to open it. Existence and Structure do NOT, but only while the job is done on the locked PIECES a place holds (hold, carry, cut, count them). Done on the
//   ENTRIES inside them (join two networks, map who is linked to whom) they need the key too. A role says which of the two it works on, and its need for the key is the strictest of that and its jobs.
//   (The first version of this rule said the third column alone was the line. The network joiner falsified it: all its jobs are Structure, and it must read entries.)
//   Written: a plain-words line for each job, whether it is built (with where to look, which the test checks still exists), whether it must be reachable by others, and which roles are made of which jobs.
//
// WHAT THE CUBE TEACHES, IN ONE LINE EACH
//   - A device that only holds, carries, cuts or counts locked PIECES (a dead drop, a personal copy, a courier, a go-between, an eraser) is a blind role: it can be anyone's computer or a company's cloud.
//     Anything that reads what is inside (rules, who vouches, who re-locks, who is linked to whom) is for members only. That is the line between a dead drop and a server: the server is a dead drop that also vouches.
//   - The rows say how: Differentiate cuts, Relate carries, Generate makes. The grains say how much: Ground is the whole space, Figure is one thing, Pattern is the whole group.
//   - The jobs nobody holds are the ones that leave a hole. Tested in test/gmail-falsify.test.mjs: nothing checks that the places agree (EVA·Pattern), so a missing NEWEST piece cannot be seen.
//   - A blind courier carries only between places that name things alike (Structure·Ground needs the names): two Google accounts name them differently, so only a member can carry between them.
import { STATE, DUTY_WORDS, DUTY_FACTS, ROLE_FACTS } from './node-roles-data.mjs';

export const DOMAINS = { Existence: 'names, sizes and times', Structure: 'which pieces belong together and where they go', Interpretation: 'what a thing means' };
export const needsKey = (domain) => domain === 'Interpretation';   // derived: the one rule

/** the 27 jobs, each with what the cube says about it and what is written about it here */
export function duties(cells) {
  const out = (cells.cells || cells).map((c) => {
    const w = DUTY_WORDS[c.id], f = DUTY_FACTS[c.id];
    if (!w || !f) throw new Error(`no words or facts for the cube cell ${c.id}`);
    return { id: c.id, op: c.op, grain: c.grain, mode: c.mode, domain: c.domain, terrain: c.terrain, stance: c.stance, sees: DOMAINS[c.domain], needsKey: needsKey(c.domain), name: w[0], says: w[1], ...f };
  });
  for (const id of [...Object.keys(DUTY_WORDS), ...Object.keys(DUTY_FACTS)]) if (!out.some((d) => d.id === id)) throw new Error(`${id} is not a cell of the cube`);
  return out;
}

const WORST = { built: 0, partly: 1, gap: 2 };
/** the roles: a role is a set of jobs, and everything else about it follows from them */
export function roles(cells) {
  const all = duties(cells), byId = new Map(all.map((d) => [d.id, d]));
  return Object.entries(ROLE_FACTS).map(([id, r]) => {
    const jobs = r.duties.map((d) => { const x = byId.get(d); if (!x) throw new Error(`role ${id} names ${d}, which is not a cell`); return x; });
    const worst = jobs.reduce((s, j) => (WORST[j.state] > WORST[s] ? j.state : s), 'built');
    const state = r.capped && WORST[r.capped] > WORST[worst] ? r.capped : worst;
    if (r.on !== 'pieces' && r.on !== 'entries') throw new Error(`role ${id} must say what it works on: pieces or entries`);
    return { id, name: r.name, says: r.says, duties: r.duties, on: r.on, needsKey: r.on === 'entries' || jobs.some((j) => j.needsKey), founderOnly: jobs.some((j) => j.by === 'founder'), reach: r.reach, state, ...(r.capped && r.capped === state && state !== worst ? { why: r.why } : {}), ...(r.today ? { today: r.today } : {}) };
  });
}

/** which cells no role uses (there should be none) and which jobs are not built */
export function holes(cells) {
  const all = duties(cells), used = new Set(roles(cells).flatMap((r) => r.duties));
  return { unused: all.filter((d) => !used.has(d.id)).map((d) => d.id), notBuilt: all.filter((d) => d.state !== 'built').map((d) => ({ id: d.id, state: d.state, name: d.name })) };
}
export { STATE };
