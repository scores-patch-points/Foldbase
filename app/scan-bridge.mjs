// scan-bridge.mjs: Foldbase's way to read a scanned page. A scan is a picture of words, and the page cannot read a picture (no OCR engine runs in a browser here), so this is a LOCAL SERVICE and nothing else: the page
// sends the file, this renders one page, looks at it four ways (scan-eyes.mjs: Alhazen's optics), has the outside OCR engine read each look, and sends back the words with their boxes, how many eyes agreed on each,
// the text laid out by the page's own paragraphs, and the page as a picture to draw names on.
//
//   TWO OUTSIDE TOOLS, NAMED: pdftoppm (renders a PDF page) and tesseract (reads a picture). Each is looked for on this computer's PATH; one that is not there is named, never skipped and never faked.
//   NO SHELL. Each tool is started with execFile and a list of arguments, on files this service names itself inside a folder it made for the one read (mode 0700) and removes afterwards, whatever happened.
//   A FILE IS NOT TRUSTED. Its first bytes must be those of a PDF, a PNG or a JPEG (a format, not language); it may be at most MAX_BYTES; a page that would be larger than MAX_PIXELS is refused before it is enlarged;
//   each tool is ended if it takes longer than READ_MS; and one read is made at a time, so a computer is never asked for two at once.
//   EVERY ANSWER IS KEPT (in memory, by the hash of the file, the page and the language): asking twice costs nothing; a restart loses them (typed gap: not kept on disk).
//   A PICTURE (PNG, JPEG) IS LOOKED AT ONCE. Its pixels would have to be decoded here to make the other three looks, and nothing here decodes a picture; the one look (raw) is read by tesseract directly, and the
//   answer says it was one eye (`one_eye`), so no word of it is shown as agreed.
//
// The pieces that decide things are plain functions given their tools, and are tested without the tools (a fake that answers like them); one test runs the real ones where they are installed and skips, saying so, where
// they are not.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Buffer } from 'node:buffer';
import { SCHEMA, EYES, BASE_EYE, readPgm, writePgm, eyeImage, parseTsv, toFractions, agreeAcross, agreeDist, reflow, dissentOf } from './scan-eyes.mjs';

export { SCHEMA };
export const NEEDS = ['pdftoppm', 'tesseract'];
export const MAX_BYTES = 40_000_000;      // typed gap: a hand-set size of the file one read may be given
export const MAX_PIXELS = 12_000_000;     // typed gap: a hand-set size of a rendered page (the enlarged looks are nine times it)
export const READ_MS = 120_000;           // typed gap: a hand-set time each tool may take before it is ended
export const PROBE_MS = 10_000;           // typed gap: a hand-set time a tool may take to say it is there
export const KEEP_MAX = 30;               // typed gap: a hand-set number of answers kept in memory
export const DPI = 100;                   // typed gap: the resolution a page is rendered at for the eyes (the one Alhazen's first look measured)
export const SHOW_DPI = 110;              // typed gap: the resolution of the picture the page draws names on
export const MAX_PAGE = 100_000;          // typed gap: the largest page number accepted
export const LANG_DEFAULT = 'eng';        // typed gap: the language is not detected; it is given, and this is the default
const LANG = /^[a-z]{3}(\+[a-z]{3})*$/;   // regex-ok: the shape of tesseract's language codes (eng, or eng+deu)

/** why a read was not made: a code, the HTTP status it is told with, and a detail a person can read */
export class ScanRefusal extends Error {
  constructor(code, status, detail) { super(detail); this.name = 'ScanRefusal'; this.code = code; this.status = status; this.detail = detail; }
}

