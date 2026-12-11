// scanview.mjs: a scanned page with the names drawn over it. The geometry is plain functions and is tested here; the drawing is tested against a small stand-in for the page's tree (elements that keep what they are given),
// and where the boxes really fall on a real picture is checked in a real browser, not here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scanBoxes, dissentBoxes, boxStyle, mountScan } from '../scanview.mjs';
import { agreeAcross, reflow, dissentOf } from '../scan-eyes.mjs';

const W = (t, x, extra = {}) => ({ t, x, y: 0.1, w: 0.1, h: 0.05, blk: 1, par: 1, line: 1, conf: 90, n: 1, ...extra });
const eyes = { up3: [W('Surra', 0.1), W('of', 0.3), W('Michigan', 0.4), W('Titanic', 0.1, { line: 2, y: 0.2 })], raw: [W('Surrn', 0.1), W('of', 0.3), W('Michigan', 0.4), W('Titanic', 0.1, { line: 2, y: 0.2 })], otsu: [W('Sunr', 0.1), W('of', 0.3), W('Michigan', 0.4), W('Titanic', 0.1, { line: 2, y: 0.2 })] };
const words = agreeAcross(eyes), rf = reflow(words);
const result = { text: rf.text, words: rf.words, dissent: dissentOf(words), image: { mime: 'image/jpeg', b64: 'QUJD' } };
const at = (s) => rf.text.indexOf(s);

test('a mark has one box for each line of the page it touches; a mark with no words on the page is left out', () => {
  const m = scanBoxes(result, [{ name: 'Michigan', start: at('Michigan'), end: at('Michigan') + 8 }, { name: 'both', start: at('of'), end: at('Titanic') + 7 }, { name: 'nowhere', start: 900, end: 905 }]);
  assert.deepEqual(m.map((x) => [x.name, x.rects.length]), [['Michigan', 1], ['both', 2]]);
  assert.deepEqual(scanBoxes(result, null), []);
});

test('the words the eyes split on come with their box and what each eye read, most read first', () => {
  const d = dissentBoxes(result);
  assert.equal(d.length, 1); assert.equal(d[0].t, 'Surra'); assert.deepEqual(d[0].rect, { x: 0.1, y: 0.1, w: 0.1, h: 0.05 });
  assert.equal(d[0].reading.split(' · ').length, 3); assert.ok(d[0].reading.includes('Surrn ×1'));
  assert.deepEqual(dissentBoxes({}), []);
});

test('a box is placed as percentages of the page and never stands outside it', () => {
  assert.equal(boxStyle({ x: 0.25, y: 0.5, w: 0.1, h: 0.2 }), 'left:25.000%;top:50.000%;width:10.000%;height:20.000%');
  assert.equal(boxStyle({ x: 0.95, y: -0.1, w: 0.5, h: 2 }), 'left:95.000%;top:0.000%;width:5.000%;height:100.000%');
});

/** a stand-in for the page's tree: elements keep their attributes, their children and their listeners */
function stand() {
  const el = (tag) => ({ tag, attrs: {}, children: [], listeners: {}, textContent: '', parentNode: null,
    setAttribute(k, v) { this.attrs[k] = String(v); }, appendChild(c) { c.parentNode = this; this.children.push(c); return c; },
    removeChild(c) { this.children.splice(this.children.indexOf(c), 1); c.parentNode = null; }, get firstChild() { return this.children[0] || null; },
    addEventListener(t, f) { (this.listeners[t] ||= []).push(f); } });
  const head = el('head'), doc = { head, documentElement: el('html'), createElement: el, getElementById: (id) => head.children.find((c) => c.attrs.id === id) || null };
  const host = el('div'); host.ownerDocument = doc; return { doc, host, head, el };
}
const buttons = (root) => root.children.filter((c) => c.tag === 'button');

test('the page is drawn as the picture with a button over each name, and the eyes\' dissent only when asked for', () => {
  const { host, head, doc, el } = stand(); const picked = [];
  const marks = [{ name: 'Michigan', start: at('Michigan'), end: at('Michigan') + 8 }, { name: 'Titanic', start: at('Titanic'), end: at('Titanic') + 7 }];
  const v = mountScan(host, { result, marks, onPick: (m) => picked.push(m.name) });
  const box = host.children[0];
  assert.equal(box.attrs.class, 'sv'); assert.equal(head.children.length, 1, 'the style is added once'); const other = el('div'); other.ownerDocument = doc; mountScan(other, { result }); assert.equal(head.children.length, 1, 'a second view on the same page adds no second style');
  assert.equal(box.children[0].tag, 'img'); assert.equal(box.children[0].attrs.src, 'data:image/jpeg;base64,QUJD');
  assert.deepEqual(buttons(box).map((b) => b.attrs['aria-label']), ['Michigan', 'Titanic']);
  buttons(box)[1].listeners.click[0](); assert.deepEqual(picked, ['Titanic']);
  v.set({ dissent: true }); assert.equal(buttons(box).filter((b) => b.attrs.class === 'sv-eye').length, 1);
  assert.match(buttons(box).find((b) => b.attrs.class === 'sv-eye').attrs.title, /Surrn ×1/);   // regex-ok: finding what an eye read in our own label
  v.set({ dissent: false }); assert.equal(buttons(box).filter((b) => b.attrs.class === 'sv-eye').length, 0);
  v.set({ picked: marks[0] }); assert.deepEqual(buttons(box).map((b) => b.attrs.class.includes('sv-on')), [true, false]);
  v.destroy(); assert.equal(host.children.length, 0);
});

test('a picture that is not a PNG or a JPEG is not drawn, and a name from the service is only ever text', () => {
  const { host } = stand();
  mountScan(host, { result: { ...result, image: { mime: 'image/svg+xml', b64: 'PHN2Zz4=' } }, marks: [{ name: '<img src=x onerror=alert(1)>', start: at('Michigan'), end: at('Michigan') + 8 }] });
  const box = host.children[0];
  assert.equal(box.children.some((c) => c.tag === 'img'), false);
  assert.equal(buttons(box)[0].attrs['aria-label'], '<img src=x onerror=alert(1)>', 'kept as an attribute value; no markup is ever built from it');
  assert.equal(box.children.some((c) => c.tag === 'script'), false);
});
