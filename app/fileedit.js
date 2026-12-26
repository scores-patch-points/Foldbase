// fileedit.js: editing a file in its own format. Saving makes a new version of the file: the new bytes are added and the old entry withdrawn,
// so earlier versions stay in the log, can be downloaded, and can be put back. Two devices saving at once leave both versions as two files.
'use strict';

const EDIT_HOW = { text: 'code', md: 'code', html: 'code', xlsx: 'sheet', ods: 'sheet', csv: 'sheet', docx: 'docx', pptx: 'words', odt: 'words', odp: 'words', pdf: 'pdf', image: 'picture', audio: 'media', video: 'media', zip: 'zip' };
const CODE_MAX = 4 * 1024 * 1024;   // typed gap: how large a text file is opened for editing
function editHow(f, bytes) {
  const kind = viewKind(f, bytes), ext = extName(f.name);
  if (ext === 'svg') return 'code';
  if (kind === 'image' && ext === 'gif') return null;   // saving would keep one frame of a moving picture
  if (kind === 'audio' || kind === 'video') return ['mp4', 'm4v', 'm4a', 'mov', 'webm', 'mkv', 'wav', 'mp3', 'ogg', 'opus', 'aac', 'flac'].includes(ext) ? 'media' : null;
  if (kind === 'zip' && ext !== 'zip') return null;
  if (EDIT_HOW[kind] === 'code' && (bytes.length > CODE_MAX || textOf(bytes, true) == null)) return null;
  return EDIT_HOW[kind] || null;
}

/* ---- versions ---- */
async function saveVersion(f, bytes, name = f.name) {
  const h = await sha(bytes); if (h === f.hash && name === f.name) return f.hash;
  const type = name === f.name ? f.type || '' : MIME[extName(name)] || '';
  const at = ENGINE.keptAt(f.hash); keepWhere(h, at && [...at, ENGINE.nodeId]);   // a new version is stored where the one before it was
  await putBlob(bytes, type);
  const e = await appendQ('file+', { ws: f.ws, hash: h, name, size: bytes.length, type, at: 'Today', ...(f.projectId ? { projectId: f.projectId } : {}), ...(name === f.name ? { prev: f.eid } : {}) });
  if (typeof carryPlace === 'function') await carryPlace(f.hash, h);
  if (name === f.name) await appendQ('retract', { of: f.eid });
  try { await ingest({ ws: f.ws, hash: h, name, type, eid: e.id }); } catch (x) { console.warn(x); }
  D = fold(); return h;
}
function versionsOf(f) {
  const by = new Map(LOG.filter((e) => e.op === 'file+').map((e) => [e.id, e.body])), out = [], seen = new Set();
  for (let id = (by.get(f.eid) || {}).prev; id && by.has(id) && !seen.has(id); id = by.get(id).prev) { seen.add(id); out.push({ eid: id, ...by.get(id) }); }
  return out;
}
const superseded = () => new Set(LOG.filter((e) => e.op === 'file+' && e.body.prev).map((e) => e.body.prev));
function versionPanel(f) {
  const v = versionsOf(f); if (!v.length) return '';
  return '<div class="card vers"><b>Earlier versions</b>' + v.map((x, i) => '<div class="ver"><span>Version ' + (v.length - i) + ' · ' + fmtSize(x.size || 0) + '</span>' +
    (BLOBS.get(x.hash) ? '<button class="b" onclick="downloadVersion(\'' + f.hash + '\',' + i + ')">' + ic('download-simple') + ' Download</button>' + (ENGINE.mirror ? '' : '<button class="b" onclick="restoreVersion(\'' + f.hash + '\',' + i + ')">' + ic('arrow-counter-clockwise') + ' Restore</button>') : '<small>not on this device</small>') + '</div>').join('') + '</div>';
}
function downloadVersion(hash, i) { const f = D.files.find((x) => x.hash === hash), v = f && versionsOf(f)[i], b = v && BLOBS.get(v.hash); if (!b) return; const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([b.bytes])); a.download = v.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); }
async function restoreVersion(hash, i) { const f = D.files.find((x) => x.hash === hash), v = f && versionsOf(f)[i], b = v && BLOBS.get(v.hash); if (!b) return; U.view = await saveVersion(f, b.bytes); U.fpanel = null; render(); }

