/* Design: the list of designs, and the editor. What a design is and how people's changes to it join is in design.mjs; this draws one (Konva, vendor/konva) and turns what a person does into entries. */
let DZM = null, DZ = null, DZ_KEPT = { log: null, n: -1, last: null, all: [] };   // DZ: the open design { id, stage, page, sel, undo, redo, ... }
const DZ_THUMBS = new Map(), DZ_PICS = new Map(); let DZ_LIB = null, DZ_GONE = null;
import('./design.mjs').then((m) => { DZM = m; if (typeof U !== 'undefined' && U.sel === 'design') render(); }).catch((e) => console.warn('design:', (e && e.message) || e));
const dzLib = () => (DZ_LIB ||= new Promise((y, n) => { const s = document.createElement('script'); s.src = './vendor/konva/konva.min.js'; s.onload = () => { Konva.autoDrawEnabled = true; y(); }; s.onerror = () => { DZ_LIB = null; n(new Error('The editor could not be opened.')); }; document.head.append(s); }).then(() => Promise.allSettled(DZM.FONTS.flatMap((f) => [document.fonts.load(`400 20px '${f}'`), document.fonts.load(`700 20px '${f}'`)]))));
/** every design in the log, folded once for each state of it */
function dzAll() { const n = LOG.length, last = LOG[n - 1]; if (DZ_KEPT.n !== n || DZ_KEPT.last !== last) DZ_KEPT = { n, last, all: DZM.designsOf(LOG) }; return DZ_KEPT.all; }
const dzOf = (id) => dzAll().find((d) => d.id === id);

/* ---- the list ---- */
function vDesigns() {
  if (!DZM) return '<h1>Design</h1><div class="note">Opening\u2026</div>';
  const L = dzAll().filter((d) => !d.gone && D.ws.some((w) => w.id === d.ws)).reverse(), ro = ENGINE.mirror;
  return '<div class="dzhead" id="designs"><h1>Design</h1>' + (ro ? '' : '<button class="b p" type="button" onclick="dzNew()">' + ic('plus') + ' New design</button>') + '</div>'
    + (DZ_GONE ? '<p class="note" role="status">Deleted. <button class="b" type="button" onclick="dzBack()">Undo</button></p>' : '')
    + (L.length ? '<div class="dzgrid">' + L.map((d) => '<div class="dzcard"><button type="button" class="dzopen" aria-label="Open ' + esc(d.title) + '" onclick="dzOpen(\'' + esc(d.id) + '\')"><img alt="" data-dz="' + esc(d.id) + '"' + (DZ_THUMBS.has(d.id) ? ' src="' + DZ_THUMBS.get(d.id).url + '"' : '') + '></button><div class="dzname"><b>' + esc(d.title) + '</b>' + (ro ? '' : '<button class="b g" type="button" aria-label="Copy ' + esc(d.title) + '" title="Copy" onclick="dzCopy(\'' + esc(d.id) + '\')">' + ic('copy') + '</button><button class="b g" type="button" aria-label="Delete ' + esc(d.title) + '" title="Delete" onclick="dzDrop(\'' + esc(d.id) + '\')">' + ic('trash') + '</button>') + '</div></div>').join('') + '</div>' : '<p class="note">No designs yet.</p>');
}
/** called after every draw of the page: the open design follows the log, and the list's pictures are made */
let dzPainting = false;
function dzTick() {
  if (!DZM || typeof LOG === 'undefined') return;
  if (DZ && DZ.stage) dzDraw();
  if (dzPainting || U.sel !== 'design') return; const todo = [...document.querySelectorAll('img[data-dz]')].filter((i) => { const d = dzOf(i.dataset.dz), t = DZ_THUMBS.get(i.dataset.dz); return d && (!t || t.of !== DZM.plain(d)); }); if (!todo.length) return;
  dzPainting = true;
  dzLib().then(async () => { for (const i of todo) { const d = dzOf(i.dataset.dz); if (!d) continue; await dzPics(d); const url = dzPicture(d, 360).toDataURL('image/jpeg', 0.85); DZ_THUMBS.set(d.id, { of: DZM.plain(d), url }); const im = document.querySelector('img[data-dz="' + CSS.escape(d.id) + '"]'); if (im) im.src = url; } }).catch((e) => console.warn(e)).finally(() => { dzPainting = false; });
}
async function dzNew() {
  await dzLib().catch(() => {}); let size = 0;
  const show = () => { const [, w, h] = DZM.FORMATS[size]; const card = (t) => '<button type="button" class="dzopen" data-t="' + (t ? t.id : '') + '"><img alt="" src="' + dzSample(t, w, h) + '"><span>' + esc(t ? t.name : 'Blank') + '</span></button>';
    openCenter('<div class="fh u-mb10"><h2>New design</h2><button class="b g u-push" aria-label="Close" onclick="closeM()">' + ic('x') + '</button></div><div class="chips dzsizes" role="group" aria-label="Size">' + DZM.FORMATS.map(([n, a, b], i) => '<button type="button" class="b' + (i === size ? ' p' : '') + '" aria-pressed="' + (i === size) + '" data-size="' + i + '" title="' + a + '\u00d7' + b + '">' + esc(n) + '</button>').join('') + '</div><div class="dzgrid small">' + [null, ...DZM.TEMPLATES].map(card).join('') + '</div>');
    const s = document.getElementById('sheet'); for (const b of s.querySelectorAll('[data-size]')) b.onclick = () => { size = Number(b.dataset.size); show(); }; for (const b of s.querySelectorAll('[data-t]')) b.onclick = () => { closeM(); dzMake(DZM.TEMPLATES.find((t) => t.id === b.dataset.t), size); }; };
  show();
}
const dzSample = (t, w, h, px = 220) => dzPicture({ w, h, bg: t ? t.bg : '#ffffff', els: (t ? DZM.fromTemplate(t, w, h) : []).map((x, i) => dzPlainEl(x, 's' + i)) }, px).toDataURL('image/png');
const dzPlainEl = (x, id) => { const d = DZM.designsOf([{ id: 'a', op: 'dsg+', body: { id: 'g' } }, { id: 'b', op: 'elm+', body: { d: 'g', id, ...x } }])[0]; return d.els[0]; };
async function dzMake(t, size) {
  const [name, w, h] = DZM.FORMATS[size], id = uid('g'), e = await appendQ('dsg+', { id, ws: U.ws, title: t ? t.name : name, page: [w, h], bg: t ? t.bg : '#ffffff' }); if (!e || !e.id) return;
  for (const x of t ? DZM.fromTemplate(t, w, h) : []) await appendQ('elm+', { d: id, id: uid('e'), ...x }); D = fold(); render(); await dzOpen(id);
}
async function dzCopy(id) {
  const d = dzOf(id), to = uid('g'), e = await appendQ('dsg+', { id: to, ws: d.ws, title: d.title + ' copy', page: [d.w, d.h], bg: d.bg }); if (!e || !e.id) return;
  for (const x of d.els) await appendQ('elm+', { d: to, id: uid('e'), t: x.t, ...(x.t === 'text' ? { s: x.text } : {}), p: dzProps(x) }); D = fold(); render();
}
const DZ_KEYS = ['pos', 'size', 'rot', 'z', 'fill', 'fs', 'font', 'align', 'bold', 'ital', 'op', 'hash', 'shape'], dzProps = (x) => Object.fromEntries(DZ_KEYS.filter((k) => x[k] != null).map((k) => [k, x[k]]));
async function dzDrop(id) { await act('dsg=', { id, k: 'gone', v: true }); DZ_GONE = id; render(); }
async function dzBack() { const id = DZ_GONE; DZ_GONE = null; await act('dsg=', { id, k: 'gone', v: false }); }

