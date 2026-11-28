// table.mjs: aggregate what a holder is allowed to read into a table, in one call. Every cell goes through sovereign.readRecord, so the
// lease, its fields, its purpose and the audit trail all still apply; nothing here reads a log directly or builds a second door.
//
//   const t = await table(h, { kind: 'metric', purpose: 'service', keysDir })        // one space
//   const t = await aggregate([{ h: h1, keysDir: k1 }, { h: h2, keysDir: k2 }], { kind: 'metric', purpose: 'service' })   // many owners
//   summarize(t, { by: 'region', count: true, sum: ['value'], avg: ['value'], minGroup: 5 })
//   toCsv(t), toMarkdown(t)
//
// A table is { columns, rows: [{ _owner, _addr, ...fields }], answer } with the same { columns, rows } shape app/tabular.mjs produces, and
// `answer` is the denominator the spec asks for: how many records were readable, how many were not and why, which columns some rows lack.
import { readRecord, sovereign } from './sovereign.mjs';

const typeOf = (addr) => (addr.includes(':') ? addr.slice(0, addr.indexOf(':')) : 'thing');
const META = ['_owner', '_addr'];

export async function table(h, { kind, columns, purpose, keysDir, now = Date.now() } = {}) {
  if (!kind) throw new Error('table needs a kind (the record type to collect, for example "metric")');
  if (!purpose) throw new Error('table needs a purpose: it is the reason the owner agreed to, and it is written to the audit trail');
  const owner = await sovereign(h.dir);
  const addrs = [...new Set(h.all().filter((e) => !e.retracted && e.kind !== 'retract' && typeOf(e.addr) === kind).map((e) => e.addr))];
  const rows = [], denied = {};
  let unreadSealed = 0;
  for (const addr of addrs) {
    if (!h.liveAt(addr).length) continue;
    const r = await readRecord(h, addr, { keysDir, purpose, now });
    if (!r.ok) { denied[r.reason] = (denied[r.reason] || 0) + 1; continue; }
    if (r.unreadSealed) { unreadSealed++; continue; }
    if (r.current && typeof r.current === 'object') rows.push({ _owner: owner, _addr: addr, ...r.current });
  }
  return finish(rows, columns, { sources: 1, records: addrs.length, readable: rows.length, denied, unreadSealed });
}

export async function aggregate(sources, opts = {}) {
  const parts = [];
  for (const s of sources) parts.push(await table(s.h, { ...opts, keysDir: s.keysDir }));
  const rows = parts.flatMap((p) => p.rows);
  const denied = {};
  for (const p of parts) for (const [k, n] of Object.entries(p.answer.denied)) denied[k] = (denied[k] || 0) + n;
  return finish(rows, opts.columns, { sources: sources.length, records: parts.reduce((a, p) => a + p.answer.records, 0), readable: rows.length, denied,
    unreadSealed: parts.reduce((a, p) => a + p.answer.unreadSealed, 0) });
}

function finish(rows, wanted, a) {
  const seen = [];
  for (const r of rows) for (const k of Object.keys(r)) if (!META.includes(k) && !seen.includes(k)) seen.push(k);
  const cols = wanted && wanted.length ? wanted : seen;
  const out = rows.map((r) => ({ _owner: r._owner, _addr: r._addr, ...Object.fromEntries(cols.map((c) => [c, r[c] === undefined ? null : r[c]])) }));
  const blank = Object.fromEntries(cols.map((c) => [c, out.filter((r) => r[c] === null).length]).filter(([, n]) => n));
  const notReadable = Object.values(a.denied).reduce((x, y) => x + y, 0) + a.unreadSealed;
  return { columns: [...META, ...cols], rows: out, answer: { ...a, notReadable, blank,
    text: `${a.readable} of ${a.records} record(s) readable${notReadable ? `; ${notReadable} not (${[...Object.entries(a.denied).map(([k, n]) => `${n} ${k}`), a.unreadSealed ? `${a.unreadSealed} sealed` : ''].filter(Boolean).join(', ')})` : ''}${Object.keys(blank).length ? `; columns the leases do not give for some rows: ${Object.entries(blank).map(([c, n]) => `${c} (${n})`).join(', ')}` : ''}` } };
}

// summarize: group a table and count / sum / average / min / max. minGroup: a group with fewer distinct owners than this is suppressed (and
// counted), so an aggregate cannot single out one owner.
export function summarize(t, { by = [], count = true, sum = [], avg = [], min = [], max = [], minGroup = 1 } = {}) {
  const keys = [].concat(by);
  const groups = new Map();
  for (const r of t.rows) { const k = JSON.stringify(keys.map((c) => r[c] ?? null)); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r); }
  const num = (rs, c) => rs.map((r) => r[c]).filter((v) => v !== null && v !== '' && Number.isFinite(Number(v))).map(Number);
  const rows = []; let suppressed = 0;
  for (const [k, rs] of groups) {
    if (new Set(rs.map((r) => r._owner)).size < minGroup) { suppressed++; continue; }
    const o = Object.fromEntries(keys.map((c, i) => [c, JSON.parse(k)[i]]));
    if (count) o.count = rs.length;
    for (const c of sum) o[`sum_${c}`] = num(rs, c).reduce((a, b) => a + b, 0);
    for (const c of avg) { const v = num(rs, c); o[`avg_${c}`] = v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; }
    for (const c of min) { const v = num(rs, c); o[`min_${c}`] = v.length ? Math.min(...v) : null; }
    for (const c of max) { const v = num(rs, c); o[`max_${c}`] = v.length ? Math.max(...v) : null; }
    rows.push(o);
  }
  const columns = [...keys, ...(count ? ['count'] : []), ...sum.map((c) => `sum_${c}`), ...avg.map((c) => `avg_${c}`), ...min.map((c) => `min_${c}`), ...max.map((c) => `max_${c}`)];
  return { columns, rows, answer: { ...t.answer, groups: rows.length, suppressedGroups: suppressed, minGroup } };
}

// CSV cells that start with = + - @ are prefixed with an apostrophe so a spreadsheet does not run them as a formula.
const cell = (v) => { if (v === null || v === undefined) return ''; let s = typeof v === 'object' ? JSON.stringify(v) : String(v); if (/^[=+\-@\t\r]/.test(s) && typeof v !== 'number') s = "'" + s; return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };   // regex-ok: spreadsheet formula guard, not language
export const toCsv = (t, { meta = true } = {}) => { const cols = meta ? t.columns : t.columns.filter((c) => !META.includes(c)); return [cols.join(','), ...t.rows.map((r) => cols.map((c) => cell(r[c])).join(','))].join('\n') + '\n'; };
export function toMarkdown(t, { meta = false } = {}) {
  const cols = meta ? t.columns : t.columns.filter((c) => !META.includes(c));
  const f = (v) => String(v ?? '').replace(/\|/g, '\\|');   // regex-ok: markdown table escape, not language
  return [`| ${cols.join(' | ')} |`, `|${cols.map(() => ' --- ').join('|')}|`, ...t.rows.map((r) => `| ${cols.map((c) => f(r[c])).join(' | ')} |`)].join('\n') + '\n';
}
