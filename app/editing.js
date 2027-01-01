// editing.js: documents in BlockNote and spreadsheets in Univer (built into vendor/editors by tools/editors). The editors only edit: the
// data stays the log. A document is one entry per block, so two devices writing different paragraphs both keep theirs; a spreadsheet is one
// entry per batch of changed cells. Each library is loaded the first time it is needed.
'use strict';

const EDITORS = {};
function editorLib(name) {
  if (!EDITORS[name]) {
    const sheet = { docs: 'docs', sheets: 'sheets', 'edit-docx': 'edit-docx', 'edit-pdf': 'pdf-viewer', edit: 'cropper', crypto: null, 'code-vs': 'code-vs' }[name];
    if (sheet) { const css = document.createElement('link'); css.rel = 'stylesheet'; css.href = './vendor/editors/' + sheet + '.css'; document.head.appendChild(css); }
    EDITORS[name] = import('./vendor/editors/' + name + '.js').catch((e) => { delete EDITORS[name]; throw e; });
  }
  return EDITORS[name];
}
const isDark = () => document.documentElement.dataset.theme !== 'light';
const SAVE_MS = 600;   // typed gap: a hand-set pause after typing before the change is written

/* ---- what may come in from another device inside a block: links must be web or mail links ---- */
function safeBlock(v, depth = 0) {
  if (depth > 24 || v == null) return null;
  if (Array.isArray(v)) return v.map((x) => safeBlock(x, depth + 1));
  if (typeof v !== 'object') return v;
  const o = {};
  for (const k of Object.keys(v)) {
    if (k === '__proto__' || k === 'constructor') continue;
    if (k === 'href' || k === 'url') { if (/^(https?:|mailto:)/i.test(String(v[k]))) o[k] = v[k]; else o[k] = ''; continue; }   // regex-ok: link scheme
    o[k] = safeBlock(v[k], depth + 1);
  }
  return o;
}
const TYPE_OF = { p: 'paragraph', h1: 'heading', h2: 'heading', li: 'bulletListItem', ol: 'numberedListItem', todo: 'checkListItem', quote: 'quote' };
const inText = (c) => (typeof c === 'string' ? c : Array.isArray(c) ? c.map((i) => i.text != null ? i.text : inText(i.content)).join('') : c && c.rows ? c.rows.map((r) => r.cells.map((x) => inText(x.content || x)).join(' ')).join('\n') : '');
/** a stored block as the editor's block */
const KNOWN = new Set(['paragraph', 'heading', 'bulletListItem', 'numberedListItem', 'checkListItem', 'toggleListItem', 'quote', 'codeBlock', 'table', 'divider']);   // what tools/editors/docs.jsx can draw
const drawable = (n) => !!n && typeof n === 'object' && KNOWN.has(n.type);
/** one the editor has no way to draw is shown as its words: one such block would otherwise keep the whole document shut */
const asDrawn = (n) => (drawable(n) ? (Array.isArray(n.children) && !n.children.every(drawable) ? { ...n, children: n.children.map(asDrawn) } : n) : { type: 'paragraph', props: {}, content: wordsIn(n) });
const wordsIn = (n) => { try { return String((n && inText(n.content)) || ''); } catch (e) { return ''; } };
function toEditor(b) {
  if (b.bn) return { ...asDrawn(b.bn), id: b.id };
  const type = TYPE_OF[b.t] || 'paragraph', props = b.t === 'h1' ? { level: 2 } : b.t === 'h2' ? { level: 3 } : b.t === 'todo' ? { checked: !!b.done } : {};
  return { id: b.id, type, props, content: b.x || '' };
}
/** the editor's block as what is stored: the block itself, and the plain words and kind the rest of the app reads */
function toStored(n) {
  const level = n.props && n.props.level;
  const t = n.type === 'heading' ? (level >= 3 ? 'h2' : 'h1') : n.type === 'bulletListItem' ? 'li' : n.type === 'numberedListItem' ? 'ol' : n.type === 'checkListItem' ? 'todo' : n.type === 'quote' ? 'quote' : 'p';
  const kids = (n.children || []).map((c) => inText(c.content)).filter(Boolean);
  return { t, x: [inText(n.content), ...kids].filter((s, i) => i === 0 || s).join('\n'), done: !!(n.props && n.props.checked), bn: JSON.parse(JSON.stringify(n)) };
}
const stableText = (v) => JSON.stringify(v, (k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map((q) => [q, x[q]])) : x));
const blank = (n) => n.type === 'paragraph' && !(n.content && n.content.length) && !(n.children && n.children.length);

