// untouched.mjs: NUL at Ground (untouched-PREREG.md). What the page is before she acts, measured: she looks at it a few times
// without touching it, and whatever differs between those looks is what it does on its own. Afterwards, only the rest counts.
// Two rules are taken from the suite's measuring door (Zenodotus organs/measure.js): no verdict without a ground, and the
// measure is tested on real changes, because one that cannot see them fails invisibly.

/** a look, taken in the page: for each visible element with words, a value or a state, [where it is, what it shows] */
export const LOOK = `(() => {
  const out = [], walk = (e, at) => {
    if (e.id === 'panelHost' || e.tagName === 'SCRIPT' || e.tagName === 'STYLE') return;
    const s = getComputedStyle(e);
    if (s.display === 'none' || s.visibility === 'hidden' || s.opacity === '0') return;
    const own = [...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join(' ').trim();
    const field = e.matches('input,textarea,select');
    const state = [field ? 'value:' + e.value : '', e.checked ? 'checked' : '', e.disabled ? 'disabled' : '', e.getAttribute('aria-expanded') || ''].filter(Boolean).join(';');
    if ((own || state || field) && e.getClientRects().length) out.push([at, e.tagName + '|' + own + '|' + state]);
    [...e.children].forEach((c, i) => walk(c, at + '/' + c.tagName + i));
  };
  walk(document.body, 'BODY');
  return out;
})()`;

/** looks of the untouched page -> the ground: what held still, and the places that did not */
export function groundOf(looks) {
  if (!looks?.length) throw new Error('no_ground: nothing was looked at before acting');
  const still = new Map(looks[0]), restless = new Set();
  for (const look of looks.slice(1)) {
    const now = new Map(look);
    for (const [at, shows] of still) if (now.get(at) !== shows) restless.add(at);
    for (const at of now.keys()) if (!still.has(at)) restless.add(at);
  }
  for (const at of restless) still.delete(at);
  return { still, restless };
}

/** -> { verdict: 'untouched' | 'changed', appeared, gone, differs } against a ground */
export function against(ground, look) {
  if (!ground?.still) throw new Error('no_ground: a change is only a change against what the page was before');
  const now = new Map(look), appeared = [], gone = [], differs = [];
  for (const [at, shows] of ground.still) { if (!now.has(at)) gone.push(shows); else if (now.get(at) !== shows) differs.push({ was: shows, is: now.get(at) }); }
  for (const [at, shows] of now) if (!ground.still.has(at) && !ground.restless.has(at)) appeared.push(shows);
  return { verdict: appeared.length || gone.length || differs.length ? 'changed' : 'untouched', appeared, gone, differs };
}

/** watch the page without touching it: `look` is async () => a look */
// the gaps are uneven on purpose: looks taken at a fixed interval cannot see anything that repeats in step with them
// (found on the first smoke run: a line cycling every 300 ms looked still to looks taken every 300 ms)
export async function watch(look, sleep, { gaps = [173, 311, 229, 419] } = {}) {   // five looks; the gaps are declared, typed
  const looks = [await look()];
  for (const gap of gaps) { await sleep(gap); looks.push(await look()); }
  return groundOf(looks);
}
