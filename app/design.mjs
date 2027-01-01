// design.mjs: a design (a post, a story) as entries in the log, so that several people can change one at the same time. Pure: what a design is, is a function of the log.
//
// HOW IT MERGES. The log is the same set of signed entries in the same causal order on every device that holds them (engine view()), so the same log gives the same design. What is left to decide is what one entry covers:
//   an element         `elm+`: a text, picture or shape, with an id of its own. Two people adding never collide.
//   one property       `elm=`: its place, its size, its colour ... each at an address of its own. One person moving a heading while another colours it changes two things, and both stay.
//                      The SAME property changed by two people at once has one answer, the later in the log's order, on every device; the other value stays in the log.
//   words              `elt+`: letters put in after a letter, and letters taken out, each letter with an id. Two people typing in one text keep both their words, and a run typed at once stays together.
//   deleting           is a property too (`gone`), so it can be undone, and no edit made meanwhile brings the element back by accident.
//   what is in front   is a position between two others (`z`, a string that always has room), so moving one element touches no other.
// Whatever another person's program wrote is checked here (clean) before it is drawn.

export const FORMATS = [['Portrait post', 1080, 1350], ['Square post', 1080, 1080], ['Story', 1080, 1920], ['Link image', 1200, 630], ['Video cover', 1280, 720]];
export const FONTS = ['Inter', 'Poppins', 'Montserrat', 'Oswald', 'Anton', 'Bebas Neue', 'Playfair Display', 'Lora', 'Caveat', 'Space Mono'];
export const SHAPES = ['rect', 'round', 'ellipse', 'triangle', 'star', 'heart', 'arrow', 'line'];

