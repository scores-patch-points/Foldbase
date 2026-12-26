// viewing.js: looking at a file of any kind, and making an editable copy of the ones the editors can hold. A file is bytes from anyone: its
// declared type is never trusted to decide what runs, and anything that is markup is shown in a frame that runs nothing.
'use strict';

const EXT = {
  image: 'png jpg jpeg gif webp bmp svg avif ico', audio: 'mp3 wav ogg m4a flac aac opus', video: 'mp4 webm mov m4v mkv', pdf: 'pdf', docx: 'docx', xlsx: 'xlsx xlsm', pptx: 'pptx',
  odt: 'odt', ods: 'ods', odp: 'odp', csv: 'csv tsv', html: 'html htm xhtml', md: 'md markdown', zip: 'zip jar epub apk', old: 'doc xls ppt pages numbers key',
  text: 'txt json jsonl js mjs cjs ts tsx jsx css xml log py rb go rs java c h cpp sh yml yaml toml ini cfg conf sql ics vcf eml srt vtt rtf tex env gitignore',
};
const BY_EXT = Object.fromEntries(Object.entries(EXT).flatMap(([k, v]) => v.split(' ').map((e) => [e, k])));
const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', svg: 'image/svg+xml', avif: 'image/avif', ico: 'image/x-icon', mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', m4a: 'audio/mp4', flac: 'audio/flac', aac: 'audio/aac', opus: 'audio/ogg', mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', m4v: 'video/mp4', mkv: 'video/x-matroska' };
const extName = (n) => { const i = String(n).lastIndexOf('.'); return i < 0 ? '' : String(n).slice(i + 1).toLowerCase(); };
function textOf(bytes, strict) { try { const t = new TextDecoder('utf-8', { fatal: strict }).decode(bytes); return strict && t.includes('\u0000') ? null : t; } catch (e) { return null; } }
function viewKind(f, bytes) {
  const k = BY_EXT[extName(f.name)], type = String(f.type || '');
  if (k) return k;
  if (type === 'application/pdf') return 'pdf';
  for (const m of ['image', 'audio', 'video']) if (type.startsWith(m + '/')) return m;
  if (type === 'text/csv' || type === 'text/tab-separated-values') return 'csv';
  if (type === 'text/html') return 'html';
  if (type.startsWith('text/') || (bytes && textOf(bytes.subarray(0, 4096), false) != null && textOf(bytes.length > 4096 ? bytes.subarray(0, 4000) : bytes, true) != null)) return 'text';
  return 'binary';
}
const COPY_TO = { xlsx: 'sheet', ods: 'sheet', csv: 'sheet', docx: 'doc', odt: 'doc', md: 'doc', text: 'doc' };

