// viewmode.js: every list of things in the page can be drawn two ways, and the person chooses. OBJECTS is what each part has always shown (icons on Home, cards for notes,
// posters for videos, rows for files). TABLE is one row for each thing and a column for each fact worth sorting by (name, kind, size, where it is, when it changed).
//
// Nothing about the data changes: the same list the objects view draws is handed to the table, so the two cannot disagree about what is there. The choice is kept per part,
// on this device only (it is a way of looking, not something to share), and a click on a column's name sorts by it, a second click reverses it.
//
// The mechanics (the mode, the toggle, sorting, the table) are plain functions of their arguments and are tested without a page. The `*Rows` builders at the bottom say, for each
// part, which facts a row has; they read the page's own state (D, BLOBS, U) when called, the way drive.js does.
'use strict';

const VM_KEY = 'eodb-viewmode';
let VM_MEM = {};   // used when this browser will not keep a setting: the choice then lasts as long as the page
const VSORT = {};  // part -> { k, dir }: the column the table is sorted by, for as long as the page is open

/** the columns of each part's table: k names the fact on a row, t says how it is shown and compared (text, size in bytes, time, seconds) */
const VCOLS = {
  home:   [{ k: 'name', l: 'Name', t: 'text' }, { k: 'kind', l: 'Kind', t: 'text' }, { k: 'where', l: 'Where', t: 'text' }, { k: 'changed', l: 'Changed', t: 'time' }],
  files:  [{ k: 'name', l: 'Name', t: 'text' }, { k: 'kind', l: 'Kind', t: 'text' }, { k: 'size', l: 'Size', t: 'size' }, { k: 'where', l: 'On this device', t: 'text' }, { k: 'changed', l: 'Changed', t: 'time' }],
  notes:  [{ k: 'name', l: 'Note', t: 'text' }, { k: 'labels', l: 'Labels', t: 'text' }, { k: 'changed', l: 'Changed', t: 'time' }],
  docs:   [{ k: 'name', l: 'Title', t: 'text' }, { k: 'changed', l: 'Changed', t: 'time' }],
  sheets: [{ k: 'name', l: 'Title', t: 'text' }, { k: 'changed', l: 'Changed', t: 'time' }],
  videos: [{ k: 'name', l: 'Title', t: 'text' }, { k: 'length', l: 'Length', t: 'secs' }, { k: 'size', l: 'Size', t: 'size' }, { k: 'where', l: 'Kept on', t: 'text' }, { k: 'changed', l: 'Changed', t: 'time' }],
  audio:  [{ k: 'name', l: 'Title', t: 'text' }, { k: 'length', l: 'Length', t: 'secs' }, { k: 'changed', l: 'Changed', t: 'time' }],
};

