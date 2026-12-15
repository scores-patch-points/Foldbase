// desk.mjs: where the icons on Home sit. Icons you have moved stay where you put them; the rest fill the surface in order, row by row, in the
// first places that are free. Nothing here touches the page: it takes the items, the saved places and the width, and says where each one goes.
export const TILE = { w: 96, h: 108 };      // an icon and its label
export const PITCH = { x: 112, y: 118 };    // one cell of the surface: the icon, and air around it

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/** a place on the surface, kept inside it and on an 8 px grid so icons line up */
export function snap(x, y, width) {
  const max = Math.max(0, Math.floor((width - TILE.w) / 8) * 8);
  return { x: clamp(Math.round(x / 8) * 8, 0, max), y: Math.max(0, Math.round(y / 8) * 8) };
}

/**
 * items: [{ key }] in the order the unplaced ones should fill; saved: { key: { x, y } } for the ones the person has moved; width: the surface.
 * Returns { places: Map(key -> { x, y }), height }.
 */
export function layout(items, saved, width) {
  const cols = Math.max(1, Math.floor(width / PITCH.x)), places = new Map(), taken = [];
  // the columns share the whole width evenly, each icon in the middle of its own, so what is left over is not all on one side
  const col = Math.max(TILE.w, width / cols), left = (i) => Math.round(i * col + (col - TILE.w) / 2);
  for (const it of items) {
    const s = saved && saved[it.key];
    if (s && s.x != null && s.y != null) { const p = snap(s.x, s.y, width); places.set(it.key, p); taken.push(p); }
  }
  const free = (x, y) => !taken.some((t) => Math.abs(t.x - x) < TILE.w && Math.abs(t.y - y) < TILE.h);
  let cell = 0;
  for (const it of items) {
    if (places.has(it.key)) continue;
    for (;; cell++) {
      const x = left(cell % cols), y = Math.floor(cell / cols) * PITCH.y;
      if (free(x, y)) { const p = { x, y }; places.set(it.key, p); taken.push(p); cell++; break; }
    }
  }
  const height = [...places.values()].reduce((h, p) => Math.max(h, p.y + TILE.h), 0);
  return { places, height };
}