/* ---- the one open file editor, kept outside redraws like the others ---- */
let VX = null;
const editorKey = () => (U.vedit ? [U.vedit, isDark()].join('|') : null);
function editFile(hash) { if (ENGINE.mirror) return; U.view = hash; U.vedit = hash; U.vfull = null; U.fpanel = null; U.msg = ''; if (!(history.state && history.state.vedit)) history.pushState({ vedit: 1 }, ''); render(); }
function closeFileEditor() { const v = VX; VX = null; if (!v) return; try { v.api && v.api.destroy(); } catch (e) { console.warn(e); } if (v.url) URL.revokeObjectURL(v.url); v.el.remove(); }
const mayLeave = () => !(VX && VX.dirty) || confirm('Leave without saving your changes?');
function leaveEditor(fromHistory) { U.vedit = null; closeFileEditor(); if (!fromHistory && history.state && history.state.vedit) history.back(); render(); }
function editBack() { if (mayLeave()) leaveEditor(false); }
addEventListener('popstate', () => { if (!U.vedit || (history.state && history.state.vedit)) return; if (mayLeave()) leaveEditor(true); else history.pushState({ vedit: 1 }, ''); });
addEventListener('beforeunload', (e) => { if (VX && VX.dirty) e.preventDefault(); });
function vFileEdit(f) {
  return '<div class="vfile full edit"><div class="vhead"><button class="b g back" onclick="editBack()" title="Back" aria-label="Back">&#8249;</button><span class="nm">' + esc(f.name) + '</span><span id="vestat" class="note"></span><button class="b p vsave" onclick="saveFile()">Save</button></div><div id="vedhost" data-hash="' + f.hash + '"></div></div>';
}
const say = (t) => { const s = document.getElementById('vestat'); if (s) s.textContent = t; };
async function saveFile() {
  const me = VX; if (!me || !me.api || me.saving) return;
  if (!me.dirty) return say('No changes');
  const f = D.files.find((x) => x.hash === me.hash); if (!f) return say('This file is gone');
  if (me.warn && !confirm(me.warn)) return;
  me.saving = true; say('Saving…');
  try {
    const bytes = await me.api.save(); const h = await saveVersion(f, bytes, me.saveAs || f.name);
    me.dirty = false; me.saving = false; U.view = h; leaveEditor(false);
  } catch (e) { console.error(e); me.saving = false; say('Not saved: ' + (e && e.message || e)); }
}

function tools(el, list) {
  const bar = document.createElement('div'); bar.className = 'etools';
  for (const [label, icon, run] of list) { const b = document.createElement('button'); b.type = 'button'; b.innerHTML = (icon ? ic(icon) : '') + '<span></span>'; b.lastChild.textContent = label; b.onclick = () => run(b); bar.appendChild(b); }
  el.appendChild(bar); return bar;
}
const body = (el, cls) => { const d = document.createElement('div'); d.className = cls; el.appendChild(d); return d; };
const pickFile = (accept) => new Promise((res) => { const i = document.createElement('input'); i.type = 'file'; if (accept) i.accept = accept; i.onchange = async () => { const f = i.files[0]; res(f ? { name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) } : null); }; i.click(); });
const fail = (e) => { console.error(e); say(String(e && e.message || e)); };

