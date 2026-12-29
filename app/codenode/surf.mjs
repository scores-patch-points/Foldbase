// surf.mjs: a suite of ways to find the files an ask bears on. A name is known by the file that declares it, not its spelling
// (the referent ledger's rule, carried to code): a use binds to the file's own declaration, else to the one linked file that
// declares it, else it cannot be told and binds to nothing.
// The marks come from a codec handed in (EODB_CODE_CODEC=<Audrey's codecs/index.mjs>, no default; nothing is copied here):
// readMany([{ text, file }]) -> { INS declared, CON linked modules, SIG names used } or { gap }.
// Matching an ask's words to declared names is by shared words: typed gap (the ask is language; no reader reads it here).
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { termsOf } from '../vendor/fold/fold-chat-scope.js';

export const codec = async (module = process.env.EODB_CODE_CODEC) => (module ? (await import(pathToFileURL(path.resolve(module)).href)).readMany : null);

const SEEDS = 3;   // typed gap: files the others start from
const wordsOf = (name) => name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_$-]+/g, ' ').toLowerCase().split(' ').filter((w) => w.length > 2);   // regex-ok: the parts of an identifier

function resolve(from, spec, has) {
  if (!spec.startsWith('.')) return null;
  const at = path.posix.join(path.posix.dirname(from), spec);
  return ['', '.js', '.mjs', '.ts', '/index.js', '/index.mjs', '/index.ts'].map((e) => at + e).find((c) => has.has(c)) || null;
}

/** marks: Map(file -> codec marks) */
export function graph(marks) {
  const has = new Set(marks.keys()), ins = new Map(), links = new Map(), back = new Map(), declaredIn = new Map();
  for (const [f, m] of marks) {
    ins.set(f, new Set(m.INS || []));
    links.set(f, new Set((m.CON || []).map((s) => resolve(f, s, has)).filter(Boolean)));
    for (const n of ins.get(f)) (declaredIn.get(n) || declaredIn.set(n, []).get(n)).push(f);
  }
  for (const [f, to] of links) for (const t of to) (back.get(t) || back.set(t, new Set()).get(t)).add(f);
  const users = new Map(), spelled = new Map();   // by referent `file#name`, and by bare name
  for (const [f, m] of marks) for (const n of m.SIG || []) {
    if (!declaredIn.has(n)) continue;
    (spelled.get(n) || spelled.set(n, []).get(n)).push(f);
    if (ins.get(f).has(n)) continue;
    const from = [...links.get(f)].filter((t) => ins.get(t).has(n));
    if (from.length === 1) (users.get(`${from[0]}#${n}`) || users.set(`${from[0]}#${n}`, []).get(`${from[0]}#${n}`)).push(f);
  }
  return { ins, links, back, declaredIn, users, spelled };
}

const ranked = (score) => [...score].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map((x) => x[0]);
const add = (m, k, v) => m.set(k, (m.get(k) || 0) + v);

/** the declarations an ask speaks of, rarer words counting for more (rarity is counted over this project's own names) */
export function named(g, ask) {
  const said = new Set(wordsOf([...termsOf(ask).idents, ask].join(' ').replace(/[^A-Za-z0-9_$]+/g, ' ').replace(/ /g, '_')));   // regex-ok: splitting on what an identifier cannot hold
  const df = new Map();
  for (const n of g.declaredIn.keys()) for (const w of new Set(wordsOf(n))) add(df, w, 1);
  const all = g.declaredIn.size, hits = [];
  for (const [n, files] of g.declaredIn) {
    const parts = wordsOf(n), met = parts.filter((w) => said.has(w));
    if (!met.length) continue;
    const weight = met.reduce((t, w) => t + Math.log(all / df.get(w)), 0) * (met.length / parts.length);
    for (const f of files) hits.push({ file: f, name: n, weight: weight / files.length });
  }
  return hits.sort((a, b) => b.weight - a.weight);
}

/** the stack: name search is the bottom and stands as it is. A level above fires only on its cause, and says what it was:
 *    ambiguous   the ask writes, as code, a name that two or more files declare, and the rest of the ask favours one of them: what
 *                belongs to the others goes last, dropping nothing
 *    unspelled   the ask's words reach no file, so there is no spelling to search: what changed last, and what it is linked to
 *  With no cause it is name search. */
export function stack({ g, ask, hits, spelling, linked = [], together = [], recent = [] }) {
  if (!spelling.length) return { files: [...new Set([...recent, ...linked, ...together])], fired: [{ level: 'unspelled' }] };
  const said = new Set(termsOf(ask).idents), byName = new Map(), fired = [];   // written as code: `x`, camelCase, x(, "x"; an ordinary word is not a use
  for (const h of hits) if (said.has(h.name)) (byName.get(h.name) || byName.set(h.name, []).get(h.name)).push(h.file);
  const favour = (file, name) => hits.reduce((t, h) => t + (h.file === file && h.name !== name ? h.weight : 0), 0);
  const last = new Set(), kept = new Set();
  for (const [name, files] of byName) {
    if (files.length < 2) continue;
    const [one, two] = files.map((f) => [f, favour(f, name)]).sort((a, b) => b[1] - a[1]);
    if (!(one[1] > two[1])) continue;   // cannot tell
    fired.push({ level: 'ambiguous', name, meant: one[0] });
    for (const f of files) for (const x of [f, ...(g.users.get(`${f}#${name}`) || [])]) (f === one[0] ? kept : last).add(x);
  }
  for (const f of kept) last.delete(f);
  return { files: [...spelling.filter((f) => !last.has(f)), ...spelling.filter((f) => last.has(f))], fired };
}

/** every surfer's ranking for one ask. commits: [[files]] newest first; spelling: the surf by name, every file it reaches, ranked */
export function surf({ g, ask, commits = [], spelling = [], k = 10 }) {
  const hits = named(g, ask), declares = new Map();
  for (const h of hits) add(declares, h.file, h.weight);
  const seeds = [...new Set([...ranked(declares).slice(0, SEEDS), ...spelling.slice(0, SEEDS)])];
  const uses = new Map(), usesSpelled = new Map(), linked = new Map(), together = new Map(), often = new Map();
  for (const h of hits.slice(0, 20)) {
    for (const f of g.users.get(`${h.file}#${h.name}`) || []) add(uses, f, h.weight);
    for (const f of g.spelled.get(h.name) || []) add(usesSpelled, f, h.weight / g.spelled.get(h.name).length);
  }
  for (const s of seeds) for (const f of [...(g.links.get(s) || []), ...(g.back.get(s) || [])]) add(linked, f, 1 / ((g.links.get(f)?.size || 0) + (g.back.get(f)?.size || 0) || 1));
  for (const c of commits) {
    const known = c.filter((f) => g.ins.has(f));
    for (const f of known) add(often, f, 1);
    const n = seeds.filter((s) => known.includes(s)).length;
    if (n) for (const f of known) add(together, f, n / known.length);
  }
  const by = { spelling, declares: ranked(declares), uses: ranked(uses), usesSpelled: ranked(usesSpelled), linked: ranked(linked), together: ranked(together), often: ranked(often) };
  const top = stack({ g, ask, hits, spelling, linked: by.linked, together: by.together, recent: (commits[0] || []).filter((f) => g.ins.has(f)) });
  by.stack = top.files;
  for (const who of Object.keys(by)) by[who] = by[who].slice(0, k);
  return { ...by, fired: top.fired };
}
