// PDFs: write on them, highlight, draw and fill in forms with pdf.js's own editor (Apache-2.0); turn, remove and join pages with
// @cantoo/pdf-lib (MIT). Saving writes a PDF.
import * as pdfjs from 'pdfjs-dist';
import { PDFDocument, degrees } from '@cantoo/pdf-lib';
globalThis.pdfjsLib = pdfjs;
pdfjs.GlobalWorkerOptions.workerSrc = new URL('./pdf.worker.js', import.meta.url).href;

const MODE = { none: 0, text: 3, highlight: 9, draw: 15 };
export async function mount(el, { bytes, onChange }) {
  const web = await import('pdfjs-dist/web/pdf_viewer.mjs');
  const box = document.createElement('div'); box.className = 'pdfedit'; const inner = document.createElement('div'); inner.className = 'pdfViewer'; box.appendChild(inner); el.appendChild(box);
  let task = null, doc = null, viewer = null, current = bytes.slice(), mode = 'none', pagesChanged = false;
  async function load(data) {
    const bus = new web.EventBus(), links = new web.PDFLinkService({ eventBus: bus });
    inner.replaceChildren();
    viewer = new web.PDFViewer({ container: box, viewer: inner, eventBus: bus, linkService: links, annotationEditorMode: pdfjs.AnnotationEditorType.NONE, imageResourcesPath: new URL('./pdfimages/', import.meta.url).href });
    links.setViewer(viewer);
    task = pdfjs.getDocument({ data: data.slice(), isEvalSupported: false }); doc = await task.promise;
    const ready = new Promise((res) => bus.on('pagesinit', () => { viewer.currentScaleValue = 'page-width'; res(); }));
    viewer.setDocument(doc); links.setDocument(doc, null); await ready;
    doc.annotationStorage.onSetModified = () => onChange();
    if (mode !== 'none') setMode(mode);
  }
  function setMode(m) { mode = m; try { viewer.annotationEditorMode = { mode: MODE[m] }; } catch (e) { console.error(e); } }
  const filled = async () => (doc.annotationStorage.size ? new Uint8Array(await doc.saveDocument()) : current);
  async function pages(change) {
    const lib = await PDFDocument.load(await filled()); await change(lib);
    current = new Uint8Array(await lib.save()); pagesChanged = true; const at = viewer.currentPageNumber; await task.destroy(); await load(current); viewer.currentPageNumber = Math.min(at, doc.numPages); onChange();
  }
  await load(current);
  return {
    mode: setMode,
    count: () => doc.numPages,
    rotate: () => pages((d) => { const p = d.getPage(viewer.currentPageNumber - 1); p.setRotation(degrees((p.getRotation().angle + 90) % 360)); }),
    remove: () => (doc.numPages < 2 ? Promise.reject(new Error('a PDF needs at least one page')) : pages((d) => d.removePage(viewer.currentPageNumber - 1))),
    append: (other) => pages(async (d) => { const o = await PDFDocument.load(other); for (const p of await d.copyPages(o, o.getPageIndices())) d.addPage(p); }),
    zoom: (f) => { viewer.currentScale = Math.max(0.3, Math.min(4, viewer.currentScale * f)); },
    async save() { setMode('none'); await new Promise((r) => setTimeout(r, 50)); current = await filled(); return current; },
    destroy() { try { task.destroy(); } catch (e) { /* gone */ } box.remove(); },
    changed: () => pagesChanged,
  };
}
