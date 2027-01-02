// how.mjs: how Elinor works, in nine slides. One question, “Who bakes bread?”, is a handful of points that never leave: each slide moves the same points into the next picture, and the ring left open at the start is filled at the end.
// After the operator helix of mikelacy.site (one figure, always turning into the next, one line beneath it). Drawn on one canvas; nothing runs while it is shut; whoever asked for less motion is shown each picture still.
// WHAT IS SAID HERE IS HELD TO THE CODE: surprisal and how far a belief moved are both worked out in penelope/organs/beliefs.mjs (movement: klDirichlet of after from before); a file is as large as the disk has room for (chat/files.mjs).
const N = 61, TAU = Math.PI * 2, mid = (N - 1) / 2, bell = (x, m, s) => Math.exp(-((x - m) ** 2) / (2 * s * s));
const at = (x, y, r = 3, a = 1, c = 'ink', ring = 0) => ({ x, y, r, a, c, ring }), hid = (x = 0, y = 0) => at(x, y, 1, 0);
const WORDS = [-0.55, 0, 0.55], NEXT = [0.05, 0.12, 0.3, 0.7, 0.34, 0.16, 0.09, 0.05], three = (i, first) => (i < 3 ? (i === 0 ? first : at(WORDS[i], 0, 7)) : hid(WORDS[i % 3], 0));
// each slide: what is said, and where point i stands at time t (x from -1 to 1, y downwards). Points 0, 1 and 2 are the three of the question; lines join points; words stand beside them
export const SLIDES = [
  { head: 'You ask.', line: '“Who bakes bread?”', put: (i, t) => (i ? hid() : at(0, 0, 8 + 1.6 * Math.sin(t * 2.4))) },
  { head: 'Elinor reads it.', line: 'Who does what, to whom.', fine: 'Conventional programs, one after another. No large language model.', put: (i) => three(i, at(WORDS[0], 0, 9, 1, 'amber', 1)), lines: [[0, 1], [1, 2]], words: [[0, 'who?'], [1, 'bakes'], [2, 'bread']] },
  { head: 'The gap is the goal.', line: 'A reply is done when it fills the gap, and can say from where.', put: (i, t) => three(i, at(WORDS[0], 0, 17 + 2.5 * Math.sin(t * 2.4), 1, 'amber', 1)), lines: [[0, 1], [1, 2]], words: [[1, 'bakes'], [2, 'bread']] },
  { head: 'No context window.', line: 'Everything read stays on a log. Nothing falls out of view.', fine: 'The limits are disk space and time.', frame: [0.52, 0.24, 'what a language model sees at once'],
    put: (i, t) => { const k = i < 3 ? [7, 8, 9][i] : i < 10 ? i - 3 : i, x = (k - mid) / 24; return at(x, 0.07 * Math.sin(k * 0.55 + t * 0.7), i < 3 ? 6 : 2.6, i < 3 ? 1 : 0.55, i === 0 ? 'violet' : 'ink'); } },
  { head: 'A language model predicts.', line: 'It is trained to make the next word less surprising.', fine: 'Surprisal (Shannon): −log p(word). Elinor uses it too, but only to choose between readings.',
    put: (i) => { const b = i % NEXT.length, k = Math.floor(i / NEXT.length), h = Math.round(NEXT[b] * 10); return k < h ? at((b - 3.5) * 0.17, 0.26 - k * 0.075, 4.2, b === 3 ? 1 : 0.45) : hid((b - 3.5) * 0.17, 0.26); } },
  { head: 'Elinor believes.', line: 'What counts is how far something moves a belief.', fine: 'Bayesian surprise: KL(after ‖ before). Read the same thing twice, and the second time moves nothing.', words: [[3, 'before'], [34, 'after']], wordsAt: { 3: [-0.3, 0.37], 34: [0.28, 0.37] },
    put: (i, t) => { const new_ = i > 30, k = new_ ? i - 31 : i, x = -0.95 + (k / 30) * 1.9, go = (1 - Math.cos(Math.min(t, 1e9) * 0.9)) / 2; return new_ ? at(x, 0.26 - 0.52 * bell(x, -0.28 + 0.56 * go, 0.25 - 0.07 * go), 3.4, 1, 'violet') : at(x, 0.26 - 0.37 * bell(x, -0.28, 0.25), 2.6, 0.45); } },
  { head: 'Every belief has a source.', line: 'Open it, and see what it rests on.', lines: [3, 4, 5, 6, 7, 8, 9].map((k) => [0, k]), words: [[0, 'Mia bakes bread']], wordsAt: { 0: [0, -0.37] },
    put: (i) => (i === 0 ? at(0, -0.24, 10, 1, 'violet') : i > 2 && i < 10 ? at((i - 6) * 0.24, 0.24, 5, 0.8) : hid(0, -0.24)) },
  { head: 'So very little has to move.', line: 'One belief changes. Everything else stays as it is.', fine: 'No retraining, no graphics card, no server. It runs in this tab.',
    put: (i, t) => { const k = i, x = ((k % 12) - 5.5) * 0.15, y = (Math.floor(k / 12) - 2) * 0.13; return k === 60 ? hid(0, 0) : k === 0 ? at(-0.075 + 0.0, 0 + 0.018 * Math.sin(t * 2.4), 8, 1, 'violet') : k === 29 ? at(-5.5 * 0.15, -2 * 0.13, 2.6, 0.35) : at(x, y, 2.6, 0.35); } },
  { head: 'Mia.', line: 'And you can check all of it.', more: true, put: (i) => three(i, at(WORDS[0], 0, 9, 1, 'violet')), lines: [[0, 1], [1, 2]], words: [[0, 'Mia'], [1, 'bakes'], [2, 'bread']] },
];
const el = (t, c, x) => { const e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; };

