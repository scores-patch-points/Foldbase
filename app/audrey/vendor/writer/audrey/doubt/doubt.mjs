// The honest judge. Is the cheapest program that fits the examples an OFFER ("done") or only a GUESS ("it fits what I was
// shown; I do not trust it")? An offer explains: it is shorter than the answers written out; chance does not do as well;
// and no program about as short says otherwise on a new input. Anything else comes with what is lacking (lacking.mjs) and
// the input whose answer would settle it. No model, no clock, no chance beyond the seed.
import { BAD, bits, fresh, run, typeFrom, valueBits } from '../tongue/tongue.mjs';
import { bare, deepestVoid, meets, same, worstPart } from './lacking.mjs';

export { bare, deepestVoid, meets, settle, standIn, worstPart } from './lacking.mjs';
const round = (x) => (Number.isFinite(x) ? Number(x.toFixed(3)) : null);

/** How the answers of some programs to one input fall apart. Only answers count; giving none is not another answer. */
const groupsOf = (answers) => { const gs = []; for (const a of answers) { if (a === BAD) continue; const g = gs.find((x) => same(x.said, a)); if (g) g.times++; else gs.push({ said: a, times: 1 }); } return gs; };
const evenness = (gs) => { const n = gs.reduce((s, g) => s + g.times, 0); return -gs.reduce((s, g) => s + (g.times / n) * Math.log2(g.times / n), 0) || 0; };
/** the input on which these programs part most evenly; null if they never do */
function parting(inputs, table) {
  let best = null;
  inputs.forEach((args, k) => { const gs = groupsOf(table.map((row) => row[k])); if (gs.length < 2) return; const e = evenness(gs); if (!best || e > best.e + 1e-12) best = { e, args, gs }; });
  return best && { args: best.args, answers: best.gs.map((g) => g.said) };
}

/** grown: what `grow.solve` gave. margin: bits. -> { status, program, lacking, ask, why }
 *  why: { bits, answers, explains, chance, rivals, words }. lacking: null for an offer, else { void, bare, ... }. */
export function judge(fn, grown, { lib, margin = 0, seed = 7, helpers = {} } = {}) {
  const fits = [...(grown.fits ?? [])].map((f, i) => ({ ...f, i })).sort((a, b) => a.bits - b.bits || a.i - b.i);
  const inputs = fresh(fn, seed), on = (f) => inputs.map((args) => run(f.program, { p: args }, lib, helpers));
  const answers = valueBits(fn.visible.map((c) => c.want));
  if (!fits.length) {
    return { status: 'none', program: null, lacking: deepestVoid(grown.voids, fn, { lib, helpers }), ask: inputs.length ? { args: inputs[0], answers: [] } : null,
      why: { bits: null, answers: round(answers), explains: false, chance: false, rivals: 0, words: 'nothing she built fits the examples' } };
  }
  const best = fits[0], own = bits({ ...best.program, params: best.program.params.map(typeFrom), ret: typeFrom(best.program.ret) }, lib, null, { helpers });
  const near = fits.filter((f) => f.bits <= best.bits + margin + 1e-9), table = near.map(on);
  const explains = own + margin <= answers;
  // undefined means nobody looked, which is no reason to trust it; null means looked, and none fits
  const chance = grown.shuffleBits === undefined || (grown.shuffleBits !== null && grown.shuffleBits <= best.bits + 1e-9);
  const rivals = table.slice(1).filter((row) => row.some((a, k) => a !== BAD && table[0][k] !== BAD && !same(a, table[0][k]))).length;
  const words = [explains ? null : `it takes ${own.toFixed(1)} bits to say and the answers take ${answers.toFixed(1)}${margin ? `, and ${margin} are asked for on top` : ''}: it explains nothing`,
    !chance ? null : grown.shuffleBits === undefined ? 'whether chance does as well was not looked up' : 'a program as short fits the same answers in the wrong order',
    rivals ? `${rivals} other program${rivals > 1 ? 's' : ''} about as short say${rivals > 1 ? '' : 's'} otherwise on a new input` : null].filter(Boolean);
  const why = { bits: round(own), answers: round(answers), explains, chance: !chance, rivals, words: words.join('; ') || 'it explains the examples, chance does not do as well, and nothing as short says otherwise' };
  if (!words.length) return { status: 'offer', program: best.program, lacking: null, ask: null, why };
  let lacking = worstPart(best.program, fn, { lib, helpers });
  if (!lacking.bare && !meets(lacking.void, fn, { lib, helpers }).ok) lacking = bare(fn);
  const ask = parting(inputs, table) ?? parting(inputs, fits.slice(0, 40).map(on)) ?? (inputs.length ? { args: inputs[0], answers: groupsOf([table[0][0]]).map((g) => g.said) } : null);
  return { status: 'guess', program: best.program, lacking, ask, why };
}
