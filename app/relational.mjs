// relational.mjs: the log, seen as a conventional relational database. Everything here is DERIVED — a deletable cache folded
// from the EOT (the pharos mark stream). Nothing in this module writes to the log.
//
//   materialize(entries)                 -> { tables: [{ id, ws, name, std, columns, rows }] }   (fold tb+/fld+/rows+/cell= forward)
//   select(db, 'SELECT … FROM …')        -> { columns, rows }                                     (a SQL subset)
//   query(db, {select, from, …})         -> { columns, rows }                                     (structured form)
//   toSQLite(db)                         -> 'CREATE TABLE …; INSERT …;'                            (load into any SQLite/Postgres)
//   toJSON(db)                           -> { tables: { name: { columns, rows } } }                (portable JSON form)
//
// Rows are keyed by FIELD ID (stable, content-addressed). The SQL layer resolves column names through each table's columns,
// so users address columns by their human name and the engine never re-keys the log.
import { deadSet } from './history.mjs';

const TYPE_SQLITE = { text: 'TEXT', longtext: 'TEXT', single: 'TEXT', email: 'TEXT', url: 'TEXT', link: 'TEXT', attach: 'TEXT', formula: 'REAL', number: 'REAL', currency: 'REAL', percent: 'REAL', checkbox: 'INTEGER', date: 'TEXT' };

/** fold a log view into current tables. `entries` is the page's LOG shape (op + body). Retractions and edits are applied in order. */
export function materialize(entries) {
  const dead = deadSet(entries);   // the screen's own rule: a withdrawn withdrawal counts, and deleted-for-good stays gone
  const tables = new Map(), byId = new Map();   // table -> row id -> row, so a row is found without looking along the table
  const rowsOf = (t) => byId.get(t) || byId.set(t, new Map()).get(t);
  const add = (t, id, row) => { const m = rowsOf(t); if (!m.has(id)) { m.set(id, row); t.rows.push(row); } };
  for (const e of entries) {
    if (e.op === 'retract' || dead.has(e.id)) continue;
    const b = e.body;
    const table = () => tables.get(b.tb);
    switch (e.op) {
      case 'tb+': tables.set(b.id, { id: b.id, ws: b.ws, name: b.name, std: b.std || null, columns: [], rows: [] }); break;
      case 'tb=': { const t = tables.get(b.id); if (t && b.name) t.name = String(b.name); break; }
      case 'fld+': { const t = table(); if (t && !t.columns.some((c) => c.id === b.id)) t.columns.push({ id: b.id, name: b.n, type: b.t || 'text', mapping: b.m || null, to: b.to || null }); break; }
      case 'fld=': { const t = table(); const c = t && t.columns.find((x) => x.id === b.id); if (c && b.set && typeof b.set === 'object') { const s = b.set; if ('n' in s) c.name = s.n; if ('t' in s) c.type = s.t; if ('m' in s) c.mapping = s.m; if ('to' in s) c.to = s.to; } break; }
      case 'row+': { const t = table(); if (t) add(t, b.id, { id: b.id, v: { ...b.v } }); break; }
      case 'rows+': { const t = table(); if (t) for (const r of Array.isArray(b.rows) ? b.rows : []) if (r) add(t, r.id, { id: r.id, v: { ...r.v }, src: b.src || null }); break; }
      case 'cell=': { const t = table(); const r = t && rowsOf(t).get(b.rid); if (r) r.v[b.fid] = b.v; break; }
    }
  }
  // a linked record is kept as "row:<its id>" and read as its name, as on the screen (index.html computeTable)
  for (const t of tables.values()) for (const c of t.columns) {
    if (c.type !== 'link') continue;
    const to = tables.get(c.to), name = to && (to.columns.find((x) => x.type === 'text') || to.columns[0]);
    for (const r of t.rows) if (typeof r.v[c.id] === 'string' && r.v[c.id].startsWith('row:')) { const x = to && rowsOf(to).get(r.v[c.id].slice(4)); r.v[c.id] = x && name ? String(x.v[name.id] ?? '') : ''; }
  }
  return { tables: [...tables.values()] };
}