/** shows the slides in `box` (a <dialog>): `more` is set out under the last one */
export function slides(box, more) {
  const still = matchMedia('(prefers-reduced-motion: reduce)'), ticks = el('nav', 'ticks'), pic = el('canvas'), said = el('div', 'said'), foot = el('div', 'foot'), back = el('button', '', 'Back'), on = el('button', 'next', 'Next'), shut = el('button', 'shut', '×');
  ticks.setAttribute('aria-label', 'Slides'); said.setAttribute('aria-live', 'polite'); pic.setAttribute('aria-hidden', 'true'); shut.setAttribute('aria-label', 'Close'); for (const b of [back, on, shut]) b.type = 'button'; foot.append(back, on); box.replaceChildren(ticks, shut, pic, said, foot);
  const tick = SLIDES.map((s, k) => { const b = el('button'); b.type = 'button'; b.setAttribute('aria-label', `${k + 1}: ${s.head}`); b.onclick = () => go(k); ticks.append(b); return b; });
  let n = 0, t0 = 0, last = 0, ask = 0; const P = Array.from({ length: N }, () => ({ x: 0, y: 0, r: 0, a: 0, ring: 0, tint: [0, 0] })), L = new Map(), W = new Map(); let frame = 0;
  const g = pic.getContext('2d'), rgb = (v) => { const c = getComputedStyle(box).getPropertyValue(v).trim(), h = c.slice(1); return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)); }; let C = {};
  function go(k) {
    n = Math.max(0, Math.min(SLIDES.length - 1, k)); t0 = performance.now(); const s = SLIDES[n]; said.replaceChildren(el('h2', '', s.head), el('p', 'line', s.line), ...(s.fine ? [el('p', 'fine', s.fine)] : []), ...(s.more ? [more] : [])); said.classList.toggle('long', !!s.more); box.classList.toggle('end', !!s.more);
    tick.forEach((b, i) => { b.className = i < n ? 'was' : ''; if (i === n) b.setAttribute('aria-current', 'step'); else b.removeAttribute('aria-current'); }); back.style.visibility = n ? '' : 'hidden'; on.textContent = n === SLIDES.length - 1 ? 'Close' : 'Next'; if (still.matches) { last = 0; draw(t0, true); }
  }
  function draw(now, whole = false) {
    const s = SLIDES[n], w = pic.clientWidth, h = pic.clientHeight, d = devicePixelRatio || 1; if (pic.width !== Math.round(w * d) || pic.height !== Math.round(h * d)) { pic.width = Math.round(w * d); pic.height = Math.round(h * d); }
    const k = whole || still.matches ? 1 : 1 - Math.exp(-Math.min(0.05, (now - last) / 1000 || 0.016) * 5), t = still.matches ? Math.PI / 0.9 : (now - t0) / 1000, U = Math.min(w / 2.15, h / 0.95), X = (x) => w / 2 + x * U, Y = (y) => h / 2 + y * U, size = Math.max(0.75, Math.min(1.25, U / 330)), to = (o, key, v) => { o[key] += (v - o[key]) * k; }; last = now;
    g.setTransform(d, 0, 0, d, 0, 0); g.clearRect(0, 0, w, h); const tone = (q, a) => `rgba(${C.ink.map((v, i) => Math.round(v * (1 - q[0] - q[1]) + C.amber[i] * q[0] + C.violet[i] * q[1])).join()},${a})`;
    P.forEach((p, i) => { const q = s.put(i, t); for (const key of ['x', 'y', 'r', 'a', 'ring']) to(p, key, q[key]); p.tint[0] += ((q.c === 'amber') - p.tint[0]) * k; p.tint[1] += ((q.c === 'violet') - p.tint[1]) * k; });
    to(draw, 'frame', s.frame ? 1 : 0); if (s.frame) draw.what = s.frame; if (draw.frame > 0.01 && draw.what) { const [fw, fh, name] = draw.what; g.strokeStyle = tone([1, 0], 0.8 * draw.frame); g.lineWidth = 1.2; g.beginPath(); g.roundRect(X(-fw / 2 + 0.42), Y(-fh / 2), fw * U, fh * U, 8); g.stroke(); g.fillStyle = tone([1, 0], draw.frame); g.font = `13px ${C.font}`; g.textAlign = 'center'; g.fillText(name, Math.min(X(0.42), w - 118), Y(fh / 2) + 22); }
    for (const [a, b] of s.lines ?? []) if (!L.has(`${a},${b}`)) L.set(`${a},${b}`, { a, b, on: 0 }); const now_ = new Set((s.lines ?? []).map(String));
    for (const [key, l] of L) { to(l, 'on', now_.has(key) ? 1 : 0); if (l.on < 0.01) { L.delete(key); continue; } const p = P[l.a], q = P[l.b], x1 = X(p.x), y1 = Y(p.y), x2 = X(q.x), y2 = Y(q.y), m = Math.hypot(x2 - x1, y2 - y1) || 1, off = (p.r * size + 5) / m; g.strokeStyle = tone([0, 0], 0.4 * l.on); g.lineWidth = 1.4; g.beginPath(); g.moveTo(x1 + (x2 - x1) * off, y1 + (y2 - y1) * off); g.lineTo(x1 + (x2 - x1) * (off + (1 - off) * l.on), y1 + (y2 - y1) * (off + (1 - off) * l.on)); g.stroke(); }
    for (let i = N - 1; i >= 0; i--) { const p = P[i]; if (p.a < 0.01) continue; g.beginPath(); g.arc(X(p.x), Y(p.y), Math.max(0.5, p.r * size), 0, TAU); g.fillStyle = tone(p.tint, p.a * (1 - p.ring)); g.fill(); if (p.ring > 0.01) { g.strokeStyle = tone(p.tint, p.a * p.ring); g.lineWidth = 2; g.stroke(); } }
    const words = new Map((s.words ?? []).map(([i, x]) => [`${i}|${x}`, i])); for (const key of words.keys()) if (!W.has(key)) W.set(key, { on: 0, spot: s.wordsAt?.[words.get(key)] }); g.textAlign = 'center'; g.font = `${Math.round(15 * size)}px ${C.font}`;
    for (const [key, x] of W) { to(x, 'on', words.has(key) ? 1 : 0); if (x.on < 0.01) { W.delete(key); continue; } const [i, name] = key.split('|'), p = P[i]; g.fillStyle = tone([0, 0], 0.75 * x.on ** 3); g.fillText(name, X(x.spot?.[0] ?? p.x), x.spot ? Y(x.spot[1]) : Y(p.y) + 38 * size); }
  }
  draw.frame = 0;
  const run = (now) => { if (!box.open) return; if (!still.matches) draw(now); ask = requestAnimationFrame(run); }, colours = () => { C = { ink: rgb('--ink'), amber: rgb('--how-amber'), violet: rgb('--how-violet'), font: getComputedStyle(box).fontFamily }; };
  back.onclick = () => go(n - 1); on.onclick = () => (n === SLIDES.length - 1 ? box.close() : go(n + 1)); shut.onclick = () => box.close(); pic.onclick = () => n < SLIDES.length - 1 && go(n + 1);
  box.onkeydown = (e) => { if (e.key === 'ArrowRight') go(n + 1); else if (e.key === 'ArrowLeft') go(n - 1); else return; e.preventDefault(); }; let x0 = null; box.ontouchstart = (e) => { x0 = e.touches[0].clientX; }; box.ontouchend = (e) => { const dx = e.changedTouches[0].clientX - x0; if (Math.abs(dx) > 60) go(n + (dx < 0 ? 1 : -1)); };
  new ResizeObserver(() => { if (box.open && still.matches) draw(performance.now(), true); }).observe(pic); box.onclose = () => cancelAnimationFrame(ask);
  return { open() { box.showModal(); colours(); go(0); on.focus(); last = performance.now(); ask = requestAnimationFrame(run); }, go };
}