function parseTable(text, sep) {
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"' && cell === '') q = true;
    else if (c === sep) { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else if (c !== '\r') cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
}
/** any spreadsheet file as [{ name, cells, widths, merges }] */
async function sheetsOf(kind, name, bytes) {
  if (kind === 'csv') {
    const text = textOf(bytes, false).replace('﻿', ''), rows = parseTable(text, extName(name) === 'tsv' ? '\t' : ','), cells = [];
    const cut = rows.length > 5000 || rows.some((r) => r.length > 200);
    rows.slice(0, 5000).forEach((r, i) => r.slice(0, 200).forEach((v, c) => { if (v !== '') cells.push([i, c, { v: v.trim() !== '' && String(Number(v)) === v.trim() ? Number(v) : v }]); }));
    return [{ name: 'Sheet1', cells, widths: {}, merges: [], cut }];
  }
  const lib = await editorLib('view');
  return (kind === 'ods' ? lib.opendocument(bytes) : await lib.xlsx(bytes)).sheets;
}
const tabExtra = (s) => ({ ...(Object.keys(s.widths).length ? { columnData: Object.fromEntries(Object.entries(s.widths).map(([c, w]) => [c, { w }])) } : {}), ...(s.merges.length ? { mergeData: s.merges.map(([a, b, c, d]) => ({ startRow: a, startColumn: b, endRow: c, endColumn: d })) } : {}) });
const maxOf = (cells, i) => cells.reduce((m, c) => Math.max(m, c[i] + 1), 0);
function bookOf(name, list) {
  const sheets = {}, order = [];
  list.forEach((s, n) => { const id = 'sheet' + (n + 1); order.push(id); const cellData = {}; for (const [r, c, d] of s.cells) (cellData[r] ||= {})[c] = d; sheets[id] = { ...tabExtra(s), id, name: s.name, rowCount: Math.max(60, maxOf(s.cells, 0) + 10), columnCount: Math.max(26, maxOf(s.cells, 1) + 2), cellData }; });
  return { id: 'preview', name, sheetOrder: order, sheets, styles: {} };
}

const PAGE_CSS = 'body{font:16px/1.65 system-ui,sans-serif;color:#1b1b1f;background:#fff;margin:0;padding:22px 20px 90px;overflow-wrap:break-word}main{max-width:720px;margin:0 auto}img{max-width:100%;height:auto}table{border-collapse:collapse;max-width:100%;display:block;overflow-x:auto}td,th{border:1px solid #d9d9de;padding:5px 9px;vertical-align:top}h1,h2,h3{line-height:1.25}a{color:#1a56c4}.slide{border:1px solid #d9d9de;border-radius:12px;padding:18px 20px;margin:0 0 16px;min-height:150px;box-shadow:0 1px 3px rgba(0,0,0,.06)}.slide h2{margin:0 0 10px;font-size:20px}.slide img{max-height:260px;margin:6px 6px 0 0}.n{color:#8a8a93;font-size:12px;margin:0 0 6px}';
function frame(el, inner, title) {
  const i = document.createElement('iframe'); i.className = 'vpage'; i.title = title; i.setAttribute('sandbox', 'allow-popups allow-popups-to-escape-sandbox');
  i.srcdoc = '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; img-src data:"><base target="_blank"><style>' + PAGE_CSS + '</style><main>' + inner + '</main>';
  el.appendChild(i);
}
function infoCard(el, f, words) {
  el.innerHTML = '<div class="vnone">' + ic('file') + '<b></b><span></span><button class="b p">' + ic('download-simple') + ' Download</button></div>';
  el.querySelector('b').textContent = f.name; el.querySelector('span').textContent = fmtSize(f.size || 0) + ' · ' + words; el.querySelector('button').onclick = () => downloadFile(f.hash);
}

/* the one open viewer: like the editor, its element is kept outside redraws, so a sync does not reload what is being read or played */
let VW = null;
const viewerKey = () => (U.view ? [U.view, U.vedit, U.fpanel, U.fhist, U.msg, U.vfull, isDark(), typeof bfStamp === 'function' ? bfStamp() : ''].join('|') : null);
function closeViewer() { const v = VW; VW = null; if (!v) return; try { v.destroy && v.destroy(); } catch (e) { /* gone */ } if (v.url) URL.revokeObjectURL(v.url); v.el.remove(); }
async function mountViewer() {
  const slot = document.getElementById('vwhost');
  if (!slot) { closeViewer(); return; }
  const hash = slot.dataset.hash;
  if (VW && (VW.hash !== hash || VW.dark !== isDark())) closeViewer();
  if (VW) { if (VW.el.parentNode !== slot) slot.appendChild(VW.el); return; }
  const f = D.files.find((x) => x.hash === hash), b = BLOBS.get(hash); if (!f || !b) return;
  const el = document.createElement('div'), kind = viewKind(f, b.bytes); el.className = 'viewer v-' + kind; slot.appendChild(el);
  const me = VW = { hash, el, dark: isDark(), url: null, destroy: null };
  // What is on screen can be opened in a tab of its own, and a blob: address opened that way is a page of this app's origin. An SVG is a page that runs script, so it is shown from a data: address, which is a page of nobody's.
  const url = (type) => {
    const t = String(type || '').split(';')[0].trim().toLowerCase();
    if (t === 'image/svg+xml' || t.endsWith('+xml')) return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new TextDecoder().decode(b.bytes));
    return (me.url = URL.createObjectURL(new Blob([b.bytes], { type: type || 'application/octet-stream' })));
  };
  try {
    if (kind === 'image' || kind === 'audio' || kind === 'video') {
      const m = document.createElement(kind === 'image' ? 'img' : kind); m.src = url(MIME[extName(f.name)] || (String(f.type).startsWith(kind + '/') ? f.type : ''));
      if (kind === 'image') { m.alt = f.name; m.onclick = () => el.classList.toggle('zoomed'); } else { m.controls = true; m.playsInline = true; }
      m.onerror = () => infoCard(el, f, 'this browser cannot show this format'); el.appendChild(m); return;
    }
    if (kind === 'old') return infoCard(el, f, 'this older or closed format has no preview here yet');
    if (kind === 'binary') return infoCard(el, f, 'no preview for this kind of file');
    if (kind === 'text') { const t = textOf(b.bytes.subarray(0, 600000), false); const p = document.createElement('pre'); let shown = t; if (extName(f.name) === 'json') try { shown = JSON.stringify(JSON.parse(t), null, 2); } catch (e) { /* shown as it is */ } p.textContent = shown + (b.bytes.length > 600000 ? '\n\n… the rest is in the download' : ''); el.appendChild(p); return; }
    el.innerHTML = '<p class="note u-p16">Opening…</p>';
    if (kind === 'md') {
      const lib = await editorLib('docs'), blocks = await lib.parse(textOf(b.bytes, false), 'markdown'); if (VW !== me) return;
      el.textContent = ''; el.classList.add('edroot', 'ed-doc', 'preview'); const api = lib.mount(el, { blocks: safeBlock(blocks), theme: me.dark ? 'dark' : 'light', editable: false, onChange() {} }); me.destroy = () => api.destroy(); return;
    }
    if (kind === 'xlsx' || kind === 'ods' || kind === 'csv') {
      const list = await sheetsOf(kind, f.name, b.bytes), lib = await editorLib('sheets'); if (VW !== me) return;
      el.textContent = ''; el.classList.add('edroot', 'ed-sheet', 'preview'); const api = lib.mount(el, { workbook: bookOf(f.name, list.length ? list : [{ name: 'Sheet1', cells: [], widths: {}, merges: [] }]), dark: me.dark, editable: false, preview: true, onChange() {} }); me.destroy = () => api.destroy(); return;
    }
    const lib = await editorLib('view'); if (VW !== me) return;
    el.textContent = '';
    if (kind === 'pdf') {
      const pages = document.createElement('div'); pages.className = 'pdfpages'; el.appendChild(pages);
      const view = await lib.pdf(pages, b.bytes); if (VW !== me) { view.destroy(); return; } me.destroy = () => view.destroy();
      view.words().then((w) => { me.words = w; }, () => {});   // for a word clicked in it (wordat.js)
      const z = document.createElement('div'); z.className = 'zoom'; z.innerHTML = '<button aria-label="Zoom out">−</button><span>' + view.pages + (view.pages === 1 ? ' page' : ' pages') + '</span><button aria-label="Zoom in">+</button>';
      z.firstChild.onclick = () => view.zoom(1 / 1.3); z.lastChild.onclick = () => view.zoom(1.3); el.appendChild(z); return;
    }
    if (kind === 'docx') { const html = await lib.docx(b.bytes); if (VW !== me) return; return frame(el, html || '<p>This document is empty.</p>', f.name); }
    if (kind === 'pptx') {
      const stage = document.createElement('div'); stage.className = 'slides'; el.appendChild(stage);
      try { const v = await lib.slides(stage, b.bytes); if (VW !== me) { v.destroy(); return; } me.destroy = () => v.destroy(); if (stage.childElementCount) return; } catch (e) { console.warn('slides could not be drawn', e); }
      if (VW !== me) return; el.textContent = ''; const s = lib.pptx(b.bytes); return frame(el, s.map((x, i) => '<section class="slide"><p class="n">Slide ' + (i + 1) + '</p>' + x.lines.map((l, j) => (j ? '<p>' + esc(l) + '</p>' : '<h2>' + esc(l) + '</h2>')).join('') + x.images.map((u) => '<img src="' + esc(u) + '" alt="">').join('') + '</section>').join('') + '<p class="n">The words and pictures of each slide: its layout could not be drawn.</p>', f.name);
    }
    if (kind === 'odt' || kind === 'odp') { const d = lib.opendocument(b.bytes); return frame(el, (d.blocks || []).map((x) => { const t = x.h ? 'h' + x.h : 'p'; return '<' + t + '>' + esc(x.t) + '</' + t + '>'; }).join(''), f.name); }
    if (kind === 'zip') { const list = lib.listZip(b.bytes); el.innerHTML = '<div class="ziplist"></div>'; for (const x of list) { const r = document.createElement('div'); r.innerHTML = '<span></span><small></small>'; r.firstChild.textContent = x.name; r.lastChild.textContent = x.name.endsWith('/') ? '' : fmtSize(x.size); el.firstChild.appendChild(r); } return; }
    infoCard(el, f, 'no preview for this kind of file');
  } catch (e) { console.error(e); if (VW === me) infoCard(el, f, 'it could not be read: ' + (e && e.message || e)); }
}

