// tableviews.js: the views of a table. One switcher on every table (Grid, Board, Calendar, Gallery, List, Form), defaults picked from the column types so nothing needs
// setting up, filter / sort / group in plain words, saved views that live in the log (view+, view=) and so reach every device.
//
// A view only changes how records are shown. The data changes only on an explicit edit: typing in a cell, adding a record, dragging a card or choosing "Move to".
//
// A NEW RECORD IS NEVER AT THE BOTTOM. With no sort set the newest is first (TV.newest). A record added here is also PINNED at the top, with its fields open to
// type in, until the person leaves it or opens another view; a filter or sort that would hide or move it waits until then, and the page says so.
//
// TV holds the plain functions (tested without a page: test/tableviews.test.mjs). The rest draws, and reads the page's own globals when called, as viewmode.js does.
'use strict';

const TV = (() => {
  const TYPES = [['grid', 'Grid'], ['board', 'Board'], ['calendar', 'Calendar'], ['gallery', 'Gallery'], ['list', 'List'], ['form', 'Form']];
  const OPS = { is: 'is', isnt: 'is not', has: 'contains', empty: 'is empty', filled: 'is not empty', before: 'is before', after: 'is after', more: 'is more than', less: 'is less than' };
  const NUM = ['number', 'currency', 'percent', 'rating', 'auto', 'count', 'duration'], TIME = ['date', 'datetime', 'created', 'modified'];
  const isEmpty = (x) => x == null || x === '';
  /** the choices a field comes with, in their order: one on each line of what it is made of (`x`) */
  const choices = (f) => (['single', 'multi'].includes(f.t) && typeof f.x === 'string' ? [...new Set(f.x.split('\n').map((x) => x.trim()).filter(Boolean))] : []);
  /** what a new record holds before anything is typed: the first choice, and the day for a date that says so */
  const begin = (t, today) => Object.fromEntries(t.f.map((f) => [f.id, f.t === 'single' ? choices(f)[0] : f.t === 'date' && f.x === 'today' ? today : undefined]).filter((x) => x[1]));
  /** the records that point at this one: [{ t, f, rows }], a linked record being "row:<its id>" */
  const pointing = (tables, t, rid) => tables.flatMap((o) => o.f.filter((f) => f.t === 'link' && f.to === t.id).map((f) => ({ t: o, f, rows: newest(o.r).filter((r) => r.v[f.id] === 'row:' + rid) })));
  const companion = (f) => / \(all files\)$/.test(f.n || '') || f.id === 'removed-at-source';   // regex-ok: a field name the importer writes
  const opsFor = (f) => (f.t === 'checkbox' ? ['is', 'empty', 'filled'] : TIME.includes(f.t) ? ['is', 'before', 'after', 'empty', 'filled']
    : NUM.includes(f.t) ? ['is', 'isnt', 'more', 'less', 'empty', 'filled'] : ['is', 'isnt', 'has', 'empty', 'filled']);
  const sortWords = (f) => (TIME.includes(f.t) ? ['oldest first', 'newest first'] : NUM.includes(f.t) ? ['smallest first', 'largest first'] : f.t === 'checkbox' ? ['unticked first', 'ticked first'] : ['A to Z', 'Z to A']);

  /** which field plays which part, from the types alone ('' where the table has none) */
  function defaults(t) {
    const of = (types, like) => { const all = t.f.filter((f) => types.includes(f.t) && !companion(f)); return ((like && all.find((f) => like.test(f.n))) || all[0] || {}).id || ''; };
    const title = of(['text']) || of(['longtext', 'email', 'url', 'single']) || (t.f[0] || {}).id || '';
    return {
      title,
      group: of(['single'], /status|stage|state/i) || of(['checkbox']),   // regex-ok: field names
      date: of(['date', 'datetime'], /due|date|when/i) || of(['created']),   // regex-ok: field names
      cover: of(['attach']),
    };
  }
  /** newest first. Rows written by one entry (an import) keep the order they were written in. A copy. */
  function newest(rows) {
    const runs = [];
    let last = null;
    for (const r of rows) { if (last !== null && r.eid && r.eid === last) runs[runs.length - 1].push(r); else runs.push([r]); last = r.eid || null; }
    return runs.reverse().flat();
  }
  /** a day, yyyy-mm-dd, in this device's own time; '' when the value is not a date */
  function day(v) {
    if (typeof v !== 'string' || !v) return '';
    if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return v;   // regex-ok: date format
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? '' : d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  const low = (x) => String(x == null ? '' : x).trim().toLowerCase();
  const ticked = (x) => x === true || x === 'true' || x === 1;
  function match(x, c, f) {
    if (c.op === 'empty') return f.t === 'checkbox' ? !ticked(x) : isEmpty(x);
    if (c.op === 'filled') return f.t === 'checkbox' ? ticked(x) : !isEmpty(x);
    if (isEmpty(c.v)) return true;
    if (f.t === 'checkbox') return ticked(x) === !['no', 'false', 'unticked', '0'].includes(low(c.v));
    if (c.op === 'before' || c.op === 'after') { const d = day(x); return !!d && (c.op === 'before' ? d < c.v : d > c.v); }
    if (c.op === 'more' || c.op === 'less') return !isEmpty(x) && (c.op === 'more' ? Number(x) > Number(c.v) : Number(x) < Number(c.v));
    if (c.op === 'has') return low(x).includes(low(c.v));
    const same = TIME.includes(f.t) ? day(x) === c.v : NUM.includes(f.t) ? !isEmpty(x) && Number(x) === Number(c.v) : low(x) === low(c.v);
    return c.op === 'isnt' ? !same : same;
  }
  const at = (t, fid) => t.f.findIndex((f) => f.id === fid);
  const passes = (t, v, filters) => (filters || []).every((c) => { const i = at(t, c.f); return i < 0 || match(v[i], c, t.f[i]); });
  /** the rows a view shows, in order: newest first, then the filter, then the sort (ties stay newest first; empties last either way). vals: row id -> values by field position */
  function apply(t, vals, spec) {
    const rows = newest(t.r).filter((r) => passes(t, vals.get(r.id) || [], spec.filters));
    const i = spec.sort ? at(t, spec.sort.f) : -1;
    if (i < 0) return rows;
    const f = t.f[i], sign = spec.sort.dir === 'desc' ? -1 : 1;
    const key = (r) => { const x = vals.get(r.id)[i]; if (f.t === 'checkbox') return ticked(x) ? 1 : 0; if (isEmpty(x)) return null; if (NUM.includes(f.t)) return Number(x); return String(x); };
    return rows.map((r, n) => [r, key(r), n]).sort((a, b) => {
      if (a[1] === null || b[1] === null) return a[1] === b[1] ? a[2] - b[2] : a[1] === null ? 1 : -1;
      const c = typeof a[1] === 'number' && typeof b[1] === 'number' ? a[1] - b[1] : String(a[1]).localeCompare(String(b[1]), undefined, { numeric: true, sensitivity: 'base' });
      return c ? sign * c : a[2] - b[2];
    }).map((x) => x[0]);
  }
  /** rows by one field: [{ key, label, rows }]. The choices the field comes with are first, in their order, and then any other as it was first seen in the data; what has none comes before them (left out of a field with choices when nothing is without one). */
  function groups(t, f, rows, vals) {
    const i = at(t, f.id), out = new Map();
    if (f.t === 'checkbox') { out.set(false, { key: false, label: 'Not ' + f.n.toLowerCase(), rows: [] }); out.set(true, { key: true, label: f.n, rows: [] }); }
    else {
      out.set('', { key: '', label: 'No ' + f.n, rows: [] }); for (const c of choices(f)) out.set(c, { key: c, label: c, rows: [] });
      for (const r of t.r) { const x = (vals.get(r.id) || [])[i]; if (!isEmpty(x) && !out.has(String(x))) out.set(String(x), { key: String(x), label: String(x), rows: [] }); }
    }
    for (const r of rows) { const x = vals.get(r.id)[i], k = f.t === 'checkbox' ? ticked(x) : isEmpty(x) ? '' : String(x); if (!out.has(k)) out.set(k, { key: k, label: String(k), rows: [] }); out.get(k).rows.push(r); }
    return [...out.values()].filter((x) => x.key !== '' || x.rows.length || !choices(f).length);
  }
  const condition = (t, c) => { const f = t.f[at(t, c.f)]; return !f ? '' : f.n + ' ' + OPS[c.op] + (c.op === 'empty' || c.op === 'filled' ? '' : ' ' + c.v); };
  function sentence(t, spec) {
    const out = [], where = (spec.filters || []).map((c) => condition(t, c)).filter(Boolean), s = spec.sort && t.f[at(t, spec.sort.f)], g = spec.group && t.f[at(t, spec.group)];
    if (where.length) out.push('showing records where ' + where.join(' and '));
    if (s) out.push('sorted by ' + s.n + ', ' + sortWords(s)[spec.sort.dir === 'desc' ? 1 : 0]);
    if (g) out.push('grouped by ' + g.n);
    const line = out.join(' · ');
    return line ? line[0].toUpperCase() + line.slice(1) : '';
  }
  /** why a pinned record will not stay where it is once it is left */
  function warning(t, rid, vals, spec) {
    if (!passes(t, vals.get(rid) || [], spec.filters)) return 'The filter would hide it, so it will be hidden when you leave it.';
    return spec.sort && at(t, spec.sort.f) >= 0 ? 'Sorting will move it when you leave it.' : '';
  }
  const id = (x) => (typeof x === 'string' && /^[\w.\-]{1,80}$/.test(x) ? x : '');   // regex-ok: id format
  /** a view as written in the log, held to its shape: another member wrote it */
  function parseSaved(json) {
    let j; try { j = JSON.parse(json); } catch (e) { return null; }
    if (!j || typeof j !== 'object' || Array.isArray(j) || typeof j.name !== 'string' || !j.name.trim()) return null;
    const filters = (Array.isArray(j.filters) ? j.filters : []).filter((c) => c && id(c.f) && Object.hasOwn(OPS, c.op) && (typeof c.v === 'string' || typeof c.v === 'number' || c.v === undefined)).map((c) => ({ f: c.f, op: c.op, v: String(c.v ?? '') }));
    const sort = j.sort && id(j.sort.f) ? { f: j.sort.f, dir: j.sort.dir === 'desc' ? 'desc' : 'asc' } : null;
    return { name: j.name.trim().slice(0, 60), spec: { type: TYPES.some((x) => x[0] === j.type) ? j.type : '', filters, sort, group: id(j.group), date: id(j.date) } };
  }
  /** a file of records (CSV, TSV, one JSON record a line, a JSON list) as { cols, rows }; null when it is not one. `csv` is the page's own parser. */
  function records(name, text, csv) {
    const ext = (/\.([a-z]+)$/i.exec(name) || [])[1] || '', kind = ext.toLowerCase();   // regex-ok: the end of a file name
    const obj = (x) => x && typeof x === 'object' && !Array.isArray(x);
    if (kind === 'csv' || kind === 'tsv') {
      const all = csv(text.replace(/^\uFEFF/, ''), kind === 'tsv' ? '\t' : ',').filter((r) => r.some((c) => c !== ''));
      return all.length ? { cols: all[0].map((c, i) => c.trim() || 'Column ' + (i + 1)), rows: all.slice(1).map((r) => all[0].map((_, i) => r[i] || '')) } : null;
    }
    let list;
    try {
      if (kind === 'jsonl' || kind === 'ndjson') list = text.split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l));
      else if (kind === 'json') { const j = JSON.parse(text); list = Array.isArray(j) ? j : [j]; if (!Array.isArray(j) && !(obj(j) && Array.isArray(j.records))) return null; }
      else return null;
    } catch (e) { return null; }
    if (!list.length || !list.every(obj)) return null;
    // an Airtable answer kept word for word: a line that describes the table (its field names), then pages of { records: [{ id, fields }] }
    const head = list[0].table && Array.isArray(list[0].table.fields) ? list.shift().table.fields : null;
    const recs = list.flatMap((x) => (Array.isArray(x.records) ? x.records : [x])).filter(obj).map((r) => (obj(r.fields) ? r.fields : r));
    const keys = head ? head.map((f) => f.id) : [], seen = new Set(keys);
    for (const r of recs) for (const k of Object.keys(r)) if (!seen.has(k)) { seen.add(k); keys.push(k); }
    if (!keys.length) return null;
    const say = (v) => (v == null ? '' : typeof v !== 'object' ? v : Array.isArray(v) ? v.map(say).join(', ') : String(v.name || v.email || v.filename || v.text || JSON.stringify(v)));
    return { cols: keys.map((k) => ((head || []).find((f) => f.id === k) || {}).name || k), rows: recs.map((r) => keys.map((k) => say(r[k]))) };
  }
  return { records, choices, begin, pointing, TYPES, OPS, NUM, TIME, isEmpty, companion, opsFor, sortWords, defaults, newest, day, match, passes, apply, groups, condition, sentence, warning, parseSaved };
})();

