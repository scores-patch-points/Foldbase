// Editing a file and giving back its bytes, in the browser: text and code (CodeMirror, MIT), spreadsheets written back with ExcelJS (MIT),
// the words of PowerPoint and OpenDocument files changed where they sit so their layout stays (fflate, MIT), zips, pictures (Cropper.js, MIT),
// and cutting sound and video (Mediabunny, MPL-2.0). Every editor here is { save() -> Uint8Array, destroy() }.
import { EditorView, basicSetup } from 'codemirror';
import { Compartment } from '@codemirror/state';
import { LanguageDescription } from '@codemirror/language';
import { languages } from '@codemirror/language-data';
import { oneDark } from '@codemirror/theme-one-dark';
import ExcelJS from 'exceljs/dist/exceljs.min.js';
import { unzipSync, zipSync, strFromU8, strToU8 } from 'fflate';
import Cropper from 'cropperjs';
import { Input, Output, Conversion, BlobSource, BufferTarget, ALL_FORMATS, Mp4OutputFormat, MovOutputFormat, WebMOutputFormat, MkvOutputFormat, WavOutputFormat, Mp3OutputFormat, OggOutputFormat, AdtsOutputFormat, FlacOutputFormat } from 'mediabunny';

/* ---- text and code ---- */
export function code(el, { text, name, dark, onChange }) {
  const lang = new Compartment();
  const view = new EditorView({ parent: el, doc: text, extensions: [basicSetup, lang.of([]), EditorView.lineWrapping, ...(dark ? [oneDark] : []), EditorView.updateListener.of((u) => { if (u.docChanged) onChange(); })] });
  const d = LanguageDescription.matchFilename(languages, name);
  if (d) d.load().then((s) => view.dispatch({ effects: lang.reconfigure(s) })).catch(() => {});
  const crlf = text.includes('\r\n');
  return { async save() { const t = view.state.doc.toString(); return strToU8(crlf ? t.split('\n').join('\r\n') : t); }, destroy: () => view.destroy() };
}

/* ---- spreadsheets, written back into the workbook they came from: only what changed is touched ---- */
const argbOf = (rgb) => (typeof rgb === 'string' && rgb.startsWith('#') && rgb.length === 7 ? `FF${rgb.slice(1).toUpperCase()}` : null);
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
function writeCell(cell, now, was) {
  if (!now) { cell.value = null; if (was && was.s) cell.style = {}; return; }
  if (!was || !same(now.v, was.v) || !same(now.f, was.f)) cell.value = now.f ? { formula: String(now.f).slice(1) } : now.v == null ? null : now.t === 3 ? !!Number(now.v) : now.v;
  if (!same(now.s, was && was.s)) {
    const s = now.s || {};
    cell.font = { ...(cell.font || {}), bold: !!s.bl, italic: !!s.it, underline: !!(s.ul && s.ul.s), ...(s.cl && argbOf(s.cl.rgb) ? { color: { argb: argbOf(s.cl.rgb) } } : {}) };
    cell.fill = s.bg && argbOf(s.bg.rgb) ? { type: 'pattern', pattern: 'solid', fgColor: { argb: argbOf(s.bg.rgb) } } : { type: 'pattern', pattern: 'none' };
    if (s.ht) cell.alignment = { ...(cell.alignment || {}), horizontal: s.ht === 2 ? 'center' : s.ht === 3 ? 'right' : 'left' };
    if (s.n && s.n.pattern) cell.numFmt = s.n.pattern;
  }
}
/** `before` and `after` are { tabs: [{id,name,extra}], cells: {'tab|r|c': data} } as the page flattens a workbook; bytes may be null for a new file */
export async function writeXlsx(bytes, before, after) {
  const book = new ExcelJS.Workbook(); if (bytes) await book.xlsx.load(bytes.slice().buffer);
  const sheetFor = new Map();
  before.tabs.forEach((t, i) => { if (book.worksheets[i]) sheetFor.set(t.id, book.worksheets[i]); });
  for (const [id, ws] of [...sheetFor]) if (!after.tabs.some((t) => t.id === id)) { book.removeWorksheet(ws.id); sheetFor.delete(id); }
  for (const t of after.tabs) {
    let ws = sheetFor.get(t.id); if (!ws) { ws = book.addWorksheet(t.name); sheetFor.set(t.id, ws); } else if (ws.name !== t.name) ws.name = t.name;
    const was = (before.tabs.find((x) => x.id === t.id) || {}).extra || {}, now = t.extra || {};
    for (const [c, x] of Object.entries(now.columnData || {})) if (x && x.w && !same(x.w, was.columnData?.[c]?.w)) ws.getColumn(+c + 1).width = Math.max(1, (x.w - 5) / 7);
    if (!same(now.mergeData, was.mergeData)) { for (const m of was.mergeData || []) try { ws.unMergeCells(m.startRow + 1, m.startColumn + 1, m.endRow + 1, m.endColumn + 1); } catch (e) { /* not merged */ } for (const m of now.mergeData || []) try { ws.mergeCells(m.startRow + 1, m.startColumn + 1, m.endRow + 1, m.endColumn + 1); } catch (e) { /* overlaps */ } }
  }
  for (const key of new Set([...Object.keys(before.cells), ...Object.keys(after.cells)])) {
    const now = after.cells[key], was = before.cells[key]; if (same(now, was)) continue;
    const [sid, r, c] = key.split('|'), ws = sheetFor.get(sid); if (ws) writeCell(ws.getCell(+r + 1, +c + 1), now, was);
  }
  book.calcProperties.fullCalcOnLoad = true;
  return new Uint8Array(await book.xlsx.writeBuffer());
}
/** things a rewrite of this workbook would not keep */
export function xlsxLoses(bytes) {
  const found = new Set();
  unzipSync(bytes, { filter: (f) => { if (f.name.startsWith('xl/charts/')) found.add('charts'); if (f.name.startsWith('xl/pivotTables/')) found.add('pivot tables'); if (f.name.endsWith('vbaProject.bin')) found.add('macros'); if (f.name.startsWith('xl/slicers/')) found.add('slicers'); return false; } });
  return [...found];
}