/* ---- what a value may be ---- */
const num = (lo, hi) => (v) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : undefined), two = (f) => (v) => { if (!Array.isArray(v) || v.length !== 2) return undefined; const a = f(v[0]), b = f(v[1]); return a === undefined || b === undefined ? undefined : [a, b]; };
const oneOf = (L) => (v) => (L.includes(v) ? v : undefined), yes = (v) => (typeof v === 'boolean' ? v : undefined), like = (re) => (v) => (typeof v === 'string' && re.test(v) ? v : undefined);
const colour = like(/^#[0-9a-f]{6}$/i);   // regex-ok: a colour
const PROPS = { pos: two(num(-20000, 20000)), size: two(num(1, 20000)), rot: num(-360, 360), z: like(/^[0-9A-Za-z]{1,200}$/), fill: colour, fs: num(4, 2000), font: oneOf(FONTS), align: oneOf(['left', 'center', 'right']), bold: yes, ital: yes, op: num(0, 1), hash: like(/^[0-9a-f]{64}$/), shape: oneOf(SHAPES), gone: yes };   // regex-ok: a position and a hash
const HEAD = { title: (v) => (typeof v === 'string' ? v.slice(0, 120) : undefined), bg: colour, w: num(16, 8000), h: num(16, 8000), gone: yes };
export const clean = (k, v) => (Object.hasOwn(PROPS, k) ? PROPS[k](v) : undefined);
const DEFAULTS = { pos: [0, 0], size: [200, 200], rot: 0, z: 'V', fill: '#111111', fs: 64, font: 'Inter', align: 'left', bold: false, ital: false, op: 1, hash: null, shape: 'rect', gone: false };

/* ---- words: letters with ids, in a list; one taken out stays as a mark so that what was typed after it has its place ---- */
const letters = (s) => Array.from(String(s == null ? '' : s).slice(0, 5000)), at = (L, id) => L.findIndex((c) => c.o === id[0] && c.i === id[1]);
const isId = (x) => Array.isArray(x) && typeof x[0] === 'string' && Number.isInteger(x[1]);
/** put one `elt+` into the letters; false when the letter it follows is not here yet */
function putText(L, b) {
  let i = -1; if (b.a != null) { if (!isId(b.a)) return true; i = at(L, b.a); if (i < 0) return false; }
  for (const d of Array.isArray(b.x) ? b.x : []) if (isId(d) && Number.isInteger(d[2])) for (const c of L) if (c.o === d[0] && c.i >= d[1] && c.i < d[1] + d[2]) c.x = true;
  if (b.s && !L.some((c) => c.o === b.o)) L.splice(i + 1, 0, ...letters(b.s).map((c, n) => ({ o: b.o, i: n, c, x: false })));
  return true;
}
export const wordsOf = (L) => L.filter((c) => !c.x).map((c) => c.c).join('');
/** what turns the letters into `next`: null when nothing does, else { o, a, s, x } for an `elt+` */
export function typed(L, next, o) {
  const was = L.filter((c) => !c.x), to = letters(next); let p = 0, q = 0;
  while (p < was.length && p < to.length && was[p].c === to[p]) p++;
  while (q < was.length - p && q < to.length - p && was[was.length - 1 - q].c === to[to.length - 1 - q]) q++;
  const cut = was.slice(p, was.length - q), s = to.slice(p, to.length - q).join(''); if (!cut.length && !s) return null;
  const x = []; for (const c of cut) { const l = x.at(-1); if (l && l[0] === c.o && l[1] + l[2] === c.i) l[2]++; else x.push([c.o, c.i, 1]); }
  return { o, a: p ? [was[p - 1].o, was[p - 1].i] : null, s, x };
}

/* ---- positions in front and behind (after David Greenspan's "Implementing Fractional Indexing") ---- */
const DIG = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
function mid(a, b) {
  if (b != null) { let n = 0; while (n < b.length && (a[n] || '0') === b[n]) n++; if (n) return b.slice(0, n) + mid(a.slice(n), b.slice(n)); }
  const da = a ? DIG.indexOf(a[0]) : 0, db = b ? DIG.indexOf(b[0]) : DIG.length;
  if (db - da > 1) return DIG[Math.round((da + db) / 2)] || DIG[da + 1];
  if (b && b.length > 1) return b[0];
  return DIG[da] + mid(a.slice(1), null);
}
/** a position after `a` and before `b` (null: no bound). Two that are equal have nothing between them: then after both */
export const between = (a, b) => mid(a || '', b != null && (a || '') < b ? b : null);

/* ---- the fold ---- */
const OPS = new Set(['dsg+', 'dsg=', 'elm+', 'elm=', 'elt+']);
/** log -> [{ id, ws, title, w, h, bg, gone, els: [{ id, t, ...properties, text, L }] }], elements from back to front */
export function designsOf(log) {
  const dead = new Set(log.filter((e) => e.op === 'retract' && e.body).map((e) => e.body.of)), all = new Map(), wait = [];
  const put = (e) => {
    const b = e.body, d = all.get(e.op === 'dsg+' || e.op === 'dsg=' ? b.id : b.d);
    if (e.op === 'dsg+') { if (!d && typeof b.id === 'string') all.set(b.id, { id: b.id, ws: b.ws, title: HEAD.title(b.title) || 'Design', w: HEAD.w((b.page || [])[0]) || 1080, h: HEAD.h((b.page || [])[1]) || 1080, bg: colour(b.bg) || '#ffffff', gone: false, at: e.seq || 0, by: new Map() }); return true; }
    if (!d) return false;
    if (e.op === 'dsg=') { const v = Object.hasOwn(HEAD, b.k) ? HEAD[b.k](b.v) : undefined; if (v !== undefined) d[b.k] = v; return true; }
    const x = d.by.get(b.id);
    if (e.op === 'elm+') {
      if (x || typeof b.id !== 'string' || !['text', 'pic', 'shape'].includes(b.t)) return true;
      const n = { id: b.id, t: b.t, ...structuredClone(DEFAULTS), L: [] }; for (const [k, v] of Object.entries(b.p || {})) { const c = clean(k, v); if (c !== undefined) n[k] = c; }
      if (b.t === 'text') putText(n.L, { o: b.id, a: null, s: b.s }); d.by.set(b.id, n); return true;
    }
    if (!x) return false;
    if (e.op === 'elm=') { const v = clean(b.k, b.v); if (v !== undefined) x[b.k] = v; return true; }
    return x.t !== 'text' || typeof b.o !== 'string' || putText(x.L, b);
  };
  for (const e of log) if (OPS.has(e.op) && e.body && !dead.has(e.id) && !put(e)) wait.push(e);
  for (let n = -1; wait.length && n !== wait.length;) { n = wait.length; for (const e of wait.splice(0)) if (!put(e)) wait.push(e); }   // a log cut short may hold a change before what it changes
  return [...all.values()].map(({ by, ...d }) => ({ ...d, els: [...by.values()].filter((x) => !x.gone).map((x) => ({ ...x, text: wordsOf(x.L) })).sort((a, b) => (a.z < b.z ? -1 : a.z > b.z ? 1 : a.id < b.id ? -1 : 1)), all: by }));
}
/** a design as plain data, the same text on every device that holds the same log: for comparing */
export const plain = (d) => JSON.stringify({ id: d.id, title: d.title, w: d.w, h: d.h, bg: d.bg, gone: d.gone, els: d.els.map(({ L, ...x }) => Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1)))) });

/** the entries that take back `did` ([{ op, body }]), given the design as it was before them */
export function undoing(did, was, id) {
  return did.slice().reverse().map(({ op, body: b }) => {
    if (op === 'elm+') return { op: 'elm=', body: { d: b.d, id: b.id, k: 'gone', v: true } };
    if (op === 'dsg=') return { op, body: { ...b, v: was[b.k] } };
    const x = was.all.get(b.id); if (!x) return null;
    if (op === 'elm=') return { op, body: { ...b, v: x[b.k] } };
    const cut = (b.x || []).flatMap(([o, i, n]) => x.L.filter((c) => c.o === o && c.i >= i && c.i < i + n)).map((c) => c.c).join('');   // the letters it put in come out; those it took out come back, as new ones, in the same place
    return { op, body: { d: b.d, id: b.id, o: id(), a: b.a, s: cut, x: b.s ? [[b.o, 0, letters(b.s).length]] : [] } };
  }).filter((e) => e && !(e.op === 'elm=' && e.body.v == null));
}