/* ---- the one open editor. Its element is kept outside the page's redraws, so a sync never takes the caret away. ---- */
let ED = null;
const edKey = () => (/^doc:/.test(U.sel) ? [U.sel, U.full, U.dpanel, U.more, U.share, U.hist, isDark(), !!ENGINE.mirror].join('|') : null);

/* ---- preview, then in: a document opens as something to look at (the way a drive shows a file); "Open" goes into it, filling the screen the
   way the editor's own app would. The back arrow and the back gesture come out again. ---- */
function openFull(id) { if (ENGINE.mirror) return; U.full = id; U.view = null; U.vfull = null; U.dpanel = null; U.more = false; if (!(history.state && history.state.full)) history.pushState({ full: 1 }, ''); render(); }
function closeFull() { if (!U.full) return; if (ED && ED.dirty) ED.save(); U.full = null; U.more = false; if (history.state && history.state.full) history.back(); render(); }
function docBack(list) { U.more = false; U.dpanel = null; U.hist = null; if (U.full) return closeFull(); U.sel = U.docFrom || list; render(); }
addEventListener('popstate', () => { if (U.full && !(history.state && (history.state.full || history.state.sheet))) { if (ED && ED.dirty) ED.save(); U.full = null; render(); } });
function openBar(d) {
  if (ENGINE.mirror || U.full === d.id || U.hist) return '';
  return '<button class="openbar" onclick="openFull(\'' + d.id + '\')">' + ic('note-pencil') + ' ' + (d.kind === 'sheet' ? 'Open spreadsheet' : 'Open document') + '</button>';
}
function closeEditor() { const e = ED; ED = null; if (!e) return; clearTimeout(e.timer); if (e.dirty) e.save(); try { e.api && e.api.destroy(); } catch (x) { /* already gone */ } e.el.remove(); }
/** after the page has drawn: put the editor for the open document into its place */
async function mountEditor() {
  const slot = document.getElementById('edhost');
  if (!slot) { closeEditor(); return; }
  const id = slot.dataset.doc, kind = slot.dataset.kind, preview = U.full !== id, ro = !!ENGINE.mirror || preview;
  if (ED && (ED.id !== id || ED.dark !== isDark() || ED.preview !== preview)) closeEditor();
  if (ED) { if (ED.el.parentNode !== slot) slot.appendChild(ED.el); ED.refresh(); return; }
  const el = document.createElement('div'); el.className = 'edroot ed-' + kind + (preview ? ' preview' : ''); slot.appendChild(el);
  if (preview && !ENGINE.mirror) el.ondblclick = () => openFull(id);
  const me = ED = { id, kind, el, preview, dark: isDark(), api: null, dirty: false, timer: 0, save() {}, refresh() {} };
  const changed = () => { if (ro) return; me.dirty = true; clearTimeout(me.timer); me.timer = setTimeout(() => me.save(), SAVE_MS); if (kind !== 'sheet' && typeof SCRATCH !== 'undefined') SCRATCH.key(me); };   // every change also in this device's slot (index.html typingOf)
  el.innerHTML = '<p class="note u-p16">Opening the editor…</p>';
  try {
    const lib = await editorLib(kind === 'sheet' ? 'sheets' : 'docs');
    if (ED !== me) return;
    el.textContent = '';
    if (kind === 'sheet') startSheet(me, lib, changed, ro); else startDoc(me, lib, changed, ro);
  } catch (e) { el.innerHTML = '<p class="note u-p16"></p>'; el.firstChild.textContent = 'The editor could not be loaded: ' + (e && e.message || e); if (ED === me) { ED = null; } }
}