/* ---- the words of PowerPoint and OpenDocument files, changed in place ---- */
const MAX_UNZIP = 120 * 1024 * 1024;   // typed gap: how large a package is opened for editing
function openZip(bytes) { let total = 0; return unzipSync(bytes, { filter: (f) => { total += f.originalSize; if (total > MAX_UNZIP) throw new Error('too large to edit here'); return true; } }); }
function closeZip(z) { const out = {}; if (z.mimetype) out.mimetype = [z.mimetype, { level: 0 }]; for (const [n, u] of Object.entries(z)) if (n !== 'mimetype') out[n] = u; return zipSync(out); }
const textNodes = (e, out = []) => { for (const n of e.childNodes) { if (n.nodeType === 3) out.push(n); else if (n.nodeType === 1) textNodes(n, out); } return out; };
/** put `text` into a paragraph's runs, changing only the stretch that differs, so the formatting around it stays */
function splice(nodes, text) {
  const old = nodes.map((n) => n.nodeValue).join(''); if (old === text) return false;
  let a = 0; while (a < old.length && a < text.length && old[a] === text[a]) a++;
  let b = 0; while (b < old.length - a && b < text.length - a && old[old.length - 1 - b] === text[text.length - 1 - b]) b++;
  const end = old.length - b, add = text.slice(a, text.length - b); let at = 0, placed = false;
  for (const n of nodes) {
    const v = n.nodeValue, from = at, to = at + v.length; at = to;
    if (to < a || from > end) continue;
    let s = v.slice(0, Math.max(0, a - from)) ;
    if (!placed) { s += add; placed = true; }
    s += v.slice(Math.max(0, Math.min(v.length, end - from)));
    n.nodeValue = s;
  }
  return true;
}
const slideNo = (n) => Number(n.slice('ppt/slides/slide'.length, -4));
/** -> { groups: [{ title, parts: [text] }], set(g, i, text), save() } */
export function words(bytes, kind) {
  const z = openZip(bytes), changed = new Set(), docs = {};
  const doc = (n) => (docs[n] ||= new DOMParser().parseFromString(strFromU8(z[n]), 'application/xml'));
  const groups = [];
  if (kind === 'pptx') {
    for (const n of Object.keys(z).filter((x) => x.startsWith('ppt/slides/slide') && x.endsWith('.xml')).sort((a, b) => slideNo(a) - slideNo(b))) {
      const ps = [...doc(n).getElementsByTagName('a:p')].map((p) => [...p.getElementsByTagName('a:t')].map((t) => t.firstChild || t.appendChild(doc(n).createTextNode('')))).filter((r) => r.some((x) => x.nodeValue.trim()));
      groups.push({ title: `Slide ${groups.length + 1}`, file: n, nodes: ps });
    }
  } else {
    if (!z['content.xml']) throw new Error('not an OpenDocument file');
    const d = doc('content.xml'), ps = [...d.getElementsByTagName('*')].filter((e) => e.tagName === 'text:p' || e.tagName === 'text:h').map((e) => textNodes(e)).filter((r) => r.some((x) => x.nodeValue.trim()));
    groups.push({ title: kind === 'odp' ? 'Slides' : 'Text', file: 'content.xml', nodes: ps });
  }
  return {
    groups: groups.map((g) => ({ title: g.title, parts: g.nodes.map((r) => r.map((x) => x.nodeValue).join('')) })),
    set(g, i, text) { if (splice(groups[g].nodes[i], text)) changed.add(groups[g].file); },
    save() { for (const n of changed) z[n] = strToU8(new XMLSerializer().serializeToString(docs[n])); return closeZip(z); },
  };
}

/* ---- zips ---- */
export function zip(bytes) {
  const z = openZip(bytes);
  return {
    list: () => Object.keys(z).map((name) => ({ name, size: z[name].length })),
    remove(name) { delete z[name]; }, rename(name, to) { if (!to || z[to]) return false; z[to] = z[name]; delete z[name]; return true; }, add(name, u8) { z[name] = u8; }, get: (name) => z[name],
    save: () => closeZip(z),
  };
}