/* ---- drawing: the same for the editor, the list and the PNG ---- */
const DZ_PATHS = {
  rect: (c, w, h) => c.rect(0, 0, w, h), round: (c, w, h) => { const r = Math.min(w, h) * 0.18; c.moveTo(r, 0); c.arcTo(w, 0, w, h, r); c.arcTo(w, h, 0, h, r); c.arcTo(0, h, 0, 0, r); c.arcTo(0, 0, w, 0, r); },
  ellipse: (c, w, h) => c.ellipse(w / 2, h / 2, w / 2, h / 2, 0, 0, Math.PI * 2), triangle: (c, w, h) => { c.moveTo(w / 2, 0); c.lineTo(w, h); c.lineTo(0, h); }, line: (c, w, h) => c.rect(0, 0, w, h),
  star: (c, w, h) => { for (let i = 0; i < 10; i++) { const r = i % 2 ? 0.2 : 0.5, a = -Math.PI / 2 + (i * Math.PI) / 5; c[i ? 'lineTo' : 'moveTo'](w * (0.5 + r * Math.cos(a)), h * (0.5 + r * Math.sin(a))); } },
  heart: (c, w, h) => { c.moveTo(w / 2, h); c.bezierCurveTo(-w * 0.35, h * 0.45, w * 0.1, -h * 0.25, w / 2, h * 0.22); c.bezierCurveTo(w * 0.9, -h * 0.25, w * 1.35, h * 0.45, w / 2, h); },
  arrow: (c, w, h) => { c.moveTo(0, h * 0.3); c.lineTo(w * 0.6, h * 0.3); c.lineTo(w * 0.6, 0); c.lineTo(w, h / 2); c.lineTo(w * 0.6, h); c.lineTo(w * 0.6, h * 0.7); c.lineTo(0, h * 0.7); },
};
function dzNode(x) {
  if (x.t === 'text') return new Konva.Text({ id: x.id, lineHeight: 1.15, wrap: 'word' });
  if (x.t === 'pic') return new Konva.Image({ id: x.id });
  return new Konva.Shape({ id: x.id, sceneFunc(c, s) { c.beginPath(); (DZ_PATHS[s.getAttr('shape')] || DZ_PATHS.rect)(c, s.width(), s.height()); c.closePath(); c.fillStrokeShape(s); } });
}
function dzDress(n, x) {
  const a = { x: x.pos[0], y: x.pos[1], rotation: x.rot, opacity: x.op, scaleX: 1, scaleY: 1, width: x.size[0] };
  if (x.t === 'text') Object.assign(a, { text: x.text || ' ', fontFamily: "'" + x.font + "'", fontSize: x.fs, fontStyle: ((x.ital ? 'italic ' : '') + (x.bold ? 'bold' : '')).trim() || 'normal', fill: x.fill, align: x.align });
  else if (x.t === 'shape') Object.assign(a, { height: x.size[1], fill: x.fill, shape: x.shape });
  else { const im = DZ_PICS.get(x.hash); Object.assign(a, { height: x.size[1] }); if (im && im.width) { const r = Math.max(x.size[0] / im.width, x.size[1] / im.height), w = x.size[0] / r, h = x.size[1] / r; Object.assign(a, { image: im, fill: undefined, crop: { x: (im.width - w) / 2, y: (im.height - h) / 2, width: w, height: h } }); } else a.fill = '#d9d9de'; }
  n.setAttrs(a);
}
function dzPicture(d, px) {
  const k = px / Math.max(d.w, d.h), l = new Konva.Layer({ listening: false }), g = new Konva.Group({ scaleX: k, scaleY: k }), st = new Konva.Stage({ container: document.createElement('div'), width: Math.round(d.w * k), height: Math.round(d.h * k) });
  st.add(l); l.add(g); g.add(new Konva.Rect({ width: d.w, height: d.h, fill: d.bg })); for (const x of d.els) { const n = dzNode(x); dzDress(n, x); g.add(n); } l.draw(); const c = st.toCanvas({ pixelRatio: 1 }); c.removeAttribute('style'); st.destroy(); return c;
}
/** the pictures of a design, from this device or from another that has them; what cannot be had yet is asked for again when the log moves */
const DZ_ASKED = new Set();
async function dzPics(d) {
  let any = false;
  for (const h of new Set(d.els.filter((x) => x.t === 'pic' && x.hash && !DZ_PICS.has(x.hash)).map((x) => x.hash))) {
    try { if (!BLOBS.get(h)) { if (DZ_ASKED.has(h)) continue; DZ_ASKED.add(h); setTimeout(() => DZ_ASKED.delete(h), 4000); if (!await ENGINE.fetchFile(h)) continue; } const im = await createImageBitmap(new Blob([BLOBS.get(h).bytes])); DZ_PICS.set(h, im); any = true; } catch (e) { console.warn('picture:', (e && e.message) || e); }
  }
  return any;
}

