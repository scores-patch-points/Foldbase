// commons-member.mjs: what being a good member costs at a store nobody owns (mailbox.mjs --open, --winter). Anyone running Hyphae may use it: there are no
// accounts and no list of the admitted. What the store can see of a member is its box: what it holds, never what is in it. Ostrom's two rules that this can carry:
//   costs match use   joining (a box's first piece) costs work, and every piece after it costs some.
//   graduated         a box that holds more than the usual box pays one bit more (twice the work) for each doubling above the line. "The usual" is the middle box
//                     plus the middle's own spread (commons-dmd.mjs), never a typed size. Nobody is put out: past what a device will compute, it simply takes no more.
// TYPED GAPS: whether a member gives back (holds pieces for others) cannot be seen or checked from here. One who makes many boxes pays to make each, and is
// otherwise not recognised as one member.
import { bootstrapSpread } from './commons-dmd.mjs';

// typed gaps: no line falls below the free allowance of a relay (so that a crowd of tiny boxes cannot drag it under an honest member), and at most SAMPLE sizes are resampled.
export const LEAST = 1024 * 1024, SAMPLE = 512;
const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
/** what a box may hold before it pays more: null while there are too few boxes for "usual" to mean anything */
export function lineOf(sizes, floor = LEAST) {
  if (sizes.length < 2) return null;
  let some = sizes;
  if (sizes.length > SAMPLE) { const s = [...sizes].sort((a, b) => a - b), k = Math.ceil(s.length / SAMPLE); some = s.filter((_, i) => i % k === 0); }   // every k-th of the sorted sizes: the same middle, and a bounded cost
  return Math.max(floor, median(some) + bootstrapSpread(some, median));
}
/** the extra bits a box pays when it would hold `bytes` */
export const extraBits = (line, bytes) => (line > 0 && bytes > line ? Math.ceil(Math.log2(bytes / line)) : 0);