/* ---- pictures: crop, turn, flip, and draw on them; saved at the picture's own size ---- */
export function picture(el, { url, type, onChange }) {
  const stage = document.createElement('div'); stage.className = 'pstage'; el.appendChild(stage);
  let cropper = null, canvas = null, pen = null; const past = [];
  const out = ['image/png', 'image/jpeg', 'image/webp'].includes(type) ? type : 'image/png';
  const load = (src) => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('this picture cannot be opened')); i.src = src; });
  function show(c) { canvas = c; stage.replaceChildren(c); c.style.maxWidth = '100%'; c.style.maxHeight = '100%'; }
  const fresh = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
  const copyOf = (src) => { const c = fresh(src.naturalWidth || src.width, src.naturalHeight || src.height); c.getContext('2d').drawImage(src, 0, 0); return c; };
  const ready = load(url).then((i) => show(copyOf(i)));
  const keep = () => { past.push(copyOf(canvas)); if (past.length > 20) past.shift(); onChange(); };
  function turn(fn) { keep(); const c = fn(canvas); show(c); if (pen) wirePen(pen.color); }
  const rotate = () => turn((s) => { const c = fresh(s.height, s.width), g = c.getContext('2d'); g.translate(s.height, 0); g.rotate(Math.PI / 2); g.drawImage(s, 0, 0); return c; });
  const flip = () => turn((s) => { const c = fresh(s.width, s.height), g = c.getContext('2d'); g.translate(s.width, 0); g.scale(-1, 1); g.drawImage(s, 0, 0); return c; });
  function endCrop(apply) { if (!cropper) return; const c = apply ? cropper.getCroppedCanvas() : null; cropper.destroy(); cropper = null; if (c) { keep(); show(c); } else show(canvas); }
  function crop() { stopPen(); const i = new Image(); i.style.maxWidth = '100%'; i.src = canvas.toDataURL(); const box = document.createElement('div'); box.style.cssText = 'width:100%;height:100%'; box.appendChild(i); stage.replaceChildren(box); cropper = new Cropper(i, { viewMode: 1, autoCropArea: 0.9, background: false }); }
  function wirePen(color) {
    pen = { color }; canvas.style.touchAction = 'none'; let last = null;
    const at = (e) => { const r = canvas.getBoundingClientRect(); return [(e.clientX - r.left) * canvas.width / r.width, (e.clientY - r.top) * canvas.height / r.height]; };
    canvas.onpointerdown = (e) => { keep(); canvas.setPointerCapture(e.pointerId); last = at(e); };
    canvas.onpointermove = (e) => { if (!last) return; const p = at(e), g = canvas.getContext('2d'); g.strokeStyle = color; g.lineWidth = Math.max(3, canvas.width / 220); g.lineCap = 'round'; g.beginPath(); g.moveTo(...last); g.lineTo(...p); g.stroke(); last = p; };
    canvas.onpointerup = canvas.onpointercancel = () => { last = null; };
  }
  function stopPen() { pen = null; if (canvas) { canvas.onpointerdown = canvas.onpointermove = canvas.onpointerup = null; canvas.style.touchAction = ''; } }
  return {
    ready, rotate: () => { endCrop(false); rotate(); }, flip: () => { endCrop(false); flip(); }, crop, applyCrop: () => endCrop(true), cropping: () => !!cropper,
    draw(color) { endCrop(false); if (color) wirePen(color); else stopPen(); },
    undo() { endCrop(false); const c = past.pop(); if (c) { show(c); if (pen) wirePen(pen.color); onChange(); } },
    size: () => [canvas.width, canvas.height], type: out,
    async save() { endCrop(true); const blob = await new Promise((r) => canvas.toBlob(r, out, 0.92)); return new Uint8Array(await blob.arrayBuffer()); },
    destroy() { if (cropper) cropper.destroy(); stage.remove(); },
  };
}

/* ---- sound and video: keep a stretch of it ---- */
const CONTAINER = { mp4: Mp4OutputFormat, m4v: Mp4OutputFormat, m4a: Mp4OutputFormat, mov: MovOutputFormat, webm: WebMOutputFormat, mkv: MkvOutputFormat, wav: WavOutputFormat, mp3: Mp3OutputFormat, ogg: OggOutputFormat, opus: OggOutputFormat, aac: AdtsOutputFormat, flac: FlacOutputFormat };
export const canTrim = (ext) => !!CONTAINER[ext];
export async function trim(bytes, ext, start, end) {
  const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(new Blob([bytes])) });
  const output = new Output({ format: new CONTAINER[ext](), target: new BufferTarget() });
  const c = await Conversion.init({ input, output, trim: { start, end } });
  if (!c.isValid) throw new Error('this browser cannot cut this format');
  await c.execute(); return new Uint8Array(output.target.buffer);
}
