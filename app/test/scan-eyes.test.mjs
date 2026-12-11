// scan-eyes.mjs: a scanned page read by several eyes. These tests use small made-up pages and engine answers; nothing here starts a process. A real page is read in scan-bridge.test.mjs where the tools are installed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readPgm, writePgm, upscale, binarize, eyeImage, parseTsv, toFractions, tokenOf, iou, agreeAcross, agreeDist, reflow, dissentOf, boxesFor, markBoxes, EYES, BASE_EYE } from '../scan-eyes.mjs';

const A = createRequire(import.meta.url)('../vendor/alhazen/alhazen.js');   // the vendored Alhazen, as the bridge loads it

test('a PGM is written and read back; a file that is not a P5 of 8 bits, or is cut short, is refused', () => {
  const im = { w: 3, h: 2, g: Uint8Array.from([0, 50, 100, 150, 200, 255]) };
  const back = readPgm(writePgm(im));
  assert.deepEqual([back.w, back.h, [...back.g]], [3, 2, [0, 50, 100, 150, 200, 255]]);
  assert.throws(() => readPgm(Buffer.from('P6\n1 1\n255\n\0\0\0')), /P5/);
  assert.throws(() => readPgm(Buffer.from('P5\n3 3\n255\n\0\0')), /shorter/);
  assert.throws(() => readPgm(Buffer.from('P5\n3 3\n65535\n')), /8 bits/);
  assert.equal(readPgm(Buffer.concat([Buffer.from('P5\n# made by a tool\n1 1\n255\n'), Buffer.from([7])])).g[0], 7, 'a comment line is skipped');
});

test('enlarging keeps a flat page flat, multiplies the size, and keeps the corners of the page', () => {
  const flat = upscale({ w: 2, h: 2, g: new Uint8Array(4).fill(90) }, 3);
  assert.deepEqual([flat.w, flat.h, new Set(flat.g).size, flat.g[0]], [6, 6, 1, 90]);
  const four = upscale({ w: 2, h: 2, g: Uint8Array.from([0, 255, 255, 0]) }, 3);
  assert.deepEqual([four.g[0], four.g[5], four.g[30], four.g[35]], [0, 255, 255, 0]);
});

test('the binarized eyes come out as black and white through Alhazen itself; every eye is named and the others are refused', () => {
  const w = 12, h = 12, g = new Uint8Array(w * h).fill(230); for (let y = 4; y < 8; y++) for (let x = 4; x < 8; x++) g[y * w + x] = 20;   // dark ink on a light page
  const b = binarize({ w, h, g }, A.binarizeData);
  assert.deepEqual([...new Set(b.g)].sort((x, y) => x - y), [0, 255]);
  assert.equal(b.g[5 * w + 5], 0, 'the ink stays dark'); assert.equal(b.g[0], 255, 'the page stays light');
  const names = Object.keys(EYES), sizes = names.map((n) => { const e = eyeImage(n, { w, h, g }, A.binarizeData); return [n, e.w]; });
  assert.deepEqual(sizes, [['raw', 12], ['otsu', 12], ['up3', 36], ['up3otsu', 36]]);
  assert.equal(BASE_EYE in EYES, true);
  assert.throws(() => eyeImage('x-ray', { w, h, g }, A.binarizeData), /no eye called/);
});

const TSV = ['level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext',
  '1\t1\t0\t0\t0\t0\t0\t0\t1000\t500\t-1\t', '2\t1\t1\t0\t0\t0\t10\t10\t900\t100\t-1\t', '4\t1\t1\t1\t1\t0\t10\t10\t900\t40\t-1\t',
  '5\t1\t1\t1\t1\t1\t10\t10\t200\t40\t96.5\tTitanic,', '5\t1\t1\t1\t1\t2\t220\t10\t100\t40\t88\tsank', '5\t1\t1\t1\t1\t3\t340\t10\t50\t40\t10\t ', '5\t1\t1\t1\t2\t1\t10\t60\t60\t40\t91\tin'].join('\n');
test('the engine\'s answer gives the page size and the words with boxes; a blank word is dropped', () => {
  const p = parseTsv(TSV);
  assert.deepEqual(p.page, { w: 1000, h: 500 });
  assert.deepEqual(p.words.map((w) => [w.t, w.line, w.n, w.x, w.conf]), [['Titanic,', 1, 1, 10, 96.5], ['sank', 1, 2, 220, 88], ['in', 2, 1, 10, 91]]);
  const f = toFractions(p);
  assert.deepEqual([f[0].x, f[0].w, f[2].y, f[2].h], [0.01, 0.2, 0.12, 0.08]);
  assert.throws(() => toFractions({ page: null, words: [] }), /how large/);
});

test('two words are the same for the eyes when edge punctuation and case are set aside, and boxes overlap by their own share', () => {
  assert.equal(tokenOf('Titanic,'), 'titanic'); assert.equal(tokenOf('(1912)'), '1912'); assert.equal(tokenOf('Ünder-'), 'ünder'); assert.equal(tokenOf('--'), '');
  assert.equal(iou({ x: 0, y: 0, w: 1, h: 1 }, { x: 0, y: 0, w: 1, h: 1 }), 1);
  assert.equal(iou({ x: 0, y: 0, w: 1, h: 1 }, { x: 2, y: 2, w: 1, h: 1 }), 0);
  assert.equal(iou({ x: 0, y: 0, w: 2, h: 1 }, { x: 1, y: 0, w: 2, h: 1 }), 1 / 3);
});