/* ---- documents ---- */
function startDoc(me, lib, changed, ro) {
  const stored = () => { const d = DOC(me.id); return d ? d.blocks.map(toEditor) : []; };
  const first = stored();
  const mount = (blocks, editable) => lib.mount(me.el, { blocks: blocks.length ? blocks : undefined, theme: me.dark ? 'dark' : 'light', editable, onChange: changed });
  try { me.api = mount(first, !ro); } catch (e) { me.el.textContent = ''; me.plain = true; me.api = mount(first.map((b) => ({ id: b.id, type: 'paragraph', props: {}, content: wordsIn(b) })), false); }   // its words, to read: writing them back would lose the rest
  me.seen = stableText(first);
  let saving = Promise.resolve();
  me.save = () => { me.dirty = false; const blocks = me.api.blocks().slice(), g = typeof SCRATCH !== 'undefined' ? SCRATCH.gen : 0; saving = saving.then(() => saveDoc(me, blocks)).then(() => (g && typeof typingSaved === 'function' ? typingSaved(g) : null)).catch((e) => console.error(e)); return saving; };
  me.refresh = () => { if (me.dirty || me.plain) return; const now = stored(), sig = stableText(now); if (sig === me.seen) return; me.seen = sig; if (now.length) me.api.replace(now); };
}
async function saveDoc(me, blocks, put = appendQ) {
  D = fold(); const d = DOC(me.id); if (!d) return;
  while (blocks.length && blank(blocks[blocks.length - 1])) blocks.pop();   // the editor keeps an empty line at the end for typing
  const have = new Map(d.blocks.map((b) => [b.id, b])), want = new Set(blocks.map((b) => b.id)), order = d.blocks.filter((b) => want.has(b.id)).map((b) => b.id);
  let wrote = false;
  for (const b of d.blocks) if (!want.has(b.id)) { await put('retract', { of: b.eid }); wrote = true; }
  let prev = null, at = 0;
  for (const n of blocks) {
    const s = toStored(n), old = have.get(n.id), body = { doc: me.id, id: n.id, x: s.x, t: s.t, done: s.done, bn: s.bn, h: null };
    if (!old) { await put('blk+', { ...body, after: prev }); order.splice(at, 0, n.id); wrote = true; }
    else {
      if (order[at] !== n.id) { await put('blkm=', { doc: me.id, id: n.id, after: prev }); order.splice(order.indexOf(n.id), 1); order.splice(at, 0, n.id); wrote = true; }
      if (old.bn && !drawable(old.bn) && s.x === wordsIn(old.bn)) { prev = n.id; at++; continue; }   // drawn as its words and not touched: it stays what it was
      if (stableText(toEditor(old)) !== stableText(n)) { await put('blk=', body); wrote = true; }
    }
    prev = n.id; at++;
  }
  if (!wrote) return;
  D = fold(); me.seen = stableText((DOC(me.id) || { blocks: [] }).blocks.map(toEditor));
  const st = document.getElementById('dstat'); if (st && ED === me) st.innerHTML = docStat(DOC(me.id), false);
  side();
}
function commentHere() { if (ED && ED.api && ED.api.cursor) { const c = ED.api.cursor(); if (c) U.cb = c; } U.more = false; U.dpanel = U.dpanel === 'cmt' ? null : 'cmt'; render(); }

