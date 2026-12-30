// lines.mjs — WHO WAITS FOR WHOM. The log is one, so what is said is heard one at a time; but once a saying has been heard and only the library is left to be read, nobody else's saying waits for that (2026-12-30: "how are yo?" sent
// her into 7,118 texts, and a "Gracias." behind it had no answer after three minutes; every tab shares the one line).
//   said(f)     f(free) is run when every saying before it is done, or has called its free(). free(): what is left of this one holds nobody up
//   library(f)  f is run when every library question before it is done: two would fight over the same readers and the same memory
//   gone()      given with either, and true when its turn comes: whoever asked has left, f is not run, and null comes back. What has begun is finished
// What fails is the caller's; the next in line goes on.
export function openLines() {
  let heard = Promise.resolve(), read = Promise.resolve(); const quiet = () => {};
  return {
    said(f, gone = () => false) { let done; const p = heard.then(() => new Promise((yes, no) => { done = (async () => (gone() ? null : f(yes)))(); done.then(yes, no); })); heard = p.then(quiet, quiet); return p.then(() => done, () => done); },
    library(f, gone = () => false) { const p = read.then(() => (gone() ? null : f())); read = p.then(quiet, quiet); return p; },
  };
}
