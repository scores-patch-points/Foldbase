// Proposer `mechanical`: the repairs that need no idea, only bookkeeping. In this order:
//   1. missing export   a test (or a source file) takes a name the module does not export:
//                       export the declaration it has; or re-export it from the file that exports it; or,
//                       when no file has that name, the same thing under a near spelling (near.mjs); or,
//                       last, a stub of the right arity (counted from the calls in the importer).
//   2. missing module   a relative import that resolves to no file: the file moved (same file name elsewhere,
//                       or one that exports every name asked): point the import there, or, when a test asks,
//                       re-export from the old place; or, last, a new file of stubs.
//   3. missing import   a source file uses a name nothing in it declares (the type checker's "cannot find
//                       name"): import it from the repo file that exports it; export-and-import if it is
//                       only declared there; a node builtin or a function of one; a near spelling of a name
//                       in reach; or, last, a local stub.
//   4. no such method   `x.name is not a function`: a near spelling among the language's and the repo's methods.
// When two or more separate things are missing, no single repair lets more tests pass (the file still
// does not load), so one more candidate is offered: the first repair of each, all together.
// Stubs return undefined: they are scaffolding that lets the other tests in a file run, not an answer.
// ES modules and CommonJS (require / module.exports), each in its own way. A near spelling is a guess and is
// marked `wants`, so the loop keeps it only if a test that uses the name passes.
// Does NOT: touch tests, write TypeScript, or run anything.
import path from 'node:path';
import { needTs } from '../deps.mjs';
import { resolveSpec, specFrom, exportsOf, exportsName, isCjs, looseImports } from '../look.mjs';
import { ts as tsc } from '../threads.mjs';
import { nearest } from './near.mjs';

const BUILTINS = new Set(['fs', 'path', 'os', 'crypto', 'assert', 'util', 'url', 'events', 'child_process', 'zlib', 'http', 'https', 'stream', 'readline']);
const CODE = /\.[cm]?js$/;
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** How `name` is used in `text`: the most arguments any call gives it, and whether it is ever `new`ed. */
export function usage(text, name) {
  let args = -1, isNew = false;
  for (const m of text.matchAll(new RegExp(`(new\\s+)?(?<![\\w$.])${esc(name)}\\s*\\(`, 'g'))) {
    if (/function\s*\*?\s*$/.test(text.slice(Math.max(0, m.index - 12), m.index))) continue; // its own declaration
    if (m[1]) isNew = true;
    let depth = 0, commas = 0, any = false, quote = null, i = m.index + m[0].length;
    for (; i < text.length; i++) {
      const c = text[i];
      if (quote) { if (c === '\\') i++; else if (c === quote) quote = null; continue; }
      if (c === "'" || c === '"' || c === '`') { quote = c; any = true; continue; }
      if ('([{'.includes(c)) depth++;
      else if (')]}'.includes(c)) { if (depth === 0) break; depth--; }
      else if (c === ',' && depth === 0) commas++;
      if (!/\s/.test(c)) any = true;
    }
    args = Math.max(args, any ? commas + 1 : 0);
  }
  return { args, isNew };
}

const params = (n) => Array.from({ length: n }, (_, i) => String.fromCharCode(97 + (i % 26)) + (i >= 26 ? Math.floor(i / 26) : '')).join(', ');
/** A declaration that does nothing, shaped as the callers expect. */
export function stub(name, { args, isNew }, exported) {
  const ex = exported ? 'export ' : '';
  if (isNew) return `${ex}class ${name} {\n  constructor(${params(Math.max(args, 0))}) {}\n}\n`;
  if (args < 0) return `${ex}const ${name} = undefined;\n`;
  return `${ex}function ${name}(${params(args)}) {\n  return undefined;\n}\n`;
}

