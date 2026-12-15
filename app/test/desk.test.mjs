// Where the icons on Home sit: moved ones stay put, the rest fill the free places in order, and everything stays inside the surface.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { layout, snap, TILE, PITCH } from '../desk.mjs';

const items = (n) => Array.from({ length: n }, (_, i) => ({ key: `k${i}` }));
const at = (r, key) => r.places.get(key);

test('with nothing moved, icons fill the surface row by row, in order', () => {
  const r = layout(items(5), {}, 400);   // 400 px fits 3 across
  assert.deepEqual([0, 1, 2, 3, 4].map((i) => at(r, `k${i}`)), [{ x: 19, y: 0 }, { x: 152, y: 0 }, { x: 285, y: 0 }, { x: 19, y: 118 }, { x: 152, y: 118 }]);
  assert.equal(r.height, 118 + TILE.h);
});

test('the columns are spread across the whole width: the same room on the left as on the right, and between', () => {
  for (const width of [351, 400, 912]) {
    const xs = [...new Set([...layout(items(12), {}, width).places.values()].map((p) => p.x))].sort((a, b) => a - b);
    const gaps = xs.slice(1).map((x, i) => x - xs[i]);
    assert.ok(Math.abs(xs[0] - (width - xs.at(-1) - TILE.w)) <= 1, `left and right margins differ at ${width}`);
    assert.ok(Math.max(...gaps) - Math.min(...gaps) <= 1, `uneven gaps at ${width}`);
  }
});

test('a narrow surface is one column, and a very narrow one still fits one icon', () => {
  assert.deepEqual(layout(items(3), {}, 130).places.get('k2'), { x: 17, y: 236 });
  assert.deepEqual(layout(items(2), {}, 40).places.get('k1'), { x: 0, y: 118 });
});

test('an icon that was moved stays where it was put, and the rest go around it', () => {
  const r = layout(items(3), { k0: { x: 152, y: 0 } }, 400);
  assert.deepEqual(at(r, 'k0'), { x: 152, y: 0 });
  assert.deepEqual(at(r, 'k1'), { x: 19, y: 0 }, 'the first free place');
  assert.deepEqual(at(r, 'k2'), { x: 285, y: 0 }, 'not on top of the moved one');
});

test('no two icons overlap, except two the person put close together themselves', () => {
  const saved = { k1: { x: 100, y: 10 }, k3: { x: 104, y: 16 } };
  const e = [...layout(items(8), saved, 500).places.entries()];
  for (let i = 0; i < e.length; i++) for (let j = i + 1; j < e.length; j++) {
    if (e[i][0] in saved && e[j][0] in saved) continue;
    const [a, b] = [e[i][1], e[j][1]];
    assert.ok(Math.abs(a.x - b.x) >= TILE.w || Math.abs(a.y - b.y) >= TILE.h, `${e[i][0]} overlaps ${e[j][0]}`);
  }
});

test('a saved place is kept inside the surface and on the grid, even if the surface got narrower', () => {
  const r = layout(items(1), { k0: { x: 900, y: 13 } }, 300);
  assert.deepEqual(at(r, 'k0'), { x: 200, y: 16 });
  assert.deepEqual(snap(-50, -5, 300), { x: 0, y: 0 });
  assert.deepEqual(snap(37, 61, 300), { x: 40, y: 64 });
});

test('a cleared place (x or y null) is an unplaced icon again', () => {
  const r = layout(items(2), { k0: { x: null, y: null }, k1: { x: 152, y: 0 } }, 400);
  assert.deepEqual(at(r, 'k0'), { x: 19, y: 0 });
  assert.deepEqual(at(r, 'k1'), { x: 152, y: 0 });
});

test('places for saved keys that are no longer items are ignored', () => {
  assert.equal(layout(items(1), { gone: { x: 0, y: 0 } }, 400).places.size, 1);
  assert.deepEqual(at(layout(items(1), { gone: { x: 0, y: 0 } }, 400), 'k0'), { x: 19, y: 0 });
});

test('an empty surface has no height', () => {
  assert.equal(layout([], {}, 400).height, 0);
  assert.ok(PITCH.x > TILE.w && PITCH.y > TILE.h);
});
