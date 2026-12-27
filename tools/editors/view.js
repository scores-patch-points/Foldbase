// Reading other people's file formats, in the browser, nothing sent anywhere: PDF (pdf.js, Apache-2.0), Word (mammoth, BSD-2),
// Excel (ExcelJS, MIT), PowerPoint and OpenDocument (unzipped with fflate, MIT: their words and pictures, not their layout).
// Every one of these files is untrusted: nothing here puts its markup into the page; HTML goes to a sandboxed frame.
import * as pdfjs from 'pdfjs-dist';
import mammoth from 'mammoth/mammoth.browser.js';
import ExcelJS from 'exceljs/dist/exceljs.min.js';
import { unzipSync, strFromU8 } from 'fflate';
import { PptxViewer, RECOMMENDED_ZIP_LIMITS } from '@aiden0z/pptx-renderer';

pdfjs.GlobalWorkerOptions.workerSrc = new URL('./pdf.worker.js', import.meta.url).href;
const copy = (bytes) => bytes.slice();
const MAX_ROWS = 5000, MAX_COLS = 200, MAX_UNZIP = 60 * 1024 * 1024;   // typed gap: bounds on what one preview will hold

const MAX_WORD_PAGES = 400;   // typed gap: a hand-set number of pages whose words are taken, as pdf-text.js has
/** a page's words as blocks of running text: [{ page, text, pieces: [{ i, at, skip }] }]. `i` is the item of the page's own text (the i-th span of the layer drawn over the page), `at` where it begins in the block's text, `skip` how much
 *  white space was left off its front. A line that follows the one before closely is the same block; a gap larger than a line, or a change of the size of the letters, begins another. */
function wordsOf(items, page) {
  const blocks = []; let b = null, y = null, end = null, size = 0;
  items.filter((it) => 'str' in it).forEach((it, i) => {
    const s = it.str.replace(/\s+/g, ' '), t = s.trimStart(), h = it.height || Math.abs(it.transform[3]) || size, ny = it.transform[5], x = it.transform[4];   // regex-ok: white space, not language
    if (!t) return;
    const line = y !== null && Math.abs(ny - y) > h * 0.5, far = line && (Math.abs(ny - y) > h * 1.9 || ny > y + h || Math.abs(h - size) > size * 0.15);   // typed gap: hand-set bounds on what is a new line and a new block
    if (!b || far) { b = { page, text: '', pieces: [] }; blocks.push(b); }
    if (b.text && !b.text.endsWith(' ') && (line || s !== t || (end !== null && x - end > h * 0.12))) b.text += ' ';   // typed gap: columns and words are placed, not spaced
    b.pieces.push({ i, at: b.text.length, skip: it.str.length - it.str.trimStart().length }); b.text += t; y = ny; end = x + (it.width || 0); size = h;
  });
  for (const k of blocks) k.text = k.text.trimEnd();
  return blocks.filter((k) => k.text);
}