/** what a file is, from its first bytes: 'pdf', 'png', 'jpeg' or null. A format, not language. */
export function sniff(b) {
  if (!b || b.length < 4) return null;
  if (b.length >= 5 && b.subarray(0, 5).toString('latin1') === '%PDF-') return 'pdf';
  if (b.length >= 8 && b[0] === 0x89 && b.subarray(1, 4).toString('latin1') === 'PNG' && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return 'png';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg';
  return null;
}
/** the key an answer is kept under: the same file, page and language give the same key on every computer, and a new schema gives new keys */
export const keyOf = (bytes, page, lang) => createHash('sha256').update(`${SCHEMA}|${lang}|${page}|`).update(bytes).digest('hex');

const defaultRun = (cmd, args, { timeout = READ_MS, cwd } = {}) => new Promise((resolve, reject) => {
  execFile(cmd, args, { encoding: 'buffer', maxBuffer: 512 * 1024 * 1024, timeout, killSignal: 'SIGKILL', cwd, env: { ...process.env, OMP_THREAD_LIMIT: '1' }, shell: false },
    (err, stdout, stderr) => (err ? reject(Object.assign(err, { stdout, stderr })) : resolve({ stdout, stderr })));
});   // OMP_THREAD_LIMIT=1: tesseract's own threads stall on a computer that is doing other things (Alhazen's eval script found this)
const ALHAZEN = () => createRequire(import.meta.url)('./vendor/alhazen/alhazen.js');

/** an error from a tool, as a refusal */
function fail(err, cmd) {
  if (err instanceof ScanRefusal) return err;
  if (err && err.code === 'ENOENT') return new ScanRefusal('missing_tools', 503, `${cmd} is not installed on this computer (it is not on the PATH)`);
  if (err && (err.killed || err.signal)) return new ScanRefusal('timeout', 504, `${cmd} took longer than ${READ_MS / 1000} seconds and was ended`);
  const said = err && err.stderr ? Buffer.from(err.stderr).toString('utf8').trim().slice(0, 200) : String((err && err.message) || err).slice(0, 200);
  return new ScanRefusal('tool_failed', 502, `${cmd} failed${said ? ': ' + said : ''}`);
}

export function makeScan({ run = defaultRun, binarize = null, tmp = os.tmpdir(), maxBytes = MAX_BYTES, maxPixels = MAX_PIXELS } = {}) {
  const bin = () => binarize || ALHAZEN().binarizeData;
  const kept = new Map();
  let chain = Promise.resolve();

  /** what is not installed: [{ name, why }] */
  async function missing() {
    const out = [];
    for (const name of NEEDS) {
      try { await run(name, name === 'tesseract' ? ['--version'] : ['-v'], { timeout: PROBE_MS }); }
      catch (e) { out.push({ name, why: e && e.code === 'ENOENT' ? 'not found on this computer\'s PATH' : 'it did not answer' }); }
    }
    return out;
  }
  async function status() {
    const gone = await missing();
    return { schema: SCHEMA, ready: gone.length === 0, needs: NEEDS, missing: gone, eyes: Object.keys(EYES), limits: { maxBytes, maxPixels, readMs: READ_MS, dpi: DPI, keep: KEEP_MAX } };
  }

  async function readNow({ bytes, page, lang }) {
    const kind = sniff(bytes);
    if (!kind) throw new ScanRefusal('not_a_page', 400, 'a PDF, a PNG or a JPEG is needed');
    const dir = fs.mkdtempSync(path.join(tmp, 'foldbase-scan-'));
    const t0 = Date.now(), at = (name) => path.join(dir, name), tess = (file) => run('tesseract', [file, 'stdout', '-l', lang, '--psm', '3', 'tsv'], { cwd: dir });
    try {
      const eyes = {}, pages = {}; let image, base, oneEye = false;
      if (kind === 'pdf') {
        base = BASE_EYE;
        fs.writeFileSync(at('in.pdf'), bytes);
        const P = String(page);
        let im;
        try { im = readPgm((await run('pdftoppm', ['-r', String(DPI), '-gray', '-f', P, '-l', P, 'in.pdf'], { cwd: dir })).stdout); }
        catch (e) { const f = fail(e, 'pdftoppm'); throw f.code === 'tool_failed' ? new ScanRefusal('not_readable', 422, `page ${page} could not be rendered: it is not there, or the file is damaged or locked`) : f; }
        if (im.w * im.h > maxPixels) throw new ScanRefusal('too_large', 413, `the page is ${im.w} by ${im.h} pixels at ${DPI} dpi, more than ${maxPixels} pixels`);
        try { await run('pdftoppm', ['-r', String(SHOW_DPI), '-gray', '-jpeg', '-jpegopt', 'quality=82', '-f', P, '-l', P, '-singlefile', 'in.pdf', 'show'], { cwd: dir }); }
        catch (e) { throw fail(e, 'pdftoppm'); }
        image = { mime: 'image/jpeg', b64: fs.readFileSync(at('show.jpg')).toString('base64') };
        for (const name of Object.keys(EYES)) {
          fs.writeFileSync(at(`${name}.pgm`), writePgm(eyeImage(name, im, bin())));
          let r; try { r = await tess(`${name}.pgm`); } catch (e) { throw fail(e, 'tesseract'); }
          const parsed = parseTsv(r.stdout.toString('utf8')); pages[name] = parsed.page; eyes[name] = toFractions(parsed);
        }
      } else {
        base = 'raw'; oneEye = true;
        const file = kind === 'png' ? 'in.png' : 'in.jpg';
        fs.writeFileSync(at(file), bytes);
        let r; try { r = await tess(file); } catch (e) { throw fail(e, 'tesseract'); }
        const parsed = parseTsv(r.stdout.toString('utf8')); pages.raw = parsed.page; eyes.raw = toFractions(parsed);
        image = { mime: kind === 'png' ? 'image/png' : 'image/jpeg', b64: bytes.toString('base64') };
      }
      const words = agreeAcross(eyes, base), rf = reflow(words), n = Object.keys(eyes).length;
      const gaps = [
        { reason: 'language_not_detected', detail: `read as "${lang}": the language is given, not found` },
        { reason: 'eyes_can_share_a_misreading', detail: 'a word every eye agrees on can still be wrong: agreement is counted, truth is not' },
        ...rf.gaps,
        ...(oneEye ? [{ reason: 'one_eye', detail: 'a picture is looked at once, so no word of it is shown as agreed' }] : [])
      ];
      const r4 = (v) => Math.round(v * 10000) / 10000;
      return {
        schema: SCHEMA, key: keyOf(bytes, page, lang), kind, page, lang, aspect: r4(pages[base].h / pages[base].w), eyes: Object.keys(eyes),
        eyeWords: Object.fromEntries(Object.entries(eyes).map(([k, v]) => [k, v.length])), agreeDist: agreeDist(words, n), text: rf.text,
        words: rf.words.map((w) => ({ t: w.read, o: w.o, e: w.e, x: r4(w.x), y: r4(w.y), w: r4(w.w), h: r4(w.h), agree: w.agree, blk: w.blk, par: w.par, line: w.line })),
        dissent: dissentOf(words).map((d) => ({ ...d, box: d.box.map(r4) })), gaps, image, ms: Date.now() - t0
      };
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  }

  /** read({ bytes, page, lang }) -> the answer, or a ScanRefusal. One at a time; an answer already made is returned again. */
  function read({ bytes, page = 1, lang = LANG_DEFAULT }) {
    if (!Buffer.isBuffer(bytes) || !bytes.length) return Promise.reject(new ScanRefusal('not_a_page', 400, 'the file is empty'));
    if (bytes.length > maxBytes) return Promise.reject(new ScanRefusal('too_large', 413, `the file is ${bytes.length} bytes, more than ${maxBytes}`));
    if (!Number.isInteger(page) || page < 1 || page > MAX_PAGE) return Promise.reject(new ScanRefusal('bad_page', 400, `a page is a whole number from 1 to ${MAX_PAGE}`));
    if (typeof lang !== 'string' || !LANG.test(lang)) return Promise.reject(new ScanRefusal('bad_language', 400, 'a language is a tesseract code such as eng, or eng+deu'));
    const key = keyOf(bytes, page, lang);
    if (kept.has(key)) return Promise.resolve(kept.get(key));
    const go = chain.then(() => (kept.has(key) ? kept.get(key) : readNow({ bytes, page, lang }).then((out) => {
      kept.set(key, out); while (kept.size > KEEP_MAX) kept.delete(kept.keys().next().value);
      return out;
    })));
    chain = go.catch(() => {});   // the next read waits for this one, whether it worked or not
    return go;
  }
  return { status, read, missing };
}

const readBody = (req, limit) => new Promise((resolve, reject) => {
  const parts = []; let n = 0, done = false;
  const stop = (f, v) => { if (!done) { done = true; f(v); } };
  req.on('data', (d) => { n += d.length; if (n > limit) { stop(reject, new ScanRefusal('too_large', 413, `the file is more than ${limit} bytes`)); if (req.destroy) req.destroy(); } else parts.push(d); });
  req.on('end', () => stop(resolve, Buffer.concat(parts)));
  req.on('error', (e) => stop(reject, e));
});

/** /scan/status (GET) and /scan/read?page=N&lang=eng (POST, the file's bytes as the body). Returns true when it answered, false for any other address. */
export async function scanRoute(req, res, u, one, say, { maxBytes = MAX_BYTES } = {}) {
  if (u.pathname === '/scan/status') {
    if (req.method !== 'GET') { say(res, 405, { error: 'method' }); return true; }
    say(res, 200, await one.status()); return true;
  }
  if (u.pathname !== '/scan/read') return false;
  if (req.method !== 'POST') { say(res, 405, { error: 'method' }); return true; }
  try {
    const declared = Number(req.headers && req.headers['content-length']);
    if (declared > maxBytes) throw new ScanRefusal('too_large', 413, `the file is ${declared} bytes, more than ${maxBytes}`);
    const bytes = await readBody(req, maxBytes);
    const pg = u.searchParams.get('page'), lang = u.searchParams.get('lang');
    say(res, 200, await one.read({ bytes, page: pg === null ? 1 : Number(pg), lang: lang === null ? LANG_DEFAULT : lang }));
  } catch (e) {
    if (e instanceof ScanRefusal) say(res, e.status, { error: e.code, detail: e.detail });
    else say(res, 500, { error: 'failed', detail: String((e && e.message) || e).slice(0, 200) });
  }
  return true;
}
