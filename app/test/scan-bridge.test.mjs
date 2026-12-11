// scan-bridge.mjs: Foldbase's way to read a scanned page. The pieces that decide things (what a file is, what is refused before any tool starts, one read at a time, what is kept, what is cleaned up) are tested with a fake
// that answers the way pdftoppm and tesseract do; one test runs the real tools on a tiny page where they are installed, and skips, saying so, where they are not.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { execFileSync } from 'node:child_process';
import { makeScan, scanRoute, sniff, keyOf, ScanRefusal, NEEDS, SCHEMA, MAX_BYTES } from '../scan-bridge.mjs';
import { writePgm, tokenOf } from '../scan-eyes.mjs';

const PDF = Buffer.from('%PDF-1.4\n% a made-up file; the fake tools never read it\n');
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('not really a picture')]);
const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);

/** a scratch parent folder, so what the service leaves behind can be counted */
const made = [];
const scratch = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'scan-test-')); made.push(d); return d; };
process.on('exit', () => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });   // the folders the tests made are removed when they end
const left = (d) => fs.readdirSync(d).length;

/** tesseract's tab-separated answer for a page `W` by `H` pixels and words [[text, x, y, w, h, line]] in pixels */
const tsv = (W, H, words) => ['level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext', `1\t1\t0\t0\t0\t0\t0\t0\t${W}\t${H}\t-1\t`]
  .concat(words.map(([t, x, y, w, h, line], i) => `5\t1\t1\t1\t${line || 1}\t${i + 1}\t${x}\t${y}\t${w}\t${h}\t90\t${t}`)).join('\n');
/** a fake of the two tools. `reads[eye]` is what each eye reads, in pixels of the page at 200 by 100; the enlarged eyes answer at three times that. */
function fakeTools({ reads, calls = [], miss = [], die = null, delay = 0 } = {}) {
  const state = { inflight: 0, most: 0, calls };
  const run = async (cmd, args, o = {}) => {
    calls.push([cmd, ...args]);
    if (miss.includes(cmd)) throw Object.assign(new Error('spawn ' + cmd + ' ENOENT'), { code: 'ENOENT' });
    if (die && die.cmd === cmd) throw Object.assign(new Error('ended'), die.err);
    state.inflight++; state.most = Math.max(state.most, state.inflight);
    try {
      if (delay) await new Promise((r) => setTimeout(r, delay));
      if (args[0] === '--version' || args[0] === '-v') return { stdout: Buffer.from('ok'), stderr: Buffer.alloc(0) };
      if (cmd === 'pdftoppm' && args.includes('-jpeg')) { fs.writeFileSync(path.join(o.cwd, 'show.jpg'), Buffer.from('JPEGDATA')); return { stdout: Buffer.alloc(0), stderr: Buffer.alloc(0) }; }
      if (cmd === 'pdftoppm') return { stdout: writePgm({ w: 200, h: 100, g: new Uint8Array(200 * 100).fill(240) }), stderr: Buffer.alloc(0) };
      if (cmd === 'tesseract') {
        const eye = args[0].replace(/\.(pgm|png|jpg)$/, ''), big = eye.startsWith('up3') ? 3 : 1, w = reads[eye === 'in' ? 'raw' : eye] || [];
        return { stdout: Buffer.from(tsv(200 * big, 100 * big, w.map(([t, x, y, ww, h, l]) => [t, x * big, y * big, ww * big, h * big, l]))), stderr: Buffer.alloc(0) };
      }
      throw new Error('the fake does not know ' + cmd);
    } finally { state.inflight--; }
  };
  return { run, state };
}
const READS = {
  raw: [['Mr.', 10, 10, 20, 8], ['Surrn', 40, 10, 30, 8], ['of', 80, 10, 10, 8], ['Michigan', 100, 10, 40, 8, 2]],
  otsu: [['Mr.', 10, 10, 20, 8], ['Sunr', 40, 10, 30, 8], ['of', 80, 10, 10, 8], ['Michigan', 100, 10, 40, 8, 2]],
  up3: [['Mr,', 10, 10, 20, 8], ['Surra', 40, 10, 30, 8], ['of', 80, 10, 10, 8], ['Michigan', 100, 10, 40, 8, 2]],
  up3otsu: [['Mr.', 10, 10, 20, 8], ['Sarre', 40, 10, 30, 8], ['of', 80, 10, 10, 8], ['Michigan', 100, 10, 40, 8, 2]]
};

test('a file is what its first bytes say: a PDF, a PNG or a JPEG, and nothing else', () => {
  assert.deepEqual([sniff(PDF), sniff(PNG), sniff(JPG)], ['pdf', 'png', 'jpeg']);
  for (const b of [Buffer.from('hello world'), Buffer.from('%PD'), Buffer.alloc(0), Buffer.from('GIF89a....')]) assert.equal(sniff(b), null);
});