// ---------------------------------------------------------------- SQL ----------------------------------------------------------------
// A joined row is { [tableName]: { v: { fieldId: value } } }. Column references are "col" or "alias.col".

const tokenize = (sql) => {
  const out = []; let i = 0; const s = sql;
  const push = (t, v) => out.push({ t, v });
  while (i < s.length) {
    const c = s[i];
    if (/\s/.test(c)) { i++; continue; }
    if (c === "'") { let j = i + 1, str = ''; while (j < s.length && s[j] !== "'") { if (s[j] === '\\' && s[j + 1] === "'") { str += "'"; j += 2; } else str += s[j++]; } push('string', str); i = j + 1; continue; }
    if (c === '"' || c === '`') { let j = i + 1, str = ''; while (j < s.length && s[j] !== c) str += s[j++]; push('word', str); i = j + 1; continue; }
    if (/[\w.]/.test(c)) { let j = i; while (j < s.length && /[\w.]/.test(s[j])) j++; push('word', s.slice(i, j)); i = j; continue; }
    if (c === '-' && /[0-9]/.test(s[i + 1] || '')) { let j = i + 1; while (j < s.length && /[0-9.]/.test(s[j])) j++; push('number', s.slice(i, j)); i = j; continue; }
    if (/[0-9]/.test(c)) { let j = i; while (j < s.length && /[0-9.]/.test(s[j])) j++; push('number', s.slice(i, j)); i = j; continue; }
    const two = s.slice(i, i + 2);
    if (['<=', '>=', '<>', '!='].includes(two)) { push('op', two); i += 2; continue; }
    if (',*()=<>'.includes(c)) { push(c, c); i++; continue; }
    i++;
  }
  return out;
};

const AGG = new Set(['COUNT', 'SUM', 'AVG', 'MIN', 'MAX']);
const CLAUSE = new Set(['FROM', 'WHERE', 'GROUP', 'ORDER', 'LIMIT', 'OFFSET', 'JOIN', 'LEFT', 'INNER', 'ON', 'AS', 'AND', 'OR', 'ASC', 'DESC', 'BY', 'IS', 'NOT', 'NULL', 'LIKE', 'IN', 'DISTINCT']);

class Parser {
  constructor(sql) { this.toks = tokenize(sql); this.i = 0; }
  peek() { return this.i < this.toks.length ? this.toks[this.i] : null; }
  next() { return this.toks[this.i++]; }
  isWord(v) { const t = this.peek(); return t && t.t === 'word' && t.v.toUpperCase() === v; }
  eatWord(v) { const t = this.next(); if (!t || t.t !== 'word' || t.v.toUpperCase() !== v) throw new Error(`expected ${v}, got ${t ? t.v : 'end'}`); return t.v; }
  eat(kind) { const t = this.next(); if (!t || t.t !== kind) throw new Error(`expected "${kind}", got ${t ? t.v : 'end'}`); return t; }
  isKeyword() { const t = this.peek(); return t && t.t === 'word' && CLAUSE.has(t.v.toUpperCase()); }