function vmRead() { try { const v = JSON.parse(localStorage.getItem(VM_KEY) || '{}'); return v && typeof v === 'object' ? v : {}; } catch (e) { return VM_MEM; } }
/** 'objects' or 'table' for a part; `dflt` is what it shows until the person chooses (the data tables show a grid on a computer and cards on a phone) */
function viewMode(sec, dflt = 'objects') { const m = vmRead()[sec]; return m === 'table' || m === 'objects' ? m : dflt; }
function setViewMode(sec, m) {
  const v = Object.assign({}, vmRead()); v[sec] = m === 'table' ? 'table' : 'objects'; VM_MEM = v;
  try { localStorage.setItem(VM_KEY, JSON.stringify(v)); } catch (e) { /* kept for this page only */ }
  render();
}
/* two small pictures, so the choice takes little room beside a title: tiles for objects, lines for a table. Each button is still named in words for a tooltip and a screen reader. */
const VM_ICONS = {
  objects: '<svg class="i" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><rect x="3" y="3" width="5.5" height="5.5" rx="1"/><rect x="11.5" y="3" width="5.5" height="5.5" rx="1"/><rect x="3" y="11.5" width="5.5" height="5.5" rx="1"/><rect x="11.5" y="11.5" width="5.5" height="5.5" rx="1"/></svg>',
  table: '<svg class="i" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M3 4.5h14M3 10h14M3 15.5h14"/></svg>',
};
/** the two-button choice that sits in each part's bar */
function viewToggle(sec, dflt = 'objects') {
  const m = viewMode(sec, dflt), b = (v, label) => '<button class="vm' + (m === v ? ' on' : '') + '" type="button" aria-pressed="' + (m === v) + '" aria-label="' + label + '" title="' + label + '" onclick="setViewMode(\'' + sec + '\',\'' + v + '\')">' + VM_ICONS[v] + '</button>';
  return '<span class="vmode" role="group" aria-label="Show as">' + b('objects', 'Objects') + b('table', 'Table') + '</span>';
}
function vSort(sec, k) {
  const s = VSORT[sec];
  VSORT[sec] = s && s.k === k ? { k, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { k, dir: ((VCOLS[sec] || []).find((c) => c.k === k) || {}).t === 'time' ? 'desc' : 'asc' };   // a time first shows the newest
  render();
}
const vmEmpty = (x) => x == null || x === '' || (typeof x === 'number' && !Number.isFinite(x));
/** rows sorted by one column; what has no value in that column goes last whichever way it runs. Stable, so ties keep the part's own order. A copy: the list given is not changed. */
function vmSorted(rows, col, dir) {
  const sgn = dir === 'desc' ? -1 : 1, num = col.t !== 'text';
  return rows.map((r, i) => [r, i]).sort(([a, i], [b, j]) => {
    const x = a.v[col.k], y = b.v[col.k], ex = vmEmpty(x), ey = vmEmpty(y);
    if (ex || ey) return ex && ey ? i - j : ex ? 1 : -1;
    const c = num ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true, sensitivity: 'base' });
    return c ? sgn * c : i - j;
  }).map(([r]) => r);
}
function vmCell(col, x) {
  if (vmEmpty(x)) return '';
  if (col.t === 'size') return esc(fmtSize(x));
  if (col.t === 'secs') return esc(clock(x));
  if (col.t === 'time') return '<time title="' + esc(new Date(x).toLocaleString()) + '">' + esc(ago(x)) + '</time>';
  return esc(x);
}
/** the attributes that give a row the same right-click, menu key and hold menu as the object it stands for (contextmenu.js): m = { menu, key, k?, sec? } */
const vmMenu = (m) => (m ? ' data-menu="' + esc(m.menu) + '" data-key="' + esc(m.key) + '"' + (m.k ? ' data-k="' + esc(m.k) + '"' : '') + (m.sec !== undefined ? ' data-sec="' + esc(m.sec) + '"' : '') : '');
/** a part's list as a table. A row is { icon, go, away, m?, v: { name, ...the facts } }: `go` is what clicking it does (the same thing clicking the object does), `m` which menu it has. Rows keep the part's own order until a column is chosen. */
function objTable(sec, rows) {
  const cols = VCOLS[sec], s = VSORT[sec], sc = s && cols.find((c) => c.k === s.k), list = sc ? vmSorted(rows, sc, s.dir) : rows;
  const head = cols.map((c) => {
    const on = sc && sc.k === c.k;
    return '<th scope="col"' + (on ? ' aria-sort="' + (s.dir === 'asc' ? 'ascending' : 'descending') + '"' : '') + '><button type="button" class="vth" onclick="vSort(\'' + sec + '\',\'' + c.k + '\')">' + esc(c.l) + (on ? '<i aria-hidden="true">' + (s.dir === 'asc' ? ' ▲' : ' ▼') + '</i>' : '') + '</button></th>';
  }).join('');
  const body = list.map((r) => '<tr class="vtr' + (r.away ? ' away' : '') + '"' + vmMenu(r.m) + ' tabindex="0" onclick="' + r.go + '" onkeydown="if(event.key===\'Enter\'||event.key===\' \'){event.preventDefault();this.click()}">'
    + cols.map((c, i) => i === 0 ? '<th scope="row" class="vname"><span class="vwrap"><span class="vic">' + (r.icon || '') + '</span><span class="vtx">' + esc(r.v.name) + '</span></span></th>' : '<td class="v-' + c.t + '">' + vmCell(c, r.v[c.k]) + '</td>').join('') + '</tr>').join('');
  return '<div class="vtw"><table class="vtable" data-sec="' + sec + '"><thead><tr>' + head + '</tr></thead><tbody>' + body + '</tbody></table></div>';
}
/** what a part draws: its own objects, or the table of the same things. Both are given as functions, so only the one in use is built. */
const vmBody = (sec, rows, objects, dflt = 'objects') => (viewMode(sec, dflt) === 'table' ? objTable(sec, rows()) : objects());