test('the key an answer is kept under is the same for the same file, page and language, and differs for any change', () => {
  const k = keyOf(PDF, 1, 'eng');
  assert.equal(k, keyOf(Buffer.from(PDF), 1, 'eng')); assert.match(k, /^[0-9a-f]{64}$/);   // regex-ok: the shape of a hash
  assert.notEqual(k, keyOf(PDF, 2, 'eng')); assert.notEqual(k, keyOf(PDF, 1, 'deu')); assert.notEqual(k, keyOf(Buffer.concat([PDF, Buffer.from('x')]), 1, 'eng'));
});

test('a read is refused by name for a file that is not a page, too large, a bad page and a bad language, and no tool is started for any of them', async () => {
  const f = fakeTools({ reads: READS }), tmp = scratch(), one = makeScan({ run: f.run, tmp, maxBytes: 100 });
  const no = async (arg, code, status) => { await assert.rejects(() => one.read(arg), (e) => e instanceof ScanRefusal && e.code === code && e.status === status, code); };
  await no({ bytes: Buffer.from('hello world') }, 'not_a_page', 400);
  await no({ bytes: Buffer.alloc(0) }, 'not_a_page', 400);
  await no({ bytes: Buffer.concat([PDF, Buffer.alloc(200)]) }, 'too_large', 413);
  for (const page of [0, -1, 1.5, NaN, '2', 200_000]) await no({ bytes: PDF, page }, 'bad_page', 400);
  for (const lang of ['en us', '../etc', 'eng; rm -rf', 'ENG', 'eng+', '', 7]) await no({ bytes: PDF, lang }, 'bad_language', 400);
  assert.deepEqual(f.state.calls, [], 'not one tool was started');
  assert.equal(left(tmp), 0, 'and no folder was made');
});

test('a tool that is not installed is named, and a read is refused with it; nothing is left behind', async () => {
  const tmp = scratch(), both = makeScan({ run: fakeTools({ reads: READS, miss: ['pdftoppm', 'tesseract'] }).run, tmp }), s = await both.status();
  assert.deepEqual([s.ready, s.missing.map((m) => m.name)], [false, NEEDS]); assert.equal(s.schema, SCHEMA);
  await assert.rejects(() => both.read({ bytes: PDF }), (e) => e.code === 'missing_tools' && e.status === 503 && /pdftoppm/.test(e.detail));   // regex-ok: finding a tool's name in our own message
  assert.equal(left(tmp), 0);
  const ready = await makeScan({ run: fakeTools({ reads: READS }).run, tmp }).status();
  assert.deepEqual([ready.ready, ready.missing], [true, []]);
});

test('a PDF page is rendered, looked at four ways, and answered with its words, their agreement, the dissent and the page as a picture; then it is kept', async () => {
  const calls = [], f = fakeTools({ reads: READS, calls }), tmp = scratch(), one = makeScan({ run: f.run, tmp });
  const r = await one.read({ bytes: PDF, page: 3 });
  assert.deepEqual([r.schema, r.kind, r.page, r.lang, r.eyes], [SCHEMA, 'pdf', 3, 'eng', ['raw', 'otsu', 'up3', 'up3otsu']]);
  assert.deepEqual(r.eyeWords, { raw: 4, otsu: 4, up3: 4, up3otsu: 4 }); assert.equal(r.aspect, 0.5);
  assert.equal(r.text, 'Mr. Surra of Michigan\n\n', 'one paragraph: the page\'s own lines are joined by single spaces; the vote chose "Mr." over the base eye\'s "Mr,"');
  assert.deepEqual(r.words.map((w) => w.t), ['Mr.', 'Surra', 'of', 'Michigan']);
  assert.deepEqual(r.words.map((w) => w.agree), [4, 1, 4, 4]);
  assert.deepEqual(r.agreeDist, [0, 1, 0, 0, 3]);
  assert.deepEqual(r.dissent.map((d) => [d.t, d.agree, d.reads]), [['Surra', 1, { Surra: 1, Surrn: 1, Sunr: 1, Sarre: 1 }]]);
  assert.deepEqual(r.words.map((w) => r.text.slice(w.o, w.e)), r.words.map((w) => w.t));
  assert.deepEqual([r.words[0].x, r.words[0].y, r.words[0].w, r.words[0].h], [0.05, 0.1, 0.1, 0.08], 'boxes are fractions of the page, the same for an eye that saw it three times larger');
  assert.deepEqual(r.image, { mime: 'image/jpeg', b64: Buffer.from('JPEGDATA').toString('base64') });
  assert.deepEqual(r.gaps.map((g) => g.reason), ['language_not_detected', 'eyes_can_share_a_misreading']);
  const tools = calls.map((c) => c[0] + ':' + (c[0] === 'tesseract' ? c[1] : (c.includes('-jpeg') ? 'show' : 'eyes')));
  assert.deepEqual(tools, ['pdftoppm:eyes', 'pdftoppm:show', 'tesseract:raw.pgm', 'tesseract:otsu.pgm', 'tesseract:up3.pgm', 'tesseract:up3otsu.pgm']);
  assert.ok(calls[0].includes('3') && calls[0].includes('-f') && calls[0].includes('in.pdf'), 'the page asked for is the page rendered, by the name this service gave the file');
  assert.equal(left(tmp), 0, 'the folder made for the read is gone');
  const n = calls.length; const again = await one.read({ bytes: PDF, page: 3 });
  assert.equal(again.key, r.key); assert.equal(calls.length, n, 'asking again starts nothing');
  await one.read({ bytes: PDF, page: 4 }); assert.ok(calls.length > n, 'another page is read');
});

