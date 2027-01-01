// How alike two names are, for finding what a renamed or misspelled name is called now.
//   near(want, have) -> 0..1   1 the same words in another order or number; else by shared words or letters
//   nearest(want, haves, min)  the best few, best first, ties by name
// Does NOT: know what the names mean. A near name is a guess: the loop keeps it only if the tests bear it out.
import { subwords } from '../threads.mjs';

const stem = (w) => w.toLowerCase().replace(/ies$/, 'y').replace(/(?<=..)(?<!s)s$/, '');
function letters(a, b) { // edit distance, a swap of two neighbours counting as one
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 0; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
  }
  return d[a.length][b.length];
}
export function near(want, have) {
  if (want === have) return 1;
  const A = new Set([...subwords(want)].map(stem)), B = new Set([...subwords(have)].map(stem));
  const both = [...A].filter((w) => B.has(w)).length, all = new Set([...A, ...B]).size;
  if (both === all && all > 0) return 0.95;
  const long = Math.max(want.length, have.length), off = letters(want.toLowerCase(), have.toLowerCase());
  const spelling = off <= Math.max(1, Math.floor(long / 5)) && long > 2 ? 0.9 - off / long : 0;
  return Math.max(spelling, both >= 1 && both / all >= 0.5 ? 0.5 + (both / all) * 0.3 : 0);
}
export const nearest = (want, haves, min = 0.6, max = 3) => [...new Set(haves)].filter((h) => h !== want).map((name) => ({ name, near: near(want, name) }))
  .filter((x) => x.near >= min).sort((a, b) => b.near - a.near || (a.name < b.name ? -1 : 1)).slice(0, max);
