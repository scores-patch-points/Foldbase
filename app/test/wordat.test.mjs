// wordat.js: a word clicked in anything of yours. The gestures and the panel are held by app/e2e/word-panel.mjs in a real browser with the real reader; here is what a thing is as text, which of them may be kept, how a word is found,
// how a long text is read in parts, and that one read runs at a time.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';
const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const plain = (x) => JSON.parse(JSON.stringify(x));
const got = { languageName: 'English', sentences: [[0, 3]], names: [], gaps: [] };
function load(more = {}) {
  const kept = [], D = { docs: [{ id: 'd1', kind: 'note', title: 'Tea', blocks: [{ id: 'b1', t: 'p', x: 'Ada <b>came</b>.' }, { id: 'b2', x: '' }, { id: 'b3', t: 'todo', x: 'Milk' }] }, { id: 'd2', kind: 'note', title: '', vanish: 1, blocks: [{ id: 'c1', x: 'It fades. Ada.' }] }, { id: 'd3', archived: true, title: 'Old', blocks: [{ id: 'e1', x: 'Ada' }] }],
    tb: [{ id: 't1', name: 'People', f: [{ id: 'f1', n: 'Name', t: 'text' }, { id: 'f2', n: 'Age', t: 'number' }], r: [{ id: 'r1' }] }], files: [{ hash: 'h1', name: 'a.txt', text: 'One line\nof Ada.\n\nTwo.' }] };
  const ctx = vm.createContext({ D, computeTable: () => [['Ada', 36]], chatFileText: () => '', plainText: (f) => f.text, shownName: (n) => n, wordsOf: (m) => m.body, armoredMail: (m) => !!m.sealed, PIM: () => ({ mail: [{ id: 'm1', subj: 'Hi', body: 'Dear Ada' }, { id: 'm2', subj: 'S', body: 'Ada', sealed: true }] }), SHOWN: { m2: { text: 'Ada, opened' } },
    ENGINE: { readings: { get: async () => null, put: async (...a) => { kept.push(a); } } }, window: { KhoraText: { diaNorm: (s) => s } }, crypto: webcrypto, TextEncoder, setTimeout, console, performance, esc: (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])), ...more });   // regex-ok: escaping for markup
  vm.runInContext(['pageread.js', 'marks.js', 'livepage.js', 'wordat.js'].map(read).join('\n') + '\n;globalThis.api = { waThing, waThings, waFind, waParts, waReading, waBlock, waFlow, waDictHtml, waSmall };', ctx); return { a: ctx.api, kept, D };
}