/* ---- an editable copy: the file stays as it is, the copy is a document or spreadsheet of the space ---- */
async function openCopy(hash) {
  const f = D.files.find((x) => x.hash === hash), b = BLOBS.get(hash); if (!f || !b || ENGINE.mirror || U.copying) return;
  const kind = viewKind(f, b.bytes), to = COPY_TO[kind]; if (!to) return;
  U.copying = true; U.msg = 'Making an editable copy…'; render();
  try {
    const dot = f.name.lastIndexOf('.'), title = dot > 0 ? f.name.slice(0, dot) : f.name, id = uid('d'); let make;
    // read the whole file before anything is written, so a file that cannot be read leaves nothing behind
    if (to === 'sheet') {
      const list = await sheetsOf(kind, f.name, b.bytes);
      make = async () => {
        await appendQ('doc+', { id, ws: f.ws || U.ws, title, kind: 'sheet' });
        await appendQ('shs=', { doc: id, tabs: list.map((s, n) => ({ id: 'sheet' + (n + 1), name: s.name, order: n, rows: maxOf(s.cells, 0) + 10, cols: maxOf(s.cells, 1) + 2, extra: tabExtra(s) })), resources: [] });
        const all = list.flatMap((s, n) => s.cells.map(([r, c, d]) => ['sheet' + (n + 1), r, c, d]));
        for (let i = 0; i < all.length; i += 400) await appendQ('shc=', { doc: id, cells: all.slice(i, i + 400) });
      };
    } else {
      let blocks;
      if (kind === 'text') blocks = textOf(b.bytes.subarray(0, 600000), false).split('\n').map((line) => ({ type: 'paragraph', content: line.replace('\r', '') }));
      else {
        const lib = await editorLib('docs');
        if (kind === 'md') blocks = await lib.parse(textOf(b.bytes, false), 'markdown');
        else if (kind === 'docx') blocks = await lib.parse(await (await editorLib('view')).docx(b.bytes), 'html');
        else blocks = (await editorLib('view')).opendocument(b.bytes).blocks.map((x) => ({ type: x.h ? 'heading' : 'paragraph', props: x.h ? { level: x.h } : {}, content: x.t }));
      }
      blocks = safeBlock(blocks).slice(0, 3000);   // typed gap: blocks in one imported document
      make = async () => {
        await appendQ('doc+', { id, ws: f.ws || U.ws, title, kind: 'doc' });
        let after = null;
        for (const n of blocks) { const bid = n.id || uid('b'), s = toStored({ ...n, id: bid }); await appendQ('blk+', { doc: id, id: bid, after, x: s.x, t: s.t, done: s.done, bn: s.bn, h: null }); after = bid; }
      };
    }
    await make(); D = fold(); U.copying = false; U.msg = ''; U.view = null; U.vfull = null; U.sel = 'doc:' + id; openFull(id);
  } catch (e) { console.error(e); U.copying = false; U.msg = 'It could not be opened: ' + (e && e.message || e); render(); }
}
function copyButton(f, b, noCopy) { const to = !noCopy && COPY_TO[viewKind(f, b.bytes)]; return (to && !ENGINE.mirror ? '<button class="b" onclick="openCopy(\'' + f.hash + '\')">' + ic('note-pencil') + ' Copy to ' + (to === 'sheet' ? 'Sheets' : 'Docs') + '</button>' : '') + (!ENGINE.mirror && shows('mail') ? '<button class="b" onclick="mailFile(\'' + f.hash + '\')">' + ic('envelope') + ' Email it</button>' : ''); }
function viewFull(on) { U.vfull = on ? U.view : null; if (on) history.pushState({ vfull: 1 }, ''); else if (history.state && history.state.vfull) history.back(); render(); }
function fileBack() { if (U.vfull) return viewFull(false); U.view = null; U.fpanel = null; U.fhist = null; U.msg = ''; render(); }
addEventListener('popstate', () => { if (U.vfull && !(history.state && history.state.vfull)) { U.vfull = null; render(); } });
function viewerBar(f, b) {
  if (U.fhist != null) return '';
  if (!ENGINE.mirror && editHow(f, b.bytes)) return '<button class="openbar" onclick="editFile(\'' + f.hash + '\')">' + ic('note-pencil') + ' Edit</button>';
  return '';
}