/* ================= the page ================= */
const TV_KEY = 'eodb-tableview';
let TV_MEM = null;   // what each table is showing on this device (a way of looking, so not in the log until it is saved as a view)
let PIN = null;      // the record just added, held at the top: { tb, rid, type, col, day, focus, draft, fresh }
let TVF = { tb: '', draft: {} };   // what is typed into the Form view and not yet added

function tvStore() { if (TV_MEM) return TV_MEM; try { const v = JSON.parse(localStorage.getItem(TV_KEY) || '{}'); TV_MEM = v && typeof v === 'object' ? v : {}; } catch (e) { TV_MEM = {}; } return TV_MEM; }
/** what this table is showing: the type (a computer begins on the grid, a phone on the list), filters, sort, group, the calendar's date field, the saved view in use */
function tvSpec(t) {
  const s = tvStore()[t.id] || {}, d = TV.defaults(t), has = (x) => (t.f.some((f) => f.id === x) ? x : '');
  let type = s.type;
  if (!TV.TYPES.some((x) => x[0] === type)) type = (typeof viewMode === 'function' ? viewMode('data', phone() ? 'objects' : 'table') : 'table') === 'table' ? 'grid' : 'list';
  return { type, filters: Array.isArray(s.filters) ? s.filters : [], sort: s.sort && has(s.sort.f) ? s.sort : null, group: has(s.group), date: has(s.date) || d.date,
    month: s.month || '', day: s.day || '', saved: s.saved || '' };
}
function tvSet(tb, patch) {
  const all = tvStore(); all[tb] = Object.assign({}, all[tb], patch);
  try { localStorage.setItem(TV_KEY, JSON.stringify(all)); } catch (e) { /* kept for this page only */ }
}

