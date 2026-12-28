// JavaScript read by a parser: scopes, references, and the edits one rename rule asks for.
// Run node with --expose-internals (acorn ships inside Node). No regex.
import { createRequire } from 'node:module';
import path from 'node:path';

const acorn = createRequire(import.meta.url)('internal/deps/acorn/acorn/dist/acorn');
const opts = { ecmaVersion: 'latest', allowHashBang: true, allowReturnOutsideFunction: true,
  allowAwaitOutsideFunction: true };

export const isJs = (f) => f.endsWith('.js') || f.endsWith('.mjs') || f.endsWith('.cjs');

export function parse(src) {
  for (const sourceType of ['module', 'script']) {
    try { return acorn.parse(src, { ...opts, sourceType }); } catch { /* try the next */ }
  }
  return null;
}

export function tokensNamed(src, name) {
  const out = [];
  try {
    for (const t of acorn.tokenizer(src, { ...opts, sourceType: 'module' })) {
      if (t.type.label === 'name' && t.value === name) out.push({ start: t.start, end: t.end });
    }
  } catch { return null; }
  return out;
}

export function resolveSpec(fromFile, spec) {
  if (typeof spec !== 'string' || !(spec.startsWith('./') || spec.startsWith('../'))) return null;
  return path.posix.join(path.posix.dirname(fromFile), spec.split('?')[0]);
}

const isNode = (v) => v && typeof v.type === 'string';
function* children(n) {
  for (const k of Object.keys(n)) {
    const v = n[k];
    if (Array.isArray(v)) { for (const c of v) if (isNode(c)) yield [c, k]; }
    else if (isNode(v)) yield [v, k];
  }
}

// The module a `import('x')`, `await import('x')` or `require('x')` expression names.
function loaded(expr) {
  let e = expr;
  if (e?.type === 'AwaitExpression') e = e.argument;
  if (e?.type === 'ImportExpression' && e.source.type === 'Literal') return e.source.value;
  if (e?.type === 'CallExpression' && e.callee.name === 'require' && e.arguments[0]?.type === 'Literal') {
    return e.arguments[0].value;
  }
  return null;
}

