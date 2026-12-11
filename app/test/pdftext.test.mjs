// The words of a PDF come out of the viewer's own engine (vendor/editors/pdf-text.js), page by page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
// the PDF engine uses Uint8Array.toHex where a browser has it; node's own copy of it is not in every version
if (!Uint8Array.prototype.toHex) Uint8Array.prototype.toHex = function () { return [...this].map((b) => b.toString(16).padStart(2, '0')).join(''); };
// and Promise.try, which Node 22 lacks (found by the first CI run on Node 22: "Promise.try is not a function"); the browsers that run the viewer have it (Chrome 128, Firefox 134, Safari 18.2)
if (!Promise.try) Promise.try = function (fn, ...args) { return new Promise((resolve) => resolve(fn(...args))); };
const { pdfText } = await import('../vendor/editors/pdf-text.js');

// a two-page PDF written by hand: Helvetica text, no compression, an exact xref
function makePdf(pages) {
  const objs = [];
  const add = (s) => { objs.push(s); return objs.length; };
  add('<< /Type /Catalog /Pages 2 0 R >>');
  add(`<< /Type /Pages /Kids [${pages.map((_, i) => `${4 + i * 2} 0 R`).join(' ')}] /Count ${pages.length} >>`);
  add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  pages.forEach((lines, i) => {
    const body = 'BT /F1 12 Tf 14 TL 72 720 Td ' + lines.map((l) => `(${l}) Tj T*`).join(' ') + ' ET';
    add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${5 + i * 2} 0 R /Resources << /Font << /F1 3 0 R >> >> >>`);
    add(`<< /Length ${body.length} >>\nstream\n${body}\nendstream`);
  });
  let out = '%PDF-1.4\n'; const off = [];
  objs.forEach((o, i) => { off.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const x = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + off.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('') + `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF`;
  return new TextEncoder().encode(out);
}

test('a PDF gives its words, page by page', async () => {
  const r = await pdfText(makePdf([['The harbour dredging contract', 'went to Tidewater Marine'], ['Page two covers zoning']]));
  assert.equal(r.pages, 2); assert.equal(r.read, 2);
  assert.match(r.text, /harbour dredging contract/); assert.match(r.text, /Tidewater Marine/); assert.match(r.text, /zoning/);
  assert.ok(r.text.indexOf('Tidewater') < r.text.indexOf('zoning'), 'pages stay in order');
});

test('a page with no words gives none, and the read count says so', async () => {
  const r = await pdfText(makePdf([['Only this page has words'], []]));
  assert.equal(r.pages, 2); assert.equal(r.read, 1);
});