const tvVals = (t) => { const v = computeTable(t); return new Map(t.r.map((r, i) => [r.id, v[i]])); };
const tvLinks = (f) => f.t === 'link' && !!TB(f.to);   // a link whose table is here can be picked; an imported one is only words
const tvEd = (f) => !ENGINE.mirror && EDITABLE(f) && (f.t !== 'link' || tvLinks(f)) && !TV.companion(f);
const tvAttr = (o) => Object.entries(o).map(([k, v]) => ' data-' + k + '="' + esc(v) + '"').join('');
const tvBtn = (act, inner, more = {}, cls = 'b') => '<button type="button" class="' + cls + '" data-tv="' + act + '"' + tvAttr(more) + '>' + inner + '</button>';

/* ---- one record drawn small ---- */
function tvImage(t, r, fid) {
  const hash = fid && fileHashOf(r.v[fid]), file = hash && D.files.find((x) => x.hash === hash);
  if (!file || !/^image\/(png|jpe?g|gif|webp)$/.test(file.type || '')) return '';   // regex-ok: picture formats
  const url = iconUrl(hash);
  return url ? '<img class="tvimg" src="' + esc(url) + '" alt="' + esc(file.name) + '" loading="lazy" draggable="false">' : '<span class="tvimg tvwait">' + ic('paperclip') + '</span>';
}
function tvTitle(t, vals, r) {
  const d = TV.defaults(t), i = t.f.findIndex((f) => f.id === d.title), v = i < 0 ? '' : vals.get(r.id)[i];
  return TV.isEmpty(v) ? '<span class="note">Untitled</span>' : esc(typeof v === 'object' ? '' : v);
}
function tvFacts(t, vals, r, n, skip = []) {
  const d = TV.defaults(t), out = [];
  t.f.forEach((f, i) => {
    if (out.length >= n || f.id === d.title || f.id === d.cover || skip.includes(f.id) || TV.companion(f) || TV.isEmpty(vals.get(r.id)[i])) return;
    out.push('<span class="tvf"><small>' + esc(f.n) + '</small> <span>' + cell(f, vals.get(r.id)[i]) + '</span></span>');
  });
  return out.join('');
}
const tvCard = (t, r, inner, more = '') => '<div class="rcard tvcard" role="button" tabindex="0" data-tv="open" data-card="' + esc(r.id) + '" data-tb="' + esc(t.id) + '">' + inner + more + '</div>';

/* ---- the fields of a record, open to type in: the pinned card, the pinned grid row and the Form view ---- */
function tvInput(f, value, mark, options) {
  const attrs = mark + ' aria-label="' + esc(f.n) + '"', v = value == null ? '' : value;
  if (f.t === 'checkbox') return '<input type="checkbox"' + attrs + (v ? ' checked' : '') + '>';
  const pick = (l) => '<select class="txt"' + attrs + '><option value=""></option>' + l.map(([k, label]) => '<option value="' + esc(k) + '"' + (String(v) === k ? ' selected' : '') + '>' + esc(label) + '</option>').join('') + '</select>';
  if (tvLinks(f)) {
    const to = TB(f.to), name = TV.defaults(to).title, l = to.r.map((r) => ['row:' + r.id, String(r.v[name] ?? '') || 'Untitled']).sort((a, b) => a[1].localeCompare(b[1]));
    return pick([['new:', 'New\u2026'], ...(v && !l.some((x) => x[0] === v) ? [[String(v), String(v).startsWith('row:') ? 'Deleted' : String(v)]] : []), ...l]);
  }
  if (f.t === 'single' && TV.choices(f).length) return pick([...new Set([...TV.choices(f), ...(options || []), ...(v ? [String(v)] : [])])].map((x) => [x, x]));
  if (f.t === 'longtext') return '<textarea class="txt" rows="2"' + attrs + '>' + esc(v) + '</textarea>';
  const type = f.t === 'datetime' ? 'datetime-local' : INPUTS[f.t] || 'text';
  const shown = f.t === 'datetime' && v ? tvLocal(v) : v;
  const list = f.t === 'single' && options && options.length ? ' list="tvl-' + esc(f.id) + '"' : '';
  return '<input class="txt" type="' + type + '"' + (type === 'number' ? ' inputmode="decimal" step="any"' : '') + list + attrs + ' value="' + esc(shown) + '">'
    + (list ? '<datalist id="tvl-' + esc(f.id) + '">' + options.map((o) => '<option value="' + esc(o) + '"></option>').join('') + '</datalist>' : '');
}
function tvLocal(v) { const d = new Date(v); return Number.isNaN(d.getTime()) ? v : TV.day(v) + 'T' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); }
const tvOptions = (t, f) => [...new Set(t.r.map((r) => r.v[f.id]).filter((x) => !TV.isEmpty(x)).map(String))];
const tvShown = (r, f) => (PIN && PIN.rid === r.id && Object.hasOwn(PIN.draft, f.id) ? PIN.draft[f.id] : r.v[f.id]);
/** the fields in the order to type them: the name first */
const tvOrder = (t) => { const d = TV.defaults(t).title; return t.f.filter(tvEd).sort((a, b) => (b.id === d) - (a.id === d)); };
function tvPinHead(t, vals, spec) {
  const why = TV.warning(t, PIN.rid, vals, spec);
  return '<div class="tvpinh"><span><b>New record</b>, kept at the top while you type.' + (why ? ' <span class="tvwhy">' + esc(why) + '</span>' : '') + (PIN.note ? ' ' + esc(PIN.note) : '') + '</span>'
    + tvBtn('done', 'Done', {}, 'b p') + '</div>';
}
function tvPinCard(t, vals, spec) {
  const r = t.r.find((x) => x.id === PIN.rid); if (!r) return '';
  return '<div class="tvpin" data-pin="' + esc(r.id) + '">' + tvPinHead(t, vals, spec)
    + tvOrder(t).map((f) => '<label class="ff' + (f.t === 'checkbox' ? ' fck' : '') + '"><span class="fl">' + esc(f.n) + '</span>' + tvInput(f, tvShown(r, f), ' data-pf="' + esc(f.id) + '"', tvOptions(t, f)) + '</label>').join('') + '</div>';
}

