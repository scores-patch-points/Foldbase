// load-mark.test.mjs: the moving mark ends as the mark, point for point and colour for colour, and its proof is Euclid's: the triangles it lays on each other are equal, and each square is as large as its rectangle.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const read = (f) => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const load = (more = {}) => { const c = vm.createContext({ MARK: 'the still mark', ...more }); vm.runInContext(read('load-mark.js') + ';this.M=LOAD_MARK;this.text=loadMark()', c); return c; };
const corners = (l) => Array.from(l, (p) => Array.from(p, (n) => n.toFixed(2)).join()).sort(), css = read('styles/37-browse.css');
const mark = (file) => [...read(file).matchAll(/<polygon points="([^"]+)" fill="([^"]+)"/g)].map((m) => ({ at: m[1].split(' ').map((p) => p.split(',').map(Number)), fill: m[2] }));   // regex-ok: our own drawing

const area = (l) => Math.abs(l.reduce((sum, p, i) => { const q = l[(i + 1) % l.length]; return sum + p[0] * q[1] - q[0] * p[1]; }, 0) / 2), near = (a, b, what) => assert.ok(Math.abs(a - b) < 1e-6, what);
const moves = (text) => [...text.matchAll(/values="([^"]*)" keyTimes="([^"]*)"/g)].map((m) => [m[1].split(';'), m[2].split(';').map(Number)]);   // regex-ok: our own drawing

test('open, it is the mark, with its points and colours', () => {
  const { M: m } = load(), { A, B, C, D, E, F, G, H, K } = m, ink = { middle: '.lmk-middle, ', small: '.lmk-middle, ' };
  for (const [file, dark] of [['brand/mark-light.svg', ''], ['brand/mark-dark.svg', ':root[data-theme="dark"] ']]) {
    const [middle, small, large, triangle] = mark(file);
    assert.deepEqual(corners([A, B, F, G]), corners(middle.at)); assert.deepEqual(corners([A, C, K, H]), corners(small.at)); assert.deepEqual(corners([B, D, E, C]), corners(large.at)); assert.deepEqual(corners([A, B, C]), corners(triangle.at));
    assert.ok(css.includes(`\n${dark}.lmk-large { fill: ${large.fill}; }`)); assert.ok(css.includes(`\n${dark}.lmk-triangle { fill: ${triangle.fill}; }`));
    assert.equal(middle.fill, small.fill); assert.ok(css.includes(`\n${dark}${ink.middle}${dark}.lmk-small { fill: ${small.fill}; }`));
    for (const [name, one] of [['middle', middle], ['small', small], ['large', large]]) { const open = m[name](1, 1); for (const p of corners(one.at)) assert.ok(corners(open).includes(p), name + ' reaches ' + p); near(area(open), area(one.at), name); }
  }
});

test('the proof holds: the parallel, the straight line, the equal triangles, and each square with its rectangle', () => {
  const { M: m } = load(), { A, B, C, D, E, F, G, K, L, M, turn } = m, cross = (p, q, r, s) => (q[0] - p[0]) * (s[1] - r[1]) - (q[1] - p[1]) * (s[0] - r[0]);
  near(cross(A, L, B, D), 0, 'AL is parallel to BD'); near(cross(B, C, B, M), 0, 'M is on BC'); near(cross(D, E, D, L), 0, 'L is on DE'); near(cross(A, M, A, L), 0, 'A, M and L are in line'); near(cross(G, A, A, C), 0, 'G, A and C are in line');
  const same = (from, to) => from.forEach((p, i) => { near(p[0], to[i][0], 'laid on'); near(p[1], to[i][1], 'laid on'); });
  same([F, B, C].map((p) => turn(p, B, 90)), [A, B, D]); same([K, C, B].map((p) => turn(p, C, -90)), [A, C, E]);
  near(area([A, B, F, G]), area([B, D, L, M]), 'GB is BL'); near(area([B, D, L, M]), 2 * area([A, B, D]), 'BL is twice ABD'); near(area([A, C, K, [8, 39.6]]), area([C, E, L, M]), 'HC is CL');
});

test('both pictures are whole: every movement has a moment for each value, from 0 to 1, never backwards', () => {
  const c = load(); for (const text of [vm.runInContext('loadMark()', c), vm.runInContext('loadMark(true)', c)]) { assert.ok(!/NaN|undefined/.test(text)); const all = moves(text); assert.ok(all.length >= 3); for (const [v, t] of all) { assert.equal(v.length, t.length); assert.equal(t[0], 0); assert.equal(t[t.length - 1], 1); t.forEach((x, i) => assert.ok(!i || x >= t[i - 1], t.join())); } }   // regex-ok: our own drawing
});

test('it stays still for whoever asked for less motion', () => {
  assert.equal(load({ matchMedia: () => ({ matches: true }) }).text, 'the still mark'); assert.match(load().text, /^<svg class="lmk"/);
});

test('what is shown while anything is on its way is one thing, and every screen that waits asks for it: none draws the mark by itself', () => {
  const c = load(); assert.match(vm.runInContext('loading()', c), /^<div class="loading" role="status"><div class="bmark" aria-hidden="true"><svg class="lmk"/); assert.ok(vm.runInContext("loading('Reading.')", c).includes('<p>Reading.</p>'));
  for (const f of ['index.html', 'connect-ui.js', 'livepage.js']) { const t = read(f); assert.ok(t.includes('loading('), f); assert.ok(!t.includes('loadMark('), f + ' draws its own'); }
});
