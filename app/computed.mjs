// computed.mjs: an entry whose content is COMPUTED says from what and by which version, so another device can make it again and compare.
// The pharos log already carries it: `of` is the entries it was computed from, `basis` names the recipe and the version, and the entry's id
// is a hash over all of that and the content, so none of it can be changed afterwards. STAGED FOR LAUNCH: nothing in the app writes or reads these yet.
// A recipe is a pure function of the input entries: no clock, no randomness, no network, no device settings. What is typed, or said by a model
// that does not repeat itself, cannot be remade and is not for this.
// What 'checked' means: these inputs, through this version's recipe, give this content. It does not say who ran it or on what.
import * as core from './vendor/pharos/core.mjs';

const inputsOf = (ids, byId) => ids.map((id) => byId.get(id));
const byIdOf = (h) => new Map(core.entries(h).map((e) => [e.id, e]));

/** weave the result of `recipe` over the entries `of` */
export function weaveComputed(h, { cell, kind, addr, of, recipe, recipes, version }) {
  const run = recipes[recipe], inputs = inputsOf([...new Set(of)].sort(), byIdOf(h));
  if (!run || inputs.some((e) => !e)) throw new Error(run ? 'an input is not here' : `no recipe ${recipe}`);
  return core.weave(h, { cell, kind, addr, of, basis: { computed: { recipe, version } }, body: run(inputs) });
}

/** 'checked' remade here and the same; 'wrong' remade and different, or not the entry its id names; 'claimed' says a version this device is not running,
 *  so it was not remade; 'unknown' says nothing about how it was made, or its inputs are not here. */
export function checkComputed(h, entry, { recipes, version }) {
  if (core.entryId(entry) !== entry.id) return 'wrong';
  const c = entry.basis && entry.basis.computed;
  if (!c) return 'unknown';
  if (c.version !== version || !Object.hasOwn(recipes, c.recipe)) return 'claimed';
  const inputs = inputsOf(entry.of, byIdOf(h));
  if (inputs.some((e) => !e)) return 'unknown';
  try { return core.canonical(recipes[c.recipe](inputs)) === core.canonical(entry.body) ? 'checked' : 'wrong'; } catch { return 'wrong'; }
}
