// predict.mjs: what is expected of an ask, written on the project's log before Claude is asked, and what Claude then did.
// Nothing here reaches the prompt. The difference between the two is what there is to learn from.
//   names  files whose names the ask bears on            often  files most often changed      both  the two together
//   shown  what the surf gave Claude                     theirs  a predictor handed in (EODB_CODE_PREDICTOR=<module>, no default;
//                                                                it exports predict({ask, files, commits, past}) -> paths)
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { scopeFor } from '../vendor/fold/fold-chat-scope.js';
import { run } from './work.mjs';
import { codec, graph, surf } from './surf.mjs';

export const K = 10;   // typed gap: how many files a prediction may name
const WAIT = 5_000;    // typed gap: ms a handed-in predictor is waited for

/** the commits there were at `head` (now, without one), newest first, each its files */
export async function commitsAt(work, project, head) {
  if (head === '') return [];
  const r = await run(...work.git(project, ['-c', 'core.quotePath=false', 'log', '--no-merges', '-n', '200', '--format=%x01', '--name-only', ...(head ? [head] : [])]), work.rootOf(project));
  return r.ok ? r.text.split('\u0001').map((c) => c.split('\n').filter(Boolean)).filter((c) => c.length) : [];
}

export async function predict({ work, project, ask, files, text, module = process.env.EODB_CODE_PREDICTOR }) {
  const texts = {};
  for (const p of files) { const t = text(p); if (t !== null && t.length < 200_000) texts[p] = t; }
  const commits = await commitsAt(work, project), count = new Map();
  for (const c of commits) for (const f of c) if (f in texts) count.set(f, (count.get(f) || 0) + 1);
  const names = scopeFor(texts, ask, { budget: 1e9, maxFiles: K }).include.map((x) => x.path);
  const often = [...count].sort((a, b) => b[1] - a[1]).slice(0, K).map((x) => x[0]);
  const by = { names, often, both: [...new Set([...names.slice(0, 7), ...often])].slice(0, K) };
  let failed = '', fired;
  try {   // the suite, where a codec is handed in
    const readMany = await codec();
    if (readMany) {
      const paths = Object.keys(texts), marks = readMany(paths.map((f) => ({ text: texts[f], file: f })));
      const reached = scopeFor(texts, ask, { budget: 1e9, maxFiles: paths.length }).include.map((x) => x.path);
      const all = surf({ g: graph(new Map(paths.map((f, i) => [f, marks[i]]))), ask, commits, spelling: reached, k: K });
      fired = all.fired;
      Object.assign(by, { stack: all.stack, declares: all.declares, uses: all.uses, linked: all.linked, together: all.together });
    }
  } catch (e) { failed = String(e.message || e); }
  if (module) {
    try {
      const m = await import(pathToFileURL(path.resolve(module)).href);
      const past = (await outcomes(work, project)).map(({ ask: a, read, changed }) => ({ ask: a, read, changed }));
      let timer;
      const got = await Promise.race([m.predict({ ask, files: [...files], commits, past }), new Promise((_, no) => { timer = setTimeout(() => no(new Error('too slow')), WAIT); })]).finally(() => clearTimeout(timer));
      by.theirs = got.filter((p) => typeof p === 'string' && files.includes(p)).slice(0, K);
    } catch (e) { failed = [failed, String(e.message || e)].filter(Boolean).join('; '); }
  }
  try {   // organs that earned their place (organ.mjs): scored from now on like any other predictor
    const kept = (await work.entries(project, 'organ')).map((e) => ({ n: e.n, ...JSON.parse(e.text) })).filter((o) => o.keep).slice(-3);
    if (kept.length) {
      const { runOrgan, inputFor } = await import('./organ.mjs'), past = await outcomes(work, project);
      for (const o of kept) [by[`organ${o.n}`]] = await runOrgan(o.code, [inputFor({ ask, files: [...files], commits, past })]);
    }
  } catch (e) { failed = [failed, String(e.message || e)].filter(Boolean).join('; '); }
  const at = await run(...work.git(project, ['rev-parse', '-q', '--verify', 'HEAD']), work.rootOf(project)), head = at.ok ? at.text.trim() : '';
  return { ask, head, files: files.length, by, ...(fired?.length ? { fired } : {}), ...(failed ? { failed } : {}) };
}

/** the files there were when an ask was made: those of its commit, with any it then read */
export async function filesAt(work, project, o) {
  const r = o.head ? await run(...work.git(project, ['-c', 'core.quotePath=false', 'ls-tree', '-r', '--name-only', o.head]), work.rootOf(project)) : null;
  return [...new Set([...(r?.ok ? r.text.split('\n').filter(Boolean) : await work.files(project)), ...o.read])];
}

export const outcomes = async (work, project) => (await work.entries(project, 'prediction')).map((e) => JSON.parse(e.text)).filter((e) => e.kind === 'outcome');

/** each predictor against what was changed, and against what was changed or read; only files that existed when it predicted */
export function score(list) {
  const out = {}, missed = new Map();
  for (const o of list.filter((x) => x.ok)) {
    const truth = { changed: o.changed, needed: [...new Set([...o.changed, ...o.read])] };
    for (const [who, got] of Object.entries({ ...o.by, shown: o.shown })) for (const [what, want] of Object.entries(truth)) {
      if (!want.length) continue;
      const s = ((out[who] ||= {})[what] ||= { n: 0, hit: 0, recall: 0, named: 0 }), found = want.filter((f) => got.includes(f)).length;
      s.n++; s.hit += found > 0; s.recall += found / want.length; s.named += got.length;
    }
    for (const f of truth.needed) if (!o.shown.includes(f)) missed.set(f, (missed.get(f) || 0) + 1);
  }
  for (const who of Object.values(out)) for (const s of Object.values(who)) { s.hit /= s.n; s.recall /= s.n; s.named /= s.n; }
  return { by: out, missed: [...missed].sort((a, b) => b[1] - a[1]) };
}
