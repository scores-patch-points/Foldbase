// Where in the code: the declarations and lines that answer to some words, best first.
// A word counts more the fewer files have it; a hit in a declared name counts most, then the comment above it,
// then its body, then the file's path. A near spelling of a declared name counts a little.
// Does NOT: understand the question, run anything, or change anything. Reads JavaScript declarations only;
// in other text files it reports plain lines.
import fs from 'node:fs';
import path from 'node:path';
import { repoFiles, looksLikeTest } from './tools.mjs';
import { needTs } from './deps.mjs';
import { subwords } from './threads.mjs';
import { near } from './propose/near.mjs';

const CODE = /\.[cm]?js$/, TEXT = /\.(md|json|txt|css|html|ya?ml|[cm]?ts|sh|py)$/, STOP = new Set('a an the of in on to is are where what how does do for and or that which who with it'.split(' '));
const stem = (w) => w.toLowerCase().replace(/(ing|ed|es|s)$/, (m) => (w.length - m.length >= 3 ? '' : m));
const bag = (text) => { const m = new Map(); for (const w of String(text).match(/[A-Za-z_$][\w$]*/g) ?? []) for (const s of subwords(w)) { const k = stem(s); m.set(k, (m.get(k) ?? 0) + 1); } return m; };

export function find(repo, words, { max = 8 } = {}) {
  if (!fs.existsSync(repo) || !fs.statSync(repo).isDirectory()) throw new Error(`no such folder: ${path.resolve(repo)}`);
  const ts = needTs(), asked = [...new Set(words.flatMap((w) => String(w).split(/\s+/)).filter(Boolean))];
  const stems = [...new Set(asked.flatMap((w) => [...subwords(w)]).map((w) => w.toLowerCase()).filter((w) => !STOP.has(w)).map(stem))];
  if (!stems.length) return { hits: [], unseen: asked };
  const files = repoFiles(repo).filter((f) => CODE.test(f) || TEXT.test(f)).flatMap((f) => { const full = path.join(repo, f); if (fs.statSync(full).size > 1e6) return []; const text = fs.readFileSync(full, 'utf8'); return [{ f, text, bag: bag(text) }]; });
  const weight = new Map(stems.map((s) => { const n = files.filter((x) => x.bag.has(s)).length; return [s, n ? Math.log(1 + files.length / n) : 0]; }));
  const hits = [];
  for (const { f, text, bag: whole } of files) {
    if (!stems.some((s) => whole.has(s)) && !stems.some((s) => bag(f).has(s))) { if (!CODE.test(f)) continue; }
    const inPath = bag(f), pathScore = stems.reduce((n, s) => n + (inPath.has(s) ? weight.get(s) * 0.5 : 0), 0), less = looksLikeTest(f) ? 0.4 : CODE.test(f) ? 1 : 0.5;
    const line = (at) => text.slice(0, at).split('\n').length;
    let decls = []; if (CODE.test(f)) { try { decls = ts.declarations(text, f); } catch { /* no declarations read */ } }
    for (const d of decls) {
      const above = /(?:(?:^|\n)[ \t]*(?:\/\/[^\n]*|\/\*(?:(?!\*\/)[\s\S])*\*\/))+\s*$/.exec(text.slice(0, d.start))?.[0] ?? '';
      const n = bag(d.name), c = bag(above), b = bag(text.slice(d.start, d.end)), why = []; let score = 0, matched = 0;
      for (const s of stems) {
        const w = weight.get(s) || 1;
        if (n.has(s)) { score += 4 * w; matched++; why.push(`name has "${s}"`); } else if (c.has(s)) { score += 2 * w; matched++; why.push(`comment has "${s}"`); } else if (b.has(s)) { score += w; matched++; why.push(`uses "${s}"`); }
      }
      for (const w of asked) if (/^[A-Za-z_$][\w$]{3,}$/.test(w)) { if (w === d.name) { score += 10; why.push('the very name'); } else if (near(w, d.name) >= 0.7) { score += 3; matched++; why.push(`near "${w}"`); } }
      if (matched) hits.push({ file: f, line: line(d.start), name: d.name, text: text.slice(d.start).split('\n')[0].slice(0, 110), score: (score * (matched / stems.length) + pathScore) * less, why });
    }
    if (!decls.length) text.split('\n').forEach((l, i) => { const b = bag(l), got = stems.filter((s) => b.has(s)); if (got.length) hits.push({ file: f, line: i + 1, name: null, text: l.trim().slice(0, 110), score: got.reduce((n, s) => n + weight.get(s), 0) * (got.length / stems.length) * less, why: [`line has ${got.map((s) => `"${s}"`).join(', ')}`] }); });
  }
  hits.sort((a, b) => b.score - a.score || (a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line));
  const top = hits.slice(0, max);
  for (const h of top) if (h.name) h.usedIn = files.filter((x) => x.f !== h.file && new RegExp(`(?<![\\w$])${h.name.replace(/\$/g, '\\$')}(?![\\w$])`).test(x.text)).map((x) => x.f).slice(0, 5);
  return { hits: top, unseen: asked.filter((w) => !STOP.has(w.toLowerCase()) && [...subwords(w)].every((s) => !files.some((x) => x.bag.has(stem(s))))) };
}
