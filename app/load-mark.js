// load-mark.js: the mark, drawn as Euclid proves it (Elements I.47), while something is on its way in. It ends as the mark (brand/mark-light.svg, mark-dark.svg: the same points and colours), rests there, folds and begins again.
// loadMark(): the short one, for opening the app: the square on each side swings open like a compass (I.46). loadMark(true): the whole proof, for a longer wait: the squares, pale; the parallel through the right angle
// (I.31); two corners joined; one straight line (I.14); two equal triangles, one laid on the other (I.4); so a square and its rectangle, each twice its triangle, are equal (I.41) and take their colour together; then the other side.
// The browser moves it: no script runs while it does. Whoever asked for less motion sees the mark, still.
const LOAD_MARK = (() => {
  // his letters: A the right angle; BDEC the square on BC; ABFG on AB; ACKH on AC; the parallel through A crosses BC at M and DE at L
  const A = [22.4, 39.6], B = [41.6, 39.6], C = [22.4, 25.2], D = [56, 20.4], E = [36.8, 6], F = [41.6, 58.8], G = [22.4, 58.8], H = [8, 39.6], K = [8, 25.2], M = [29.312, 30.384], L = [43.712, 11.184];
  const turn = (p, o, degrees) => { const a = degrees * Math.PI / 180, x = p[0] - o[0], y = p[1] - o[1], c = Math.cos(a), s = Math.sin(a); return [o[0] + x * c - y * s, o[1] + x * s + y * c]; };
  /** the square on the side o-p: the side swings a quarter about o (open 0 to 1), then the corner is squared off (full 0 to 1) */
  const raise = (o, p, way) => (open, full) => [o, ...Array.from({ length: 11 }, (_, i) => { const a = 9 * i, r = 1 + (1 / Math.max(Math.cos(a * Math.PI / 180), Math.sin(a * Math.PI / 180)) - 1) * full; return turn([o[0] + (p[0] - o[0]) * r, o[1] + (p[1] - o[1]) * r], o, way * a * open); })];
  return { A, B, C, D, E, F, G, H, K, L, M, turn, large: raise(C, B, -1), middle: raise(A, B, 1), small: raise(A, C, -1), points: (l) => l.map((p) => p.map((n) => +n.toFixed(2)).join()).join(' ') };
})();
/** the moving mark, as the text of a picture */
function loadMark(whole = false) {
  if (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches) return typeof MARK === 'string' ? MARK : '';
  const m = LOAD_MARK, { A, B, C, D, E, F, G, K, L, M } = m, SECONDS = whole ? 8 : 3;   // typed in, as are the moments below: each is a hundredth of one round
  const ease = (u) => (u < 0.5 ? 4 * u ** 3 : 1 - (2 - 2 * u) ** 3 / 2), span = (a, b, n, at) => Array.from({ length: n + 1 }, (_, i) => [a + (b - a) * i / n, at(ease(i / n))]);
  const move = (what, list) => { const l = [...list]; if (l[0][0] > 0) l.unshift([0, l[0][1]]); if (l[l.length - 1][0] < 100) l.push([100, l[l.length - 1][1]]); return `<animate attributeName="${what}" dur="${SECONDS}s" repeatCount="indefinite" values="${l.map((x) => x[1]).join(';')}" keyTimes="${l.map((x) => +(x[0] / 100).toFixed(4)).join(';')}"/>`; };
  const shows = (from, to, much = 1, soft = 2) => move('opacity', to < 100 ? [[from, 0], [from + soft, much], [to - soft, much], [to, 0]] : [[from, 0], [from + soft, much]]);
  const shape = (name, points, inner = '', opacity = 1) => `<polygon class="lmk-${name}" points="${m.points(points)}" opacity="${opacity}">${inner}</polygon>`;
  const opens = (sq, a, long, shut) => move('points', [...span(a, a + long * 2 / 3, 6, (u) => m.points(sq(u, 0))), ...span(a + long * 2 / 3, a + long, 3, (u) => m.points(sq(1, u))).slice(1), ...span(shut, shut + 2, 2, (u) => m.points(sq(1, 1 - u))), ...span(shut + 2, shut + 8, 5, (u) => m.points(sq(1 - u, 0))).slice(1)]);
  const picture = (inner) => `<svg class="lmk${whole ? ' lmk-whole' : ''}" viewBox="0 0 64 64" aria-hidden="true">${inner}</svg>`, triangle = shape('triangle', [A, B, C]);
  if (!whole) return picture(shape('large', m.large(0, 0), opens(m.large, 3, 34, 84)) + shape('middle', m.middle(0, 0), opens(m.middle, 8, 34, 85)) + shape('small', m.small(0, 0), opens(m.small, 12, 34, 86), 0.55) + triangle);
  // each square, pale as it is drawn and in its colour once it is shown equal; the pale one goes then, so that what is left is the mark
  const square = (name, sq, a, shut, shown, much) => { const way = opens(sq, a, 15, shut); return shape(name + '-pale', sq(0, 0), way + move('opacity', [[0, 1], [shown + 3, 1], [shown + 4, 0]])) + shape(name, sq(0, 0), way + shows(shown, 100, much, 3), 0); };
  const line = (p, q, at, gone, name = 'line') => { const to = (i) => span(at - 4, at, 4, (u) => +(p[i] + (q[i] - p[i]) * u).toFixed(2)); return `<line class="lmk-${name}" x1="${p[0]}" y1="${p[1]}" x2="${p[0]}" y2="${p[1]}" opacity="0">${move('x2', to(0))}${move('y2', to(1))}${move('opacity', [[at - 4, 0], [at - 3.9, 1], [gone, 1], [gone + 2, 0]])}</line>`; };
  const laid = (tri, o, way, at) => shape('large', tri, shows(at, at + 20, 0.4), 0) + shape('large', tri, move('points', span(at + 4, at + 13, 9, (u) => m.points(tri.map((p) => m.turn(p, o, way * 90 * u))))) + shows(at, at + 20, 0.8), 0);
  return picture(square('large', m.large, 2, 90, 80, 1) + square('middle', m.middle, 6, 91, 53, 1) + square('small', m.small, 9, 92, 74, 0.55)
    + shape('large', [B, D, L, M], shows(53, 86, 1, 3), 0) + shape('large', [C, E, L, M], shows(74, 86, 1, 3), 0) + triangle + laid([F, B, C], B, 1, 37) + laid([K, C, B], C, -1, 58)
    + line(A, L, 24, 82) + line(A, D, 28.5, 56) + line(F, C, 30, 56) + line(G, C, 34, 40, 'straight') + line(A, E, 57.5, 77) + line(B, K, 58.5, 77));
}

/** WHAT IS SHOWN WHILE ANYTHING IS ON ITS WAY, once for the whole app: the first screen, opening and joining, a device coming across, a page being read. Change it here and it changes everywhere. `words`: markup of ours, or nothing. */
const loading = (words = '', whole = false) => '<div class="loading" role="status"><div class="bmark" aria-hidden="true">' + loadMark(whole) + '</div>' + (words ? '<p>' + words + '</p>' : '') + '</div>';
