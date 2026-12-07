// pdf-text.js: the words of a PDF, page by page, read with the same PDF engine the viewer uses (fonts with their own encodings, compressed text, columns).
// Loaded the first time a PDF needs reading, so the page does not carry it otherwise. Scans (pages that are only a picture) give no words here.
import * as pdfjs from 'pdfjs-dist';

pdfjs.GlobalWorkerOptions.workerSrc = new URL('./pdf.worker.js', import.meta.url).href;

/** bytes -> { text, pages, read } where text has a blank line between pages and read is how many pages had words */
export async function pdfText(bytes, { maxPages = 400 } = {}) {
  const task = pdfjs.getDocument({ data: bytes.slice(), isEvalSupported: false, useSystemFonts: false, disableFontFace: true, verbosity: 0 });
  const doc = await task.promise;
  const parts = []; let read = 0;
  try {
    const n = Math.min(doc.numPages, maxPages);
    for (let i = 1; i <= n; i++) {
      const page = await doc.getPage(i), content = await page.getTextContent();
      let line = '', y = null; const lines = [];
      for (const it of content.items) {
        if (!('str' in it)) continue;
        const ny = it.transform ? Math.round(it.transform[5]) : null;
        if (y !== null && ny !== y && line) { lines.push(line); line = ''; }
        line += it.str + (it.hasEOL ? '' : ''); y = ny;
        if (it.hasEOL && line) { lines.push(line); line = ''; y = null; }
      }
      if (line) lines.push(line);
      const t = lines.join('\n').trim();
      if (t) { read++; parts.push(t); }
      page.cleanup();
    }
    return { text: parts.join('\n\n'), pages: doc.numPages, read };
  } finally { await task.destroy(); }
}
