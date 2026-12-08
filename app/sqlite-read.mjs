// sqlite-read.mjs: look things up in a SQLite file that is somewhere else. It reads the file only through `read(from, to)` and fetches only the pages a
// lookup walks: by row id, or by the first column of an index. There is no scan: a lookup no index serves is refused, because answering it would pull
// the whole table. Read-only, UTF-8 files, no WAL. Portable: plain JS. Format: https://sqlite.org/fileformat2.html
//
//   const db = await openDatabase(await space.openRemoteFile(hash));
//   const customer = await db.get('customers', 42);
//   const orders = await db.find('orders', 'customer_id', 42);

const td = new TextDecoder();
const HELD = 256, AT_ONCE = 8;   // typed gap: hand-set numbers of pages kept and of rows fetched at once

const varint = (b, at) => { let v = 0; for (let i = 0; i < 8; i++) { const x = b[at + i]; v = v * 128 + (x & 127); if (x < 128) return [v, at + i + 1]; } return [v * 256 + b[at + 8], at + 9]; };
const SIZES = [0, 1, 2, 3, 4, 6, 8, 8, 0, 0];

function record(b) {
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength), types = [];
  let [end, at] = varint(b, 0);
  while (at < end) { let t; [t, at] = varint(b, at); types.push(t); }
  return types.map((t) => {
    const from = at, size = t < 10 ? SIZES[t] : (t - 12 - (t % 2)) / 2; at += size;
    if (t === 0) return null;
    if (t === 7) return view.getFloat64(from);
    if (t === 8 || t === 9) return t - 8;
    if (t < 7) { let v = 0n; for (let i = 0; i < size; i++) v = (v << 8n) | BigInt(b[from + i]); return Number(BigInt.asIntN(size * 8, v)); }
    const part = b.subarray(from, from + size);
    return t % 2 ? td.decode(part) : part.slice();
  });
}

// SQLite's order: nothing, then numbers, then text, then bytes
const rank = (v) => (v === null ? 0 : typeof v === 'number' ? 1 : typeof v === 'string' ? 2 : 3);
const compare = (a, b) => rank(a) - rank(b) || (a < b ? -1 : a > b ? 1 : 0);