test('one read is made at a time, whatever is asked at once', async () => {
  const f = fakeTools({ reads: READS, delay: 5 }), one = makeScan({ run: f.run, tmp: scratch() });
  await Promise.all([one.read({ bytes: PDF, page: 1 }), one.read({ bytes: PDF, page: 2 }), one.read({ bytes: PDF, page: 3 })]);
  assert.equal(f.state.most, 1);
});

test('a tool that takes too long ends the read with a timeout, a page that is not there is not readable, and a failed read does not stop the next', async () => {
  const tmp = scratch(), slow = fakeTools({ reads: READS, die: { cmd: 'tesseract', err: { killed: true, signal: 'SIGKILL' } } });
  await assert.rejects(() => makeScan({ run: slow.run, tmp }).read({ bytes: PDF }), (e) => e.code === 'timeout' && e.status === 504);
  const gone = fakeTools({ reads: READS, die: { cmd: 'pdftoppm', err: { code: 99, stderr: Buffer.from('Wrong page range given') } } });
  await assert.rejects(() => makeScan({ run: gone.run, tmp }).read({ bytes: PDF, page: 9 }), (e) => e.code === 'not_readable' && e.status === 422);
  assert.equal(left(tmp), 0);
  const f = fakeTools({ reads: READS }), one = makeScan({ run: async (c, a, o) => { if (a.includes('7')) throw Object.assign(new Error('x'), { code: 1 }); return f.run(c, a, o); }, tmp });
  await assert.rejects(() => one.read({ bytes: PDF, page: 7 })); assert.equal((await one.read({ bytes: PDF, page: 1 })).words.length, 4);
});

test('a page larger than the size the service allows is refused before it is enlarged', async () => {
  const f = fakeTools({ reads: READS }), tmp = scratch();
  await assert.rejects(() => makeScan({ run: f.run, tmp, maxPixels: 100 }).read({ bytes: PDF }), (e) => e.code === 'too_large' && e.status === 413);
  assert.equal(f.state.calls.filter((c) => c[0] === 'tesseract').length, 0); assert.equal(left(tmp), 0);
});

test('a picture is looked at once, by tesseract directly, and no word of it is shown as agreed', async () => {
  const calls = [], f = fakeTools({ reads: { raw: READS.raw }, calls }), r = await makeScan({ run: f.run, tmp: scratch() }).read({ bytes: PNG });
  assert.deepEqual(calls.map((c) => c.slice(0, 2)), [['tesseract', 'in.png']]);
  assert.deepEqual([r.kind, r.eyes, r.agreeDist, r.dissent], ['png', ['raw'], [0, 4], []]);
  assert.ok(r.gaps.some((g) => g.reason === 'one_eye'));
  assert.deepEqual(r.image, { mime: 'image/png', b64: PNG.toString('base64') });
  const j = await makeScan({ run: fakeTools({ reads: { raw: READS.raw } }).run, tmp: scratch() }).read({ bytes: JPG }); assert.equal(j.image.mime, 'image/jpeg');
});

// ---- the route
const sayTo = () => { const out = { code: null, body: null }; return { out, say: (_r, code, body) => { out.code = code; out.body = body; } }; };
const req = (method, bytes, headers = {}) => Object.assign(Readable.from(bytes === null ? [] : [bytes]), { method, headers });
const url = (p) => new URL(p, 'http://localhost');