/** draw a PDF into `el`, a page at a time as it is scrolled to, with its own words over it, unseen, so they can be selected and clicked. -> { pages, zoom(factor), words(), destroy() } */
export async function pdf(el, bytes) {
  const task = pdfjs.getDocument({ data: copy(bytes), isEvalSupported: false }), doc = await task.promise;
  let scale = 1; const drawn = new Map(), boxes = [];
  const first = await doc.getPage(1), base = first.getViewport({ scale: 1 });
  const width = () => Math.min(900, el.clientWidth - 16) * scale;
  async function draw(i) {
    if (drawn.has(i)) return; drawn.set(i, true);
    const page = await doc.getPage(i + 1), v = page.getViewport({ scale: 1 }), k = width() / v.width, vp = page.getViewport({ scale: k * Math.min(2, window.devicePixelRatio || 1) });
    const c = document.createElement('canvas'); c.width = vp.width; c.height = vp.height; c.style.width = '100%';
    boxes[i].style.aspectRatio = `${v.width}/${v.height}`; boxes[i].replaceChildren(c);
    await page.render({ canvasContext: c.getContext('2d'), canvas: c, viewport: vp }).promise;
    const box = boxes[i], layer = document.createElement('div'), seenAt = page.getViewport({ scale: k }); layer.className = 'pdfwords'; layer.dataset.page = i; layer.style.setProperty('--total-scale-factor', k); layer.style.setProperty('--scale-factor', k);
    const words = new pdfjs.TextLayer({ textContentSource: await page.getTextContent(), container: layer, viewport: seenAt }); await words.render();
    words.textDivs.forEach((d, n) => { d.dataset.i = n; }); if (box.isConnected && c.isConnected) box.appendChild(layer);
  }
  const seen = new IntersectionObserver((list) => { for (const e of list) if (e.isIntersecting) draw(+e.target.dataset.i).catch(() => {}); }, { root: el, rootMargin: '600px' });
  function lay() {
    seen.disconnect(); drawn.clear(); el.replaceChildren(); boxes.length = 0;
    for (let i = 0; i < doc.numPages; i++) { const d = document.createElement('div'); d.className = 'pdfpage'; d.dataset.i = i; d.style.width = `${width()}px`; d.style.aspectRatio = `${base.width}/${base.height}`; el.appendChild(d); boxes.push(d); seen.observe(d); }
  }
  lay();
  /** every page's words, whether it is drawn or not */
  async function words() { const blocks = []; for (let i = 0; i < Math.min(doc.numPages, MAX_WORD_PAGES); i++) { const page = await doc.getPage(i + 1); blocks.push(...wordsOf((await page.getTextContent()).items, i)); } return { blocks }; }
  return { pages: doc.numPages, words, zoom(f) { scale = Math.max(0.5, Math.min(4, scale * f)); lay(); }, destroy() { seen.disconnect(); task.destroy(); } };
}

export async function docx(bytes) { return (await mammoth.convertToHtml({ arrayBuffer: copy(bytes).buffer })).value; }

const argb = (c) => (c && typeof c.argb === 'string' && c.argb.length === 8 ? `#${c.argb.slice(2)}` : null);
const colOf = (letters) => [...letters].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
const refRC = (ref) => { const m = /^([A-Z]+)(\d+)$/.exec(ref); return m ? [+m[2] - 1, colOf(m[1])] : null; };   // regex-ok: cell reference
/** -> { sheets: [{ name, cells: [[r, c, data]], widths: {c: px}, merges: [[r1,c1,r2,c2]] }] } */
export async function xlsx(bytes) {
  const book = new ExcelJS.Workbook(); await book.xlsx.load(copy(bytes).buffer);
  return { sheets: book.worksheets.map((ws) => {
    const cells = [], widths = {};
    ws.eachRow((row, rn) => { if (rn > MAX_ROWS) return; row.eachCell((cell, cn) => {
      if (cn > MAX_COLS) return; let v = cell.value, d = {};
      if (v && typeof v === 'object' && (v.formula || v.sharedFormula)) { if (v.formula) d.f = `=${v.formula}`; else if (v.result != null) d.v = v.result; }
      else { if (v && v.richText) v = v.richText.map((t) => t.text).join(''); else if (v && v.hyperlink) v = v.text || v.hyperlink; else if (v instanceof Date) v = v.toISOString().slice(0, 10); else if (v && v.error) v = v.error; if (v != null) d.v = typeof v === 'object' ? String(v) : v; }
      const s = {}; const f = cell.font || {}; if (f.bold) s.bl = 1; if (f.italic) s.it = 1; if (argb(f.color)) s.cl = { rgb: argb(f.color) }; if (cell.fill && cell.fill.type === 'pattern' && argb(cell.fill.fgColor)) s.bg = { rgb: argb(cell.fill.fgColor) };
      const h = cell.alignment && cell.alignment.horizontal; if (h) s.ht = h === 'center' ? 2 : h === 'right' ? 3 : 1; if (cell.numFmt) s.n = { pattern: cell.numFmt };
      if (Object.keys(s).length) d.s = s; if (Object.keys(d).length) cells.push([rn - 1, cn - 1, d]);
    }); });
    (ws.columns || []).forEach((c, i) => { if (i < MAX_COLS && c && c.width) widths[i] = Math.round(c.width * 7 + 5); });
    const merges = ((ws.model && ws.model.merges) || []).map((m) => { const [a, b] = m.split(':').map(refRC); return a && b ? [a[0], a[1], b[0], b[1]] : null; }).filter(Boolean);
    return { name: ws.name, cells, widths, merges, cut: ws.rowCount > MAX_ROWS || ws.columnCount > MAX_COLS };
  }) };
}