const bare = (word) => word.replace(/^["'`[]|["'`\]]$/g, '');   // regex-ok: quoting of a name in a database file's schema
// the parts between the outermost brackets of a CREATE statement, split where a comma is not inside further brackets
function listed(sql) {
  const inner = sql.slice(sql.indexOf('(') + 1, sql.lastIndexOf(')')), out = [];
  let depth = 0, from = 0;
  for (let i = 0; i < inner.length; i++) { const c = inner[i]; if (c === '(') depth++; else if (c === ')') depth--; else if (c === ',' && !depth) { out.push(inner.slice(from, i)); from = i + 1; } }
  out.push(inner.slice(from));
  return out.map((s) => s.trim().split(/\s+/));   // regex-ok: words of SQL in a database file's schema
}
const TABLE_RULES = new Set(['PRIMARY', 'FOREIGN', 'UNIQUE', 'CHECK', 'CONSTRAINT']);

/** `file` is { read(from, to) -> Uint8Array }. Resolves to { tables, get(table, id), find(table, column, value), pagesRead() }. */
export async function openDatabase(file) {
  const head = await file.read(0, 100);
  if (td.decode(head.subarray(0, 15)) !== 'SQLite format 3') throw new Error('not a SQLite file');
  const pageSize = ((head[16] << 8) | head[17]) === 1 ? 65536 : (head[16] << 8) | head[17], usable = pageSize - head[20];

  const cache = new Map(); let pages = 0;
  const page = (n) => {
    let p = cache.get(n); if (p) return p;
    pages++; p = file.read((n - 1) * pageSize, n * pageSize);
    cache.set(n, p); p.catch(() => cache.delete(n)); if (cache.size > HELD) cache.delete(cache.keys().next().value);
    return p;
  };

  async function node(n) {
    const b = await page(n), at = n === 1 ? 100 : 0, kind = b[at], inner = kind === 2 || kind === 5;
    const u16 = (i) => (b[i] << 8) | b[i + 1], u32 = (i) => u16(i) * 65536 + u16(i + 2);
    const cells = Array.from({ length: u16(at + 3) }, (_, i) => u16(at + (inner ? 12 : 8) + 2 * i));
    return { b, inner, table: kind === 5 || kind === 13, cells, u32, right: inner ? u32(at + 8) : 0 };
  }
  // a cell's record, following it onto overflow pages if it does not fit on its own
  async function payload(x, at, length, max) {
    if (length <= max) return record(x.b.subarray(at, at + length));
    const least = Math.floor(((usable - 12) * 32) / 255) - 23, k = least + ((length - least) % (usable - 4)), here = k <= max ? k : least;
    const out = new Uint8Array(length); out.set(x.b.subarray(at, at + here));
    for (let done = here, next = x.u32(at + here); done < length;) {
      const b = await page(next), take = Math.min(usable - 4, length - done);
      out.set(b.subarray(4, 4 + take), done); done += take; next = new DataView(b.buffer, b.byteOffset).getUint32(0);
    }
    return record(out);
  }
  const indexMax = Math.floor(((usable - 12) * 64) / 255) - 23, tableMax = usable - 35;

  // the first cell for which `reaches` is true, in cells that are in order
  async function firstThat(n, reaches) { let lo = 0, hi = n; while (lo < hi) { const m = (lo + hi) >> 1; if (await reaches(m)) hi = m; else lo = m + 1; } return lo; }

  async function row(root, id) {
    const x = await node(root);
    const idAt = (i) => (x.inner ? varint(x.b, x.cells[i] + 4)[0] : varint(x.b, varint(x.b, x.cells[i])[1])[0]);
    const i = await firstThat(x.cells.length, (m) => idAt(m) >= id);
    if (x.inner) return row(i < x.cells.length ? x.u32(x.cells[i]) : x.right, id);
    if (i === x.cells.length || idAt(i) !== id) return null;
    const [length, afterLength] = varint(x.b, x.cells[i]), [, at] = varint(x.b, afterLength);
    return payload(x, at, length, tableMax);
  }
  /** the row ids an index holds for `value`, in order */
  async function ids(root, value, out) {
    const x = await node(root);
    const entry = async (i) => { const [length, at] = varint(x.b, x.cells[i] + (x.inner ? 4 : 0)); return payload(x, at, length, indexMax); };
    let i = await firstThat(x.cells.length, async (m) => compare((await entry(m))[0], value) >= 0);
    for (; i < x.cells.length; i++) {
      if (x.inner) await ids(x.u32(x.cells[i]), value, out);
      const e = await entry(i);
      if (compare(e[0], value) !== 0) return out;
      out.push(e[e.length - 1]);
    }
    if (x.inner) await ids(x.right, value, out);
    return out;
  }
  async function all(root, out = []) {   // only for the schema
    const x = await node(root);
    for (const c of x.cells) {
      if (x.inner) await all(x.u32(c), out);
      else { const [length, a] = varint(x.b, c), [, at] = varint(x.b, a); out.push(await payload(x, at, length, tableMax)); }
    }
    if (x.inner) await all(x.right, out);
    return out;
  }

  const tables = new Map(), indexes = new Map();
  const schema = await all(1);
  for (const [type, name, , root, sql] of schema) {
    if (type !== 'table' || !sql) continue;
    const parts = listed(sql).filter((w) => !TABLE_RULES.has(w[0].toUpperCase()));
    const own = parts.find((w) => w.slice(1).join(' ').toUpperCase().startsWith('INTEGER PRIMARY KEY'));
    tables.set(name, { root, columns: parts.map((w) => bare(w[0])), own: own ? bare(own[0]) : null });
  }
  for (const [type, , table, root, sql] of schema) if (type === 'index' && sql) indexes.set(`${table}.${bare(listed(sql)[0][0])}`, root);

  const tableOf = (name) => { const t = tables.get(name); if (!t) throw new Error(`there is no table "${name}"`); return t; };
  async function get(table, id) {
    const t = tableOf(table), values = await row(t.root, id);
    return values && Object.fromEntries(t.columns.map((c, i) => [c, c === t.own ? id : values[i] ?? null]));
  }
  async function find(table, column, value) {
    const t = tableOf(table);
    if (column === t.own) { const r = await get(table, value); return r ? [r] : []; }
    const root = indexes.get(`${table}.${column}`);
    if (!root) throw new Error(`no index serves ${table}.${column}: answering would pull the whole table`);
    const found = await ids(root, value, []), out = [];
    for (let i = 0; i < found.length; i += AT_ONCE) out.push(...await Promise.all(found.slice(i, i + AT_ONCE).map((id) => get(table, id))));
    return out;
  }
  return { tables: [...tables.keys()], pageSize, pagesRead: () => pages, get, find };
}
