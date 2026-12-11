// scanview.mjs: a scanned page shown as it is, with the names the reader found drawn over it, and, when asked, the words the eyes could not agree on. The picture is the page's own (the service sends it back with
// the words); nothing is redrawn as text. A name is a button over the words it covers, one box for each line it touches, placed from the word boxes the eyes found (scan-eyes.mjs boxesFor), so a name is where its
// words are and is not searched for. A mark is { name, start, end } in the text the service sent back (the text the reader was given), plus anything the caller wants handed back on a click.
//
//   const v = mountScan(hostElement, { result, marks, picked, dissent: false, onPick(mark), onDissent(word) });   // result: the answer of POST /scan/read
//   v.set({ marks, picked, dissent });  v.destroy();
//
// The geometry is plain functions (scanBoxes, dissentBoxes, boxStyle) and is tested without a page; the drawing is a thin layer over them and is checked in a real browser. The picture is taken only as a PNG or a JPEG
// from the service (anything else is not drawn), and every string from the service reaches the page as text, never as markup.
import { markBoxes } from './scan-eyes.mjs';

const MIMES = new Set(['image/jpeg', 'image/png']);
const pct = (v) => `${(Math.max(0, Math.min(1, v)) * 100).toFixed(3)}%`;   // a fraction of the page as a percentage, kept on the page
export const boxStyle = (r) => `left:${pct(r.x)};top:${pct(r.y)};width:${pct(Math.max(0, Math.min(1 - r.x, r.w)))};height:${pct(Math.max(0, Math.min(1 - r.y, r.h)))}`;

/** the marks that have words on the page, each with its boxes: [{ ...mark, rects }] */
export const scanBoxes = (result, marks) => markBoxes(result.words, marks || []);
/** the words the eyes split on, each with its box as { x, y, w, h } and what each eye read, most read first */
export const dissentBoxes = (result) => (result.dissent || []).map((d) => ({ ...d, rect: { x: d.box[0], y: d.box[1], w: d.box[2], h: d.box[3] }, reading: Object.entries(d.reads).sort((a, b) => b[1] - a[1]).map(([t, n]) => `${t} ×${n}`).join(' · ') }));

const CSS = '.sv{position:relative;display:inline-block;max-width:100%;line-height:0;background:#fff;border:1px solid #c9ced6}.sv img{display:block;width:100%;height:auto}'
  + '.sv button{all:unset;position:absolute;box-sizing:border-box;cursor:pointer}.sv .sv-name{border-bottom:2px solid #1d4ed8}.sv .sv-name:hover{background:rgba(29,78,216,.12)}.sv .sv-name:focus-visible,.sv .sv-eye:focus-visible{outline:2px solid #14171a}'
  + '.sv .sv-on{background:rgba(29,78,216,.22);box-shadow:0 0 0 2px #1d4ed8;border-radius:2px}.sv .sv-eye{border:1.5px solid #b45309;background:rgba(253,230,138,.3);border-radius:2px}.sv .sv-eye:hover{background:rgba(253,230,138,.55)}';

export function mountScan(host, { result, marks = [], picked = null, dissent = false, onPick = () => {}, onDissent = () => {}, doc = host.ownerDocument } = {}) {
  if (!doc.getElementById('scanview-css')) { const s = doc.createElement('style'); s.setAttribute('id', 'scanview-css'); s.textContent = CSS; (doc.head || doc.documentElement).appendChild(s); }
  const box = doc.createElement('div'); box.setAttribute('class', 'sv'); host.appendChild(box);
  const state = { result, marks, picked, dissent };
  const same = (a, b) => a != null && b != null && a.start === b.start && a.end === b.end && a.name === b.name;
  function draw() {
    while (box.firstChild) box.removeChild(box.firstChild);
    const r = state.result; if (!r) return;
    if (r.image && MIMES.has(r.image.mime)) { const img = doc.createElement('img'); img.setAttribute('src', `data:${r.image.mime};base64,${r.image.b64}`); img.setAttribute('alt', 'the scanned page'); box.appendChild(img); }
    for (const m of scanBoxes(r, state.marks)) for (const q of m.rects) {
      const b = doc.createElement('button'); b.setAttribute('type', 'button');
      b.setAttribute('class', 'sv-name' + (same(m, state.picked) ? ' sv-on' : '')); b.setAttribute('style', boxStyle(q));
      b.setAttribute('aria-label', m.name); b.setAttribute('title', m.name);
      b.addEventListener('click', () => onPick(m)); box.appendChild(b);
    }
    if (state.dissent) for (const d of dissentBoxes(r)) {
      const b = doc.createElement('button'); b.setAttribute('type', 'button'); b.setAttribute('class', 'sv-eye'); b.setAttribute('style', boxStyle(d.rect));
      b.setAttribute('aria-label', `the eyes disagree: ${d.reading}`); b.setAttribute('title', `the eyes disagree: ${d.reading}`);
      b.addEventListener('click', () => onDissent(d)); box.appendChild(b);
    }
  }
  draw();
  return {
    set(o = {}) { for (const k of ['result', 'marks', 'picked', 'dissent']) if (k in o) state[k] = o[k]; draw(); },
    destroy() { if (box.parentNode) box.parentNode.removeChild(box); }
  };
}
