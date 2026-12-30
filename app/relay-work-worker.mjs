// relay-work-worker.mjs: a run of the work a put costs (relay-work.mjs), off the page. It is told what to hash and which numbers to try, and answers with the one that pays, or none.
// It gives way: a run that took longer than the quickest one here says that something else wanted the processor, and it rests for as long as that was before the next, at most MOST_REST quickest runs (typed gap: hand-set; a
// computer that slept in the middle would else rest for hours).
import { search } from './relay-work.mjs';
const MOST_REST = 8;
let best = Infinity, rest = 0;
onmessage = async ({ data: { head, bits, from, count } }) => {
  if (rest >= 1) await new Promise((r) => setTimeout(r, rest));
  const t = performance.now(), r = await search(head, bits, from, count), ms = performance.now() - t;
  if (r.nonce === null) { best = Math.min(best, ms); rest = Math.min(ms - best, MOST_REST * best); }
  postMessage(r);
};