/* ---- the six views. Each gets the rows to show (the pinned one already taken out) ---- */
function tvGrouped(t, spec, rows, vals, draw) {
  const g = spec.group && t.f.find((f) => f.id === spec.group);
  if (!g) return draw(rows);
  return TV.groups(t, g, rows, vals).filter((x) => x.rows.length).map((x) => '<h3 class="tvgh">' + esc(x.label) + ' <span class="note">' + x.rows.length + '</span></h3>' + draw(x.rows)).join('');
}
const tvNone = (t, spec) => '<div class="empty"><p>' + (t.r.length ? 'No records match the filter.' : 'No records yet.') + '</p>' + (t.r.length && spec.filters.length ? tvBtn('clear', 'Show all records') : '') + '</div>';
function tvList(t, spec, rows, vals) {
  const pin = PIN ? tvPinCard(t, vals, spec) : '';
  return pin + (rows.length ? tvGrouped(t, spec, rows, vals, (l) => l.map((r) => tvCard(t, r, '<b>' + tvTitle(t, vals, r) + '</b><span class="tvfacts">' + tvFacts(t, vals, r, 3) + '</span>')).join('')) : pin ? '' : tvNone(t, spec));
}
function tvGallery(t, spec, rows, vals) {
  const d = TV.defaults(t), card = (r) => tvCard(t, r, '<span class="tvcover">' + (tvImage(t, r, d.cover) || '<span class="note">No picture</span>') + '</span><b>' + tvTitle(t, vals, r) + '</b>' + tvFacts(t, vals, r, 2));
  const pin = PIN ? tvPinCard(t, vals, spec) : '';
  return pin + (rows.length ? tvGrouped(t, spec, rows, vals, (l) => '<div class="tvgal">' + l.map(card).join('') + '</div>') : pin ? '' : tvNone(t, spec));
}
const tvBoardField = (t, spec) => t.f.find((f) => f.id === spec.group && ['single', 'checkbox', 'text'].includes(f.t)) || t.f.find((f) => f.id === TV.defaults(t).group);
function tvBoard(t, spec, rows, vals) {
  const g = tvBoardField(t, spec);
  if (!g) return (PIN ? tvPinCard(t, vals, spec) : '') + '<div class="empty"><p>A board puts records in columns by a choice, such as a status. This table has no choice field yet.</p>' + (ENGINE.mirror ? '' : tvBtn('addfield', ic('plus') + ' Add a choice field', {}, 'b p')) + '</div>';
  const cols = TV.groups(t, g, rows, vals), d = TV.defaults(t), can = tvEd(g);
  if (PIN && !cols.some((c) => c.key === PIN.col)) cols.unshift({ key: PIN.col, label: PIN.col === '' ? 'No ' + g.n : String(PIN.col), rows: [] });
  const cash = t.f.find((f) => f.t === 'currency'), sum = (l) => (cash ? l.reduce((a, r) => a + (Number(r.v[cash.id]) || 0), 0) : 0);
  const move = (r, key) => (can ? '<select class="tvmove" aria-label="Move to" data-move="' + esc(r.id) + '"' + tvAttr({ f: g.id, tb: t.id }) + '>' + cols.map((c) => '<option' + (c.key === key ? ' selected' : '') + tvAttr({ v: String(c.key) }) + '>' + esc(c.label) + '</option>').join('') + '</select>' : '');
  return '<div class="tvboard">' + cols.map((c) => '<section class="tvcol" data-drop="' + esc(String(c.key)) + '"' + tvAttr({ f: g.id, tb: t.id }) + '>'
    + '<header><b>' + esc(c.label) + '</b> <span class="note">' + (c.rows.length + (PIN && PIN.col === c.key ? 1 : 0)) + (sum(c.rows) ? ' \u00b7 $' + sum(c.rows).toLocaleString() : '') + '</span>' + (can ? tvBtn('new', ic('plus'), { col: String(c.key), 'aria-label': 'Add to ' + c.label }, 'tool tvcoladd') : '') + '</header>'
    + (PIN && PIN.col === c.key ? tvPinCard(t, vals, spec) : '')
    + c.rows.map((r) => tvCard(t, r, (can ? '<span class="tvgrip" data-grip aria-hidden="true">⠿</span>' : '') + tvImage(t, r, d.cover) + '<b>' + tvTitle(t, vals, r) + '</b>' + tvFacts(t, vals, r, 2, [g.id]), move(r, c.key))).join('')
    + '</section>').join('') + '</div>';
}
const tvToday = () => TV.day(new Date().toISOString());
const tvMonthOf = (spec) => spec.month || (spec.day || tvToday()).slice(0, 7);
const tvDayWords = (d) => { const [y, m, k] = d.split('-').map(Number); return new Date(y, m - 1, k).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' }); };
function tvCalendar(t, spec, rows, vals) {
  const f = t.f.find((x) => x.id === spec.date && TV.TIME.includes(x.t));
  if (!f) return (PIN ? tvPinCard(t, vals, spec) : '') + '<div class="empty"><p>A calendar places records by a date. This table has no date field yet.</p>' + (ENGINE.mirror ? '' : tvBtn('addfield', ic('plus') + ' Add a date field', {}, 'b p')) + '</div>';
  const i = t.f.indexOf(f), month = tvMonthOf(spec), [y, m] = month.split('-').map(Number), today = tvToday();
  const selected = PIN && PIN.day ? PIN.day : spec.day && spec.day.startsWith(month) ? spec.day : today.startsWith(month) ? today : month + '-01';
  const byDay = new Map(); let undated = 0;
  for (const r of rows) { const d = TV.day(vals.get(r.id)[i]); if (!d) { undated++; continue; } if (!byDay.has(d)) byDay.set(d, []); byDay.get(d).push(r); }
  const can = tvEd(f);
  const chip = (r) => '<div class="tvchip" tabindex="0" role="button" data-tv="open"' + tvAttr({ card: r.id, tb: t.id }) + '>' + tvTitle(t, vals, r) + '</div>';
  const lead = (new Date(y, m - 1, 1).getDay() + 6) % 7, n = new Date(y, m, 0).getDate();
  let cells = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'].map((w) => '<div class="tvwd">' + w + '</div>').join('') + '<div class="tvblank"></div>'.repeat(lead);
  for (let k = 1; k <= n; k++) {
    const d = month + '-' + String(k).padStart(2, '0'), l = byDay.get(d) || [], pinned = PIN && PIN.day === d, total = l.length + (pinned ? 1 : 0);
    cells += '<div class="tvday' + (d === selected ? ' on' : '') + (d === today ? ' today' : '') + '" data-tv="day" data-drop="' + d + '"' + tvAttr({ d, f: f.id, tb: t.id }) + '>'
      + '<button type="button" class="tvnum" aria-label="' + esc(tvDayWords(d) + ', ' + total + ' records') + '">' + k + '</button>'
      + (pinned ? '<div class="tvchip tvnewchip">New record</div>' : '') + l.slice(0, pinned ? 2 : 3).map(chip).join('')
      + (total > 3 ? '<span class="note">+' + (total - 3) + '</span>' : '') + (total ? '<i class="tvdot">' + total + '</i>' : '') + '</div>';
  }
  const list = byDay.get(selected) || [];
  return '<div class="tvcalh">' + tvBtn('month', ic('arrow-left'), { n: -1, 'aria-label': 'Month before' }, 'tool') + '<b>' + esc(new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })) + '</b>'
    + tvBtn('month', ic('arrow-right'), { n: 1, 'aria-label': 'Month after' }, 'tool') + tvBtn('today', 'Today', {}, 'tool') + '<span class="note">by ' + esc(f.n) + '</span></div>'
    + '<section class="tvdaypanel" data-drop="' + selected + '"' + tvAttr({ f: f.id, tb: t.id }) + '><header><b>' + esc(tvDayWords(selected)) + '</b>' + (can ? tvBtn('new', ic('plus') + ' Add on this day', { day: selected }) : '') + '</header>'
    + (PIN ? tvPinCard(t, vals, spec) : '')
    + (list.map((r) => tvCard(t, r, (can ? '<span class="tvgrip" data-grip aria-hidden="true">⠿</span>' : '') + '<b>' + tvTitle(t, vals, r) + '</b><span class="tvfacts">' + tvFacts(t, vals, r, 2, [f.id]) + '</span>')).join('') || (PIN ? '' : '<p class="note">Nothing on this day.</p>')) + '</section>'
    + '<div class="tvmonth">' + cells + '</div>' + (undated ? '<p class="note">' + undated + ' record' + (undated === 1 ? ' has' : 's have') + ' no ' + esc(f.n) + '. See them in the Grid or List.</p>' : '');
}
function tvForm(t, spec, rows, vals) {
  if (TVF.tb !== t.id) TVF = { tb: t.id, draft: {} };
  const add = tvBtn('submit', ic('plus') + ' Add record', {}, 'b p wide');
  return (PIN ? '<p class="tvadded" role="status">Added. You can still change it here.</p>' + tvPinCard(t, vals, spec) : '')
    + (ENGINE.mirror ? '<p class="note">This device can only look, so the form cannot add records.</p>' : '<div class="tvform">' + add
      + tvOrder(t).map((f) => '<label class="ff' + (f.t === 'checkbox' ? ' fck' : '') + '"><span class="fl">' + esc(f.n) + '</span>' + tvInput(f, TVF.draft[f.id], ' data-ff="' + esc(f.id) + '"', tvOptions(t, f)) + '</label>').join('') + add
      + '<p class="note">To let people without this space answer, ' + tvBtn('publish', 'share a public form', {}, 'link') + '.</p></div>');
}

