// the few programs a part asks for by name, done here instead: each takes the bytes it was handed and gives back the bytes that program would have
const html = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'), text = new TextDecoder();
/** the words of a PDF in the shape `pdftotext -bbox-layout` writes them. TYPED GAP: the reader carried here gives a page's lines and not where its words stand, so the places are counted in letters: lines join as they should, and the picture of a page is not drawn */
async function pdftotext(args, bytes) {
  const { pdfText } = await import('../../vendor/editors/pdf-text.js'), P = (await pdfText(bytes)).pageTexts, arg = (k) => { const i = args.indexOf(k); return i < 0 ? null : +args[i + 1]; }, from = arg('-f') ?? 1, to = arg('-l') ?? P.length;
  return P.slice(from - 1, to).map((p) => { let y = 0; const blocks = p.split(/\n\s*\n/).map((b) => { const L = b.split('\n').filter((l) => l.trim()); return L.length ? '<block >' + L.map((l) => { let x = 0; y += 10; const box = (a, z) => `xMin="${a}" yMin="${y}" xMax="${z}" yMax="${y + 9}"`, W = l.trim().split(/\s+/); return `<line ${box(0, l.trim().length * 5)}>` + W.map((w) => { const a = x; x += w.length * 5 + 5; return `<word ${box(a, x - 5)}>${html(w)}</word>`; }).join('') + '</line>'; }).join('') + '</block>' : ''; }); return `<page width="600" height="${Math.max(800, y + 20)}">${blocks.join('')}</page>`; }).join('\n');
}
async function inflated(bytes) { return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer()); }
/** one file of a zip, by its name: found in the list at the zip's end */
async function unzipped(b, name) {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength); let e = b.length - 22; while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--; if (e < 0) throw new Error('not a zip');
  for (let n = v.getUint16(e + 10, true), at = v.getUint32(e + 16, true); n--;) {
    const how = v.getUint16(at + 10, true), size = v.getUint32(at + 20, true), L = v.getUint16(at + 28, true), X = v.getUint16(at + 30, true), C = v.getUint16(at + 32, true), from = v.getUint32(at + 42, true);
    if (text.decode(b.subarray(at + 46, at + 46 + L)) === name) { const s = from + 30 + v.getUint16(from + 26, true) + v.getUint16(from + 28, true), z = b.slice(s, s + size); return text.decode(how ? await inflated(z) : z); }
    at += 46 + L + X + C;
  }
  throw new Error(`no ${name} in it`);
}
const plain = (x) => x.replace(/<(?:w:tab|w:br|text:tab|text:line-break|text:s)\b[^>]*>/g, ' ').replace(/<[^>]+>/g, ''), TITLE = /w:pStyle w:val="(?:Title|Heading(\d))/; // regex-ok: the marks a written document is made of
/** a written document as a page: its paragraphs and headings */
async function written(kind, bytes) {
  if (kind === 'docx') { const x = (await unzipped(bytes, 'word/document.xml')).replace(/<w:(?:del|instrText)\b[\s\S]*?<\/w:(?:del|instrText)>/g, ''); return [...x.matchAll(/<w:p\b[^>]*?(?:\/>|>([\s\S]*?)<\/w:p>)/g)].map((m) => { const t = plain(m[1] ?? '').trim(), h = TITLE.exec(m[1] ?? ''); return !t ? '' : h ? `<h${h[1] ?? 1}>${t}</h${h[1] ?? 1}>` : `<p>${t}</p>`; }).join('\n'); } // regex-ok: as above
  if (kind === 'odt') return [...(await unzipped(bytes, 'content.xml')).matchAll(/<text:(p|h)\b[^>]*>([\s\S]*?)<\/text:\1>/g)].map((m) => `<${m[1] === 'h' ? 'h2' : 'p'}>${plain(m[2])}</${m[1] === 'h' ? 'h2' : 'p'}>`).join('\n'); // regex-ok: as above
  const e = new Error(`${kind}: not read here`); throw e;
}
export const TOOLS = { pdftotext, textutil: (args, bytes) => written(args[args.indexOf('-format') + 1], bytes) };
