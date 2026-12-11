// witness-ui.mjs: what the Witness found (witness.mjs, `space.witness()`), in words a person reads. Plain builders, like network-ui.mjs, so a test can read them: nothing here touches a page.
//
// WHAT IT SAYS AND WHAT IT DOES NOT. It says where this device looked and did not find the newest changes of a device that sent them. It does not say who took them, or that anyone did, and it does not say
// that anything is wrong with what this device holds (it still holds what it read). It never says it is certain: a place may simply be slow to show what it was given. Words follow the rule of
// network-ui.mjs: say what we can do, not how it works, and no promise of anonymity, safety or security (the lint is in test/witness-ui.test.mjs, over allWords()).
//
// OTHER PEOPLE'S DEVICES. `lost` names writers, and a writer's name begins with a device id, which may be someone else's. `nameOf(writer)` says what to call it ('' when it is not one this person knows),
// and `show(writer)` may say not to list it at all, as syncmap.mjs's `only` does. With neither, a device is "another device".
export const COPY = {
  title: 'Changes that may be missing',
  oneGone: (who) => `The newest changes from ${who} are not in any place this device looked, though this device has been told they exist.`,
  manyGone: (n) => `The newest changes from ${n} devices are not in any place this device looked, though it has been told they exist.`,
  fromRead: 'This device saw them once.',
  fromHead: 'This device was told of them, and never saw them.',
  next: 'Open Foldbase on that device, so that it can put them back.',
  later: 'A place can be slow to show what it was given. If this stays, one of your places lost them.',
  another: 'another device',
  healed: (place, n) => `${place} was missing ${n === 1 ? 'one thing' : `${n} things`} and has ${n === 1 ? 'it' : 'them'} again.`,
  refused: (place) => `${place} would not take what it was missing.`,
  notChecked: 'This device could not ask every place just now, so it says nothing about what is missing.',
};

const plainHelpers = { esc: (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])) };

/** the lines to show for one witness state: [{ kind: 'lost' | 'healed' | 'unchecked', text, how? }] (nothing when all is well, and nothing is said about a pass that could not ask every place except that it could not) */
export function lines(state, { nameOf = () => '', show = () => true } = {}) {
  if (!state) return [];
  const out = [];
  if (!state.judged) { if (state.at) out.push({ kind: 'unchecked', text: COPY.notChecked }); }
  else {
    const lost = state.lost.filter((x) => show(x.writer));
    if (lost.length === 1) out.push({ kind: 'lost', text: COPY.oneGone(nameOf(lost[0].writer) || COPY.another), how: lost[0].from === 'head' ? COPY.fromHead : COPY.fromRead });
    else if (lost.length > 1) out.push({ kind: 'lost', text: COPY.manyGone(lost.length), how: lost.every((x) => x.from === 'head') ? COPY.fromHead : COPY.fromRead });
  }
  for (const x of state.healed || []) { out.push({ kind: 'healed', text: x.copied ? COPY.healed(x.place || COPY.another, x.copied) : COPY.refused(x.place || COPY.another) }); }
  return out;
}

/** the card: empty when there is nothing to say. `h` may bring the page's own `esc`. */
export function witnessHtml(state, opts = {}, h) {
  const { esc } = { ...plainHelpers, ...(h || {}) }, ls = lines(state, opts);
  if (!ls.length) return '';
  const lost = ls.some((l) => l.kind === 'lost');
  return `<div class="note ${lost ? 'wwarn' : ''}" style="margin:6px 0"><b>${esc(COPY.title)}</b>${ls.map((l) => `<div>${esc(l.text)}${l.how ? ` <small>${esc(l.how)}</small>` : ''}</div>`).join('')}${lost ? `<div><small>${esc(COPY.next)} ${esc(COPY.later)}</small></div>` : ''}</div>`;
}

/** every sentence a person can read here, for the lint (the ones that take a name or a number, with some) */
export function allWords() {
  const out = Object.values(COPY).filter((v) => typeof v === 'string');
  out.push(COPY.oneGone('this device'), COPY.manyGone(2), COPY.healed('this place', 1), COPY.healed('this place', 3), COPY.refused('this place'));
  return out;
}
