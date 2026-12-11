// contested-ui.mjs: the words and the HTML for places that two devices changed at once (contested.mjs finds them and writes the choice). Plain builders, like network-ui.mjs, so a test can read what a person would see.
// The rule for the words is the one there: say what can be done, not how it works underneath. Nothing here promises anything about privacy or safety, and "log" is the history.
//
// What the page needs to give it: the places (contested.mjs `reader`), and `settleContested(place, which, ownText)`, a function of the page that calls settle() and appends what it makes. The buttons call it with
// data attributes, never with text pasted into the markup, so a document with quotes or angle brackets in its name cannot break out of it.
//   onclick="settleContested(this.dataset.p, this.dataset.v)"                              a version, by its number
//   onclick="settleContested(this.dataset.p, 'own', this.parentNode.querySelector('textarea').value)"      words of the person's own
// The class names are the page's own (alert, note, card, tag, b, p, g, lrow); nothing here needs a style sheet of its own.

/** every sentence the person can read, in one place, so that a test can read all of it */
export const COPY = {
  title: 'Changed on two devices at once',
  intro: 'Two devices changed this at the same time, before either had seen the other\'s change. Both changes are kept. Until you choose, this page shows only one of them.',
  count: (n) => (n === 1 ? '1 place was changed on two devices at once' : `${n} places were changed on two devices at once`),
  here: { block: (doc) => (doc ? `In “${doc}”` : 'In a document'), cell: (table, field, row) => `In ${table || 'a table'}: ${field || 'a column'}, ${row || 'a row'}` },
  shown: 'Showing now',
  who: { here: 'You, on this device', window: 'You, in another window', other: 'Another device', unknown: 'A device' },
  joiner: ' and ',
  when: (ago) => (ago ? `, ${ago}` : ''),
  keep: 'Keep this one',
  own: 'Or write what it should say',
  ownHint: 'Type the words to keep',
  useOwn: 'Keep my words',
  empty: '(nothing)',
  editToo: 'Changing the words yourself also settles it.',
  history: 'The other versions stay in the history.',
  readOnly: 'This device can only look. To choose, open the space on a device that can make changes.',
  badge: (n) => (n === 1 ? '1 place changed on two devices at once' : `${n} places changed on two devices at once`),
};

// the words a sentence that takes some is tried with, by its name in COPY: one that has none here is an error, so that a sentence added to COPY cannot escape the lint
const SAMPLES = { count: [[1], [3]], 'here.block': [['A name'], ['']], 'here.cell': [['A table', 'A column', 'A row'], ['', '', '']], when: [['5 min ago'], ['']], badge: [[1], [3]] };
/** the sentences of COPY, with sample words where it takes some: what a test lints */
export function allWords() {
  const out = [];
  const walk = (v, path) => {
    if (typeof v === 'string') out.push(v);
    else if (typeof v === 'function') { if (!SAMPLES[path]) throw new Error(`the sentence "${path}" has no sample words to be checked with`); for (const args of SAMPLES[path]) out.push(v(...args)); }
    else if (v && typeof v === 'object') for (const k of Object.keys(v)) walk(v[k], path ? `${path}.${k}` : k);
  };
  walk(COPY, '');
  return out.filter((x) => x !== '');   // a sentence that says nothing for these words (no time to show) has nothing to read
}

const escape = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');   // regex-ok: escaping the characters markup uses, not reading language
const SHOW = 600;   // how much of one version is shown; the rest is cut with an ellipsis. A display limit typed in, not measured: it decides nothing about a clash
const cut = (s) => (s.length > SHOW ? `${s.slice(0, SHOW)}…` : s);
const fixed = (v) => (v === null || v === undefined || v === '' ? null : typeof v === 'string' ? v : JSON.stringify(v));

/** who wrote one version, in words: "You, on this device and Another device, 5 min ago" */
function whoLine(v, o) {
  const names = [], seen = new Set();
  for (const e of v.entries) {
    const w = typeof o.who === 'function' ? o.who(e) : null, label = w || COPY.who[e.who || 'unknown'] || COPY.who.unknown;
    if (!seen.has(label)) { seen.add(label); names.push(label); }
  }
  const at = Math.max(...v.entries.map((e) => e.at || 0)), ago = typeof o.ago === 'function' && at ? o.ago(at) : '';
  return names.join(COPY.joiner) + COPY.when(ago);
}

/**
 * one contested place: where it is, each version with who wrote it and when, a button to keep each, and (for words) a box for the person's own.
 *   o = { esc, ago(ts) -> '5 min ago', who(entry) -> a name or '' , canSettle: true }
 */
export function placeHtml(place, o = {}) {
  const esc = o.esc || escape, may = o.canSettle !== false;
  const where = place.kind === 'block' ? COPY.here.block(place.label.doc) : COPY.here.cell(place.label.table, place.label.field, place.label.row);
  const mine = (n) => `data-p="${esc(place.id)}" data-v="${n}"`;
  let h = `<div class="lrow" style="display:block;padding:8px 0" data-contested="${esc(place.id)}"><div class="note"><b>${esc(where)}</b></div>`;
  place.versions.forEach((v, n) => {
    const raw = place.kind === 'block' ? fixed(v.text) : fixed(v.value), words = raw === null ? COPY.empty : cut(raw);
    h += `<div class="card" style="margin:6px 0"><div class="note">${esc(whoLine(v, o))}${n === place.shown ? ` <span class="tag">${esc(COPY.shown)}</span>` : ''}</div>`
      + `<div style="white-space:pre-wrap;overflow-wrap:anywhere;margin:4px 0 8px">${esc(words)}</div>`
      + (may ? `<button class="b p" ${mine(n)} onclick="settleContested(this.dataset.p, this.dataset.v)">${esc(COPY.keep)}</button>` : '') + '</div>';
  });
  if (may && place.kind === 'block') {
    h += `<div style="margin-top:6px"><div class="note">${esc(COPY.own)}</div><textarea aria-label="${esc(COPY.ownHint)}" placeholder="${esc(COPY.ownHint)}" style="width:100%;min-height:64px;font:inherit;margin:4px 0"></textarea>`
      + `<button class="b" data-p="${esc(place.id)}" onclick="settleContested(this.dataset.p, 'own', this.parentNode.querySelector('textarea').value)">${esc(COPY.useOwn)}</button></div>`;
  }
  return h + '</div>';
}

/** the whole panel for a list of places: nothing at all when there are none */
export function contestedHtml(places, o = {}) {
  if (!places || !places.length) return '';
  const esc = o.esc || escape, may = o.canSettle !== false;
  return `<div class="alert" data-contested-panel="1"><b>${esc(COPY.count(places.length))}</b>`
    + `<div class="note" style="margin:4px 0 8px">${esc(COPY.intro)} ${esc(COPY.history)}${may ? ` ${esc(COPY.editToo)}` : ''}</div>`
    + places.map((p) => placeHtml(p, o)).join('')
    + (may ? '' : `<div class="note" style="margin-top:8px">${esc(COPY.readOnly)}</div>`) + '</div>';
}

/** a small line for somewhere that only counts them (the home screen, the side): '' when there are none */
export function badgeHtml(n, o = {}) {
  const esc = o.esc || escape;
  return n > 0 ? `<span class="tag" data-contested-count="${n}">${esc(COPY.badge(n))}</span>` : '';
}
