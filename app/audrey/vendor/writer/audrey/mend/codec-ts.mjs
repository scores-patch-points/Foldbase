// COPIED from tekne modules/audrey/codecs/ts.mjs (our own code), 2026-12-25. Changed: ts and parse are exported.
// Codec for JavaScript and TypeScript: the TypeScript compiler's own parser reads the code into marks.
// Marks: INS a name the file declares at top level, CON a module it links to, SIG a name it uses.
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);
let ts;
try {
  ts = require(process.env.AUDREY_TS || path.join(import.meta.dirname, '..', 'vendor', 'typescript'));
} catch {
  throw new Error('TYPED GAP: no TypeScript parser. Put the `typescript` package in Audrey/vendor/ or set AUDREY_TS to its folder.');
}

export const extensions = ['.js', '.mjs', '.cjs', '.jsx', '.ts', '.tsx', '.mts', '.cts'];

const KIND = { '.ts': ts.ScriptKind.TS, '.mts': ts.ScriptKind.TS, '.cts': ts.ScriptKind.TS, '.tsx': ts.ScriptKind.TSX };

export function read(text, file) {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, false, KIND[path.extname(file)] ?? ts.ScriptKind.JSX);
  const ins = new Set(), con = new Set(), sig = new Set();
  const declare = (node) => {
    if (!node) return;
    if (ts.isIdentifier(node)) ins.add(node.text);
    else if (ts.isObjectBindingPattern(node) || ts.isArrayBindingPattern(node)) node.elements.forEach((e) => declare(e.name));
  };
  for (const statement of source.statements) {
    if (ts.isVariableStatement(statement)) statement.declarationList.declarations.forEach((d) => declare(d.name));
    else declare(statement.name);
  }
  const visit = (node) => {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteralLike(node.moduleSpecifier)) {
      con.add(node.moduleSpecifier.text);
    } else if (ts.isCallExpression(node) && node.arguments.length && ts.isStringLiteralLike(node.arguments[0])
      && (node.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(node.expression) && node.expression.text === 'require'))) {
      con.add(node.arguments[0].text);
    }
    // `new URL('./x', import.meta.url)`: how this suite links to workers and data files
    if (ts.isNewExpression(node) && node.arguments?.length === 2 && ts.isStringLiteralLike(node.arguments[0])
      && ts.isIdentifier(node.expression) && node.expression.text === 'URL') con.add(node.arguments[0].text);
    if (ts.isIdentifier(node)) sig.add(node.text);
    ts.forEachChild(node, visit);
  };
  visit(source);
  return { INS: [...ins], CON: [...con], SIG: [...sig] };
}

export { ts };
export const parse = (text, file) => ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, KIND[path.extname(file)] ?? ts.ScriptKind.JSX);

/** Does the parser accept this text? */
export const parses = (text, file) => parse(text, file).parseDiagnostics.length === 0;

/** Named functions, methods and top-level statements that declare a name: what an edit can be aimed at. */
export function declarations(text, file) {
  const source = parse(text, file), out = [];
  const add = (name, node, exported) => out.push({ name, start: node.getStart(source), end: node.getEnd(), exported });
  const isExported = (node) => !!ts.getCombinedModifierFlags(node) && !!(ts.getCombinedModifierFlags(node) & ts.ModifierFlags.Export);
  for (const statement of source.statements) {
    if (ts.isVariableStatement(statement)) {
      const first = statement.declarationList.declarations[0];
      if (first && ts.isIdentifier(first.name)) add(first.name.text, statement, isExported(first));
    } else if (statement.name && ts.isIdentifier(statement.name)) add(statement.name.text, statement, isExported(statement));
  }
  const visit = (node) => {
    if ((ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node)) && node.name && node.parent !== source) add(node.name.getText(source), node, false);
    ts.forEachChild(node, visit);
  };
  visit(source);
  return out;
}

const SWAPS = new Map([['===', '!=='], ['!==', '==='], ['<', '<='], ['<=', '<'], ['>', '>='], ['>=', '>'], ['&&', '||'], ['||', '&&'], ['+', '-'], ['-', '+'], ['??', '||']]);

/** Every one-token change to try between two positions: operators, numbers, booleans, a condition negated. */
export function mutations(text, file, from, to) {
  const source = parse(text, file), out = [];
  const change = (node, replacement) => out.push({ start: node.getStart(source), end: node.getEnd(), text: replacement });
  const visit = (node) => {
    if (node.getEnd() < from || node.getStart(source) > to) return;
    if (ts.isBinaryExpression(node)) { const swap = SWAPS.get(node.operatorToken.getText(source)); if (swap) change(node.operatorToken, swap); }
    else if (ts.isNumericLiteral(node)) { change(node, String(Number(node.text) + 1)); if (Number(node.text) > 0) change(node, String(Number(node.text) - 1)); }
    else if (node.kind === ts.SyntaxKind.TrueKeyword) change(node, 'false');
    else if (node.kind === ts.SyntaxKind.FalseKeyword) change(node, 'true');
    else if (ts.isIfStatement(node)) change(node.expression, `!(${node.expression.getText(source)})`);
    ts.forEachChild(node, visit);
  };
  visit(source);
  return out;
}