test('each thing as text is its own blocks, with the place each came from; what fades, what was opened with a key, and what is on the screen only is marked not to be kept', () => {
  const { a, D } = load(), d = plain(a.waThing('doc:d1')); assert.deepEqual(d.blocks.map((b) => [b.kind, b.text, b.key]), [['h1', 'Tea', 'title'], ['p', 'Ada <b>came</b>.', 'b1'], ['li', 'Milk', 'b3']]); assert.equal(d.keep, true); assert.equal(a.waThing('doc:d2').keep, false);
  const r = plain(a.waThing('tb:t1/r1')); assert.deepEqual(r.blocks.map((b) => b.text), ['Ada'], 'a number is shown and not read'); assert.deepEqual(r.record.map((x) => [x.name, x.text]), [['Name', 'Ada'], ['Age', '36']]);
  const f = a.waThing('file:h1'); assert.deepEqual(plain(f.blocks.map((b) => b.text)), ['One line of Ada.', 'Two.']); assert.equal(f.blocks[1].map[0].offset, 'One line\nof Ada.\n\nTwo.'.indexOf('Two'), 'each character knows its place in the file');
  D.files.push({ hash: 'h2', name: 'letter.docx', type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', text: 'Dear Ada,\nThe sail is done.' }, { hash: 'h3', name: 'a.pdf', type: 'application/pdf', text: 'The sail\nis done.' }); const texts = (id) => plain(a.waThing(id).blocks.map((b) => b.text)); assert.deepEqual(texts('file:h2'), ['Dear Ada,', 'The sail is done.'], 'a line of a Word file is a paragraph'); assert.deepEqual(texts('file:h3'), ['The sail is done.'], 'a line of a PDF is not');
  assert.equal(a.waThing('mail:m1').keep, true); assert.equal(a.waThing('mail:m2').keep, false); for (const id of ['doc:zz', 'tb:t1/zz', 'tb:zz/r1', 'file:zz', 'mail:zz', 'x']) assert.equal(a.waThing(id), null, id);
});
test('your things are gone through without the archived ones, and without opening sealed mail', () => { const { a } = load(); assert.deepEqual([...a.waThings()].map((x) => x.id), ['doc:d1', 'doc:d2', 'tb:t1/r1', 'file:h1', 'mail:m1']); });
test('a form is found as a whole word, whatever its case, in scripts with and without spaces; nothing is found of nothing', () => {
  const { a } = load(), f = (t, x) => plain(a.waFind(t, x)); assert.deepEqual(f('Ada and ada, Adam', 'Ada'), [0, 8]); assert.deepEqual(f('\u0410\u0434\u0430 \u0438 \u0430\u0434\u0430', '\u0430\u0434\u0430'), [0, 6]); assert.deepEqual(f('anything', ''), []);
  const zh = '\u6211\u559c\u6b22\u5496\u5561'; assert.deepEqual(f(zh, '\u5496\u5561'), [3]);
});
test('a long text is read in parts that keep every character and its place; a sentence is not divided', () => {
  const { a } = load(), one = 'The boat left at dawn. '.repeat(30), blocks = [a.waBlock('Head'), a.waBlock(one), a.waBlock('End.')], parts = plain(a.waParts(blocks, 200)); assert.ok(parts.length > 3); for (const p of parts.flat()) { assert.equal(blocks[p.j].text.slice(p.from, p.from + p.text.length), p.text); if (p.j === 1) assert.ok(p.text.startsWith('The boat')); }
  for (const j of [0, 1, 2]) assert.equal(parts.flat().filter((p) => p.j === j).map((p) => p.text).join(''), blocks[j].text);
});
test('one read runs at a time, of those waiting only the latest is read, the same text is read once, and only what may be kept is kept', async () => {
  let running = 0, most = 0; const sent = [], fetch = async (u, o) => { if (u.endsWith('state')) return { ok: true, status: 200, json: async () => ({ ready: true }) }; const t = JSON.parse(o.body).text; sent.push(t); most = Math.max(most, ++running); await new Promise((r) => setTimeout(r, 60)); running--; return { ok: true, status: 200, json: async () => ({ read: got }) }; };
  const { a, kept } = load({ fetch }), go = (t, o) => a.waReading([a.waBlock(t)], o), soon = (n) => new Promise((r) => setTimeout(r, n)), first = go('one', { of: 'doc:d1', keep: true }); await soon(8); const second = go('two'); await soon(4); const all = await Promise.all([first, second, go('three')]); assert.equal(most, 1); assert.deepEqual(all.map((r) => r.ok), [true, false, true]); assert.equal(all[1].dropped, true); assert.deepEqual(sent, ['one', 'three']);
  await go('one'); assert.equal(sent.length, 2, 'kept in memory'); assert.deepEqual(kept.map((k) => k[1]), ['doc:d1']); await go('screen', { of: 'doc:d2', keep: false }); await go('nobody', { keep: true }); assert.equal(kept.length, 1);
});
test('what the dictionary says is drawn as text, and that there is nothing or no dictionary is said', () => {
  const { a } = load(), h = a.waDictHtml({ entries: [{ word: 'x', language: 'English', code: 'en', kind: 'noun', senses: [{ says: ['<img src=x>'], of: '' }] }], giver: 'Wiktionary', dated: '2026' }, 'x', 'eng'); assert.ok(!h.includes('<img')); assert.match(h, /Wiktionary, 2026, kept on this computer/); assert.match(a.waDictHtml({ entries: [] }, 'q', ''), /Nothing for/);
  const e = (language, code) => ({ word: 'imprenta', language, code, kind: 'noun', senses: [{ says: ['press'], of: '' }] }), es = a.waDictHtml({ entries: [e('Asturian', 'ast'), e('Spanish', 'es')] }, 'imprenta', 'spa'); assert.ok(es.indexOf('Spanish') < es.indexOf('In other languages (1)') && es.indexOf('Asturian') > es.indexOf('In other languages'), 'the language of the text first'); const en = a.waDictHtml({ entries: [e('Middle English', 'enm'), e('English', 'en')] }, 'x', 'eng'); assert.ok(en.indexOf('noun, English') < en.indexOf('In other languages (1)')); assert.match(a.waDictHtml({ why: 'Elinor is not on this computer' }, 'q', ''), /Elinor is not on this computer/);
});