const round = (rs) => rs.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, Math.round(v * 1e6) / 1e6])));   // boxes are fractions, so compared to six places
const W = (t, x, extra = {}) => ({ t, x, y: 0.1, w: 0.08, h: 0.03, blk: 1, par: 1, line: 1, conf: 90, n: 1, ...extra });
const eyes = () => ({
  up3: [W('Mr,', 0.1), W('Surra', 0.2), W('of', 0.3), W('Michigan', 0.4)],
  raw: [W('Mr.', 0.1), W('Surrn', 0.2), W('of', 0.3), W('Michigan', 0.4)],
  otsu: [W('Mr.', 0.1), W('Sunr', 0.2), W('of', 0.3)],                                  // found no word at the last place
  up3otsu: [W('Mr.', 0.1), W('Sarre', 0.2), W('of', 0.3), W('Michigan', 0.4)],
});
test('every word of the base eye is laid against what each eye read in the same place, and the eyes that split on it are named', () => {
  const w = agreeAcross(eyes());
  assert.deepEqual(w.map((x) => x.agree), [4, 1, 4, 3], 'Mr, and Mr. are one word for the eyes; four different readings of one word are agreed by one eye');
  assert.deepEqual(w[1].votes, { Surra: 1, Surrn: 1, Sunr: 1, Sarre: 1 });
  assert.equal(w[1].read, 'Surra', 'a four-way tie goes to the base eye');
  assert.equal(w[0].read, 'Mr.', 'the reading most eyes gave wins over the base eye\'s own');
  assert.deepEqual([w[3].eyes, Object.keys(w[3].reads).sort()], [3, ['raw', 'up3', 'up3otsu']], 'an eye that found no word there is not counted');
  assert.deepEqual(agreeDist(w), [0, 1, 0, 1, 2]);
  assert.throws(() => agreeAcross({ raw: [] }), /did not look/);
});

test('the text is laid out by the engine\'s paragraphs and lines, each word knows its place in it, and a hyphen at a line end is counted, not joined', () => {
  const ws = agreeAcross({ up3: [W('the', 0.1, { n: 1 }), W('respect-', 0.2, { n: 2 }), W('fully', 0.1, { line: 2, y: 0.14 }), W('reports', 0.3, { line: 2, y: 0.14 }), W('REPORT.', 0.1, { blk: 2, y: 0.3 })] });
  const r = reflow(ws);
  assert.equal(r.text, 'the respect- fully reports\n\nREPORT.\n\n');
  assert.deepEqual(r.words.map((w) => r.text.slice(w.o, w.e)), ['the', 'respect-', 'fully', 'reports', 'REPORT.']);
  assert.deepEqual(r.gaps, [{ reason: 'line_end_hyphen', detail: '1 words end a line with a hyphen and are not joined to the next line' }]);
  assert.deepEqual(reflow(agreeAcross({ up3: [W('a', 0.1)] })).gaps, []);
});

test('only the words the eyes split on are listed as dissent, with what each eye read and where the word stands', () => {
  const d = dissentOf(agreeAcross(eyes()));
  assert.equal(d.length, 1);
  assert.deepEqual([d[0].i, d[0].t, d[0].agree, d[0].reads, d[0].box], [1, 'Surra', 1, { Surra: 1, Surrn: 1, Sunr: 1, Sarre: 1 }, [0.2, 0.1, 0.08, 0.03]]);
  assert.deepEqual(dissentOf(agreeAcross(eyes()), 4).map((x) => x.t), ['Mr.', 'Surra'], 'a looser bar also lists a word whose spelling differs only in punctuation');
});

test('a stretch of the text has one box for each line it touches, and a mark with no words on the page has none', () => {
  const r = reflow(agreeAcross({ up3: [W('the', 0.1), W('Titanic', 0.2), W('sank', 0.3), W('near', 0.1, { line: 2, y: 0.14 }), W('Halifax', 0.2, { line: 2, y: 0.14 })] }));
  const at = (s) => r.text.indexOf(s);
  const two = boxesFor(r.words, at('Titanic'), at('Halifax') + 7);   // from Titanic to the end of Halifax: two lines
  assert.equal(two.length, 2);
  assert.deepEqual(round([two[0]])[0], { x: 0.2, y: 0.1, w: 0.18, h: 0.03 }, 'one union box on the first line: Titanic and sank');
  assert.deepEqual(round(boxesFor(r.words, at('the'), at('the') + 3)), [{ x: 0.1, y: 0.1, w: 0.08, h: 0.03 }]);
  assert.deepEqual(boxesFor(r.words, 500, 600), []);
  const m = markBoxes(r.words, [{ name: 'Titanic', start: at('Titanic'), end: at('Titanic') + 7 }, { name: 'gone', start: 900, end: 910 }]);
  assert.deepEqual(m.map((x) => [x.name, x.rects.length]), [['Titanic', 1]]);
});
