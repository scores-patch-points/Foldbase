// link-rank.mjs: the one ranking of links, shared by both no-model pickers. A link is what it says and where it goes.
// `said` is what is looked for; the first `about` of those words say what the errand is about, the rest only break ties.
// A word weighs by how rare it is among this page's links, so no list of small words is typed in.
const BREAKS = ['/', '_', '-', '=', '&'];
export function pathWords(href, wordsOf) {
  try {
    const u = new URL(href);
    return wordsOf(BREAKS.reduce((s, c) => s.split(c).join(' '), decodeURIComponent(`${u.pathname} ${u.search}`)));
  } catch { return []; }
}

/** marks: [{ words, label, where }] beside links -> { pick: index | null, top } */
export function rankLinks(links, marks, said, about, same) {
  const hits = said.map((w) => marks.map((m) => ({ label: m.label.some((x) => same(w, x)), where: m.where.some((x) => same(w, x)) })));
  const weight = hits.map((h) => Math.log((links.length + 1) / (h.filter((x) => x.label || x.where).length + 1)));
  const scored = links.map((l, i) => {
    let main = 0, rest = 0, named = 0;
    said.forEach((_, k) => {
      const h = hits[k][i], got = h.label ? weight[k] : h.where ? weight[k] / 2 : 0;
      if (h.label) named += 1;
      if (k < about) main += got; else rest += got;
    });
    // of two links with the same words in them, the one that says little else is the one meant
    const tight = marks[i].words.length ? (1 + named) / (1 + marks[i].words.length) : 0.5;
    return { i, text: l.text, href: l.href, main: main * tight, rest: rest * tight };
  }).filter((x) => (about ? x.main > 0 : x.rest > 0)).sort((a, b) => b.main - a.main || b.rest - a.rest);
  const first = scored[0], rival = scored.find((x) => x.href !== first?.href);
  const clear = first && (!rival || first.main > rival.main || (first.main === rival.main && first.rest > rival.rest));
  // how much of what was asked the best link carries: a word found nowhere weighs as much as a word can
  const whole = said.slice(0, about || said.length).reduce((n, _, k) => n + weight[k], 0);
  const share = first && whole > 0 ? (about ? first.main : first.rest) / whole : 0;
  // which of the asked words the best link matched, and whether in its name or only in its address
  const matched = first ? said.flatMap((w, k) => (hits[k][first.i].label ? [{ w, where: 'label' }] : hits[k][first.i].where ? [{ w, where: 'address' }] : [])) : [];
  return { pick: clear ? first.i : null, top: scored.slice(0, 3), share, matched };
}