const MAKE = {
  async code(me, f, bytes) {
    // the VS Code editor on a screen with room for it; the lighter editor on a phone, which VS Code's does not fit
    const wide = matchMedia('(min-width:700px)').matches, lib = await editorLib(wide ? 'code-vs' : 'edit'); if (VX !== me) return;
    const ext = extName(f.name), isHtml = ext === 'html' || ext === 'htm' || ext === 'xhtml';
    let timer = 0, view = null;
    const draw = async () => { if (VX !== me || !me.api || !view) return; view.srcdoc = htmlSrcdoc(new TextDecoder().decode(await me.api.save()), false); };
    const changed = (...a) => { me.changed(...a); if (view) { clearTimeout(timer); timer = setTimeout(draw, 300); } };
    const opts = { text: textOf(bytes, false), name: f.name, dark: me.dark, onChange: changed, onSave: () => saveFile() };
    if (!isHtml) { const host = body(me.el, 'ecode'); me.api = lib.code(host, opts); if (me.api.format) tools(me.el, [['Format', 'code', () => me.api.format()]]); return; }
    // HTML: the source on one side and the page it makes on the other, redrawn a moment after you stop typing
    const wrap = body(me.el, 'ehtml'), bar = tools(wrap, [['HTML', 'code', () => (wrap.dataset.show = 'code')], ['Page', 'eye', () => (wrap.dataset.show = 'page')], ...(wide ? [['Format', 'code', () => me.api && me.api.format()]] : [])]); bar.classList.add('ehtabs');
    const split = body(wrap, 'ehsplit'), host = body(split, 'ecode'); view = document.createElement('iframe'); view.className = 'vhtml'; view.title = f.name; view.setAttribute('sandbox', ''); split.appendChild(view); wrap.dataset.show = 'code';
    me.api = lib.code(host, opts);
    view.srcdoc = htmlSrcdoc(textOf(bytes, false), false);
  },
  async sheet(me, f, bytes) {
    const kind = viewKind(f, bytes), list = await sheetsOf(kind, f.name, bytes), sheets = await editorLib('sheets'), lib = await editorLib('edit'); if (VX !== me) return;
    if (list.some((s) => s.cut)) throw new Error('this spreadsheet is larger than can be edited here without losing rows');
    const onPhone = matchMedia('(max-width:800px),(max-height:500px) and (pointer:coarse)').matches, wrap = body(me.el, 'edroot ed-sheet' + (onPhone ? ' phone' : '')), grid = onPhone ? body(wrap, 'grid') : wrap;
    let bar = null; const holder = {}; if (onPhone) { bar = sheetBar(holder); wrap.appendChild(bar.el); }
    const api = sheets.mount(grid, { workbook: bookOf(f.name, list.length ? list : [{ name: 'Sheet1', cells: [], widths: {}, merges: [] }]), dark: me.dark, editable: true, phone: onPhone, onChange: me.changed, onSelect: bar ? bar.show : undefined });
    holder.api = api; const before = flatten(api.snapshot());
    const stem = f.name.slice(0, f.name.lastIndexOf('.'));
    if (kind === 'ods') { me.saveAs = stem + '.xlsx'; say('Saves as ' + me.saveAs); }
    if (kind === 'xlsx') { const lost = lib.xlsxLoses(bytes); if (lost.length) me.warn = 'This workbook has ' + lost.join(', ') + ', which saving here will not keep. The version before your change stays under History. Save?'; }
    if (kind === 'csv' && list.length) say('CSV keeps the first sheet’s values only');
    me.api = { destroy: () => api.destroy(), async save() {
      if (kind === 'csv') return new TextEncoder().encode(toDelimited(api.snapshot(), extName(f.name) === 'tsv' ? '\t' : ',', textOf(bytes, false).includes('\r\n') ? '\r\n' : '\n'));
      return lib.writeXlsx(kind === 'ods' ? null : bytes, kind === 'ods' ? { tabs: [], cells: {} } : before, flatten(api.snapshot()));
    } };
  },
  async docx(me, f, bytes) {
    const lib = await editorLib('edit-docx'); if (VX !== me) return;
    const api = lib.mount(body(me.el, 'edocx'), { bytes, dark: me.dark, onChange: me.changed, onError: fail }); me.api = api;
  },
  async pdf(me, f, bytes) {
    const lib = await editorLib('edit-pdf'); if (VX !== me) return;
    let api = null; const on = (m) => (b) => { const was = b.classList.contains('on'); for (const x of b.parentNode.children) x.classList.remove('on'); if (!was) b.classList.add('on'); api.mode(was ? 'none' : m); };
    tools(me.el, [['Text', 'text-aa', on('text')], ['Highlight', 'sparkle', on('highlight')], ['Draw', 'signature', on('draw')], ['Turn page', 'arrow-clockwise', () => api.rotate().catch(fail)], ['Delete page', 'trash', () => { if (confirm('Delete the page you are on?')) api.remove().catch(fail); }], ['Add PDF', 'plus', async () => { const p = await pickFile('application/pdf,.pdf'); if (p) api.append(p.bytes).catch(fail); }], ['−', null, () => api.zoom(1 / 1.25)], ['+', null, () => api.zoom(1.25)]]);
    api = await lib.mount(body(me.el, 'epdf'), { bytes, onChange: me.changed }); if (VX !== me) return api.destroy(); me.api = api;
  },
  async words(me, f, bytes) {
    const lib = await editorLib('edit'); if (VX !== me) return;
    const w = lib.words(bytes, viewKind(f, bytes)), host = body(me.el, 'ewords');
    const note = document.createElement('p'); note.className = 'note'; note.textContent = 'Change the words here; the layout of the file stays as it is. To add or move things on the page, use an office app.'; host.appendChild(note);
    w.groups.forEach((g, gi) => { const s = document.createElement('section'); const h = document.createElement('h3'); h.textContent = g.title; s.appendChild(h); g.parts.forEach((text, i) => { const t = document.createElement('textarea'); t.value = text; t.rows = Math.max(1, Math.ceil(text.length / 36)); t.setAttribute('aria-label', g.title + ' text ' + (i + 1)); t.oninput = () => { w.set(gi, i, t.value.split('\n').join(' ')); me.changed(); t.style.height = 'auto'; t.style.height = t.scrollHeight + 2 + 'px'; }; s.appendChild(t); }); host.appendChild(s); });
    me.api = { async save() { return w.save(); }, destroy() {} };
  },
  async zip(me, f, bytes) {
    const lib = await editorLib('edit'); if (VX !== me) return;
    const z = lib.zip(bytes); let list = null;
    const draw = () => { list.replaceChildren(); for (const x of z.list()) { const r = document.createElement('div'); r.innerHTML = '<span></span><small></small><button class="b g" aria-label="Rename">' + ic('note-pencil') + '</button><button class="b g" aria-label="Remove">' + ic('trash') + '</button>'; const [name, size, ren, del] = r.children; name.textContent = x.name; size.textContent = fmtSize(x.size);
      ren.onclick = async () => { const to = await askFor('New name', x.name); if (to && z.rename(x.name, to.trim())) { me.changed(); draw(); } }; del.onclick = () => { z.remove(x.name); me.changed(); draw(); }; list.appendChild(r); } };
    tools(me.el, [['Add a file', 'plus', async () => { const p = await pickFile(); if (p) { z.add(p.name, p.bytes); me.changed(); draw(); } }]]); list = body(me.el, 'ziplist'); draw();
    me.api = { async save() { return z.save(); }, destroy() {} };
  },
  async picture(me, f, bytes) {
    const lib = await editorLib('edit'); if (VX !== me) return;
    let p = null; const colors = ['#d93025', '#f9ab00', '#188038', '#1a73e8', '#000000', '#ffffff']; let color = 0;
    tools(me.el, [['Turn', 'arrow-clockwise', () => p.rotate()], ['Flip', 'arrows-left-right', () => p.flip()], ['Crop', 'arrows-out-simple', (b) => { if (p.cropping()) { p.applyCrop(); b.lastChild.textContent = 'Crop'; b.classList.remove('on'); } else { p.crop(); b.lastChild.textContent = 'Apply crop'; b.classList.add('on'); } }],
      ['Draw', 'signature', (b) => { const on = !b.classList.contains('on'); b.classList.toggle('on', on); p.draw(on ? colors[color] : null); }], ['Colour', 'square', (b) => { color = (color + 1) % colors.length; b.firstChild.style.color = colors[color]; const d = [...b.parentNode.children].find((x) => x.textContent === 'Draw'); d.classList.add('on'); p.draw(colors[color]); }], ['Undo', 'arrow-counter-clockwise', () => p.undo()]]);
    me.url = URL.createObjectURL(new Blob([bytes], { type: MIME[extName(f.name)] || f.type }));
    p = lib.picture(body(me.el, 'epic'), { url: me.url, type: MIME[extName(f.name)] || f.type, onChange: me.changed }); await p.ready;
    if (p.type !== (MIME[extName(f.name)] || f.type)) { me.saveAs = f.name.slice(0, f.name.lastIndexOf('.')) + '.png'; say('Saves as ' + me.saveAs); }
    me.api = { async save() { if (!canReadCanvas()) throw new Error(CANVAS_HIDDEN); return p.save(); }, destroy() { if (p.destroy) p.destroy(); } };
  },
  async media(me, f, bytes) {
    const lib = await editorLib('edit'); if (VX !== me) return;
    const kind = viewKind(f, bytes), host = body(me.el, 'emedia'), m = document.createElement(kind); m.controls = true; m.playsInline = true;
    me.url = URL.createObjectURL(new Blob([bytes], { type: MIME[extName(f.name)] || f.type })); m.src = me.url; host.appendChild(m);
    const row = body(host, 'trimrow'); row.innerHTML = '<label>Keep from <input type="number" min="0" step="0.1" value="0" inputmode="decimal" aria-label="Start, in seconds"></label><button class="b">Use current time</button><label>to <input type="number" min="0" step="0.1" inputmode="decimal" aria-label="End, in seconds"></label><button class="b">Use current time</button><p class="note">Seconds. Saving keeps only this stretch.</p>';
    const [a, b] = row.querySelectorAll('input'), [sa, sb] = row.querySelectorAll('button');
    m.onloadedmetadata = () => { if (!b.value && Number.isFinite(m.duration)) b.value = m.duration.toFixed(1); };
    a.oninput = b.oninput = me.changed; sa.onclick = () => { a.value = m.currentTime.toFixed(1); me.changed(); }; sb.onclick = () => { b.value = m.currentTime.toFixed(1); me.changed(); };
    me.api = { async save() { const s = Number(a.value), e = Number(b.value); if (!(e > s && s >= 0)) throw new Error('the end must come after the start'); return lib.trim(bytes, extName(f.name), s, e); }, destroy() { m.pause(); m.removeAttribute('src'); } };
  },
};
function toDelimited(snap, sep, eol) {
  const s = snap.sheets[snap.sheetOrder[0]], cells = s.cellData || {}, rows = Object.keys(cells).map(Number), out = [];
  let width = 0, height = 0; for (const r of rows) for (const c of Object.keys(cells[r])) { const x = cells[r][c]; if (x && x.v != null && x.v !== '') { height = Math.max(height, r + 1); width = Math.max(width, +c + 1); } }
  const q = (v) => { const t = v == null ? '' : String(v); return t.includes(sep) || t.includes('"') || t.includes('\n') || t.includes('\r') ? '"' + t.split('"').join('""') + '"' : t; };
  for (let r = 0; r < height; r++) out.push(Array.from({ length: width }, (_, c) => q(cells[r]?.[c]?.v)).join(sep));
  return out.join(eol) + (out.length ? eol : '');
}
async function mountFileEditor() {
  const slot = document.getElementById('vedhost');
  if (!slot) { closeFileEditor(); return; }
  const hash = slot.dataset.hash;
  if (VX && (VX.hash !== hash || VX.dark !== isDark())) closeFileEditor();
  if (VX) { if (VX.el.parentNode !== slot) slot.appendChild(VX.el); return; }
  const f = D.files.find((x) => x.hash === hash), b = BLOBS.get(hash); if (!f || !b) return;
  const el = document.createElement('div'), how = editHow(f, b.bytes); el.className = 'fed fed-' + how; slot.appendChild(el);
  const me = VX = { hash, el, dark: isDark(), api: null, dirty: false, url: null };
  me.changed = () => { if (!me.api) return; me.dirty = true; say('Not saved'); };
  try { await MAKE[how](me, f, b.bytes); }
  catch (e) { console.error(e); if (VX === me) { el.innerHTML = '<div class="vnone">' + ic('warning') + '<span></span></div>'; el.querySelector('span').textContent = 'It cannot be edited here: ' + (e && e.message || e); } }
}