/* ---- templates: made for the page they are put on. `u` is a hundredth of its shorter side ---- */
const T = (s, x, y, w, fs, p = {}) => ({ t: 'text', s, p: { pos: [x, y], size: [w, fs * 1.2], fs, ...p } }), S = (shape, x, y, w, h, fill, p = {}) => ({ t: 'shape', p: { shape, pos: [x, y], size: [w, h], fill, ...p } });
export const TEMPLATES = [
  { id: 'sale', name: 'Sale', bg: '#ff4d2e', make: (w, h, u) => [S('ellipse', w - 52 * u, -22 * u, 74 * u, 74 * u, '#ffb400'), T('SUMMER SALE', 7 * u, h * 0.4, w - 14 * u, 17 * u, { font: 'Anton', fill: '#ffffff' }), S('round', 7 * u, h - 22 * u, 40 * u, 12 * u, '#111111'), T('Up to 50% off', 7 * u, h - 18.6 * u, 40 * u, 4.6 * u, { font: 'Poppins', bold: true, fill: '#ffffff', align: 'center' })] },
  { id: 'quote', name: 'Quote', bg: '#f4efe6', make: (w, h, u) => [T('\u201c', 8 * u, h * 0.12, 30 * u, 36 * u, { font: 'Playfair Display', bold: true, fill: '#c8553d' }), T('Make it simple, then make it yours.', 8 * u, h * 0.38, w - 16 * u, 10.5 * u, { font: 'Playfair Display', fill: '#22223b' }), S('line', 8 * u, h - 20 * u, 14 * u, 0.8 * u, '#c8553d'), T('Your name', 8 * u, h - 15 * u, w - 16 * u, 4 * u, { font: 'Inter', fill: '#22223b' })] },
  { id: 'event', name: 'Event', bg: '#14213d', make: (w, h, u) => [S('rect', 0, 0, w, 3 * u, '#fca311'), T('LIVE MUSIC', 7 * u, h * 0.16, w - 14 * u, 7 * u, { font: 'Space Mono', bold: true, fill: '#fca311' }), T('NIGHT IN THE PARK', 7 * u, h * 0.3, w - 14 * u, 19 * u, { font: 'Bebas Neue', fill: '#ffffff' }), T('Friday 12 June, 7 pm\nRiverside Park', 7 * u, h - 20 * u, w - 14 * u, 5 * u, { font: 'Inter', fill: '#e5e5e5' })] },
  { id: 'news', name: 'Announcement', bg: '#e0f2e9', make: (w, h, u) => [S('round', 6 * u, 6 * u, w - 12 * u, h - 12 * u, '#ffffff'), T('Big news', 12 * u, h * 0.2, w - 24 * u, 9 * u, { font: 'Caveat', bold: true, fill: '#2a9d8f', align: 'center' }), T('We are opening a second shop', 12 * u, h * 0.38, w - 24 * u, 10 * u, { font: 'Montserrat', bold: true, fill: '#1d3557', align: 'center' }), T('Come and say hello', 12 * u, h - 24 * u, w - 24 * u, 4.4 * u, { font: 'Montserrat', fill: '#1d3557', align: 'center' })] },
  { id: 'tips', name: 'Tips', bg: '#fff3b0', make: (w, h, u) => [T('3 quick tips', 7 * u, 9 * u, w - 14 * u, 12 * u, { font: 'Poppins', bold: true, fill: '#111111' }), ...['Start small', 'Keep it short', 'Ask for help'].flatMap((s, i) => { const y = h * 0.36 + i * Math.min(17 * u, h * 0.2); return [S('ellipse', 7 * u, y, 11 * u, 11 * u, '#e85d04'), T(String(i + 1), 7 * u, y + 2 * u, 11 * u, 6 * u, { font: 'Poppins', bold: true, fill: '#ffffff', align: 'center' }), T(s, 22 * u, y + 2.2 * u, w - 29 * u, 6 * u, { font: 'Poppins', fill: '#111111' })]; })] },
  { id: 'hiring', name: 'Hiring', bg: '#5a31f4', make: (w, h, u) => [S('star', w - 38 * u, 5 * u, 30 * u, 30 * u, '#c6ff3d'), T('We\u2019re hiring', 7 * u, h * 0.34, w - 14 * u, 15 * u, { font: 'Montserrat', bold: true, fill: '#ffffff' }), T('Baker, full time', 7 * u, h * 0.7, w - 14 * u, 6 * u, { font: 'Montserrat', fill: '#c6ff3d' }), T('Write to us today', 7 * u, h - 12 * u, w - 14 * u, 4 * u, { font: 'Montserrat', fill: '#ffffff' })] },
];
/** the elements of a template on a page of this size, ready for `elm+` */
export function fromTemplate(t, w, h) { let z = null; return t.make(w, h, Math.min(w, h) / 100).map((x) => { z = between(z, null); return { ...x, p: { ...x.p, z } }; }); }
