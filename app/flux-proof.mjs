// flux-proof.mjs: before files are put back as they were, every piece they are made of is read from the drive and held against its hash. The 88 of the Flux Capacitor is this: how much of what goes back is proven, 88 being all of it.
//   makeProof(state, prove) -> { step(line, when, file, ms) -> { files, done, bytes, read, away, bad, whole } }     prove(number) -> does that piece come back as it was written
// It goes on where it was left. A piece proven once is not read again until the drive is opened again.
import { under } from './hyphae/lines.mjs';
const alike = (a, b) => a === b || (!!a && !!b && a.size === b.size && a.recipe.length === b.recipe.length && a.recipe.every((n, i) => n === b.recipe[i]));

export function makeProof(state, prove) {
  const proven = new Set(); let job = null;
  /** what would change: files: [[name, recipe]], those whose bytes come back; away: how many go */
  const plan = (line, when, file) => {
    const key = JSON.stringify([line, when, file, state.turn]); if (job?.key === key) return job;
    const L = state.lines.get(line), then = state.asOf(when, L).made, files = []; let away = 0, bytes = 0; const all = new Set();
    for (const name of then.diff(L.made)) if (under(name, file)) { const was = then.get(name), now = L.made.get(name); if (!was) { if (now.note.t !== 'd') away++; } else if (was.note.t === 'f' && !alike(was, now)) { files.push([name, was.recipe]); for (const n of was.recipe) if (!all.has(n)) { all.add(n); bytes += state.pieces[n].size; } } }
    return job = { key, files: files.sort((a, b) => (a[0] < b[0] ? -1 : 1)), away, bytes, all, at: 0, bad: [] };
  };
  return {
    async step(line, when, file = '', ms = 250) {
      const j = plan(line, when, file), until = performance.now() + ms;
      while (j.at < j.files.length && performance.now() < until) {
        const [name, recipe] = j.files[j.at], n = recipe.find((x) => !proven.has(x)); if (n === undefined) { j.at++; continue; }
        let good = false; try { good = await prove(n); } catch { /* it does not come back */ } if (good) proven.add(n); else { j.bad.push(name); j.at++; }
      }
      let read = 0; for (const n of j.all) if (proven.has(n)) read += state.pieces[n].size; const over = j.at === j.files.length; if (over && j.bad.length) { const { bad } = j; job = null; return { files: j.files.length, done: j.files.length - bad.length, bytes: j.bytes, read, away: j.away, bad, whole: false }; }   // asked again, it looks again: a cable may have been loose
      return { files: j.files.length, done: j.at - j.bad.length, bytes: j.bytes, read, away: j.away, bad: j.bad, whole: over };
    },
  };
}