/* ---- the switcher, the controls and the view ---- */
const tvSaved = (tb) => (D.views || []).filter((v) => v.tb === tb).map((v) => { const p = TV.parseSaved(v.json); return p && { id: v.id, eid: v.eid, ...p }; }).filter(Boolean);
const tvSame = (a, b) => JSON.stringify([a.type, a.filters, a.sort, a.group, a.date]) === JSON.stringify([b.type, b.filters, b.sort, b.group, b.date]);
const tvWhat = (t, spec) => ({ type: spec.type, filters: spec.filters, sort: spec.sort, group: spec.group, date: spec.date === TV.defaults(t).date ? '' : spec.date });
const TV_ICONS = { grid: 'grid-nine', board: 'table', calendar: 'calendar-blank', gallery: 'file-image', list: 'list-checks', form: 'note-pencil' };
function tvBar(t, spec) {
  const tabs = '<div class="tvtabs" role="tablist" aria-label="View">' + TV.TYPES.map(([k, l]) => '<button type="button" role="tab" aria-selected="' + (spec.type === k) + '" class="tvtab' + (spec.type === k ? ' on' : '') + '" data-tv="type" data-type="' + k + '">' + ic(TV_ICONS[k]) + '<span>' + l + '</span></button>').join('') + '</div>';
  const g = spec.type === 'board' ? tvBoardField(t, spec) : t.f.find((x) => x.id === spec.group), date = t.f.find((x) => x.id === spec.date);
  const by = spec.type === 'calendar' ? tvBtn('groupsheet', 'Date' + (date ? ': ' + esc(date.n) : ''), {}, 'tool')
    : spec.type === 'board' ? tvBtn('groupsheet', 'Columns' + (g ? ': ' + esc(g.n) : ''), {}, 'tool')
      : spec.type === 'form' ? '' : tvBtn('groupsheet', 'Group' + (g ? ': ' + esc(g.n) : ''), {}, 'tool' + (g ? ' on' : ''));
  const controls = '<div class="tvctl">' + (ENGINE.mirror || !t.f.length ? '' : tvBtn('new', ic('plus') + ' New record', {}, 'b p tvnew'))
    + (spec.type === 'form' ? '' : tvBtn('filtersheet', 'Filter' + (spec.filters.length ? ' (' + spec.filters.length + ')' : ''), {}, 'tool' + (spec.filters.length ? ' on' : ''))
      + tvBtn('sortsheet', 'Sort' + (spec.sort ? ' (1)' : ''), {}, 'tool' + (spec.sort ? ' on' : '')) + by) + '</div>';
  const saved = tvSaved(t.id), cur = saved.find((v) => v.id === spec.saved), changed = cur && !tvSame(tvWhat(t, spec), { ...cur.spec, type: cur.spec.type || spec.type });
  const chips = '<div class="tvsaved">' + saved.map((v) => tvBtn('view', esc(v.name), { id: v.id, 'aria-pressed': v.id === spec.saved }, 'chipb' + (v.id === spec.saved ? ' on' : ''))).join('')
    + (ENGINE.mirror || !t.f.length ? '' : (changed ? tvBtn('update', 'Save changes', {}, 'link') : '') + tvBtn('savesheet', 'Save view', {}, 'link') + (cur ? tvBtn('unsave', 'Delete view', {}, 'link') : '')) + '</div>';
  const line = spec.type === 'form' ? '' : TV.sentence(t, { ...spec, group: ['grid', 'list', 'gallery'].includes(spec.type) ? spec.group : '' });
  return '<div class="tvbar">' + tabs + controls + '</div>' + chips + (line ? '<p class="tvline">' + esc(line) + ' ' + tvBtn('clear', 'Clear', {}, 'link') + '</p>' : '');
}
/** everything under a table's title: the switcher, the controls and the chosen view */
function tvTable(t) {
  const spec = tvSpec(t);
  if (PIN && (PIN.tb !== t.id || PIN.type !== spec.type || !t.r.some((r) => r.id === PIN.rid))) tvDrop();
  if (!t.f.length) return tvBar(t, spec) + '<div class="empty"><p>This table has no fields yet.</p>' + (ENGINE.mirror ? '' : tvBtn('addfield', ic('plus') + ' Add a field', {}, 'b p wide')) + '</div>';
  const vals = tvVals(t), rows = TV.apply(t, vals, spec).filter((r) => !PIN || r.id !== PIN.rid);
  const body = spec.type === 'grid' ? vData(t, rows, vals, spec) : { board: tvBoard, calendar: tvCalendar, gallery: tvGallery, list: tvList, form: tvForm }[spec.type](t, spec, rows, vals);
  return tvBar(t, spec) + '<div class="tvbody" data-view="' + spec.type + '">' + body + '</div>';
}