/* ---- the facts of each part's rows ---- */
const vmWhen = () => lastTouched();
const vmKind = { note: 'Note', sheet: 'Spreadsheet', doc: 'Document', table: 'Table', file: 'File', video: 'Video' };
/** what a person calls a file's kind: the end of its name in capitals (PDF, ZIP), else what the reader made of it */
const vmFileKind = (x) => { const m = /\.([a-z0-9]{1,8})$/i.exec(shownName(x.name)); return m ? m[1].toUpperCase() : (fileKind(x) || 'file'); };   // regex-ok: the end of a file name
/** Files: the list vFiles draws (files and documents, each { t, name, hash | id, size, type }) */
function vmFilesRows(list) {
  const when = vmWhen();
  return list.map((x) => {
    const isFile = x.t === 'file', here = !isFile || BLOBS.has(x.hash), st = here ? null : fileStateOf(x.hash);
    return {
      icon: isFile ? ic(iconFor(fileKind(x))) : ic(x.t === 'note' ? 'note-pencil' : x.t === 'sheet' ? 'grid-nine' : 'file-text'), away: !here,
      go: isFile ? "U.view='" + x.hash + "';render()" : "U.sel='doc:" + x.id + "';render()", m: isFile ? { menu: 'item', k: 'file', key: x.hash, sec: 'files' } : { menu: 'item', k: x.t, key: x.id, sec: '' },
      v: { name: isFile ? shownName(x.name) : x.name, kind: isFile ? vmFileKind(x) : vmKind[x.t], size: isFile ? (x.size || 0) : undefined,
        where: !isFile ? '' : here ? 'Here' : st.state === 'arriving' ? 'Arriving' : st.state === 'stuck' ? 'Stuck' : 'Listed only', changed: when.get(isFile ? x.hash : x.id) },
    };
  });
}
/** Home: the items homeItems made, in the order Home shows them */
function vmHomeRows(items, folders = []) {
  const dirs = folders.map((g) => ({ icon: ic('folder'), go: "goFolder('home','" + g.id + "')", m: { menu: 'folder', key: g.id }, v: { name: g.name, kind: 'Folder', where: '', changed: undefined } }));
  return dirs.concat(items.map((x, i) => ({ icon: ic((KINDS.find((k) => k[0] === x.k) || [])[3] || 'file-text'), go: 'openItem(' + i + ')', away: x.extra === 'not on this device', m: { menu: 'item', k: x.k, key: x.key, sec: 'home' }, v: { name: x.name, kind: vmKind[x.k] || x.k, where: x.extra || '', changed: x.ts } })));
}
/** Notes, Documents, Spreadsheets: the documents a part lists; a note is named by its title, or by what it says first */
function vmDocRows(list, sec) {
  const when = vmWhen();
  return list.map((d) => ({
    icon: ic(sec === 'notes' ? (d.voice && d.voice.length ? 'microphone' : 'note-pencil') : sec === 'sheets' ? 'grid-nine' : 'file-text'),
    go: sec === 'notes' ? "keepOpen('" + d.id + "')" : "U.sel='doc:" + d.id + "';render()", m: { menu: 'item', k: sec === 'notes' ? 'note' : sec === 'sheets' ? 'sheet' : 'doc', key: d.id, sec },
    v: { name: d.title || (sec === 'notes' ? (blkText(d) || '').slice(0, 80) : '') || 'Untitled', labels: (d.labels || []).join(', '), changed: when.get(d.id) },
  }));
}
function vmVideoRows(list) {
  const when = vmWhen();
  return list.map((m) => ({ icon: ic('film-slate'), go: "videoSheet('" + m.id + "')", m: { menu: 'video', key: m.id }, v: { name: m.title || 'Video', length: m.secs, size: m.size, where: serverName(m.server), changed: when.get(m.id) } }));
}
function vmAudioRows(list) {
  const when = vmWhen();
  return list.map((x) => ({ icon: ic('file-audio'), away: !x.doc, go: x.doc ? "U.sel='doc:" + x.doc + "';render()" : 'void 0', m: { menu: 'item', k: 'audio', key: x.hash, sec: 'audio' }, v: { name: x.title || 'Recording', length: x.secs, changed: when.get(x.hash) || when.get(x.doc) } }));
}
