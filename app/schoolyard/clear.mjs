// clear.mjs: NUL at Figure (clear-PREREG.md). Does the thing she made clear its ground? A name being visible says it exists;
// only a name visible more times than before she acted says she put it there. Fed by NUL at Ground: the look before acting.

/** in the page: how many times `words` can be seen outside the form and outside the harness's own panel */
export const count = (words) => `(() => {
  const want = ${JSON.stringify(String(words))}.toLocaleLowerCase();
  let n = 0;
  const walk = (e) => {
    if (e.id === 'panelHost' || e.id === 'stage' || e.tagName === 'SCRIPT' || e.tagName === 'STYLE') return;
    const s = getComputedStyle(e);
    if (s.display === 'none' || s.visibility === 'hidden' || s.opacity === '0') return;
    for (const c of e.childNodes) if (c.nodeType === 3 && c.textContent.toLocaleLowerCase().includes(want) && e.getClientRects().length) n++;
    for (const c of e.children) walk(c);
  };
  walk(document.body);
  return n;
})()`;

/** before, after: how many times the name was visible -> 'established' | 'below_ground' | 'no_presence' */
export function clears(before, after) {
  if (!Number.isInteger(before)) throw new Error('no_ground: nothing was counted before she acted');
  if (after === 0) return 'no_presence';
  return after > before ? 'established' : 'below_ground';
}

/** in the page: how many times `words` can be seen in a column that has one of `days` at its head. The formal cause
 *  (causes-PREREG.md): a saved event is a block on a day, so a message that says its name is not one. */
export const formed = (words, days) => `(() => {
  const want = ${JSON.stringify(String(words))}.toLocaleLowerCase(), days = new Set(${JSON.stringify(days)});
  let n = 0;
  const walk = (e, inDay) => {
    if (e.id === 'panelHost' || e.id === 'stage' || e.tagName === 'SCRIPT' || e.tagName === 'STYLE') return;
    const s = getComputedStyle(e);
    if (s.display === 'none' || s.visibility === 'hidden' || s.opacity === '0') return;
    const here = inDay || days.has(e.firstElementChild?.textContent?.trim());
    if (here) for (const c of e.childNodes) if (c.nodeType === 3 && c.textContent.toLocaleLowerCase().includes(want) && e.getClientRects().length) n++;
    for (const c of e.children) walk(c, here);
  };
  walk(document.body, false);
  return n;
})()`;