/* ---- the pinned record ---- */
/** write what was typed into the pinned record and is not yet in the log */
async function tvFlush(pin = PIN) {
  if (!pin) return;
  const t = TB(pin.tb), r = t && t.r.find((x) => x.id === pin.rid); if (!r) return;
  let wrote = false;
  for (const [fid, v] of Object.entries(pin.draft)) if (String(r.v[fid] ?? '') !== String(v)) { await appendQ('cell=', { tb: pin.tb, rid: pin.rid, fid, v }); wrote = true; }
  if (wrote) D = fold();
}
function tvDrop() { const p = PIN; PIN = null; if (p) tvFlush(p); }
/** add a record, shown first and ready to type into. `at`: the board column or calendar day it was added to; `v`: what was typed already */
async function tvNew(tb, at = {}, v = {}) {
  if (ENGINE.mirror) return mirrorNote();
  await tvFlush(); PIN = null; D = fold();
  const t = TB(tb); if (!t) return;
  const spec = tvSpec(t), values = { ...TV.begin(t, tvToday()), ...v }, pin = { tb, type: spec.type, rid: autoId('r'), draft: {}, focus: null, fresh: true, col: '', day: '', note: '' };
  if (spec.type === 'board') {
    const g = tvBoardField(t, spec);
    if (g) { const col = at.col === undefined ? (g.t === 'checkbox' ? false : values[g.id] || '') : g.t === 'checkbox' ? at.col === 'true' : at.col; pin.col = col; if (col !== '' && col !== false) values[g.id] = col; }
  }
  if (spec.type === 'calendar') {
    const f = t.f.find((x) => x.id === spec.date), month = tvMonthOf(spec), today = tvToday();
    if (f) {
      const day = at.day || (spec.day && spec.day.startsWith(month) ? spec.day : today.startsWith(month) ? today : month + '-01');
      pin.day = tvEd(f) ? day : today;
      if (tvEd(f)) { values[f.id] = f.t === 'datetime' ? new Date(day + 'T12:00').toISOString() : day; pin.note = f.n + ' is set to this day.'; }
      tvSet(tb, { day: pin.day, month: pin.day.slice(0, 7) });
    }
  }
  const e = await appendQ('row+', { tb, id: pin.rid, v: values });
  if (e && e.id === null) return;
  PIN = pin; D = fold(); render();
}
/** after each draw: put the person back where they were typing, or in the new record's first field */
function tvTick() {
  if (PIN && U.sel !== PIN.tb) tvDrop();
  if (!PIN) return;
  const box = document.querySelector('#main [data-pin]'); if (!box) return;
  const modal = document.getElementById('modal'); if (modal && modal.classList.contains('on')) return;
  if (box.contains(document.activeElement) && !PIN.fresh) return;
  const want = PIN.fresh ? box.querySelector('input:not([type=checkbox]),textarea') : PIN.focus && box.querySelector('[data-pf="' + CSS.escape(PIN.focus) + '"]');
  if (PIN.fresh) { PIN.fresh = false; const bar = document.querySelector('.tvbar'); box.scrollIntoView({ block: 'nearest', inline: 'nearest' }); if (bar && box.getBoundingClientRect().top < bar.getBoundingClientRect().bottom) box.scrollIntoView({ block: 'center', inline: 'nearest' }); }
  if (want) { want.focus({ preventScroll: true }); PIN.focus = want.dataset.pf || null; }
}

/* ---- sheets: filter, sort, group, save ---- */
function tvSheet(title, body) { bottomSheet(title, body); if (!phone()) document.getElementById('modal').classList.remove('bottom'); }
const tvOpt = (v, label, on) => '<option value="' + esc(v) + '"' + (on ? ' selected' : '') + '>' + esc(label) + '</option>';
const tvPickable = (t) => t.f.filter((f) => !TV.companion(f));
function tvFilterSheet(tb, fid) {
  const t = TB(tb), spec = tvSpec(t), f = tvPickable(t).find((x) => x.id === fid) || tvPickable(t)[0]; if (!f) return;
  const now = spec.filters.map((c, i) => (TV.condition(t, c) ? '<div class="tvcond"><span>' + esc(TV.condition(t, c)) + '</span>' + tvBtn('unfilter', 'Remove', { tb, i }, 'link') + '</div>' : '')).join('');
  const type = TV.TIME.includes(f.t) ? 'date' : TV.NUM.includes(f.t) ? 'number' : 'text';
  const value = f.t === 'checkbox' ? '<select id="tvfv" class="txt" aria-label="Value">' + tvOpt('yes', 'ticked') + tvOpt('no', 'not ticked') + '</select>'
    : '<input id="tvfv" class="txt" aria-label="Value" type="' + type + '" list="tvfl" placeholder="Value"><datalist id="tvfl">' + (type === 'text' ? tvOptions(t, f).slice(0, 50).map((o) => '<option value="' + esc(o) + '"></option>').join('') : '') + '</datalist>';
  tvSheet('Filter', now + '<p class="note">Show records where</p><select id="tvff" class="txt" aria-label="Field" data-change="filterfield" data-tb="' + esc(tb) + '">' + tvPickable(t).map((x) => tvOpt(x.id, x.n, x.id === f.id)).join('') + '</select>'
    + '<select id="tvfo" class="txt u-mt8" aria-label="Condition">' + TV.opsFor(f).map((o) => tvOpt(o, TV.OPS[o])).join('') + '</select><div class="u-mt8">' + value + '</div>' + tvBtn('addfilter', 'Add condition', { tb }, 'b p wide u-mt8'));
}
function tvSortSheet(tb) {
  const t = TB(tb), s = tvSpec(t).sort;
  tvSheet('Sort', tvBtn('sort', 'Newest records first (no sort)' + (s ? '' : ' ✓'), { tb, f: '' }, 'srow')
    + tvPickable(t).map((f) => '<div class="tvsortrow"><span>' + esc(f.n) + '</span>' + ['asc', 'desc'].map((d, i) => tvBtn('sort', TV.sortWords(f)[i], { tb, f: f.id, dir: d }, 'b' + (s && s.f === f.id && s.dir === d ? ' p' : ''))).join('') + '</div>').join(''));
}
function tvGroupSheet(tb) {
  const t = TB(tb), spec = tvSpec(t), cal = spec.type === 'calendar', board = spec.type === 'board';
  const fields = tvPickable(t).filter((f) => (cal ? TV.TIME.includes(f.t) : board ? ['single', 'checkbox', 'text'].includes(f.t) : !['attach', 'longtext'].includes(f.t)));
  const cur = cal ? spec.date : board ? (tvBoardField(t, spec) || {}).id || '' : spec.group;
  const row = (id, label) => tvBtn('group', esc(label) + (id === cur ? ' ✓' : ''), { tb, f: id }, 'srow');
  tvSheet(cal ? 'Date shown' : board ? 'Columns' : 'Group by', (cal || board ? '' : row('', 'No grouping')) + fields.map((f) => row(f.id, f.n)).join('') || '<p class="note">No field fits yet.</p>');
}
function tvSaveSheet(tb) {
  tvSheet('Save view', '<p class="note">Saved views go with the space, so every device sees them.</p><input id="tvname" class="txt" aria-label="Name of the view" placeholder="Name, such as Open work" maxlength="60">' + tvBtn('save', 'Save', { tb }, 'b p wide u-mt8'));
  focusId('tvname');
}

