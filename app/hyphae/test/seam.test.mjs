// The seam (M1's third gate item): hyphae loads with no Foldbase file in its imports.
// What would show it wrong: an import, anywhere reachable from hyphae/index.mjs, of a file under app/ that is not the vendored pharos; a bare package name (nothing here
// installs packages); a dynamic import the walk could not see. The classifier is tested against files it must refuse, so a walk that checks nothing cannot pass.
//
// Typed gap: pharos is vendored under app/vendor/pharos until the split moves it. It is the substrate hyphae is built on, so it is the one place under app/ that may be reached.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const hyphae = path.resolve(here, '..'), repo = path.resolve(hyphae, '..', '..');
const vendor = path.join(repo, 'app', 'vendor');

/** every module specifier a source names: static imports, re-exports, and dynamic import() with a literal; a dynamic import with anything else is returned as `null` */
export function specifiersOf(source) {
  const out = [];
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');   // regex-ok: strip comments from source code
  for (const m of code.matchAll(/(?:^|[;\s])(?:import|export)\s[^'"`;]*?\bfrom\s*(['"])(.+?)\1/g)) out.push(m[2]);   // regex-ok: module syntax in source code
  for (const m of code.matchAll(/(?:^|[;\s])import\s*(['"])(.+?)\1/g)) out.push(m[2]);   // regex-ok: a side-effect import
  for (const m of code.matchAll(/\bimport\s*\(\s*([^)]*)\)/g)) { const lit = /^(['"])(.+)\1$/.exec(m[1].trim()); out.push(lit ? lit[2] : null); }   // regex-ok: dynamic import syntax
  return out;
}

/** is this file one hyphae may reach: its own sources, or the vendored substrate */
export const allowed = (file) => { const rel = (root) => { const r = path.relative(root, file); return r && !r.startsWith('..') && !path.isAbsolute(r); }; return rel(hyphae) || rel(vendor); };

/** every file reachable from `entry`, and every reason the walk is not clean */
export function walk(entry) {
  const seen = new Set(), problems = [], todo = [entry];
  while (todo.length) {
    const file = todo.pop(); if (seen.has(file)) continue; seen.add(file);
    if (!allowed(file)) { problems.push(`${path.relative(repo, file)} is outside hyphae and the vendored substrate`); continue; }
    if (!/\.m?js$/.test(file)) continue;   // regex-ok: a file extension
    for (const spec of specifiersOf(fs.readFileSync(file, 'utf8'))) {
      if (spec === null) { problems.push(`${path.relative(repo, file)} has an import() the walk cannot read`); continue; }
      if (spec.startsWith('node:')) continue;
      if (!spec.startsWith('.')) { problems.push(`${path.relative(repo, file)} imports the package "${spec}"`); continue; }
      todo.push(path.resolve(path.dirname(file), spec));
    }
  }
  return { files: [...seen].sort(), problems };
}

test('1. everything reachable from hyphae/index.mjs is hyphae or the vendored substrate', () => {
  const { files, problems } = walk(path.join(hyphae, 'index.mjs'));
  assert.deepEqual(problems, []);
  assert.ok(files.some((f) => f.endsWith(path.join('hyphae', 'account.mjs'))) && files.some((f) => f.endsWith(path.join('pharos', 'core.mjs'))), 'the walk reached what it should have');
  assert.equal(files.filter((f) => path.relative(vendor, f).startsWith('..') && path.relative(hyphae, f).startsWith('..')).length, 0);
});

test('2. the classifier refuses what it must: an engine import, a package, a literal-less dynamic import', () => {
  assert.equal(allowed(path.join(repo, 'app', 'engine.mjs')), false);
  assert.equal(allowed(path.join(repo, 'app', 'pim-trust.mjs')), false);
  assert.equal(allowed(path.join(repo, 'facade', 'db.mjs')), false);
  assert.equal(allowed(path.join(repo, 'app', 'vendor', 'pharos', 'core.mjs')), true);
  assert.equal(allowed(path.join(hyphae, 'account.mjs')), true);
  const src = `import a from './x.mjs';\nexport * from "../app/engine.mjs";\nimport 'node:fs';\nconst m = await import(name);\nconst n = await import('./y.mjs');\n// import z from './commented.mjs'\n/* import w from './block.mjs' */`;
  assert.deepEqual(specifiersOf(src).sort(), ['../app/engine.mjs', './x.mjs', './y.mjs', 'node:fs', null].sort());
});