/* ---- the editor ---- */
/** the panel changed: the page is fitted into what is left */
function dzTab(k) { dzPanel(k); if (DZ && DZ.stage) dzFit(); }
const dzSmall = () => matchMedia('(max-width:800px),(max-height:500px) and (pointer:coarse)').matches;   // the width at which the whole app turns into its phone shape
const DZ_TABS = [['templates', 'layout', 'Templates'], ['text', 'text-t', 'Text'], ['pics', 'image', 'Photos'], ['shapes', 'shapes', 'Shapes'], ['page', 'frame-corners', 'Page']];
async function dzOpen(id) {
  if (DZ || !dzOf(id)) return; const box = document.createElement('div'), me = DZ = { id, box, sel: [], undo: [], redo: [], tab: null, busy: new Set(), nodes: new Map(), edit: null, ro: !!ENGINE.mirror };
  box.id = 'dzbox'; box.className = me.ro ? 'ro' : ''; box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', 'Design');
  box.innerHTML = '<div class="dzbar"><button class="b g" type="button" data-do="close" aria-label="Close" title="Close">' + ic('arrow-left') + '</button><input class="dztitle" aria-label="Name" maxlength="120"' + (me.ro ? ' disabled' : '') + '><span id="pres"></span><button class="b g" type="button" data-do="undo" aria-label="Undo" title="Undo">' + ic('arrow-u-up-left') + '</button><button class="b g" type="button" data-do="redo" aria-label="Redo" title="Redo">' + ic('arrow-u-up-right') + '</button><button class="b p" type="button" data-do="png">' + ic('download-simple') + ' PNG</button></div><div class="dznav" role="group" aria-label="Add">' + DZ_TABS.map(([k, i, n]) => '<button type="button" data-tab="' + k + '">' + ic(i) + '<span>' + n + '</span></button>').join('') + '</div><div class="dzwork"></div><div class="dzside" hidden></div><div class="dztools" role="toolbar" aria-label="Selected" hidden></div><input type="file" accept="image/png,image/jpeg,image/webp,image/gif" multiple hidden>';
  document.body.append(box); presenceTick(); paintPresence(); const q = (s) => box.querySelector(s);
  q('[data-do=close]').onclick = dzClose; q('[data-do=undo]').onclick = () => dzTake('undo'); q('[data-do=redo]').onclick = () => dzTake('redo'); q('[data-do=png]').onclick = dzPng;
  q('.dztitle').onchange = (e) => dzDo([{ op: 'dsg=', body: { id, k: 'title', v: e.target.value.trim() || 'Design' } }]);
  for (const b of box.querySelectorAll('[data-tab]')) b.onclick = () => dzTab(me.tab === b.dataset.tab ? null : b.dataset.tab);
  q('input[type=file]').onchange = (e) => { dzAddPics([...e.target.files]); e.target.value = ''; };
  const main = q('.dzwork'); main.ondragover = (e) => e.preventDefault(); main.ondrop = (e) => { e.preventDefault(); dzAddPics([...e.dataTransfer.files]); };
  try { await dzLib(); } catch (e) { if (DZ === me) { main.textContent = e.message; } return; } if (DZ !== me) return;
  me.stage = new Konva.Stage({ container: main.appendChild(Object.assign(document.createElement('div'), { className: 'dzstage' })), width: 10, height: 10 }); me.layer = new Konva.Layer(); me.over = new Konva.Layer(); me.stage.add(me.layer, me.over);
  me.page = new Konva.Group({ clipX: 0, clipY: 0 }); me.paper = new Konva.Rect({ name: 'paper' }); me.page.add(me.paper); me.layer.add(me.page);
  me.tr = new Konva.Transformer({ rotateAnchorOffset: 26, anchorSize: matchMedia('(pointer: coarse)').matches ? 18 : 11, anchorCornerRadius: 6, borderStroke: '#7b4dff', anchorStroke: '#7b4dff', rotationSnaps: [0, 45, 90, 135, 180, 225, 270, 315], flipEnabled: false, ignoreStroke: true }); me.over.add(me.tr);
  me.guides = [new Konva.Line({ stroke: '#ff3d9a', strokeWidth: 1, visible: false, listening: false }), new Konva.Line({ stroke: '#ff3d9a', strokeWidth: 1, visible: false, listening: false })]; me.over.add(...me.guides);
  me.stage.on('pointerdown', (e) => { if (e.target === me.stage || e.target === me.paper) dzPick([]); }); me.stage.on('pointerup', () => { if (me.tab && dzSmall()) dzTab(null); }); me.stage.on('pointermove', (e) => { const n = e.target, on = !me.ro && n !== me.stage && n !== me.paper && me.nodes.has(n.id()); me.stage.container().style.cursor = on ? (me.sel.length === 1 && me.sel[0] === n.id() && n instanceof Konva.Text ? 'text' : 'move') : ''; }); me.size = new ResizeObserver(() => dzFit()); me.size.observe(main);
  me.keys = (e) => dzKey(e); document.addEventListener('keydown', me.keys); dzFit(); dzDraw(); if (!me.ro && !dzSmall()) dzTab('templates');
}
async function dzClose() { const me = DZ; if (!me) return; await dzWordsEnd(); DZ = null; document.removeEventListener('keydown', me.keys); if (me.size) me.size.disconnect(); if (me.stage) me.stage.destroy(); me.box.remove(); presenceTick(); render(); }
function dzFit() {
  const me = DZ, d = me && dzOf(me.id); if (!d || !me.stage) return; const m = me.box.querySelector('.dzwork'), W = m.clientWidth, H = m.clientHeight, low = dzSmall(), pad = low ? 16 : 32, top = low ? 16 : 72, side = me.box.querySelector('.dzside'), bar = me.box.querySelector('.dztools'), room = me.bar = Math.max(me.barW === W ? me.bar || 0 : 0, bar.offsetHeight ? bar.offsetHeight + 20 : 0, W < 700 ? 122 : 78), foot = !low ? 32 : side.hidden ? room : side.offsetHeight + 14, k = Math.max(0.02, Math.min((W - 2 * pad) / d.w, (H - top - foot) / d.h)); me.k = k; me.barW = W; me.at = [(W - d.w * k) / 2, top + (H - top - foot - d.h * k) / 2];
  me.stage.size({ width: W, height: H }); me.page.setAttrs({ x: me.at[0], y: me.at[1], scaleX: k, scaleY: k, clipWidth: d.w, clipHeight: d.h }); me.paper.setAttrs({ width: d.w, height: d.h }); me.wh = d.w + 'x' + d.h; if (me.tr) me.tr.forceUpdate(); if (me.edit) dzWordsPlace();
}
/** the screen follows the log. What the person has hold of right now is left alone until they let go */
function dzDraw() {
  const me = DZ, d = dzOf(me.id); if (!d || d.gone) { me.box.querySelector('.dzwork').inert = true; return dzClose(); }
  if (me.wh !== d.w + 'x' + d.h) dzFit(); me.paper.fill(d.bg); const seen = new Set();
  d.els.forEach((x, i) => {
    seen.add(x.id); let n = me.nodes.get(x.id); if (!n) { n = dzNode(x); me.nodes.set(x.id, n); me.page.add(n); if (!me.ro) dzWire(n, x.id); }
    if (!me.busy.has(x.id)) dzDress(n, x); n.zIndex(i + 1);
  });
  for (const [id, n] of me.nodes) if (!seen.has(id)) { n.destroy(); me.nodes.delete(id); me.busy.delete(id); if (me.edit && me.edit.id === id) dzWordsGone(); }
  const was = me.sel.length; me.sel = me.sel.filter((id) => seen.has(id)); if (was !== me.sel.length) dzPick(me.sel); else { me.tr.forceUpdate(); dzTools(); }
  const t = me.box.querySelector('.dztitle'); if (document.activeElement !== t && t.value !== d.title) t.value = d.title;
  for (const k of ['undo', 'redo']) me.box.querySelector('[data-do=' + k + ']').disabled = me.ro || !me[k].length; if (me.edit) dzWordsIn();
  dzPics(d).then((any) => { if (any && DZ === me) dzDraw(); });
}
function dzPick(ids) {
  const me = DZ; me.sel = ids; const one = ids.length === 1 && dzOf(me.id).els.find((x) => x.id === ids[0]);
  me.tr.nodes(ids.map((id) => me.nodes.get(id)).filter(Boolean)); me.tr.keepRatio(!one || one.t !== 'shape'); me.tr.enabledAnchors(ids.length > 1 ? [] : one && one.t === 'text' ? ['top-left', 'top-right', 'bottom-left', 'bottom-right', 'middle-left', 'middle-right'] : undefined); me.tr.rotateEnabled(ids.length === 1); me.tools = null; dzTools(); presenceMoved();
}
function dzWire(n, id) {
  const me = DZ; n.draggable(true); let from = null;
  let again = false; n.on('pointerdown', (e) => { e.cancelBubble = true; again = me.sel.length === 1 && me.sel[0] === id && n instanceof Konva.Text; if (me.sel.includes(id)) return; dzPick(e.evt.shiftKey ? [...me.sel, id] : [id]); });
  n.on('click tap', () => { if (again) dzWords(id); });
  n.on('dblclick dbltap', () => { const x = dzOf(me.id).els.find((y) => y.id === id); if (x && x.t === 'text') dzWords(id); });
  n.on('dragstart', () => { from = new Map((me.sel.includes(id) ? me.sel : [id]).map((i) => [i, me.nodes.get(i).position()])); for (const i of from.keys()) me.busy.add(i); });
  n.on('dragmove', () => { dzSnap(n); const a = from.get(id), dx = n.x() - a.x, dy = n.y() - a.y; for (const [i, p] of from) if (i !== id && me.nodes.has(i)) me.nodes.get(i).position({ x: p.x + dx, y: p.y + dy }); });
  n.on('dragend', () => { for (const g of me.guides) g.visible(false); const L = [...from.keys()].filter((i) => me.nodes.has(i)); for (const i of from.keys()) me.busy.delete(i); dzSet(L.map((i) => [i, 'pos', dzR([me.nodes.get(i).x(), me.nodes.get(i).y()])])); });
  n.on('transformstart', () => me.busy.add(id));
  n.on('transform', () => { if (n instanceof Konva.Text && /^middle-/.test(me.tr.getActiveAnchor() || '')) { n.width(Math.max(20, n.width() * n.scaleX())); n.scaleX(1); } });
  n.on('transformend', () => {
    const x = dzOf(me.id).els.find((y) => y.id === id); me.busy.delete(id); if (!x) return; const sx = n.scaleX(), sy = n.scaleY(), L = [];
    if (x.t === 'text') { if (Math.abs(sx - 1) > 1e-3) L.push([id, 'fs', dzR(x.fs * sx)]); L.push([id, 'size', dzR([n.width() * sx, x.size[1]])]); } else L.push([id, 'size', dzR([n.width() * sx, n.height() * sy])]);
    dzSet([...L, [id, 'pos', dzR([n.x(), n.y()])], [id, 'rot', dzR(n.rotation())]]);
  });
}
const dzR = (v) => (Array.isArray(v) ? v.map(dzR) : Math.round(v * 100) / 100);
/** a thing being moved holds to the middle and the edges of the page, and of the other things */
function dzSnap(n) {
  const me = DZ, d = dzOf(me.id), near = 6 / me.k, b = n.getClientRect({ relativeTo: me.page, skipShadow: true }), best = [null, null];
  const lines = [[0, d.w / 2, d.w], [0, d.h / 2, d.h]]; for (const [i, o] of me.nodes) if (!me.busy.has(i)) { const r = o.getClientRect({ relativeTo: me.page }); lines[0].push(r.x, r.x + r.width / 2, r.x + r.width); lines[1].push(r.y, r.y + r.height / 2, r.y + r.height); }
  [[b.x, b.width], [b.y, b.height]].forEach(([p, s], ax) => { for (const l of lines[ax]) for (const f of [0, s / 2, s]) { const off = l - (p + f); if (Math.abs(off) < near && (!best[ax] || Math.abs(off) < Math.abs(best[ax].off))) best[ax] = { off, l }; } });
  if (best[0]) n.x(n.x() + best[0].off); if (best[1]) n.y(n.y() + best[1].off); const [ox, oy] = me.at, k = me.k;
  me.guides[0].setAttrs(best[0] ? { visible: true, points: [ox + best[0].l * k, oy, ox + best[0].l * k, oy + d.h * k] } : { visible: false }); me.guides[1].setAttrs(best[1] ? { visible: true, points: [ox, oy + best[1].l * k, ox + d.w * k, oy + best[1].l * k] } : { visible: false });
}