/* ---- every click and change in a view comes through here (the page's markup carries data, never code) ---- */
async function tvClick(el, target) {
  const act = el.dataset.tv, tb = el.dataset.tb || U.sel, t = TB(tb); if (!t) return;
  const spec = tvSpec(t), redraw = () => { closeM(); render(); };
  if (act === 'open') { if (target.closest('button,a,select,input,label')) return; recordSheet(tb, el.dataset.card); }
  else if (act === 'new') await tvNew(tb, { col: el.dataset.col, day: el.dataset.day });
  else if (act === 'done') { await tvFlush(); PIN = null; render(); }
  else if (act === 'type') { await tvFlush(); PIN = null; tvSet(tb, { type: el.dataset.type }); render(); }
  else if (act === 'clear') { await tvFlush(); PIN = null; tvSet(tb, { filters: [], sort: null, group: '', saved: '' }); render(); }
  else if (act === 'day') { tvSet(tb, { day: el.dataset.d }); render(); }
  else if (act === 'month') { const [y, m] = tvMonthOf(spec).split('-').map(Number), d = new Date(y, m - 1 + Number(el.dataset.n), 1); tvSet(tb, { month: TV.day(d.toISOString()).slice(0, 7), day: '' }); render(); }
  else if (act === 'today') { tvSet(tb, { month: tvToday().slice(0, 7), day: tvToday() }); render(); }
  else if (act === 'addfield') openTypes();
  else if (act === 'publish') openForm(tb);
  else if (act === 'submit') {
    const v = {};
    for (const [fid, x] of Object.entries(TVF.draft)) if (!TV.isEmpty(x) && x !== false) v[fid] = x;
    if (!Object.keys(v).length) { const first = document.querySelector('[data-ff]'); if (first) first.focus(); return; }
    TVF = { tb, draft: {} }; scrollTo(0, 0); await tvNew(tb, {}, v);
  } else if (act === 'filtersheet') tvFilterSheet(tb);
  else if (act === 'addfilter') {
    const f = document.getElementById('tvff').value, op = document.getElementById('tvfo').value, v = document.getElementById('tvfv').value.trim();
    if (v === '' && op !== 'empty' && op !== 'filled') { document.getElementById('tvfv').focus(); return; }
    tvSet(tb, { filters: [...spec.filters, { f, op, v: op === 'empty' || op === 'filled' ? '' : v }] }); redraw();
  } else if (act === 'unfilter') { tvSet(tb, { filters: spec.filters.filter((_, i) => i !== Number(el.dataset.i)) }); redraw(); }
  else if (act === 'sortsheet') tvSortSheet(tb);
  else if (act === 'sort') { tvSet(tb, { sort: el.dataset.f ? { f: el.dataset.f, dir: el.dataset.dir } : null }); redraw(); }
  else if (act === 'groupsheet') tvGroupSheet(tb);
  else if (act === 'group') { tvSet(tb, spec.type === 'calendar' ? { date: el.dataset.f } : { group: el.dataset.f }); redraw(); }
  else if (act === 'savesheet') tvSaveSheet(tb);
  else if (act === 'save') {
    const name = document.getElementById('tvname').value.trim(); if (!name) { document.getElementById('tvname').focus(); return; }
    const id = autoId('v'); await appendQ('view+', { id, tb, json: JSON.stringify({ name, ...tvWhat(t, spec) }) }); D = fold(); tvSet(tb, { saved: id }); redraw();
  } else if (act === 'view') {
    const v = tvSaved(tb).find((x) => x.id === el.dataset.id); if (!v) return;
    await tvFlush(); PIN = null;
    tvSet(tb, { ...v.spec, type: v.spec.type || spec.type, saved: v.id }); render();
  } else if (act === 'update') {
    const v = tvSaved(tb).find((x) => x.id === spec.saved); if (!v) return;
    await appendQ('view=', { id: v.id, tb, json: JSON.stringify({ name: v.name, ...tvWhat(t, spec) }) }); D = fold(); render();
  } else if (act === 'unsave') {
    const v = tvSaved(tb).find((x) => x.id === spec.saved); if (!v) return;
    tvSet(tb, { saved: '' }); await trash(v.eid, v.name);
  }
}
/** "New…" in a linked field: the list gives way to a box for the new record's name. Where it goes is carried along: a record's sheet (data-lf: table|record|field), the pinned record, or the Form view */
function tvNewLinked(x) {
  const [tb, rid, fid] = x.dataset.lf ? x.dataset.lf.split('|') : x.dataset.pf ? [PIN.tb, PIN.rid, x.dataset.pf] : [TVF.tb, '', x.dataset.ff], f = TB(tb).f.find((y) => y.id === fid), i = document.createElement('input');
  i.className = 'txt'; i.dataset.ln = [tb, rid, fid].join('|'); i.placeholder = 'Name'; i.setAttribute('aria-label', 'New ' + f.n); x.replaceWith(i); i.focus();
}
async function tvLinkMade(x) {
  const [tb, rid, fid] = x.dataset.ln.split('|'), name = x.value.trim(), f = TB(tb).f.find((y) => y.id === fid), to = TB(f.to); if (!name || !to) return;
  const id = autoId('r'), e = await appendQ('row+', { tb: to.id, id, v: { ...TV.begin(to, tvToday()), [TV.defaults(to).title]: name } }); if (!e || e.id === null) return;
  if (rid) await appendQ('cell=', { tb, rid, fid, v: 'row:' + id }); else TVF.draft[fid] = 'row:' + id;
  const sheet = !!x.closest('#sheet'); D = fold(); render(); if (sheet) recordSheet(tb, rid);
}
/** what points at a record, under it in its sheet: a person's deals, to-dos and talks */
function tvPointing(t, rid) {
  return TV.pointing(D.tb, t, rid).map(({ t: o, f, rows }) => { const vals = rows.length ? tvVals(o) : null;
    return '<section class="tvpoint"><header><b>' + esc(o.name) + '</b> <span class="note">' + rows.length + '</span>' + (ENGINE.mirror ? '' : '<button type="button" class="tool" aria-label="Add to ' + esc(o.name) + '" onclick="tvAddPointing(\'' + o.id + '\',\'' + f.id + '\',\'' + esc(rid) + '\')">' + ic('plus') + '</button>') + '</header>'
      + rows.map((r) => '<button type="button" class="tvpointed" onclick="recordSheet(\'' + o.id + '\',\'' + esc(r.id) + '\')"><b>' + tvTitle(o, vals, r) + '</b><span class="tvfacts">' + tvFacts(o, vals, r, 2, [f.id]) + '</span></button>').join('') + '</section>'; }).join('');
}
async function tvAddPointing(tb, fid, rid) {
  const t = TB(tb), id = autoId('r'); if (!t) return;
  const e = await appendQ('row+', { tb, id, v: { ...TV.begin(t, tvToday()), [fid]: 'row:' + rid } }); if (!e || e.id === null) return;
  D = fold(); render(); recordSheet(tb, id); const first = document.querySelector('#sheet input,#sheet select'); if (first) first.focus();
}
/** move a card: the one explicit edit a view makes. `to` is a column's choice or a calendar day */
async function tvMove(tb, rid, fid, to) {
  const t = TB(tb), f = t && t.f.find((x) => x.id === fid), r = t && t.r.find((x) => x.id === rid);
  if (!f || !r || !tvEd(f)) return;
  let v = to;
  if (f.t === 'checkbox') v = to === 'true';
  if (f.t === 'datetime') { const old = r.v[fid] ? new Date(r.v[fid]) : null, at = old && !Number.isNaN(old.getTime()) ? old : new Date(2000, 0, 1, 12), [y, m, d] = to.split('-').map(Number); at.setFullYear(y, m - 1, d); v = at.toISOString(); }
  if (f.t === 'date' || f.t === 'datetime') tvSet(tb, { day: to });
  if (f.t === 'checkbox' ? !!r.v[fid] === v : String(r.v[fid] ?? '') === v) return render();
  await act('cell=', { tb, rid, fid, v });
}