/* ---- spreadsheets ---- */
const CELL_KEYS = ['v', 'f', 't', 's', 'si'];
const sheetOf = (d) => (d && d.sheet) || { tabs: {}, cells: {} };
function tabList(sh) { const t = Object.values(sh.tabs).filter((x) => !x.gone).sort((a, b) => a.order - b.order); return t.length ? t : [{ id: 'sheet1', name: 'Sheet1', order: 0 }]; }
function workbookFor(d) {
  const sh = sheetOf(d), sheets = {}, order = [];
  for (const t of tabList(sh)) { order.push(t.id); sheets[t.id] = { ...(t.extra || {}), id: t.id, name: t.name, rowCount: Math.max(200, t.rows || 0), columnCount: Math.max(26, t.cols || 0), cellData: {} }; }
  for (const [key, data] of Object.entries(sh.cells)) { const [sid, r, c] = key.split('|'); if (data && sheets[sid]) (sheets[sid].cellData[r] ||= {})[c] = data; }
  return { id: d.id, name: d.title, sheetOrder: order, sheets, styles: {}, ...(sh.resources ? { resources: JSON.parse(JSON.stringify(sh.resources)) } : {}) };
}
/* Everything about a sheet besides its cells (column widths, row heights, merged cells, frozen panes, hidden rows, tab colour, and whatever
   else the editor keeps) is carried whole with its tab. Where someone is scrolled to and how far they are zoomed is theirs, not the sheet's. */