// ---- lint: names the code uses and nothing declares ----------------------------------------------
const NODE_GLOBALS = new Set(['process', 'Buffer', 'require', 'module', '__dirname', '__filename', 'global', 'setImmediate', 'exports']);
const libFiles = new Map();
/** The type checker's "cannot find name" findings, as names. No project, no types: one file on its own. */
export function undefinedNames(text, file = 'a.mjs') {
  const name = `/lint${path.extname(file) || '.mjs'}`;
  const options = { allowJs: true, checkJs: true, noEmit: true, noResolve: true, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, types: [] };
  const host = ts.createCompilerHost(options), real = host.getSourceFile.bind(host);
  host.getSourceFile = (f, language) => {
    if (f === name) return ts.createSourceFile(f, text, language, true);
    if (!libFiles.has(f)) libFiles.set(f, real(f, language));
    return libFiles.get(f);
  };
  const program = ts.createProgram([name], options, host);
  const found = new Set();
  for (const d of program.getSemanticDiagnostics(program.getSourceFile(name))) {
    if (![2304, 2552, 2580, 2591].includes(d.code)) continue;
    const word = text.slice(d.start, d.start + d.length);
    if (!NODE_GLOBALS.has(word)) found.add(word);
  }
  return [...found];
}

/** Top-level functions, with what a borrower needs: name, lines, the comment above, whether exported. */
export function callables(text, file) {
  const source = parse(text, file), out = [];
  for (const statement of source.statements) {
    let name = null;
    if (ts.isFunctionDeclaration(statement) && statement.name) name = statement.name.text;
    else if (ts.isVariableStatement(statement) && statement.declarationList.declarations.length === 1) {
      const d = statement.declarationList.declarations[0];
      if (ts.isIdentifier(d.name) && d.initializer && (ts.isArrowFunction(d.initializer) || ts.isFunctionExpression(d.initializer))) name = d.name.text;
    }
    if (!name) continue;
    const doc = (ts.getLeadingCommentRanges(text, statement.getFullStart()) ?? []).map((r) => text.slice(r.pos, r.end)).join('\n');
    const body = text.slice(statement.getStart(source), statement.getEnd());
    out.push({ name, code: body.startsWith('export default ') ? body.slice(15) : body.startsWith('export ') ? body.slice(7) : body, doc,
      from: source.getLineAndCharacterOfPosition(statement.getStart(source)).line + 1, to: source.getLineAndCharacterOfPosition(statement.getEnd()).line + 1 });
  }
  return out;
}

/** Top-level function declarations with a block body: where the body is, and the comment above (exam 8 blanks and refills these). */
export function functions(text, file) {
  const source = parse(text, file), out = [];
  for (const s of source.statements) {
    if (!ts.isFunctionDeclaration(s) || !s.name || !s.body) continue;
    const docs = (ts.getLeadingCommentRanges(text, s.getFullStart()) ?? []).map((r) => text.slice(r.pos, r.end)).join('\n');
    out.push({ name: s.name.text, start: s.getStart(source), end: s.getEnd(), bodyStart: s.body.getStart(source), bodyEnd: s.body.getEnd(), lines: text.slice(s.getStart(source), s.getEnd()).split('\n').length, docs });
  }
  return out;
}

/** Top-level declarations and imports by local name: what a borrowed function may need to bring along. */
export function statements(text, file) {
  const source = parse(text, file), decls = new Map(), imports = new Map();
  const whole = (s) => text.slice(s.getStart(source), s.getEnd());
  const names = (n, out = []) => { if (ts.isIdentifier(n)) out.push(n.text); else n.elements?.forEach((e) => e.name && names(e.name, out)); return out; };
  for (const s of source.statements) {
    if (ts.isImportDeclaration(s) && s.importClause && ts.isStringLiteral(s.moduleSpecifier)) {
      const c = s.importClause, spec = s.moduleSpecifier.text;
      if (c.name) imports.set(c.name.text, { spec, how: 'default' });
      const b = c.namedBindings;
      if (b && ts.isNamespaceImport(b)) imports.set(b.name.text, { spec, how: 'namespace' });
      else b?.elements.forEach((e) => imports.set(e.name.text, { spec, how: 'named', from: (e.propertyName ?? e.name).text }));
    } else if (ts.isVariableStatement(s)) {
      for (const d of s.declarationList.declarations) for (const n of names(d.name)) decls.set(n, whole(s));
    } else if ((ts.isFunctionDeclaration(s) || ts.isClassDeclaration(s)) && s.name) decls.set(s.name.text, whole(s));
  }
  return { decls, imports };
}

/** Property names between two positions: what a borrowed function calls the fields it reads and writes. */
export function propertyNames(text, file, from = 0, to = Infinity) {
  const source = parse(text, file), out = [];
  const visit = (node) => {
    const name = ts.isPropertyAccessExpression(node) || ts.isPropertyAssignment(node) ? node.name : null;
    if (name && ts.isIdentifier(name) && name.getStart(source) >= from && name.getEnd() <= to) out.push({ start: name.getStart(source), end: name.getEnd(), name: name.text });
    ts.forEachChild(node, visit);
  };
  visit(source);
  return out;
}