// Scopes and every identifier that refers to (or declares) a binding.
export function analyse(ast) {
  const root = { parent: null, fn: true, names: new Map() };
  const refs = [];      // { node, scope, parent, key }
  const members = [];   // { node, scope }  — non-computed member expressions
  const imports = [];   // import declarations and re-exports
  const pulls = [];     // destructured or whole imports through import()/require()
  const exportsLocal = new Set();

  const declare = (scope, id, info) => { scope.names.set(id.name, { id, scope, ...info }); };
  const fnScope = (s) => { while (!s.fn) s = s.parent; return s; };

  function pattern(p, scope, info, parent, key) {
    if (!p) return;
    if (p.type === 'Identifier') { declare(scope, p, info); refs.push({ node: p, scope, parent, key, decl: true }); }
    else if (p.type === 'ObjectPattern') {
      for (const pr of p.properties) {
        if (pr.type === 'RestElement') pattern(pr.argument, scope, info, pr, 'argument');
        else { if (pr.computed) walk(pr.key, scope, pr, 'key'); pattern(pr.value, scope, info, pr, 'value'); }
      }
    } else if (p.type === 'ArrayPattern') for (const e of p.elements) pattern(e, scope, info, p, 'elements');
    else if (p.type === 'RestElement') pattern(p.argument, scope, info, p, 'argument');
    else if (p.type === 'AssignmentPattern') { pattern(p.left, scope, info, p, 'left'); walk(p.right, scope, p, 'right'); }
  }

  function walk(n, scope, parent, key) {
    if (!n) return;
    switch (n.type) {
      case 'Identifier': refs.push({ node: n, scope, parent, key }); return;
      case 'MemberExpression':
        walk(n.object, scope, n, 'object');
        if (n.computed) walk(n.property, scope, n, 'property'); else members.push({ node: n, scope });
        return;
      case 'Property': case 'MethodDefinition': case 'PropertyDefinition':
        if (n.computed) walk(n.key, scope, n, 'key');
        walk(n.value, scope, n, 'value');
        return;
      case 'LabeledStatement': walk(n.body, scope, n, 'body'); return;
      case 'BreakStatement': case 'ContinueStatement': case 'MetaProperty': return;
      case 'ImportDeclaration':
        imports.push(n);
        for (const s of n.specifiers) declare(scope, s.local, { kind: 'import', spec: s, source: n.source.value });
        return;
      case 'ExportAllDeclaration': imports.push(n); return;
      case 'ExportNamedDeclaration':
        if (n.source) { imports.push(n); return; }
        if (n.declaration) {
          walk(n.declaration, scope, n, 'declaration');
          if (n.declaration.id) exportsLocal.add(n.declaration.id.name);
          for (const d of n.declaration.declarations || []) if (d.id.name) exportsLocal.add(d.id.name);
        }
        for (const s of n.specifiers) {
          refs.push({ node: s.local, scope, parent: s, key: 'local' });
          if (s.exported.name === s.local.name) exportsLocal.add(s.local.name);
        }
        return;
      case 'VariableDeclaration': {
        const target = n.kind === 'var' ? fnScope(scope) : scope;
        for (const d of n.declarations) {
          const source = loaded(d.init);
          if (source !== null) pulls.push({ id: d.id, source, scope: target });
          pattern(d.id, target, { kind: 'var', node: d }, d, 'id');
          walk(d.init, scope, d, 'init');
        }
        return;
      }
      case 'FunctionDeclaration': case 'FunctionExpression': case 'ArrowFunctionExpression': {
        if (n.type === 'FunctionDeclaration' && n.id) {
          declare(scope, n.id, { kind: 'function', node: n });
          refs.push({ node: n.id, scope, parent: n, key: 'id', decl: true });
        }
        const s = { parent: scope, fn: true, names: new Map() };
        if (n.type === 'FunctionExpression' && n.id) pattern(n.id, s, { kind: 'function', node: n }, n, 'id');
        for (const p of n.params) pattern(p, s, { kind: 'param' }, n, 'params');
        if (n.body.type === 'BlockStatement') for (const c of n.body.body) walk(c, s, n.body, 'body');
        else walk(n.body, s, n, 'body');
        return;
      }
      case 'ClassDeclaration': case 'ClassExpression': {
        const s = { parent: scope, fn: false, names: new Map() };
        if (n.id) pattern(n.id, n.type === 'ClassDeclaration' ? scope : s, { kind: 'class', node: n }, n, 'id');
        walk(n.superClass, scope, n, 'superClass');
        walk(n.body, s, n, 'body');
        return;
      }
      case 'BlockStatement': case 'ForStatement': case 'ForInStatement': case 'ForOfStatement':
      case 'SwitchStatement': case 'StaticBlock': {
        const s = { parent: scope, fn: n.type === 'StaticBlock', names: new Map() };
        for (const [c, k] of children(n)) walk(c, s, n, k);
        return;
      }
      case 'CatchClause': {
        const s = { parent: scope, fn: false, names: new Map() };
        pattern(n.param, s, { kind: 'param' }, n, 'param');
        walk(n.body, s, n, 'body');
        return;
      }
      default: for (const [c, k] of children(n)) walk(c, scope, n, k);
    }
  }
  for (const s of ast.body) walk(s, root, ast, 'body');
  const lookup = (scope, name) => {
    for (let s = scope; s; s = s.parent) if (s.names.has(name)) return s.names.get(name);
    return null;
  };
  return { root, refs, members, imports, pulls, exportsLocal, lookup };
}

