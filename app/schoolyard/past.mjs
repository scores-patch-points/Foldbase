// past.mjs: what Prentice has done before, as beliefs she can consult. Penelope's test judges; nothing here does.
import { home } from './env.mjs';
import fs from 'node:fs';

const PEN = `${home('PENELOPE_ORGANS', 'the penelope organs folder')}/`.replace('//', '/');
home('PHAROS_LIB', 'the pharos library log.mjs writes through');   // Penelope's organs read it from the environment too
if (!fs.existsSync(`${PEN}beliefs.mjs`)) throw new Error(`penelope_absent: ${PEN}`);
const { judge } = await import(`${PEN}beliefs.mjs`);

/** -> [{ button, state, affirm, deny }] : "pressing this saves", from the steps in `file` */
export function buttonBeliefs(file) {
  return [...buttonOutcomes(file)].map(([button, pages]) => ({ button, ...weigh(pages) }));
}

/** Map page -> polarity, judged */
export function weigh(pages) {
  const list = [...pages].map(([page, polarity]) => ({ source: `page${page}`, polarity }));
  return { state: judge(list).state, affirm: list.filter((x) => x.polarity === 'affirm').length, deny: list.filter((x) => x.polarity === 'deny').length };
}

/** Map button -> (page -> affirm | deny) */
export function buttonOutcomes(file) {
  const said = new Map();   // button -> page -> affirm | deny
  const lines = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  let stored = 0, seed = null;
  for (const s of lines) {
    if (s.seed !== seed) { seed = s.seed; stored = 0; }
    if (s.step !== 'press' || !s.did) continue;
    const saved = s.showed.stored > stored, closedWithNothing = !saved && s.showed.open === false;
    stored = s.showed.stored;
    if (!saved && !closedWithNothing) continue;   // the window stayed: it says nothing yet
    (said.get(s.did) ?? said.set(s.did, new Map()).get(s.did)).set(seed, saved ? 'affirm' : 'deny');
  }
  return said;
}

/** -> Map "part|label" -> state : "this box takes that part", from events she saw after saving. Never the answer key. */
export function boxBeliefs(files) {
  const said = new Map();   // part|label -> page -> affirm | deny
  for (const file of files) for (const line of fs.readFileSync(file, 'utf8').split('\n').filter(Boolean)) {
    const r = JSON.parse(line);
    if (r.arm === 'shuffled') continue;
    for (const [part, box] of Object.entries(r.used || {})) {
      if (r.seen?.[part] === undefined) continue;
      const key = `${part}|${box.split('|')[0]}`;
      (said.get(key) ?? said.set(key, new Map()).get(key)).set(`${r.arm}:${r.seed}`, r.seen[part] ? 'affirm' : 'deny');
    }
  }
  return new Map([...said].map(([key, pages]) => [key, judge([...pages].map(([source, polarity]) => ({ source, polarity }))).state]));
}

/** the ground she stands on when choosing a box: a box held to take the part is taken; one refused is not considered */
export function groundedBox(beliefs, otherwise) {
  return async (part, fields) => {
    const state = (f) => beliefs.get(`${part}|${f.label}`);
    const held = fields.find((f) => state(f) === 'held');
    return held || otherwise(part, fields.filter((f) => state(f) !== 'refused'));
  };
}