  parse() {
    this.eatWord('SELECT');
    const q = { distinct: this.isWord('DISTINCT') ? (this.next(), true) : false, select: this.selectList(), from: [], joins: [], where: null, groupBy: null, orderBy: [], limit: null, offset: 0 };
    this.eatWord('FROM');
    q.from.push(this.parseTable());
    while (this.isWord('JOIN') || this.isWord('LEFT') || this.isWord('INNER')) {
      let kind = 'inner';
      if (this.isWord('LEFT')) { this.eatWord('LEFT'); kind = 'left'; } else if (this.isWord('INNER')) this.eatWord('INNER');
      this.eatWord('JOIN');
      const item = this.parseTable();
      this.eatWord('ON');
      const on = { a: this.next().v, op: this.next().v, b: this.next().v };
      q.joins.push({ token: item, kind, on });
    }
    if (this.isWord('WHERE')) { this.next(); q.where = this.parseExpr(); }
    if (this.isWord('GROUP')) { this.next(); this.eatWord('BY'); q.groupBy = this.next().v; }
    if (this.isWord('ORDER')) { this.next(); this.eatWord('BY'); for (;;) { const col = this.next().v; const dir = (this.peek() && this.peek().t === 'word' && ['ASC', 'DESC'].includes(this.peek().v.toUpperCase())) ? this.next().v.toUpperCase() : 'ASC'; q.orderBy.push({ col, dir }); if (this.peek() && this.peek().t === ',') this.next(); else break; } }
    if (this.isWord('LIMIT')) { this.next(); q.limit = Number(this.next().v); }
    if (this.isWord('OFFSET')) { this.next(); q.offset = Number(this.next().v); }
    return q;
  }
  parseTable() {
    const name = this.next().v;
    let alias = name;
    if (this.isWord('AS')) { this.next(); alias = this.next().v; }
    else if (this.peek() && this.peek().t === 'word' && !this.isKeyword()) alias = this.next().v;
    return { name, alias };
  }
  selectList() {
    const items = [];
    for (;;) {
      if (this.peek() && this.peek().t === '*') { this.next(); items.push({ star: true }); }
      else {
        const t = this.peek();
        if (t && t.t === 'word' && AGG.has(t.v.toUpperCase())) {
          const fn = this.next().v.toUpperCase();
          this.eat('(');
          let arg;
          if (this.peek() && this.peek().t === '*') { this.next(); arg = '*'; }
          else { arg = this.next().v; if (this.isWord('DISTINCT')) { this.eatWord('DISTINCT'); arg = { distinct: true, col: arg }; } }
          this.eat(')');
          const alias = this.isWord('AS') ? (this.next(), this.next().v) : ((this.peek() && this.peek().t === 'word' && !this.isKeyword()) ? this.next().v : null);
          items.push({ aggregate: fn, arg, alias });
        } else {
          const col = this.next().v;
          const alias = this.isWord('AS') ? (this.next(), this.next().v) : ((this.peek() && this.peek().t === 'word' && !this.isKeyword()) ? this.next().v : null);
          items.push({ column: col, alias });
        }
      }
      if (this.peek() && this.peek().t === ',') { this.next(); continue; }
      break;
    }
    return items;
  }
  parseExpr() { return this.parseOr(); }
  parseOr() { let l = this.parseAnd(); while (this.isWord('OR')) { this.next(); l = { or: [l, this.parseAnd()] }; } return l; }
  parseAnd() { let l = this.parseCond(); while (this.isWord('AND')) { this.next(); l = { and: [l, this.parseCond()] }; } return l; }
  parseCond() {
    if (this.peek() && this.peek().t === '(') { this.next(); const e = this.parseExpr(); this.eat(')'); return e; }
    const lhs = this.next().v;
    const kw = this.peek() ? this.peek().v : '';
    if (kw.toUpperCase() === 'IS') { this.next(); const not = this.isWord('NOT'); if (not) this.next(); this.eatWord('NULL'); return { col: lhs, op: not ? 'IS NOT NULL' : 'IS NULL' }; }
    if (kw.toUpperCase() === 'LIKE') { this.next(); return { col: lhs, op: 'LIKE', val: this.next().v }; }
    if (kw.toUpperCase() === 'NOT' && this.toks[this.i + 1] && this.toks[this.i + 1].v.toUpperCase() === 'LIKE') { this.next(); this.next(); return { col: lhs, op: 'NOT LIKE', val: this.next().v }; }
    if (kw.toUpperCase() === 'IN') { this.next(); this.eat('('); const vals = []; for (;;) { vals.push(this.next().v); if (this.peek() && this.peek().t === ',') this.next(); else break; } this.eat(')'); return { col: lhs, op: 'IN', vals }; }
    const op = this.next().v;
    const rhs = this.next();
    return { col: lhs, op, val: rhs.v, type: rhs.t };
  }
}