// files: Map(path -> source). Applies `rename <file> <from> <to>`; returns changed sources and notes.
export function applyRule(files, rule) {
  const { file, from, to } = rule;
  const changed = new Map();
  const notes = [];
  const read = new Map();
  const info = (f) => {
    if (!read.has(f)) {
      const ast = parse(files.get(f));
      if (!ast) notes.push(`unparsed ${f}`);
      read.set(f, ast ? analyse(ast) : null);
    }
    return read.get(f);
  };
  const home = files.has(file) ? info(file) : null;
  const binding = home?.root.names.get(from);
  if (!binding || binding.kind === 'import') return { changed, notes: [`did not apply: ${file} does not declare ${from}`] };
  if (home.root.names.has(to)) return { changed, notes: [`did not apply: ${file} already declares ${to}`] };

  // Modules that hand out `from`: the home file, then barrels.
  const providers = new Set(home.exportsLocal.has(from) ? [file] : []);
  const candidates = [...files.keys()].filter((f) => files.get(f).includes(from) || files.get(f).includes('export *'));
  for (let grew = providers.size > 0; grew;) {
    grew = false;
    for (const f of candidates) {
      if (providers.has(f)) continue;
      const hands = info(f)?.imports.some((n) => n.source && providers.has(resolveSpec(f, n.source.value)) &&
        (n.type === 'ExportAllDeclaration' ? !n.exported
          : n.type === 'ExportNamedDeclaration' && n.specifiers.some((s) => s.local.name === from && s.exported.name === from)));
      if (hands) { providers.add(f); grew = true; }
    }
  }

  for (const f of candidates) {
    const a = info(f);
    if (!a) continue;
    const provides = (spec) => providers.has(resolveSpec(f, spec));
    const edits = new Map();   // start -> [end, text]
    const put = (node, text) => edits.set(node.start, [node.end, text]);
    const renaming = new Set();   // bindings whose local name changes
    const spaces = new Set();     // local names of whole-module imports
    if (f === file) renaming.add(binding);

    for (const n of a.imports) {
      if (!n.source || !provides(n.source.value)) continue;
      for (const s of n.specifiers || []) {
        if (s.type === 'ImportNamespaceSpecifier') spaces.add(a.root.names.get(s.local.name));
        else if (s.type === 'ImportSpecifier' && s.imported.name === from) {
          if (s.local.start === s.imported.start) { renaming.add(a.root.names.get(from)); put(s.imported, to); }
          else put(s.imported, to);
        } else if (s.type === 'ExportSpecifier' && s.local.name === from) {
          if (s.exported.start === s.local.start) put(s.local, to); else put(s.local, to);
        }
      }
    }
    for (const p of a.pulls) {
      if (!provides(p.source)) continue;
      if (p.id.type === 'Identifier') { spaces.add(a.lookup(p.scope, p.id.name)); continue; }
      for (const pr of p.id.properties || []) {
        if (pr.type !== 'Property' || pr.key.name !== from) continue;
        if (pr.shorthand && pr.value.type === 'Identifier') { renaming.add(a.lookup(p.scope, from)); put(pr.key, to); }
        else put(pr.key, to);
      }
    }
    for (const m of a.members) {
      const o = m.node.object;
      if (o.type === 'Identifier' && m.node.property.name === from && spaces.has(a.lookup(m.scope, o.name))) {
        put(m.node.property, to);
      }
    }
    for (const r of a.refs) {
      if (r.node.name !== from || !renaming.has(a.lookup(r.scope, from))) continue;
      const clash = a.lookup(r.scope, to);
      if (clash) notes.push(`captured: ${to} is already bound where ${f} uses ${from}`);
      const p = r.parent;
      // an object literal's `{ from }` keeps its key; an export keeps nothing to keep
      if (p?.type === 'Property' && p.shorthand && !r.decl) put(r.node, `${from}: ${to}`);
      else put(r.node, to);
    }
    if (!edits.size) continue;
    let src = files.get(f);
    for (const [start, [end, text]] of [...edits].sort((x, y) => y[0] - x[0])) {
      src = src.slice(0, start) + text + src.slice(end);
    }
    changed.set(f, src);
  }
  return { changed, notes };
}

export function applyBlind(files, rule) {
  const changed = new Map();
  const notes = [];
  for (const [f, text] of files) {
    if (!text.includes(rule.from)) continue;
    const hits = tokensNamed(text, rule.from);
    if (!hits) { notes.push(`untokenised ${f}`); continue; }
    if (!hits.length) continue;
    let src = text;
    for (const h of hits.reverse()) src = src.slice(0, h.start) + rule.to + src.slice(h.end);
    changed.set(f, src);
  }
  return { changed, notes };
}

// Guess renames from one file's before and after. A guess: a declaration gone and one added with
// the same tree up to its own name, matched one to one.
export function inferRenames(file, before, after) {
  const decls = (src) => {
    const ast = parse(src);
    const out = new Map();
    for (let s of ast?.body || []) {
      if (s.type === 'ExportNamedDeclaration' || s.type === 'ExportDefaultDeclaration') s = s.declaration;
      if (!s) continue;
      if ((s.type === 'FunctionDeclaration' || s.type === 'ClassDeclaration') && s.id) out.set(s.id.name, s);
      if (s.type === 'VariableDeclaration') {
        for (const d of s.declarations) if (d.id.type === 'Identifier' && d.init) out.set(d.id.name, d);
      }
    }
    return out;
  };
  const shape = (node, name) => JSON.stringify(node, (k, v) => {
    if (k === 'start' || k === 'end' || k === 'raw') return undefined;
    if (v && v.type === 'Identifier' && v.name === name) return { type: 'SELF' };
    return typeof v === 'bigint' ? String(v) : v;
  });
  const a = decls(before);
  const b = decls(after);
  const gone = [...a.keys()].filter((n) => !b.has(n)).map((n) => [n, shape(a.get(n), n)]);
  const new_ = [...b.keys()].filter((n) => !a.has(n)).map((n) => [n, shape(b.get(n), n)]);
  const rules = [];
  for (const [from, s] of gone) {
    const to = new_.filter(([, t]) => t === s);
    if (to.length === 1 && gone.filter(([, t]) => t === s).length === 1) rules.push({ file, from, to: to[0][0] });
  }
  return rules;
}