/* ---- every change goes through here: written to the log one after another, and kept so that it can be taken back ---- */
let dzLine = Promise.resolve();
const dzWrite = (L) => (dzLine = dzLine.then(async () => { for (const e of L) { const r = await appendQ(e.op, e.body); if (!r || !r.id) return false; } D = fold(); render(); return true; }).catch((e) => { console.error(e); return false; }));
async function dzDo(L, keep = true) { const me = DZ; if (!me || me.ro || !L.length) return; await dzLine; const was = dzOf(me.id), back = DZM.undoing(L, was, () => uid('o')); if (await dzWrite(L) && keep && DZ === me) { me.undo.push(back); if (me.undo.length > 200) me.undo.shift(); me.redo = []; dzDraw(); } }
/** [[element, property, value]]: only what is different is written */
const dzSet = async (L) => { const by = dzOf(DZ.id).all, M = L.filter(([id, k, v]) => by.has(id) && JSON.stringify(by.get(id)[k]) !== JSON.stringify(v)); if (!M.length) return dzDraw(); return dzDo(M.map(([id, k, v]) => ({ op: 'elm=', body: { d: DZ.id, id, k, v } }))); };
async function dzTake(from) { const me = DZ; await dzWordsEnd(); await dzLine; const L = me[from].pop(); if (!L || !L.length) return; const back = DZM.undoing(L, dzOf(me.id), () => uid('o')); if (await dzWrite(L)) { me[from === 'undo' ? 'redo' : 'undo'].push(back); dzDraw(); } }
async function dzAdd(L) { const me = DZ, d = dzOf(me.id); let z = d.els.length ? d.els.at(-1).z : null; const ids = [], O = L.map((x) => { let pos = x.p.pos; while (pos && d.els.some((y) => y.pos[0] === pos[0] && y.pos[1] === pos[1])) pos = pos.map((v) => v + 40); x = pos ? { ...x, p: { ...x.p, pos } } : x; const id = uid('e'); ids.push(id); z = DZM.between(z, null); return { op: 'elm+', body: { d: me.id, id, ...x, p: { ...x.p, z } } }; }); await dzDo(O); if (DZ === me) dzPick(ids.filter((i) => me.nodes.has(i))); return ids; }
async function dzAddPics(files) {
  const me = DZ; if (!me || me.ro) return;
  for (const f of files) {
    if (!/^image\/(png|jpeg|webp|gif)$/.test(f.type)) continue;   // regex-ok: a file type
    const bytes = new Uint8Array(await f.arrayBuffer()); let im; try { im = await createImageBitmap(new Blob([bytes])); } catch { continue; } const h = await sha(bytes); DZ_PICS.set(h, im);
    if (!D.files.some((x) => x.hash === h)) { await putBlob(bytes, f.type); const e = await appendQ('file+', { ws: dzOf(me.id).ws, hash: h, name: f.name || 'photo.png', size: bytes.length, type: f.type, at: 'Today' }); if (!e || !e.id) return; await ingest({ ws: dzOf(me.id).ws, hash: h, name: f.name || 'photo.png', type: f.type, eid: e.id }); D = fold(); }
    await dzPicAdd(h);
  }
}
async function dzPicAdd(h) { if (!DZ_PICS.has(h)) await dzPics({ els: [{ t: 'pic', hash: h }] }); const im = DZ_PICS.get(h), d = dzOf(DZ.id); if (!im) return; const k = Math.min(d.w * 0.7 / im.width, d.h * 0.7 / im.height), w = im.width * k, hh = im.height * k; await dzAdd([{ t: 'pic', p: { hash: h, size: dzR([w, hh]), pos: dzR([(d.w - w) / 2, (d.h - hh) / 2]) } }]); }
/** the picture as a file: drawn by the processor and not the graphics chip, which gives a few colours one step off from one time to the next (measured: 5 of 5.8 million) */
async function dzBytes(d) {
  const make = Konva.Util.createCanvasElement; let c; Konva.Util.createCanvasElement = (...a) => { const el = make.apply(Konva.Util, a); el.getContext('2d', { willReadFrequently: true }); return el; };
  try { c = dzPicture(d, Math.max(d.w, d.h)); } finally { Konva.Util.createCanvasElement = make; } return new Uint8Array(await (await new Promise((y) => c.toBlob(y, 'image/png'))).arrayBuffer());
}
async function dzPng() {   // saved by the person, and here only as how it is made (made.mjs)
  await dzWordsEnd(); await dzPics(dzOf(DZ.id)); const d = dzOf(DZ.id), name = d.title.replace(/[\\/:*?"<>|]/g, '-') + '.png', bytes = await dzBytes(d), log = ENGINE.view();   // regex-ok: a file name
  dl(name, bytes, 'image/png'); if (ENGINE.mirror) return; const from = log.find((e) => e.op === 'dsg+' && e.body.id === d.id);
  ENGINE.append('vfile+', { project: ENGINE.name || 'eodb', sequence: log.filter((e) => e.op === 'vfile+').length + 1, projector: 'design-png', recipe: { design: d.id }, size: bytes.length, sha256: ENGINE.sha(bytes), name }, from ? [from.id] : undefined);
}
/** a design's picture as it was: from the log as it was then */
async function dzMakeAgain(b, log) {
  await dzLib(); const d = DZM.designsOf(log).find((x) => x.id === b.recipe.design); if (!d) throw new Error('the design is gone'); await dzPics(d);
  if (d.els.some((x) => x.t === 'pic' && x.hash && !DZ_PICS.has(x.hash))) throw new Error('a picture in it is not on this device'); return dzBytes(d);
}
function dzKey(e) {
  const me = DZ; if (!me || me.ro || document.getElementById('modal').classList.contains('on')) return; const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName), cmd = e.metaKey || e.ctrlKey, k = e.key;   // regex-ok: tag names
  if (typing) return; const go = (f) => { e.preventDefault(); e.stopPropagation(); f(); };
  if (cmd && k.toLowerCase() === 'z') return go(() => dzTake(e.shiftKey ? 'redo' : 'undo')); if (cmd && k.toLowerCase() === 'd' && me.sel.length) return go(dzTwice); if (cmd) return;
  if (k === 'Escape') return go(() => (me.sel.length ? dzPick([]) : dzClose())); if (!me.sel.length) return; if (k === 'Delete' || k === 'Backspace') return go(dzRemove); if (k === 'Enter' && me.sel.length === 1) return go(() => dzWords(me.sel[0]));
  const m = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[k]; if (m) go(() => { const by = dzOf(me.id).all, s = e.shiftKey ? 20 : 2; dzSet(me.sel.map((id) => [id, 'pos', dzR(by.get(id).pos.map((v, i) => v + m[i] * s))])); });
}
const dzRemove = () => dzSet(DZ.sel.map((id) => [id, 'gone', true]));
function dzTwice() { const d = dzOf(DZ.id); return dzAdd(d.els.filter((x) => DZ.sel.includes(x.id)).map((x) => ({ t: x.t, ...(x.t === 'text' ? { s: x.text } : {}), p: { ...dzProps(x), pos: x.pos.map((v) => v + 30) } }))); }
function dzStep(up) { const L = dzOf(DZ.id).els, i = L.findIndex((x) => x.id === DZ.sel[0]), j = up ? i + 1 : i - 1; if (i < 0 || !L[j]) return; return dzSet([[DZ.sel[0], 'z', up ? DZM.between(L[j].z, L[j + 1] ? L[j + 1].z : null) : DZM.between(L[j - 1] ? L[j - 1].z : null, L[j].z)]]); }

/* ---- the bar for what is selected ---- */
function dzTools() {
  const me = DZ, el = me.box.querySelector('.dztools'), by = dzOf(me.id).all, L = me.sel.map((id) => by.get(id)).filter(Boolean), x = L[0], key = me.ro || !x || me.edit ? '' : JSON.stringify(L.map((y) => [y.id, y.fill, y.fs, y.font, y.align, y.bold, y.ital, y.op])); if (key === me.tools || (el.contains(document.activeElement) && /^(INPUT|SELECT)$/.test(document.activeElement.tagName) && key)) return; me.tools = key; el.hidden = !key; if (!key) { el.textContent = ''; return; }   // regex-ok: tag names
  const btn = (k, i, n, on) => '<button type="button" class="b g' + (on ? ' on' : '') + '" data-k="' + k + '" aria-label="' + n + '" title="' + n + '"' + (on === undefined ? '' : ' aria-pressed="' + !!on + '"') + '>' + ic(i) + '</button>', text = L.every((y) => y.t === 'text');
  el.innerHTML = (text ? '<select aria-label="Font">' + DZM.FONTS.map((f) => '<option' + (f === x.font ? ' selected' : '') + ' style="font-family:\'' + f + '\'">' + f + '</option>').join('') + '</select><input type="number" aria-label="Text size" min="4" max="2000" value="' + Math.round(x.fs) + '">' : '') + (L.some((y) => y.t !== 'pic') ? '<input type="color" aria-label="Colour" value="' + x.fill + '">' : '')
    + (text ? btn('bold', 'text-b', 'Bold', x.bold) + btn('ital', 'text-italic', 'Italic', x.ital) + btn('align', 'text-align-' + x.align, 'Align') : '') + '<label class="dzop">Opacity <input type="range" aria-label="Opacity" min="0" max="100" value="' + Math.round(x.op * 100) + '"></label>' + (L.length === 1 ? btn('up', 'stack-plus', 'Forward') + btn('down', 'stack-minus', 'Backward') : '') + btn('twice', 'copy', 'Duplicate') + btn('gone', 'trash', 'Delete');
  const all = (k, v) => dzSet(L.map((y) => [y.id, k, v])), q = (s) => el.querySelector(s), live = (s, k, f) => { const i = q(s); if (!i) return; i.oninput = () => { for (const y of L) { const n = me.nodes.get(y.id); if (n) n[k](f(i.value)); } }; };
  live('[type=color]', 'fill', String); live('[type=range]', 'opacity', (v) => v / 100); if (q('select')) q('select').onchange = (e) => { all('font', e.target.value); e.target.blur(); }; if (q('[type=number]')) q('[type=number]').onchange = (e) => { const v = DZM.clean('fs', Number(e.target.value)); e.target.blur(); if (v) all('fs', v); };
  if (q('[type=color]')) q('[type=color]').onchange = (e) => { e.target.blur(); dzSet(L.filter((y) => y.t !== 'pic').map((y) => [y.id, 'fill', e.target.value])); }; q('[type=range]').onchange = (e) => { e.target.blur(); all('op', Number(e.target.value) / 100); };
  const run = { bold: () => all('bold', !x.bold), ital: () => all('ital', !x.ital), align: () => all('align', { left: 'center', center: 'right', right: 'left' }[x.align]), up: () => dzStep(true), down: () => dzStep(false), twice: dzTwice, gone: dzRemove }; for (const b of el.querySelectorAll('[data-k]')) b.onclick = run[b.dataset.k];
  if (dzSmall() && el.offsetHeight + 20 > (me.bar || 0)) dzFit();   // the bar took more lines than there was room for
}

/* ---- what can be added ---- */
function dzPanel(k) {
  const me = DZ, a = me.box.querySelector('.dzside'), d = dzOf(me.id); me.tab = me.ro ? null : k; for (const b of me.box.querySelectorAll('[data-tab]')) b.setAttribute('aria-pressed', b.dataset.tab === me.tab); a.hidden = !me.tab; if (!me.tab) { a.textContent = ''; return; } const small = () => { if (dzSmall()) dzTab(null); }, u = Math.min(d.w, d.h) / 100;
  if (k === 'text') { const K = [['Heading', 11, true, 'Poppins'], ['Subheading', 6.5, true, 'Poppins'], ['Body text', 4, false, 'Inter']]; a.innerHTML = K.map(([n, s, b, f], i) => '<button type="button" class="dztext" data-i="' + i + '" style="font:' + (b ? 700 : 400) + ' ' + [26, 19, 15][i] + 'px \'' + f + '\'">' + n + '</button>').join(''); for (const b of a.querySelectorAll('button')) b.onclick = async () => { const [n, s, bold, font] = K[b.dataset.i]; small(); const [id] = await dzAdd([{ t: 'text', s: n, p: { pos: dzR([d.w * 0.1, d.h * 0.42]), size: dzR([d.w * 0.8, s * u * 1.2]), fs: dzR(s * u), bold, font, align: 'center' } }]); if (DZ) dzWords(id, true); }; }
  else if (k === 'shapes') { a.innerHTML = '<div class="dzshapes">' + DZM.SHAPES.map((s) => '<button type="button" data-s="' + s + '" aria-label="' + s + '" title="' + s + '"></button>').join('') + '</div>'; for (const b of a.querySelectorAll('button')) { const s = b.dataset.s, line = s === 'line'; b.append(dzPicture({ w: 100, h: 100, bg: '#ffffff', els: [dzPlainEl({ t: 'shape', p: { shape: s, pos: line ? [12, 46] : [14, 14], size: line ? [76, 7] : [72, 72], fill: '#44404f' } }, 'x')] }, 72)); b.onclick = () => { small(); const w = (line ? 40 : 32) * u, h = line ? u : 32 * u; dzAdd([{ t: 'shape', p: { shape: s, fill: '#7b4dff', size: dzR([w, h]), pos: dzR([(d.w - w) / 2, (d.h - h) / 2]) } }]); }; } }
  else if (k === 'pics') { const L = [...new Map(D.files.filter((f) => /^image\/(png|jpeg|webp|gif)$/.test(f.type || '')).map((f) => [f.hash, f])).values()].reverse().slice(0, 40); a.innerHTML = '<button type="button" class="b p wide">' + ic('upload-simple') + ' Add photos</button><div class="dzpics">' + L.map((f) => { const s = iconUrl(f.hash); return '<button type="button" data-h="' + f.hash + '" aria-label="' + esc(f.name) + '" title="' + esc(f.name) + '">' + (s ? '<img alt="" src="' + s + '">' : ic('image')) + '</button>'; }).join('') + '</div>'; a.querySelector('.wide').onclick = () => me.box.querySelector('input[type=file]').click(); for (const b of a.querySelectorAll('[data-h]')) b.onclick = () => { small(); dzPicAdd(b.dataset.h); }; }   // regex-ok: a file type
  else if (k === 'page') { a.innerHTML = '<label>Background <input type="color" value="' + d.bg + '"></label>' + DZM.FORMATS.map(([n, w, h], i) => '<button type="button" class="b' + (w === d.w && h === d.h ? ' p' : '') + '" data-i="' + i + '">' + n + '<span class="note">' + w + '\u00d7' + h + '</span></button>').join(''); const c = a.querySelector('input'); c.oninput = () => me.paper.fill(c.value); c.onchange = () => dzDo([{ op: 'dsg=', body: { id: me.id, k: 'bg', v: c.value } }]); for (const b of a.querySelectorAll('[data-i]')) b.onclick = () => dzResize(...DZM.FORMATS[b.dataset.i].slice(1)).then(() => dzTab('page')); }
  else { a.innerHTML = '<div class="dzgrid small">' + DZM.TEMPLATES.map((t) => '<button type="button" class="dzopen" data-t="' + t.id + '"><img alt="" src="' + dzSample(t, d.w, d.h) + '"><span>' + esc(t.name) + '</span></button>').join('') + '</div>'; for (const b of a.querySelectorAll('button')) b.onclick = async () => { const t = DZM.TEMPLATES.find((y) => y.id === b.dataset.t), n = dzOf(me.id); small(); let z = n.els.length ? n.els.at(-1).z : null; await dzDo([...n.els.map((x) => ({ op: 'elm=', body: { d: me.id, id: x.id, k: 'gone', v: true } })), { op: 'dsg=', body: { id: me.id, k: 'bg', v: t.bg } }, ...DZM.fromTemplate(t, n.w, n.h).map((x) => { z = DZM.between(z, null); return { op: 'elm+', body: { d: me.id, id: uid('e'), ...x, p: { ...x.p, z } } }; })]); }; }
}
/** another size: everything keeps its place on the page and its own shape */
function dzResize(w, h) { const d = dzOf(DZ.id), k = Math.min(w / d.w, h / d.h); if (w === d.w && h === d.h) return Promise.resolve(); return dzDo([{ op: 'dsg=', body: { id: d.id, k: 'w', v: w } }, { op: 'dsg=', body: { id: d.id, k: 'h', v: h } }, ...d.els.flatMap((x) => { const s = x.size.map((v) => v * k), c = [(x.pos[0] + x.size[0] / 2) / d.w, (x.pos[1] + x.size[1] / 2) / d.h]; return [['size', s], ['pos', [c[0] * w - s[0] / 2, c[1] * h - s[1] / 2]], ...(x.t === 'text' ? [['fs', x.fs * k]] : [])].map(([p, v]) => ({ op: 'elm=', body: { d: d.id, id: x.id, k: p, v: dzR(v) } })); })]); }

/* ---- writing in a text: what is typed goes to the log every moment, and what others type in it comes in around the caret ---- */
function dzWords(id, all) {
  const me = DZ; if (me.edit) return; const x = dzOf(me.id).els.find((y) => y.id === id); if (!x || x.t !== 'text') return; const t = document.createElement('textarea'); t.className = 'dzwords'; t.setAttribute('aria-label', 'Text'); t.value = x.text; t.spellcheck = true;
  me.edit = { id, t, had: x.text, timer: 0 }; me.nodes.get(id).visible(false); me.tr.visible(false); me.box.querySelector('.dzwork').append(t); dzWordsPlace(); t.focus(); if (all) t.select(); me.tools = null; dzTools();
  t.oninput = () => { dzWordsPlace(); if (!me.edit.timer) me.edit.timer = setTimeout(dzWordsOut, 350); }; t.onblur = () => dzWordsEnd(); t.onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Escape') { e.preventDefault(); t.blur(); } };
}
function dzWordsPlace() { const me = DZ, { id, t } = me.edit, x = dzOf(me.id).all.get(id), k = me.k; Object.assign(t.style, { left: me.at[0] + x.pos[0] * k + 'px', top: me.at[1] + x.pos[1] * k + 'px', width: x.size[0] * k + 'px', font: (x.ital ? 'italic ' : '') + (x.bold ? 700 : 400) + ' ' + x.fs * k + 'px/1.15 \'' + x.font + '\'', color: x.fill, textAlign: x.align, transform: 'rotate(' + x.rot + 'deg)' }); t.style.height = 'auto'; t.style.height = t.scrollHeight + 'px'; }
/** what was typed since the last time, as letters put in and taken out */
async function dzWordsOut() {
  const me = DZ, e = me && me.edit; if (!e) return; clearTimeout(e.timer); e.timer = 0; if (e.t.value === e.had) return; await dzLine; if (me.edit !== e) return; dzWordsIn(); const x = dzOf(me.id).all.get(e.id), now = e.t.value, op = DZM.typed(x.L, now, uid('o')); e.had = now; if (op) await dzDo([{ op: 'elt+', body: { d: me.id, id: e.id, ...op } }]);
  presenceMoved();   // the letters are with the others now, so the caret among them is said again
}
/** what others typed meanwhile goes into the box, around what is not written yet; the caret stays by its letter */
function dzWordsIn() {
  const e = DZ.edit, x = dzOf(DZ.id).all.get(e.id); if (!x || x.gone) return; const now = DZM.wordsOf(x.L); if (now === e.had) return; const t = e.t, d = dzEdit(e.had, now), mine = dzEdit(e.had, t.value); e.had = now;
  let v = t.value, a = d.at, b = d.at + d.cut; const shift = (i) => (i <= mine.at ? i : i >= mine.at + mine.cut ? i + mine.put.length - mine.cut : mine.at + mine.put.length); a = shift(a); b = Math.max(a, shift(b));
  const move = (i) => (i <= a ? i : i >= b ? i + d.put.length - (b - a) : a), s = move(t.selectionStart), f = move(t.selectionEnd); v = v.slice(0, a) + d.put + v.slice(b); t.value = v; if (document.activeElement === t) t.setSelectionRange(s, f); dzWordsPlace();
}
const dzEdit = (a, b) => { let p = 0, q = 0; while (p < a.length && p < b.length && a[p] === b[p]) p++; while (q < a.length - p && q < b.length - p && a[a.length - 1 - q] === b[b.length - 1 - q]) q++; return { at: p, cut: a.length - p - q, put: b.slice(p, b.length - q) }; };
async function dzWordsEnd() { const me = DZ, e = me && me.edit; if (!e || e.ending) return; e.ending = true; await dzWordsOut(); if (me.edit === e) dzWordsGone(); }
function dzWordsGone() { const me = DZ, e = me.edit; if (!e) return; clearTimeout(e.timer); me.edit = null; e.t.onblur = null; e.t.remove(); const n = me.nodes.get(e.id); if (n) n.visible(true); me.tr.visible(true); if (DZ === me && n) { dzDraw(); dzPick([e.id]); } }
