/* formulas.js: formula columns. `Formulas.table(rows)` takes a table as rows of cells, a formula being text that begins with "=" in a cell marked as one, and gives back every value.
   The language and its functions are Excel's, from vendor/formula (MIT); this file is what a table needs around it: what a typed cell means as a value, one formula reading another's
   answer, circles, dates as day numbers, and no way out to the network. */
(() => {
  const DAY = 86400000, ZERO = Date.UTC(1899, 11, 30), DATE = /^(\d{4})-(\d{2})-(\d{2})$/, NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i;   // regex-ok: number and date formats
  const formula = (x) => ({ formula: x }), bad = (value) => ({ value, message: value });
  const serial = (y, m, d) => (Date.UTC(y, m, d) - ZERO) / DAY;
  /** what a typed cell is to a formula: a number, a day number, true or false, text, or nothing */
  function read(v) {
    if (v === undefined || v === null || v === '') return null; if (typeof v !== 'string') return v instanceof Date ? serial(v.getFullYear(), v.getMonth(), v.getDate()) : v;
    const s = v.trim(), d = DATE.exec(s);
    if (d) { const n = serial(+d[1], d[2] - 1, +d[3]), back = new Date(ZERO + n * DAY); if (back.getUTCMonth() === d[2] - 1 && back.getUTCDate() === +d[3]) return n; return v; }
    if (NUMBER.test(s)) return Number(s); if (/^[+-]?\d.*%$/.test(s) && NUMBER.test(s.slice(0, -1).trim())) return Number(s.slice(0, -1)) / 100;   // regex-ok: a percentage
    if (s[0] === '$' && NUMBER.test(s.slice(1))) return Number(s.slice(1));
    return /^(true|false)$/i.test(s) ? s.toLowerCase() === 'true' : v;   // regex-ok: a truth value
  }
  let parser = null, look = null, area = null, now = 0;
  const flat = (x) => (Array.isArray(x) ? x.flat(Infinity) : [x]);
  /** the functions that differ from the library's: the ones it lacks, and the ones it must not have */
  function functions(E) {
    const { FormulaError, more } = E;
    const own = {}, val = (a) => (a && typeof a === 'object' && 'value' in a ? a.value : a), none = () => { throw FormulaError.NAME; };
    const today = () => { const d = new Date(); return serial(d.getFullYear(), d.getMonth(), d.getDate()); };
    const CODE = { '#DIV/0!': 'DIV0', '#N/A': 'NA', '#NAME?': 'NAME', '#NUM!': 'NUM', '#REF!': 'REF' };
    const pass = (f) => (...a) => { const r = f(...a.map(val)); if (r instanceof Error) throw FormulaError[CODE[r.message]] || FormulaError.VALUE; return r === undefined ? null : r; };
    // the library knows many names it does nothing for: whatever it has no answer to is asked of formulajs, and so are the ones here, where the library's own answer is not Excel's
    const given = new E.FormulaParser({}).functions, idle = (n) => { try { return given[n](0, 0, 0, 0, 0, 0, 0, 0) === undefined; } catch (e) { return false; } };
    const BETTER = new Set(['TRIM', 'SEARCH', 'COUNTBLANK', 'COUNTA', 'SUBSTITUTE', 'CONCAT']), PLAIN = { STDEV: 'S', VAR: 'S', MODE: 'SNGL', RANK: 'EQ', PERCENTILE: 'INC', QUARTILE: 'INC' };
    for (const [n, f] of Object.entries(more)) {
      if (f && typeof f === 'object') for (const [part, g] of Object.entries(f)) if (typeof g === 'function') own[`${n}.${part}`] = pass(g);
      const g = PLAIN[n] ? f[PLAIN[n]] : f; if (typeof g === 'function' && n === n.toUpperCase() && (!given[n] || BETTER.has(n) || idle(n))) own[n] = pass(g);
    }
    const day = (n) => new Date(ZERO + Math.floor(num(n)) * DAY), num = (a) => { const v = read(val(a)); if (v === null) return 0; if (typeof v !== 'number') throw FormulaError.VALUE; return v; };
    const months = (from, by, end) => { const d = day(from), y = d.getUTCFullYear(), m = d.getUTCMonth() + Math.trunc(num(by)), last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate(); return serial(y, m, end ? last : Math.min(d.getUTCDate(), last)); };
    own.EDATE = (d, by) => months(d, by, false); own.EOMONTH = (d, by) => months(d, by, true);
    own.WEEKNUM = (d, kind) => { const at = day(d), first = new Date(Date.UTC(at.getUTCFullYear(), 0, 1)), shift = (first.getUTCDay() - (kind && num(kind) === 2 ? 1 : 0) + 7) % 7; return Math.floor(((at - first) / DAY + shift) / 7) + 1; };
    own.CHOOSE = (ctx, i, ...list) => { const n = Math.trunc(num(i)); if (n < 1 || n > list.length) throw FormulaError.VALUE; return val(list[n - 1]); };
    own.VALUE = (a) => num(a); own.HYPERLINK = (to, name) => (name === undefined ? val(to) : val(name)); own.ARRAYFORMULA = (a) => val(a);
    own.TODAY = today; own.NOW = () => { const d = new Date(); return serial(d.getFullYear(), d.getMonth(), d.getDate()) + (d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds()) / 86400; };
    own.WEBSERVICE = none;   // it fetches an address: a formula somebody shares could send a table's cells anywhere
    return own;
  }
  function ready() {
    if (parser) return parser; const E = globalThis.FormulaEngine; if (!E) return null;
    // an empty cell equals "" as well as 0, and capitals make no difference, as in Excel
    const compare = E.Infix.compareOp, first = (v, isArray) => (isArray ? v[0][0] : v), like = (v, other) => (v === null || v === undefined ? (typeof other === 'string' ? '' : typeof other === 'boolean' ? false : 0) : typeof v === 'string' ? v.toLowerCase() : v);
    E.Infix.compareOp = (a, op, b, x, y) => { a = first(a, x); b = first(b, y); return compare(like(a, b), op, like(b, a), false, false); };
    parser = new E.FormulaParser({ functions: functions(E), onCell: (r) => look(r.row - 1, r.col - 1), onRange: (r) => area(r) }); return parser;
  }
  const plain = (x) => { if (Array.isArray(x)) x = flat(x)[0]; if (x instanceof Date) return (Date.UTC(x.getFullYear(), x.getMonth(), x.getDate()) - ZERO) / DAY; if (x && typeof x === 'object') return bad((x.details && x.details._error) || x._error || '#ERROR!'); return typeof x === 'number' && !Number.isFinite(x) ? bad('#NUM!') : x === undefined ? null : x; };
  /** rows of cells, a formula being `Formulas.formula('1+2')`; back come the values, an error being an object */
  function table(rows) {
    const p = ready(); if (!p) return null;
    const done = rows.map((r) => r.map((c) => (c && c.formula !== undefined ? undefined : read(c)))), open = new Set(), at = (r, c) => r * 100000 + c;
    let need = [];
    look = (r, c) => { if (!rows[r] || c >= rows[r].length || c < 0) return null; const v = done[r][c]; if (v === undefined) { need.push([r, c]); return 0; } return v && typeof v === 'object' ? new globalThis.FormulaEngine.FormulaError(v.value) : v; };
    area = (q) => { const out = [], wide = rows.length ? rows[0].length : 0; for (let r = q.from.row; r <= Math.min(q.to.row, rows.length); r++) { const line = []; for (let c = q.from.col; c <= Math.min(q.to.col, wide); c++) line.push(look(r - 1, c - 1)); out.push(line); } return out.length ? out : [[null]]; };
    for (let r = 0; r < rows.length; r++) for (let c = 0; c < rows[r].length; c++) {
      const todo = done[r][c] === undefined ? [[r, c]] : [];
      while (todo.length) {
        const [a, b] = todo[todo.length - 1]; if (done[a][b] !== undefined) { todo.pop(); continue; }
        need = []; let v; try { v = plain(p.parse(rows[a][b].formula, { sheet: 0, row: a + 1, col: b + 1 }, false)); } catch (e) { v = plain(e); }
        const first = need.filter(([x, y]) => done[x][y] === undefined);
        if (!first.length) { done[a][b] = v; open.delete(at(a, b)); todo.pop(); continue; }
        open.add(at(a, b)); const circle = first.find(([x, y]) => open.has(at(x, y)));
        if (circle) { done[a][b] = bad('#CYCLE!'); open.delete(at(a, b)); todo.pop(); continue; }
        todo.push(...first);
      }
    }
    return done;
  }
  globalThis.Formulas = { table, formula, read };
})();