// where a new import line goes: after the last import the file has, else at the top (after a #! line)
function importAt(text) {
  let at = text.startsWith('#!') ? text.indexOf('\n') + 1 : 0;
  for (const m of text.matchAll(/^import\s(?:[^'";]*?from\s*)?['"][^'"\n]+['"];?[ \t]*\n?/gm)) at = m.index + m[0].length;
  if (isCjs(text)) { const strict = /^\s*(['"])use strict\1;?[ \t]*\n/.exec(text); if (strict) at = strict[0].length; for (const m of text.matchAll(REQUIRE_LINE)) at = m.index + m[0].length; }
  return at;
}
const gap = (text) => (!text || text.endsWith('\n\n') ? '' : '\n'); // an empty line before a new function
const append = (file, text, body) => ({ file, start: text.length, end: text.length, text: (text.endsWith('\n') || !text ? '' : '\n') + body });
const REQUIRE_LINE = /^(?:const|let|var)\s[^;\n]*?=\s*require\([^)\n]*\)[^;\n]*;?[ \t]*\n?/gm;
const METHODS = [...new Set([String.prototype, Array.prototype, Number.prototype, Map.prototype, Set.prototype, Promise.prototype, RegExp.prototype, Date.prototype, Object, Array, Number, Math, JSON, Promise, String].flatMap((o) => Object.getOwnPropertyNames(o)))].filter((n) => /^[a-z]\w*$/.test(n));

export async function mechanical(ctx) {
  let problem = null, guess = null; // `guess`: the names the next offer is only a near spelling for
  const ts = needTs(), { tools, look } = ctx, out = [], seen = new Set();
  const first = new Map(); // problem -> the first repair offered for it
  const wantedBy = new Map(); // problem -> names a near spelling stands for
  const offer = (why, ...edits) => {
    const wants = guess; guess = null;
    if (problem && !first.has(problem)) { first.set(problem, edits); if (wants) wantedBy.set(problem, wants); }
    const cand = { ...(edits.length === 1 ? { ...edits[0], why } : { edits, why }), ...(wants ? { wants } : {}) }, key = JSON.stringify(edits);
    if (!seen.has(key)) { seen.add(key); out.push(cand); }
  };
  const sources = tools.list().filter((f) => CODE.test(f) && !tools.isTest(f));
  const kind = new Map(); // does this file speak CommonJS? its own words, then its ending, then the package's word
  const cjs = (file) => {
    if (!kind.has(file)) {
      const text = tools.read(file) ?? '';
      let is = file.endsWith('.cjs') ? true : file.endsWith('.mjs') || /^\s*(import\s*['"{*\w]|export\s)/m.test(text) ? false : isCjs(text) ? true : null;
      if (is === null) { let dir = path.posix.dirname(file); for (;;) { const pkg = tools.read(dir === '.' ? 'package.json' : `${dir}/package.json`); if (pkg != null) { try { is = JSON.parse(pkg).type !== 'module'; } catch { is = true; } break; } if (dir === '.') { is = false; break; } dir = path.posix.dirname(dir); } }
      kind.set(file, is);
    }
    return kind.get(file);
  };
  // the nearest package.json says "commonjs" in so many words: then a new .js file cannot be written as a module
  const saysCommonjs = (file) => { for (let dir = path.posix.dirname(file); ; dir = path.posix.dirname(dir)) { const pkg = tools.read(dir === '.' ? 'package.json' : `${dir}/package.json`); if (pkg != null) { try { return file.endsWith('.js') && JSON.parse(pkg).type === 'commonjs'; } catch { return false; } } if (dir === '.') return false; } };
  // the same four things said in either module language
  const give = (file, have, want = have) => (cjs(file) ? `module.exports.${want} = ${have};\n` : have === want ? `export { ${have} };\n` : `export { ${have} as ${want} };\n`);
  const passOn = (file, from, have, want = have) => (cjs(file) ? `module.exports.${want} = require('${specFrom(file, from)}').${have};\n` : `export { ${have === want ? have : `${have} as ${want}`} } from '${specFrom(file, from)}';\n`);
  const take = (file, spec, what, whole = false) => (cjs(file) ? `const ${whole ? what : `{ ${what.replace(' as ', ': ')} }`} = require('${spec}');\n` : `import ${whole ? what : `{ ${what} }`} from '${spec}';\n`);
  const stubIn = (file, name, use) => (cjs(file) ? stub(name, use, false) + `module.exports.${name} = ${name};\n` : stub(name, use, true));
  const used = (w) => usage(tools.read(w.importer) ?? '', w.ns ? `${w.ns}.${w.local}` : w.local);
  const topLevel = (file) => { try { return ts.statements(tools.read(file), file); } catch { return { decls: new Map(), imports: new Map() }; } };
  const exporters = (name, not) => sources.filter((f) => f !== not && exportsName(tools, f, name));
  const declarers = (name, not) => sources.filter((f) => f !== not && topLevel(f).decls.has(name) && !exportsName(tools, f, name));
  // `export ` put in front of the declaration when there is one statement for it, else `export { name }` at the end
  const exportIn = (file, name) => {
    const text = tools.read(file), decl = ts.declarations(text, file).find((d) => d.name === name && /^(async\s+function|function|class|const|let|var)\b/.test(text.slice(d.start, d.start + 16)));
    if (cjs(file)) return append(file, text, give(file, name));
    return decl && !decl.exported ? { file, start: decl.start, end: decl.start, text: 'export ' } : append(file, text, `export { ${name} };\n`);
  };
  const own = (file) => { const { names } = exportsOf(tools.read(file) ?? '', file); names.delete('default'); return [...names]; };
  const everyExport = () => sources.flatMap((f) => own(f).map((name) => ({ file: f, name })));

  // every named or default import to look at: the tests' own, then those of the source files near them
  const wanted = look.imports.map((i) => ({ importer: i.test, ...i }));
  for (const { file } of look.files) {
    const text = tools.read(file); if (text == null) continue;
    for (const [local, how] of topLevel(file).imports) {
      if (!/^\.{1,2}\//.test(how.spec)) continue;
      wanted.push({ importer: file, local, name: how.how === 'named' ? how.from : how.how, spec: how.spec, how: how.how, file: resolveSpec(tools, file, how.spec) });
    }
    for (const l of looseImports(text, file)) if (/^\.{1,2}\//.test(l.spec)) wanted.push({ importer: file, ...l, file: resolveSpec(tools, file, l.spec) });
  }

  // 1. missing export
  const stubs = [];
  for (const w of wanted) {
    if (!w.file || w.how === 'namespace' || tools.isTest(w.file)) continue;
    problem = `export ${w.file} ${w.name}`;
    const text = tools.read(w.file), has = topLevel(w.file);
    if (w.how === 'default') {
      if (!cjs(w.file) && !exportsOf(text, w.file).names.has('default') && (has.decls.has(w.local) || has.imports.has(w.local))) offer(`export default ${w.local} from ${w.file}`, append(w.file, text, `export default ${w.local};\n`));
      continue;
    }
    if (exportsName(tools, w.file, w.name)) continue;
    if (has.decls.has(w.name) || has.imports.has(w.name)) { offer(`export ${w.name} from ${w.file}: declared there, not exported`, exportIn(w.file, w.name)); continue; }
    for (const from of exporters(w.name, w.file)) offer(`re-export ${w.name} in ${w.file} from ${from}`, append(w.file, text, passOn(w.file, from, w.name)));
    for (const from of declarers(w.name, w.file)) offer(`export ${w.name} in ${from} and re-export it in ${w.file}`, exportIn(from, w.name), append(w.file, text, passOn(w.file, from, w.name)));
    if (!exporters(w.name, w.file).length && !declarers(w.name, w.file).length) { // renamed: the same thing under a near name, here first, then elsewhere
      const fromTest = tools.isTest(w.importer) ? [w.local] : null;
      for (const n of nearest(w.name, [...has.decls.keys()], fromTest ? 0.6 : 0.7)) { guess = fromTest; offer(`${w.name} in ${w.file} may be what is now ${n.name}: export it under both names`, append(w.file, text, give(w.file, n.name, w.name))); }
      const others = everyExport().filter((e) => e.file !== w.file);
      for (const n of nearest(w.name, others.map((e) => e.name), 0.7)) { guess = fromTest; const e = others.find((x) => x.name === n.name); offer(`${w.name} may be what is now ${n.name} in ${e.file}`, append(w.file, text, passOn(w.file, e.file, n.name, w.name))); }
    }
    stubs.push([problem, `stub ${w.name} in ${w.file}: nothing in the repo declares it`, append(w.file, text, gap(text) + stubIn(w.file, w.name, used(w)))]);
  }

  // 2. missing module: one new file holding a stub for each name asked of it
  const absent = new Map();
  for (const w of wanted) {
    if (w.file || !/^\.{1,2}\//.test(w.spec) || resolveSpec(tools, w.importer, w.spec)) continue;
    let file = path.posix.normalize(path.posix.join(path.posix.dirname(w.importer), w.spec));
    if (file.startsWith('..')) continue;
    if (!path.posix.extname(file)) file += path.posix.extname(w.importer) || '.mjs';
    if (tools.isTest(file)) continue;
    if (!absent.has(file)) absent.set(file, new Map());
    absent.get(file).set(w.name, w);
  }
  for (const [file, names] of absent) {
    let body = '';
    const asked = [...names.values()].filter((w) => w.how === 'named' || w.how === 'member').map((w) => w.name), base = path.posix.basename(file).replace(/\.\w+$/, '');
    const homes = sources.filter((f) => f !== file).map((f) => ({ f, same: path.posix.basename(f).replace(/\.\w+$/, '') === base, has: asked.filter((n) => exportsName(tools, f, n)).length }))
      .filter((h) => (asked.length ? h.has === asked.length : h.same)).sort((a, b) => b.same - a.same || (a.f < b.f ? -1 : 1)).slice(0, 3);
    problem = `module ${file}`;
    const by = [...new Set([...names.values()].map((w) => w.importer))], first1 = [...names.values()][0];
    kind.set(file, file.endsWith('.cjs') || (!file.endsWith('.mjs') && (saysCommonjs(file) || cjs(first1.importer))));
    for (const { f } of homes) {
      if (by.every((i) => !tools.isTest(i))) { // our own importers: point them at the place it is now
        const edits = [];
        for (const importer of by) for (const spec of new Set([...names.values()].filter((w) => w.importer === importer).map((w) => w.spec))) {
          const text = tools.read(importer), next = path.posix.extname(spec) ? specFrom(importer, f) : specFrom(importer, f).replace(/(\/index)?\.\w+$/, '');
          for (const m of [...text.matchAll(new RegExp(`(['"])${esc(spec)}\\1`, 'g'))].reverse()) edits.push({ file: importer, start: m.index + 1, end: m.index + 1 + spec.length, text: next });
        }
        if (edits.length) offer(`${file} is not there; ${f} is: import from it`, ...edits);
      } else {
        const whole = !asked.length || [...names.values()].some((w) => w.how === 'default');
        const text = cjs(file) ? `module.exports = require('${specFrom(file, f)}');\n` : `export * from '${specFrom(file, f)}';\n${whole && exportsOf(tools.read(f), f).names.has('default') ? `export { default } from '${specFrom(file, f)}';\n` : ''}`;
        offer(`${file} moved to ${f}: the old place passes it on`, { file, find: '', add: text });
      }
    }
    for (const [name, w] of names) {
      const u = used(w);
      if (cjs(file)) { if (w.how !== 'namespace' && w.how !== 'default') body += stubIn(file, name, u); continue; }
      body += w.how === 'default' ? stub(w.local, u, false) + `export default ${w.local};\n` : w.how === 'named' || w.how === 'member' ? stub(name, u, true) : '';
    }
    stubs.push([`module ${file}`, `new file ${file} with stubs for ${[...names.keys()].join(', ')}`, { file, find: '', add: body || (cjs(file) ? 'module.exports = {};\n' : 'export {};\n') }]);
  }

  // 3. missing import: names the failure names first, then the rest the checker finds
  const named = new Set(look.missing.filter((m) => m.kind === 'undefined').map((m) => m.name));
  for (const { file } of look.files) {
    const text = tools.read(file); if (text == null) continue;
    let undef; try { undef = ts.undefinedNames(text, file); } catch { continue; }
    undef.sort((a, b) => (named.has(b) - named.has(a)) || (a < b ? -1 : a > b ? 1 : 0));
    const at = importAt(text);
    for (const name of undef) {
      problem = `import ${file} ${name}`;
      const line = (from, what = name, whole = false) => ({ file, start: at, end: at, text: take(file, from, what, whole) });
      for (const from of exporters(name, file)) offer(`import ${name} into ${file} from ${from}`, line(specFrom(file, from)));
      for (const from of declarers(name, file)) offer(`export ${name} in ${from} and import it into ${file}`, exportIn(from, name), line(specFrom(file, from)));
      if (BUILTINS.has(name)) offer(`import node:${name} into ${file}`, line(`node:${name}`, name, true));
      for (const mod of BUILTINS) if (/[A-Z]|^(join|resolve|basename|dirname|extname|relative|inspect|promisify)$/.test(name) && Object.hasOwn(process.getBuiltinModule(mod) ?? {}, name)) offer(`import ${name} into ${file} from node:${mod}`, line(`node:${mod}`));
      if (!exporters(name, file).length && !declarers(name, file).length) {
        const source = tsc.createSourceFile(file, text, tsc.ScriptTarget.Latest, true, tsc.ScriptKind.JS), here = new Set(), uses = [];
        const walkIds = (n) => {
          if (tsc.isIdentifier(n)) {
            const p = n.parent, key = (tsc.isPropertyAccessExpression(p) && p.name === n) || (tsc.isPropertyAssignment(p) && p.name === n);
            if (n.text === name && !key) uses.push(n);
            if (p.name === n && (tsc.isVariableDeclaration(p) || tsc.isParameter(p) || tsc.isFunctionDeclaration(p) || tsc.isClassDeclaration(p) || tsc.isBindingElement(p) || tsc.isImportSpecifier(p) || tsc.isImportClause(p) || tsc.isNamespaceImport(p))) here.add(n.text);
          }
          tsc.forEachChild(n, walkIds);
        };
        walkIds(source);
        const rename = (to) => [...uses].reverse().map((n) => (tsc.isShorthandPropertyAssignment(n.parent) ? { file, start: n.getStart(), end: n.getEnd(), text: `${name}: ${to}` } : { file, start: n.getStart(), end: n.getEnd(), text: to }));
        for (const n of nearest(name, here, 0.7)) offer(`${name} in ${file} is declared nowhere; ${n.name} is near it`, ...rename(n.name));
        const others = everyExport().filter((e) => e.file !== file);
        for (const n of nearest(name, others.map((e) => e.name), 0.7)) offer(`${name} in ${file} may be what is now ${n.name}: import it`, line(specFrom(file, others.find((e) => e.name === n.name).file), `${n.name} as ${name}`));
      }
      const u = usage(text, name);
      if (u.args >= 0) stubs.push([problem, `stub ${name} in ${file}: used there, declared nowhere`, append(file, text, gap(text) + stub(name, u, false))]);
    }
  }
  // 4. no such method
  for (const m of look.missing.filter((x) => x.kind === 'notFunction' && x.name.includes('.'))) {
    const word = m.name.split('.').pop();
    problem = `method ${word}`;
    const known = [...METHODS, ...look.files.flatMap(({ file }) => ts.declarations(tools.read(file) ?? '', file).map((d) => d.name))];
    for (const { file } of look.files) for (const hit of (tools.read(file) ?? '').matchAll(new RegExp(`\\.${esc(word)}(?![\\w$])`, 'g'))) {
      for (const n of nearest(word, known, 0.6)) offer(`no method ${word}: ${n.name} is near it`, { file, start: hit.index + 1, end: hit.index + 1 + word.length, text: n.name });
    }
  }
  const singles = out.length;
  for (const [key, why, ...edits] of stubs) { problem = key; offer(why, ...edits); } // stubs last: anything real is tried before them
  problem = null;
  if (first.size > 1) { // all together, after the real single repairs and before the single stubs
    const parts = [], had = new Set();
    for (const edits of first.values()) for (const e of edits) { const k = JSON.stringify(e); if (!had.has(k)) { had.add(k); parts.push(e); } }
    // offsets were read from the files as they are: within one file apply from the end backwards
    const order = parts.map((e, i) => [e, i]).sort((x, y) => (x[0].file < y[0].file ? -1 : x[0].file > y[0].file ? 1 : (y[0].start ?? 0) - (x[0].start ?? 0) || x[1] - y[1])).map((x) => x[0]);
    const wants = [...new Set([...wantedBy.values()].flat())];
    out.splice(singles, 0, { ...(wants.length ? { wants } : {}), edits: order, why: `all ${first.size} missing things at once: ${[...first.keys()].join('; ')}`.slice(0, 200) });
  }
  return out;
}