const OWN_VIEW = ['id', 'name', 'cellData', 'rowCount', 'columnCount', 'scrollTop', 'scrollLeft', 'zoomRatio'];
const extraOf = (s) => JSON.parse(JSON.stringify(Object.fromEntries(Object.entries(s).filter(([k]) => !OWN_VIEW.includes(k)))));
/** the editor's workbook as flat cells and tabs, styles written out in each cell so an entry stands on its own */
function flatten(snap) {
  const cells = {}, tabs = [];
  (snap.sheetOrder || []).forEach((sid, order) => {
    const s = snap.sheets[sid]; if (!s) return; tabs.push({ id: sid, name: s.name, order, rows: s.rowCount, cols: s.columnCount, extra: extraOf(s) });
    for (const [r, row] of Object.entries(s.cellData || {})) for (const [c, cell] of Object.entries(row)) {
      if (!cell) continue; const out = {};
      for (const k of CELL_KEYS) if (cell[k] != null) out[k] = k === 's' && typeof cell[k] === 'string' ? (snap.styles || {})[cell[k]] : cell[k];
      if (out.f) delete out.v;   // a formula's answer is worked out again wherever it is opened
      if (Object.keys(out).some((k) => k !== 't' && out[k] !== '')) cells[sid + '|' + r + '|' + c] = out;
    }
  });
  return { cells, tabs, resources: JSON.parse(JSON.stringify(snap.resources || [])) };
}
const tabSig = (tabs, resources) => stableText([tabs.map((t) => [t.id, t.name, t.order, t.extra || null]), resources && resources.length ? resources : null]);
function startSheet(me, lib, changed, ro) {
  const d = DOC(me.id);
  const onPhone = !ro && matchMedia('(max-width:800px),(max-height:500px) and (pointer:coarse)').matches;
  let host = me.el, bar = null;
  if (onPhone) { me.el.classList.add('phone'); host = document.createElement('div'); host.className = 'grid'; me.el.appendChild(host); bar = sheetBar(me); me.el.appendChild(bar.el); }
  me.api = lib.mount(host, { workbook: workbookFor(d), dark: me.dark, editable: !ro, preview: me.preview, phone: onPhone, onChange: changed, onSelect: (w) => { me.at = w && w.a1; if (bar) bar.show(w); if (typeof presenceMoved === 'function') presenceMoved(); } });
  const start = flatten(me.api.snapshot());
  me.cells = start.cells; me.tabs = tabSig(start.tabs, start.resources); me.gone = new Set(start.tabs.map((t) => t.id));
  // what the log holds, in the log's own words: a later difference from it means another device changed the layout
  const heldSig = () => { const sh = sheetOf(DOC(me.id)); return Object.keys(sh.tabs).length ? tabSig(tabList(sh), sh.resources) : null; };
  me.held = heldSig(); me.heldSig = heldSig;
  let saving = Promise.resolve();
  me.save = () => { me.dirty = false; const now = flatten(me.api.snapshot()); saving = saving.then(() => saveSheet(me, now)).catch((e) => console.error(e)); return saving; };
  me.refresh = () => {
    if (me.dirty) return; const doc = DOC(me.id); if (!doc) return;
    const sh = sheetOf(doc), now = me.heldSig();
    if (now && now !== me.held) { me.dirty = false; closeEditor(); mountEditor(); return; }   // sheets or their layout were changed elsewhere: open it afresh
    const change = [];
    for (const [key, data] of Object.entries(sh.cells)) if (stableText(data || null) !== stableText(me.cells[key] || null)) { const [sid, r, c] = key.split('|'); change.push([sid, +r, +c, data]); if (data) me.cells[key] = data; else delete me.cells[key]; }
    if (change.length) me.api.apply(change);
  };
}
/* the phone's controls: what is in the chosen cell and a place to type it; undo, redo and the formats under the thumb */
const SWATCH = ['#141416', '#d93025', '#e8710a', '#f9ab00', '#188038', '#1a73e8', '#9334e6', '#ffffff'];
const FILL = ['#ffffff', '#fce8e6', '#feefe3', '#fef7e0', '#e6f4ea', '#e8f0fe', '#f3e8fd', '#e8eaed'];
function sheetBar(me) {
  const el = document.createElement('div'); el.className = 'sbar';
  const btn = (act, label, inner, value) => '<button type="button" data-act="' + act + '"' + (value != null ? ' data-v="' + value + '"' : '') + ' aria-label="' + label + '">' + inner + '</button>';
  const sw = (act, list, name) => list.map((c) => '<button type="button" class="sw" data-act="' + act + '" data-v="' + c + '" aria-label="' + name + ' ' + c + '" style="background:' + c + '"></button>').join('');
  el.innerHTML = '<div class="fmt" hidden>' +
    '<div class="line"><small>Align</small>' + btn('align', 'Align left', ic('text-align-left') + ' Left', 'left') + btn('align', 'Align centre', 'Centre', 'center') + btn('align', 'Align right', 'Right', 'right') + btn('underline', 'Underline', ic('text-underline')) + '</div>' +
    '<div class="line"><small>Text</small>' + sw('color', SWATCH, 'Text colour') + '</div><div class="line"><small>Fill</small>' + sw('fill', FILL, 'Fill colour') + '</div>' +
    '<div class="line"><small>Number</small>' + btn('number', 'Plain number', 'Plain', 'General') + btn('number', 'Two decimals', '1,000.00', '#,##0.00') + btn('number', 'Money', '$', '$#,##0.00') + btn('number', 'Percent', '%', '0.0%') + btn('number', 'Date', 'Date', 'yyyy-mm-dd') + '</div></div>' +
    '<div class="cellrow"><span class="a1">A1</span><input aria-label="Cell contents" placeholder="Value or =formula" enterkeyhint="next" autocapitalize="off" autocomplete="off"><button type="button" class="ok" aria-label="Enter">' + ic('check') + '</button></div>' +
    '<div class="tools">' + btn('undo', 'Undo', ic('arrow-counter-clockwise')) + btn('redo', 'Redo', ic('arrow-clockwise')) + btn('bold', 'Bold', ic('text-b')) + btn('italic', 'Italic', ic('text-italic')) + btn('more', 'Format', ic('text-aa')) + btn('row', 'Insert row below', '+ Row') + btn('column', 'Insert column right', '+ Column') + btn('clear', 'Clear cell', ic('eraser')) + '</div>';
  const input = el.querySelector('input'), a1 = el.querySelector('.a1'), fmt = el.querySelector('.fmt');
  let at = 'A1', typed = false;
  const commit = () => { if (!typed || !me.api) return; typed = false; me.api.type(input.value, at); };
  const show = (w) => {
    if (w.a1 !== at) { commit(); at = w.a1; a1.textContent = at; }
    if (!typed) input.value = w.formula || (w.value == null ? '' : String(w.value));
    el.querySelector('[data-act=bold]').classList.toggle('on', w.bold); el.querySelector('[data-act=italic]').classList.toggle('on', w.italic);
  };
  input.oninput = () => { typed = true; };
  const enter = () => { commit(); me.api.move(1, 0); };
  input.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); enter(); } };
  input.onblur = commit;
  el.addEventListener('pointerdown', (e) => { if (e.target.closest('button')) e.preventDefault(); });   // the keyboard stays up while a tool is tapped
  el.querySelector('.ok').onclick = () => { commit(); input.blur(); };
  el.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-act]'); if (!b || !me.api) return; const act = b.dataset.act;
    if (act === 'more') { fmt.hidden = !fmt.hidden; b.classList.toggle('on', !fmt.hidden); return; }
    commit(); if (act === 'undo') me.api.undo(); else if (act === 'redo') me.api.redo(); else me.api.format(act, b.dataset.v);
  });
  return { el, show };
}
/* a phone keyboard covers the bottom of the page without shrinking it: the open editor is fitted to what is left to see */
if (window.visualViewport) visualViewport.addEventListener('resize', () => { const g = document.querySelector('body.immersive #main .gd'); if (g) g.style.setProperty('height', visualViewport.height + 'px', 'important'); });
async function saveSheet(me, now) {
  const change = [];
  for (const [key, data] of Object.entries(now.cells)) if (stableText(data) !== stableText(me.cells[key] || null)) change.push([...key.split('|'), data]);
  for (const key of Object.keys(me.cells)) if (!now.cells[key]) change.push([...key.split('|'), null]);
  let wrote = false;
  if (tabSig(now.tabs, now.resources) !== me.tabs) {
    const ids = new Set(now.tabs.map((t) => t.id)), dropped = [...me.gone].filter((id) => !ids.has(id));
    await appendQ('shs=', { doc: me.id, tabs: [...now.tabs, ...dropped.map((id) => ({ id, gone: true }))], resources: now.resources }); me.tabs = tabSig(now.tabs, now.resources); me.gone = ids; wrote = true;
  }
  for (let i = 0; i < change.length; i += 400) {   // typed gap: cells per entry
    await appendQ('shc=', { doc: me.id, cells: change.slice(i, i + 400).map(([sid, r, c, data]) => [sid, +r, +c, data]) }); wrote = true;
  }
  if (!wrote) return;
  me.cells = now.cells; D = fold(); me.held = me.heldSig();
  const st = document.getElementById('dstat'); if (st && ED === me) st.textContent = savedWord();
}
async function newSheetDoc(title) {
  const id = uid('d'); await appendQ('doc+', { id, ws: U.ws, title: title || 'Untitled spreadsheet', kind: 'sheet' }); D = fold(); U.sel = 'doc:' + id; openFull(id);   // a new one is made to be written in
}
function vSheets() {
  const L = D.docs.filter((d) => d.kind === 'sheet' && inHere('sheets', d.id)).slice().reverse();
  let h = '<h1>Spreadsheets</h1>' + driveBar('sheets');
  if (!ENGINE.mirror) h += '<div class="vbar"><button class="tool solid" onclick="newSheetDoc()">' + ic('plus') + ' New spreadsheet</button></div>';
  return h + (viewMode('sheets') === 'table' && L.length ? objTable('sheets', vmDocRows(L, 'sheets')) : L.map((d) => '<div class="lrow" data-menu="item" data-k="sheet" data-key="' + d.id + '" data-sec="sheets"><button class="lmain" onclick="U.sel=\'doc:' + d.id + '\';render()">' + ic('grid-nine') + '<span><b>' + esc(d.title) + '</b><small>Spreadsheet</small></span></button>' + moveBtn('sheets', d.id) + (ENGINE.mirror ? '' : '<button class="lmore" aria-label="Delete ' + esc(d.title) + '" onclick="trash(\'' + d.eid + '\',\'spreadsheet\')">' + ic('trash') + '</button>') + '</div>').join('') || '<div class="empty"><p>No spreadsheets yet.</p></div>');
}
window.addEventListener('pagehide', () => { if (ED && ED.dirty) ED.save(); });
document.addEventListener('visibilitychange', () => { if (document.hidden && ED && ED.dirty) ED.save(); });
