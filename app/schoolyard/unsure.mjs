// unsure.mjs: when should the learner ask instead of pressing? Not at a number someone typed: at the margin below which,
// on requests it was never taught, its first guess has been wrong more often than right. The record of guesses is made
// into a curve that only rises (neighbours that disagree are pooled), and the cut is where that curve passes one half.

/** records: [{ margin, right }] -> the margin under which it should ask (Infinity: it has never yet been mostly right) */
export function cutFor(records) {
  const blocks = [];
  for (const r of [...records].sort((a, b) => a.margin - b.margin)) {
    let block = { low: r.margin, right: r.right ? 1 : 0, n: 1 };
    while (blocks.length && blocks[blocks.length - 1].right / blocks[blocks.length - 1].n >= block.right / block.n) { const under = blocks.pop(); block = { low: under.low, right: under.right + block.right, n: under.n + block.n }; }
    blocks.push(block);
  }
  const first = blocks.find((b) => b.right * 2 >= b.n);
  return first ? first.low : Infinity;
}

/** what it does with a request on a page: press, press nothing, or ask with up to three of the page's buttons */
export function decide(learner, cut, text, page, extra = null) {
  const { order, margin } = learner.judge(text);
  if (order.length && margin >= cut) return { ask: false, got: page.includes(order[0]) ? order[0] : null, means: order[0], margin };
  const mine = order.filter((b) => page.includes(b));
  const offered = [...new Set(extra && page.includes(extra) ? [...mine.slice(0, 2), extra, ...mine.slice(2)] : mine)].slice(0, 3);
  return { ask: true, got: null, offered, means: order[0] || null, margin };
}