const toNumber = (v) => { if (typeof v === 'number') return v; if (typeof v === 'boolean') return v ? 1 : 0; const n = Number(String(v).replace(/[$,%\s]/g, '')); return String(v).trim() !== '' && Number.isFinite(n) ? n : null; };
const cmp = (a, b) => { const na = toNumber(a), nb = toNumber(b); if (na !== null && nb !== null && na !== nb) return na > nb ? 1 : -1; const sa = String(a), sb = String(b); return sa > sb ? 1 : sa < sb ? -1 : 0; };
const eq = (a, b) => cmp(a, b) === 0;
// how much matching one query may ask of a server (joins, conditions, LIKE steps). typed gap: a hand-set line. The app's own screen passes no limit.
export const MATCH_BUDGET = 2e8;
const JOIN_COST = 40;   // typed gap: comparing a pair of rows costs about this many LIKE steps
const spend = (work, n) => { if ((work.left -= n) < 0) throw new Error('that query takes too much matching: make it simpler, or narrow it'); };
// LIKE without a regular expression: % is any run, _ any one character, case aside. It backs up only to the last %, so the work is at most the text's
// length times the pattern's whatever the pattern; a regular expression made from the pattern could run for ever.
const upper = (s) => { const u = s.toUpperCase(); return u.length === s.length ? u : Array.from({ length: s.length }, (_, i) => { const c = s[i].toUpperCase(); return c.length === 1 ? c : s[i]; }).join(''); };
export function like(text, pattern, work = { left: Infinity }) {
  const s = upper(String(text)), p = upper(String(pattern));
  let i = 0, j = 0, star = -1, mark = 0;
  spend(work, s.length);
  while (i < s.length) {
    spend(work, 1);
    if (p[j] === '%') { star = j++; mark = i; }
    else if (j < p.length && (p[j] === '_' || p[j] === s[i])) { i++; j++; }
    else if (star >= 0) { j = star + 1; i = ++mark; }
    else return false;
  }
  while (p[j] === '%') j++;
  return j === p.length;
}

