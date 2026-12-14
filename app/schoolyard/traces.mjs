// traces.mjs: a memory that learns from lessons. A lesson leaves a trace from each word, and each three-character piece
// of a word, to the button that was right. Reading is what the traces add up to; no model, no list of any language.
// The pieces are what carry it through a typo and through scripts that do not put spaces between words.
const breaker = new Intl.Segmenter(undefined, { granularity: 'word' });

export function features(text) {
  const out = [];
  for (const s of breaker.segment(String(text || '').normalize('NFKC').toLowerCase())) {
    if (!s.isWordLike) continue;
    out.push(`w ${s.segment}`);
    const c = ['^', ...s.segment, '$'];
    for (let i = 0; i + 3 <= c.length; i++) out.push(c[i] + c[i + 1] + c[i + 2]);
  }
  return out;
}

export function createLearner({ alpha = 0.1 } = {}) {
  const buttons = [], index = new Map(), taught = [], total = [], traces = new Map();
  let lessons = 0;
  const id = (button) => { let b = index.get(button); if (b === undefined) { b = buttons.length; index.set(button, b); buttons.push(button); taught.push(0); total.push(0); } return b; };
  return {
    get lessons() { return lessons; }, get size() { return traces.size; },
    /** every button it has been taught, likeliest first for this request (empty when no piece of the request is known),
     *  and how far the first is ahead of the second, per known piece: what "sure" is judged by */
    judge(text) {
      const seen = lessons ? features(text).map((f) => traces.get(f)).filter(Boolean) : [];
      if (!seen.length) return { order: [], margin: 0 };
      const score = buttons.map((_x, b) => Math.log(taught[b] / lessons) + seen.length * (Math.log(alpha) - Math.log(total[b] + alpha * traces.size)));
      for (const at of seen) for (const [b, n] of at) score[b] += Math.log((n + alpha) / alpha);
      const ranked = buttons.map((x, b) => [x, score[b]]).sort((a, b) => b[1] - a[1]);
      return { order: ranked.map((x) => x[0]), margin: ranked.length > 1 ? (ranked[0][1] - ranked[1][1]) / seen.length : 0 };
    },
    rank(text) { return this.judge(text).order; },
    learn(text, button) {
      const b = id(button); taught[b]++; lessons++;
      for (const f of features(text)) { let at = traces.get(f); if (!at) traces.set(f, (at = new Map())); at.set(b, (at.get(b) || 0) + 1); total[b]++; }
    },
    /** what it takes the request to mean (of all it was ever taught), and what it presses on this page */
    read(text, page) {
      if (!lessons) return { got: null, means: null };
      const seen = features(text).map((f) => traces.get(f)).filter(Boolean);
      if (!seen.length) return { got: null, means: null };
      const score = buttons.map((_x, b) => Math.log(taught[b] / lessons) + seen.length * (Math.log(alpha) - Math.log(total[b] + alpha * traces.size)));
      for (const at of seen) for (const [b, n] of at) score[b] += Math.log((n + alpha) / alpha);
      let best = 0; for (let b = 1; b < score.length; b++) if (score[b] > score[best]) best = b;
      const means = buttons[best];
      return { got: page.includes(means) ? means : null, means };
    },
  };
}