/* ================= a file of records, opened: shown as a table, never as raw text first ================= */
/** what a file holds as records, or null; and the live table made from it, when there is one */
function tvRecordFile(f, b) {
  if (!/\.(csv|tsv|jsonl|ndjson|json)$/i.test(f.name) || b.bytes.length > 5e6) return null;   // regex-ok: the end of a file name; a very large file is left to the plain viewer
  const data = TV.records(f.name, new TextDecoder().decode(b.bytes), parseTable);
  if (!data) return null;
  // an import keeps the service's answers beside the table, and says which table in the file entry: "<table id>:answers:<hash>"
  const from = typeof f.src === 'string' && f.src.includes(':answers:') ? f.src.split(':answers:')[0] : '';
  return { data, from, table: TB(from) || TB(csvTableIdOf(f.hash)) || null };
}
function tvFileGrid(rec) {
  const { cols, rows } = rec.data, n = Math.min(rows.length, 500);
  return '<div class="tvfile"><div class="wrap grid-wrap"><table class="grid"><thead><tr><th class="rn">#</th>' + cols.map((c) => '<th class="tvhead">' + esc(c) + '</th>').join('') + '</tr></thead><tbody>'
    + rows.slice(0, n).map((r, i) => '<tr><td class="rn">' + (i + 1) + '</td>' + r.map((v) => '<td>' + esc(v) + '</td>').join('') + '</tr>').join('')
    + '</tbody></table></div><div class="gfoot">' + (n < rows.length ? n + ' of ' : '') + rows.length + ' record' + (rows.length === 1 ? '' : 's') + (rec.from ? ' · Original import: a copy of what was brought in. Changes are made in the table.' : ' in this file') + '</div></div>';
}
/** open the file's table; make it first when there is none (the ids come from the file, so it is never made twice) */
function tvOpenTable(hash) {
  const f = D.files.find((x) => x.hash === hash), b = f && BLOBS.get(hash), rec = b && tvRecordFile(f, b); if (!rec) return;
  let t = rec.table;
  if (!t) {
    if (ENGINE.mirror) return mirrorNote();
    const seen = new Set(), cols = rec.data.cols.map((c) => { let name = c, k = 1; while (seen.has(name)) name = c + ' (' + (++k) + ')'; seen.add(name); return name; });
    try {
      const made = ENGINE.landTable({ name: f.name.replace(/(\.source)?\.[^.]+$/, ''), columns: cols, rows: rec.data.rows.map((r) => Object.fromEntries(cols.map((c, i) => [c, String(r[i])]))), ws: f.ws || U.ws, key: 'csv:' + hash });   // regex-ok: the end of a file name
      refreshLog(); D = fold(); t = TB(made.tableId);
    } catch (e) { U.msg = 'The table could not be made: ' + (e && e.message || e); return render(); }
  }
  if (!t) return;
  U.view = null; U.msg = ''; U.ws = t.ws; goTb(t.id);
}

if (typeof document !== 'undefined') (() => {
  let drag = null, swallow = false;
  // a click anywhere outside the pinned record is leaving it: it is written, and the view draws it where it belongs
  document.addEventListener('click', (e) => {
    if (swallow) { swallow = false; e.preventDefault(); e.stopPropagation(); return; }
    const el = e.target.closest && e.target.closest('[data-tv]');
    if (PIN && e.target.isConnected && !e.target.closest('[data-pin],#modal,#snack') && !(el && ['done', 'new'].includes(el.dataset.tv))) { tvDrop(); setTimeout(render, 0); }
    if (el) tvClick(el, e.target);
  }, true);
  document.addEventListener('keydown', (e) => {
    const el = e.target.closest && e.target.closest('[data-tv][role=button]');
    if (el && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); el.click(); return; }
    if (PIN && e.target.closest && e.target.closest('[data-pin]') && (e.key === 'Escape' || (e.key === 'Enter' && e.target.tagName === 'INPUT'))) { e.preventDefault(); e.target.blur(); tvFlush().then(() => { PIN = null; render(); }); }
    if (e.key === 'Enter' && e.target.id === 'tvname') document.querySelector('[data-tv="save"]').click();
  });
  const typed = (e) => {
    const x = e.target, fid = x.dataset && (x.dataset.pf || x.dataset.ff); if (!fid || x.value === 'new:') return false;
    const t = TB(x.dataset.pf ? PIN && PIN.tb : TVF.tb), f = t && t.f.find((y) => y.id === fid); if (!f) return false;
    let v = f.t === 'checkbox' ? x.checked : x.value;
    if (TV.NUM.includes(f.t) && v !== '') v = Number(v);
    if (f.t === 'datetime' && v) v = new Date(v).toISOString();
    (x.dataset.pf ? PIN : TVF).draft[fid] = v;
    return !!x.dataset.pf;
  };
  document.addEventListener('input', typed);
  document.addEventListener('change', (e) => {
    const x = e.target;
    if (x.value === 'new:' && x.tagName === 'SELECT' && x.dataset) tvNewLinked(x);
    else if (x.dataset && x.dataset.ln) tvLinkMade(x);
    else if (typed(e)) tvFlush();
    else if (x.dataset && x.dataset.move) tvMove(x.dataset.tb, x.dataset.move, x.dataset.f, x.options[x.selectedIndex].dataset.v);
    else if (x.dataset && x.dataset.change === 'filterfield') tvFilterSheet(x.dataset.tb, x.value);
  });
  document.addEventListener('focusin', (e) => { if (PIN && e.target.dataset && e.target.dataset.pf) PIN.focus = e.target.dataset.pf; });
  // dragging a card: a mouse takes it anywhere on the card, a finger by its grip (so the page still scrolls)
  document.addEventListener('pointerdown', (e) => {
    const card = e.target.closest && e.target.closest('.tvcard[data-card]');
    swallow = false;
    if (!card || e.button || !card.querySelector('[data-grip]') || e.target.closest('select,input,button,a')) return;
    if (e.pointerType !== 'mouse' && !e.target.closest('[data-grip]')) return;
    drag = { card, rid: card.dataset.card, x: e.clientX, y: e.clientY, ghost: null, over: null };
  });
  document.addEventListener('pointermove', (e) => {
    if (!drag) return;
    if (!drag.ghost) {
      if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 6) return;
      const box = drag.card.getBoundingClientRect(), g = drag.card.cloneNode(true);
      g.classList.add('tvghost'); g.style.width = box.width + 'px'; document.body.appendChild(g); drag.ghost = g; drag.dx = e.clientX - box.left; drag.dy = e.clientY - box.top;
    }
    e.preventDefault();
    drag.ghost.style.left = e.clientX - drag.dx + 'px'; drag.ghost.style.top = e.clientY - drag.dy + 'px';
    const under = document.elementFromPoint(e.clientX, e.clientY), over = under && under.closest('[data-drop]');
    if (drag.over && drag.over !== over) drag.over.classList.remove('tvover');
    if (over) over.classList.add('tvover');
    drag.over = over;
    const board = document.querySelector('.tvboard');
    if (e.clientY < 90 || e.clientY > innerHeight - 90) {   // near the top or bottom edge the page moves under the card
      let sc = document.querySelector('.tvbody');
      while (sc && !(sc.scrollHeight > sc.clientHeight && /auto|scroll/.test(getComputedStyle(sc).overflowY))) sc = sc.parentElement;   // regex-ok: a style value
      (sc || document.scrollingElement).scrollTop += e.clientY < 90 ? -14 : 14;
    }
    if (board) { const b = board.getBoundingClientRect(); if (e.clientX > b.right - 36) board.scrollLeft += 12; else if (e.clientX < b.left + 36) board.scrollLeft -= 12; }
  }, { passive: false });
  const end = (e) => {
    const d = drag; drag = null; if (!d || !d.ghost) return;
    d.ghost.remove(); if (d.over) d.over.classList.remove('tvover');
    swallow = true; setTimeout(() => { swallow = false; }, 50);
    if (e.type === 'pointerup' && d.over) tvMove(d.over.dataset.tb, d.rid, d.over.dataset.f, d.over.dataset.drop);
  };
  document.addEventListener('pointerup', end);
  document.addEventListener('pointercancel', end);
})();