export function query(db, q, { budget = Infinity } = {}) {
  const work = { left: budget };
  const aliases = new Map();
  const byName = (name) => { const t = db.tables.find((x) => x.name === name); if (!t) throw new Error(`no table named "${name}"`); return t; };
  for (const f of q.from) aliases.set(f.alias, byName(f.name));
  for (const j of q.joins || []) aliases.set(j.token.alias, byName(j.token.name));
  // resolve "x" or "alias.col" -> { table, column, alias }
  const resolveCol = (ref) => {
    if (ref.includes('.')) { const [al, c] = ref.split('.'); const t = aliases.get(al); if (!t) throw new Error(`unknown alias "${al}"`); const col = t.columns.find((x) => x.name === c); if (!col) throw new Error(`no column "${c}" in "${t.name}"`); return { table: t, column: col, alias: al }; }
    for (const [alias, t] of aliases) { const col = t.columns.find((x) => x.name === ref); if (col) return { table: t, column: col, alias }; }
    throw new Error(`no column named "${ref}"`);
  };
  // a joined row maps ALIAS -> row object ({v}), so a table joined to itself keeps both rows. Access a cell by column ref.
  const cell = (joined, ref) => { const { column, alias } = resolveCol(ref); const rr = joined.get(alias); return rr ? rr.v[column.id] : null; };

  // FROM + JOINs -> joined rows
  let rows = byName(q.from[0].name).rows.map((r) => new Map([[q.from[0].alias, r]]));
  for (const j of q.joins || []) {
    const jt = byName(j.token.name), as = j.token.alias;
    // one side of ON names the table being joined: it may be written either way round
    const joining = (ref) => ref.includes('.') && ref.split('.')[0] === as;
    const [left, right] = joining(j.on.a) && !joining(j.on.b) ? [j.on.b, j.on.a] : [j.on.a, j.on.b];
    const rightColumn = (!right.includes('.') && jt.columns.find((x) => x.name === right)) || resolveCol(right).column;
    spend(work, rows.length * jt.rows.length * JOIN_COST);
    const next = [];
    for (const r of rows) {
      let matched = false;
      for (const rr of jt.rows) if (cmp(cell(r, left), rr.v[rightColumn.id]) === 0) { next.push(new Map(r).set(as, rr)); matched = true; }
      if (!matched && j.kind === 'left') next.push(new Map(r).set(as, null));
    }
    rows = next;
  }

  // WHERE
  const evCond = (c) => {
    if (!c) return () => true;
    if (c.and) { const fs = c.and.map(evCond); return (r) => fs.every((f) => f(r)); }
    if (c.or) { const fs = c.or.map(evCond); return (r) => fs.some((f) => f(r)); }
    return (r) => {
      spend(work, 1);
      const a = cell(r, c.col);
      if (c.op === 'IS NULL') return a === null || a === undefined || a === '';
      if (c.op === 'IS NOT NULL') return !(a === null || a === undefined || a === '');
      if (c.op === 'LIKE') return like(a, c.val, work);
      if (c.op === 'NOT LIKE') return !like(a, c.val, work);
      if (c.op === 'IN') { spend(work, c.vals.length); return c.vals.some((v) => eq(a, v)); }
      const b = c.type === 'number' ? Number(c.val) : c.val;
      if (c.op === '=') return eq(a, b);
      if (c.op === '!=' || c.op === '<>') return !eq(a, b);
      const d = cmp(a, b);
      if (c.op === '>') return d > 0; if (c.op === '<') return d < 0; if (c.op === '>=') return d >= 0; if (c.op === '<=') return d <= 0;
      return false;
    };
  };
  rows = rows.filter(evCond(q.where));

  // GROUP BY / aggregates
  const hasAgg = (q.select || []).some((s) => s.aggregate);
  if (q.groupBy || hasAgg) {
    let groups;
    if (q.groupBy) {
      const gmap = new Map();
      for (const r of rows) { const k = cell(r, q.groupBy); if (!gmap.has(k)) gmap.set(k, []); gmap.get(k).push(r); }
      groups = [...gmap.entries()];
    } else groups = [[null, rows]];
    const labels = q.select.map((s) => ({ ...s }));
    const columns = labels.map((s) => s.star ? '*' : s.aggregate ? (s.alias || `${s.aggregate}(${typeof s.arg === 'string' ? s.arg : s.arg.col})`) : (s.alias || s.column));
    const outRows = groups.map(([gk, g]) => {
      const o = {};
      for (const s of labels) {
        if (s.star) { const first = g[0]; for (const [alias, t] of aliases) if (first && first.get(alias)) for (const c of t.columns) o[`${alias}.${c.name}`] = first.get(alias).v[c.id]; continue; }
        if (s.aggregate) {
          const argCol = typeof s.arg === 'string' ? s.arg : s.arg.col;
          let vals;
          if (s.arg === '*') vals = g.map(() => 1);
          else { const { column } = resolveCol(argCol); vals = g.map((r) => { const rr = r.get(resolveCol(argCol).alias); return rr ? rr.v[column.id] : null; }); if (s.arg && s.arg.distinct) vals = [...new Set(vals.map(String))].map((x) => (toNumber(x) !== null ? toNumber(x) : x)); }
          const nums = vals.map(toNumber);
          if (s.aggregate === 'COUNT') o[columns[labels.indexOf(s)]] = vals.length;
          else if (s.aggregate === 'SUM') o[columns[labels.indexOf(s)]] = nums.reduce((a, b) => a + (b || 0), 0);
          else if (s.aggregate === 'AVG') o[columns[labels.indexOf(s)]] = nums.length ? nums.reduce((a, b) => a + (b || 0), 0) / nums.length : null;
          else if (s.aggregate === 'MIN') o[columns[labels.indexOf(s)]] = nums.length ? Math.min(...nums.filter((x) => x !== null)) : null;
          else if (s.aggregate === 'MAX') o[columns[labels.indexOf(s)]] = nums.length ? Math.max(...nums.filter((x) => x !== null)) : null;
          continue;
        }
        // plain column alongside a group by
        const first = g[0]; const { column, alias } = resolveCol(s.column); const rr = first ? first.get(alias) : null; o[columns[labels.indexOf(s)]] = rr ? rr.v[column.id] : null;
      }
      return o;
    });
    return { columns, rows: outRows };
  }

  // plain projection
  if (q.orderBy && q.orderBy.length) {
    const specs = q.orderBy.map((o) => ({ ref: o.col, dir: o.dir }));
    rows.sort((a, b) => { let d = 0; for (const s of specs) { d = cmp(cell(a, s.ref), cell(b, s.ref)) * (s.dir === 'DESC' ? -1 : 1); if (d) break; } return d; });
  }
  let columns, outRows;
  const star = (q.select || []).some((s) => s.star);
  if (star) {
    const all = []; for (const [alias, t] of aliases) for (const c of t.columns) all.push({ alias, column: c });
    // columns of one name (two tables' own ids, say) are each written with their table, never one over the other
    const bare = all.map((a) => a.column.name);
    columns = [];
    for (const { alias, column } of all) {
      let label = bare.indexOf(column.name) === bare.lastIndexOf(column.name) ? column.name : `${alias}.${column.name}`;
      for (let n = 2; columns.includes(label); n++) label = `${alias}.${column.name} (${n})`;
      columns.push(label);
    }
    outRows = rows.map((r) => Object.fromEntries(all.map(({ alias, column }, i) => { const rr = r.get(alias); return [columns[i], rr ? rr.v[column.id] : null]; })));
  } else {
    columns = q.select.map((s) => s.alias || s.column);
    outRows = rows.map((r) => { const o = {}; for (const s of q.select) { const { column, alias } = resolveCol(s.column); const rr = r.get(alias); o[s.alias || s.column] = rr ? rr.v[column.id] : null; } return o; });
  }
  if (q.distinct) { const seen = new Set(); outRows = outRows.filter((r) => { const k = JSON.stringify(r); if (seen.has(k)) return false; seen.add(k); return true; }); }

  if (q.limit != null || q.offset) { outRows = outRows.slice(q.offset || 0, q.limit != null ? (q.offset || 0) + q.limit : undefined); }
  return { columns, rows: outRows };
}