test('the route reads the file, passes the page and the language, and answers; it tells a refusal with its own status and says nothing else belongs to it', async () => {
  const seen = []; const one = { status: async () => ({ ready: true }), read: async (a) => { seen.push({ n: a.bytes.length, page: a.page, lang: a.lang }); return { ok: true }; } };
  let s = sayTo(); assert.equal(await scanRoute(req('GET'), {}, url('/scan/status'), one, s.say), true); assert.deepEqual([s.out.code, s.out.body], [200, { ready: true }]);
  s = sayTo(); await scanRoute(req('POST', PNG), {}, url('/scan/read'), one, s.say); assert.deepEqual([s.out.code, seen[0]], [200, { n: PNG.length, page: 1, lang: 'eng' }]);
  s = sayTo(); await scanRoute(req('POST', PDF), {}, url('/scan/read?page=2&lang=deu'), one, s.say); assert.deepEqual(seen[1], { n: PDF.length, page: 2, lang: 'deu' });
  s = sayTo(); await scanRoute(req('POST', PDF), {}, url('/scan/read?page=x'), one, s.say); assert.equal(seen[2].page, NaN, 'a page that is not a number is handed on as it is, for the service to refuse');
  s = sayTo(); assert.equal(await scanRoute(req('PUT'), {}, url('/scan/read'), one, s.say), true); assert.equal(s.out.code, 405);
  s = sayTo(); assert.equal(await scanRoute(req('GET'), {}, url('/scan/elsewhere'), one, s.say), false); assert.equal(s.out.code, null);
  const refusing = { read: async () => { throw new ScanRefusal('not_a_page', 400, 'a PDF, a PNG or a JPEG is needed'); } };
  s = sayTo(); await scanRoute(req('POST', Buffer.from('hello')), {}, url('/scan/read'), refusing, s.say); assert.deepEqual([s.out.code, s.out.body], [400, { error: 'not_a_page', detail: 'a PDF, a PNG or a JPEG is needed' }]);
  const broken = { read: async () => { throw new Error('boom'); } };
  s = sayTo(); await scanRoute(req('POST', PDF), {}, url('/scan/read'), broken, s.say); assert.deepEqual([s.out.code, s.out.body.error], [500, 'failed']);
});

test('the route refuses a file that is too large before reading it when it says so, and stops reading when it turns out to be', async () => {
  const one = { read: async () => { throw new Error('must not be reached'); } };
  let s = sayTo(); const r1 = req('POST', PDF, { 'content-length': String(MAX_BYTES + 1) }); await scanRoute(r1, {}, url('/scan/read'), one, s.say, {}); assert.equal(s.out.code, 413); assert.equal(r1.readableFlowing, null, 'the body was never read');
  s = sayTo(); const big = Buffer.concat([PDF, Buffer.alloc(500)]); await scanRoute(req('POST', big), {}, url('/scan/read'), one, s.say, { maxBytes: 100 }); assert.deepEqual([s.out.code, s.out.body.error], [413, 'too_large']);
});

// ---- the real tools, where they are installed
const tool = (name, arg) => { try { execFileSync(name, [arg], { stdio: 'ignore', timeout: 10_000 }); return true; } catch { return false; } };
const absent = NEEDS.filter((n) => !tool(n, n === 'tesseract' ? '--version' : '-v'));
/** a one-line PDF page, three inches by one, in a font large enough to read at 100 dpi */
function tinyPdf(text) {
  const content = `BT /F1 30 Tf 10 25 Td (${text}) Tj ET`, objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 216 72] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>', `<< /Length ${content.length} >>\nstream\n${content}\nendstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  let out = '%PDF-1.4\n'; const offs = []; objs.forEach((o, i) => { offs.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const x = out.length; out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offs.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('') + `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}
test('the real tools read a tiny page: its words come back with boxes on the page, and the same file is not read twice', { skip: absent.length ? `not installed on this computer: ${absent.join(', ')}` : false, timeout: 120_000 }, async () => {
  const tmp = scratch(), one = makeScan({ tmp }), pdf = tinyPdf('Titanic Smith 1912');
  const r = await one.read({ bytes: pdf });
  assert.deepEqual(r.eyes, ['raw', 'otsu', 'up3', 'up3otsu']);
  assert.ok(r.words.length >= 2, 'the page has words: ' + JSON.stringify(r.words.map((w) => w.t)));
  for (const w of r.words) { assert.ok(w.x >= 0 && w.y >= 0 && w.x + w.w <= 1.001 && w.y + w.h <= 1.001, 'a box inside the page: ' + JSON.stringify(w)); assert.equal(r.text.slice(w.o, w.e), w.t); assert.ok(w.agree >= 1 && w.agree <= 4); }
  assert.ok(r.text.split(/\s+/).map(tokenOf).includes('titanic'), 'the one word of the page that is clear is read: ' + JSON.stringify(r.text));   // regex-ok: splitting our own text on white space
  assert.equal(r.image.mime, 'image/jpeg'); assert.ok(Buffer.from(r.image.b64, 'base64').length > 100);
  assert.equal(left(tmp), 0);
  const t = Date.now(); assert.equal((await one.read({ bytes: pdf })).key, r.key); assert.ok(Date.now() - t < 500, 'the second read came from memory');
  await assert.rejects(() => one.read({ bytes: pdf, page: 5 }), (e) => e.code === 'not_readable', 'a page the file does not have is not readable');
});