function unzip(bytes, want) { let total = 0; return unzipSync(bytes, { filter: (f) => { if (!want(f.name)) return false; total += f.originalSize; return total < MAX_UNZIP; } }); }
const xml = (u8) => new DOMParser().parseFromString(strFromU8(u8), 'application/xml');
const IMG = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', bmp: 'image/bmp' };
const dataUrl = (name, u8) => { const m = IMG[name.split('.').pop().toLowerCase()]; if (!m) return null; let s = ''; for (let i = 0; i < u8.length; i += 32768) s += String.fromCharCode(...u8.subarray(i, i + 32768)); return `data:${m};base64,${btoa(s)}`; };

/** PowerPoint: each slide's words and pictures. -> [{ lines: [], images: [dataUrl] }] */
export function pptx(bytes) {
  const z = unzip(bytes, (n) => /^ppt\/(slides\/|media\/)/.test(n));   // regex-ok: path
  const names = Object.keys(z).filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort((a, b) => +a.match(/\d+/)[0] - +b.match(/\d+/)[0]);   // regex-ok: path
  return names.map((n) => {
    const d = xml(z[n]), lines = [...d.getElementsByTagName('a:p')].map((p) => [...p.getElementsByTagName('a:t')].map((t) => t.textContent).join('')).filter((s) => s.trim());
    const rel = z[n.replace('slides/', 'slides/_rels/') + '.rels'];
    const images = rel ? [...xml(rel).getElementsByTagName('Relationship')].map((r) => r.getAttribute('Target') || '').filter((t) => t.includes('media/')).map((t) => { const p = `ppt/${t.replace(/^\.\.\//, '')}`; return z[p] ? dataUrl(p, z[p]) : null; }).filter(Boolean) : [];   // regex-ok: relative path
    return { lines, images };
  });
}
/** OpenDocument: text documents and presentations as headings and paragraphs; spreadsheets as sheets */
export function opendocument(bytes) {
  const z = unzip(bytes, (n) => n === 'content.xml'); if (!z['content.xml']) throw new Error('not an OpenDocument file');
  const d = xml(z['content.xml']), tables = [...d.getElementsByTagName('table:table')];
  if (d.getElementsByTagName('office:spreadsheet').length) return { sheets: tables.map((t) => { const cells = []; [...t.getElementsByTagName('table:table-row')].slice(0, MAX_ROWS).forEach((row, r) => { let c = 0; for (const x of row.children) { const n = Math.min(MAX_COLS, +(x.getAttribute('table:number-columns-repeated') || 1)); const text = [...x.getElementsByTagName('text:p')].map((p) => p.textContent).join('\n'); if (text) { const num = x.getAttribute('office:value'); cells.push([r, c, { v: num != null ? Number(num) : text }]); } c += n; if (c >= MAX_COLS) break; } }); return { name: t.getAttribute('table:name') || 'Sheet', cells, widths: {}, merges: [] }; }) };
  const blocks = []; const walk = (e) => { for (const x of e.children) { if (x.tagName === 'text:h') blocks.push({ h: Math.min(3, +(x.getAttribute('text:outline-level') || 1)), t: x.textContent }); else if (x.tagName === 'text:p') { if (x.textContent.trim()) blocks.push({ h: 0, t: x.textContent }); } else walk(x); } };
  walk(d.documentElement); return { blocks };
}
/** what is inside a zip, without opening any of it */
export function listZip(bytes) { const out = []; unzipSync(bytes, { filter: (f) => { out.push({ name: f.name, size: f.originalSize }); return false; } }); return out.slice(0, 2000); }
/** PowerPoint slides drawn as they are laid out (@aiden0z/pptx-renderer, Apache-2.0). Links it makes are web links only. */
export async function slides(el, bytes) {
  const v = await PptxViewer.open(copy(bytes).buffer, el, { zipLimits: RECOMMENDED_ZIP_LIMITS, pdfjs: false, fitMode: 'contain', renderMode: 'list' });
  return { destroy() { try { v.destroy(); } catch (e) { /* gone */ } } };
}