export function select(db, sql, options) { return query(db, new Parser(sql).parse(), options); }
/** the parsed query, refusing what was not understood (select() itself ignores words left at the end) */
export function parse(sql) { const p = new Parser(sql), q = p.parse(); if (p.peek()) throw new Error(`could not read the query from "${p.peek().v}" on`); return q; }

// ----------------------------------------------------------------- export -------------------------------------------------------------
export function toSQLite(db) {
  const lines = [];
  const q = (s) => '"' + String(s).replace(/"/g, '""') + '"';
  const lit = (v) => v === null || v === undefined ? 'NULL' : typeof v === 'number' ? String(v) : "'" + String(v).replace(/'/g, "''") + "'";
  for (const t of db.tables) {
    lines.push(`CREATE TABLE ${q(t.name)} (${t.columns.map((c) => `${q(c.name)} ${TYPE_SQLITE[c.type] || 'TEXT'}`).join(', ')});`);
    for (const r of t.rows) lines.push(`INSERT INTO ${q(t.name)} (${t.columns.map((c) => q(c.name)).join(', ')}) VALUES (${t.columns.map((c) => lit(r.v[c.id])).join(', ')});`);
  }
  return lines.join('\n') + '\n';
}

export function toJSON(db) {
  const out = {};
  for (const t of db.tables) out[t.name] = { columns: t.columns.map((c) => c.name), rows: t.rows.map((r) => Object.fromEntries(t.columns.map((c) => [c.name, r.v[c.id]]))) };
  return { tables: out };
}
