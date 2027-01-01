// A design changed by several people at once. Four real spaces (one maker, three who joined by its link, each with a key of its own) over a real relay make changes at random and meet at random; then all meet.
// What would show it wrong: two people holding the same log and a different design; anything one person made and nobody took away missing for another; a letter typed and not deleted that is gone; a value nobody wrote.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import { designsOf, plain, typed, between, undoing, clean, wordsOf, TEMPLATES, FORMATS, fromTemplate, FONTS } from '../design.mjs';
import { seeded } from './fixtures/page-fold-ops.mjs';

const cells = JSON.parse(fs.readFileSync(new URL('../vendor/pharos/cells.json', import.meta.url), 'utf8')), spaces = [], relays = [];
test.after(async () => { for (const s of spaces) s.close(); for (const r of relays) await r.close(); });
const open = async (extra = {}) => { const s = await openSpace({ name: 'eodb', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, ...extra }); spaces.push(s); return s; };
const of = (s) => designsOf(s.view()).find((d) => d.id === 'g1');
const meet = async (L, rounds = 2) => { for (let i = 0; i < rounds; i++) for (const s of L) { await s.settle(); await s.syncOnce(); } };
let nth = 0; const id = () => `o${++nth}`;
async function people(n) {
  const r = await startRelay({ port: 0 }); relays.push(r); const A = await open(); A.append('ws+', { id: 'w1', name: 'Work' }); A.append('dsg+', { id: 'g1', ws: 'w1', title: 'Sale', page: [1080, 1350], bg: '#ffffff' });
  A.append('elm+', { d: 'g1', id: 'head', t: 'text', s: 'Hello world', p: { pos: [10, 10], size: [500, 80], z: 'V' } });
  const link = await A.share({ routes: [`relay:${r.url}`] }); await meet([A]); const L = [A]; for (let i = 1; i < n; i++) L.push(await open({ join: link })); await meet(L, 3); return L;
}
const type = (s, el, next) => { const t = typed(of(s).all.get(el).L, next, id()); if (t) s.append('elt+', { d: 'g1', id: el, ...t }); return t; };
const set = (s, el, k, v) => s.append('elm=', { d: 'g1', id: el, k, v });

test('they are different people: each writes and signs with a key of its own', async () => {
  const L = await people(3); L.forEach((s, i) => set(s, 'head', 'rot', i)); await meet(L);
  assert.equal(new Set(L[0].view().filter((e) => e.op === 'elm=').map((e) => e.writer)).size, 3); assert.ok(L[0].view().filter((e) => e.op === 'elm=').every((e) => e.ok !== false));
});
test('three people change three things of one text at the same moment: all three stay, and so do the words of two who type in it', async () => {
  const [A, G, H] = await people(3);
  set(A, 'head', 'pos', [300, 400]); set(G, 'head', 'fill', '#ff0000'); set(H, 'head', 'fs', 120); type(A, 'head', 'Hello big world'); type(G, 'head', 'Hello world, today'); await meet([A, G, H]);
  for (const s of [A, G, H]) { const x = of(s).els[0]; assert.deepEqual([x.pos, x.fill, x.fs, x.text], [[300, 400], '#ff0000', 120, 'Hello big world, today']); }
});
test('the same property at the same moment: one answer for everybody, and the other value is still in the log', async () => {
  const L = await people(3), v = ['#110000', '#220000', '#330000']; L.forEach((s, i) => set(s, 'head', 'fill', v[i])); await meet(L);
  const got = new Set(L.map((s) => of(s).els[0].fill)); assert.equal(got.size, 1); assert.ok(v.includes([...got][0])); assert.deepEqual(L[1].view().filter((e) => e.op === 'elm=').map((e) => e.body.v).sort(), v);
});
test('two type at the same place: neither run is cut by the other', async () => {
  const [A, G] = await people(2); for (const c of ['Hello one world', 'Hello one more world']) type(A, 'head', c); for (const c of ['Hello two world', 'Hello two days world']) type(G, 'head', c); await meet([A, G]);
  assert.equal(of(A).els[0].text, of(G).els[0].text); assert.ok(['Hello one more two days world', 'Hello two days one more world'].includes(of(A).els[0].text), of(A).els[0].text);
});
test('deleted while somebody else changes it: it stays deleted, and undo brings it back with their change', async () => {
  const [A, G] = await people(2); const was = of(A), did = [{ op: 'elm=', body: { d: 'g1', id: 'head', k: 'gone', v: true } }]; A.append(did[0].op, did[0].body); set(G, 'head', 'fill', '#00ff00'); type(G, 'head', 'Hello there'); await meet([A, G]);
  assert.equal(of(A).els.length + of(G).els.length, 0); for (const e of undoing(did, was, id)) A.append(e.op, e.body); await meet([A, G]);
  for (const s of [A, G]) assert.deepEqual([of(s).els[0].fill, of(s).els[0].text], ['#00ff00', 'Hello there']);
});

const RUNS = Number(process.env.DESIGN_RUNS) || 12, STEPS = 90;
test(`${RUNS} random histories, four people, ${STEPS} changes each history, meeting at random: the same design for all, nothing lost, nothing made up`, async () => {
  let clashes = 0, apart = 0, whole = 0;
  const one = async (run) => {
    const R = seeded(1000 + run), L = await people(4), pick = (a) => a[Math.floor(R() * a.length)], wrote = new Map(), put = [], cut = new Set(), made = new Set(['head']), gone = new Set(); let word = 0; const files = L.map(() => 0);
    for (let i = 0; i < STEPS; i++) {
      const who = Math.floor(R() * 4), s = L[who], d = of(s), els = d.els, x = els.length ? pick(els) : null, r = R(); files[who]++;
      if (!x || r < 0.15) { const e = id(); made.add(e); s.append('elm+', { d: 'g1', id: e, t: R() < 0.6 ? 'text' : 'shape', s: 'abc', p: { z: between(els.at(-1)?.z, null) } }); }
      else if (r < 0.55) { const k = pick(['pos', 'fill', 'rot', 'z']), v = k === 'pos' ? [Math.floor(R() * 900), i] : k === 'fill' ? '#' + String(100000 + i) : k === 'rot' ? i : between(x.z, els[els.indexOf(x) + 1]?.z); set(s, x.id, k, v); const at = x.id + k; wrote.set(at, [...(wrote.get(at) || []), JSON.stringify(v)]); }
      else if (r < 0.9 && x.t === 'text') { const t = x.text, a = Math.floor(R() * (t.length + 1)), out = R() < 0.35 ? Math.floor(R() * 3) : 0, w = out && R() < 0.5 ? '' : `<${word++}>`, before = x.L.filter((c) => !c.x), op = type(s, x.id, t.slice(0, a) + w + t.slice(a + out)); if (op) { put.push([x.id, op.o, op.s]); for (const [o, n, m] of op.x) for (const c of before) if (c.o === o && c.i >= n && c.i < n + m) cut.add(`${o}.${c.i}`); } }
      else if (r >= 0.95) { gone.add(x.id); set(s, x.id, 'gone', true); }
      if (R() < 0.12) await meet([pick(L), pick(L)], 1);   // the others are away
    }
    if (new Set(L.map((s) => plain(of(s)))).size > 1) apart++;   // positive control: before they all meet, they do differ
    await meet(L, 4); const all = L.map((s) => plain(of(s))); for (const p of all) assert.equal(p, all[0], `run ${run}: not the same for everybody`);
    const d = of(L[0]); assert.deepEqual(new Set(d.els.map((x) => x.id)), new Set([...made].filter((x) => !gone.has(x))), `run ${run}: elements`);
    for (const [el, o, s] of put) { const x = d.all.get(el), mine = x.L.filter((c) => c.o === o); assert.equal(mine.map((c) => c.c).join(''), s, `run ${run}: a run of letters`); for (const c of mine) assert.equal(!!c.x, cut.has(`${o}.${c.i}`), `run ${run}: letter ${o}.${c.i} of ${el}`); }
    for (const [k, vs] of wrote) for (const p of ['pos', 'fill', 'rot', 'z']) if (k.endsWith(p) && made.has(k.slice(0, -p.length))) assert.ok(vs.includes(JSON.stringify(d.all.get(k.slice(0, -p.length))[p])), `run ${run}: ${k} is a value nobody wrote`);
    clashes += L[0].conflicts().filter((c) => /^elm:/.test(c.addr)).length;
    const late = await open({ join: await L[0].share({}) }); await meet([L[0], late], 3); assert.equal(plain(of(late)), all[0], `run ${run}: somebody who comes later sees the same`);
  };
  for (let i = 0; i < RUNS; i += 4) await Promise.all([0, 1, 2, 3].filter((j) => i + j < RUNS).map((j) => one(i + j)));   // four at a time: each has a relay and a seed of its own
  assert.ok(apart >= RUNS * 0.9, `they were really apart (${apart} of ${RUNS})`); assert.ok(clashes > 0, 'and really changed the same thing at once'); console.log(`# ${RUNS} histories, ${RUNS * STEPS} changes, ${apart} apart before meeting, ${clashes} same-property clashes`);
});
test('control: kept as one whole file each, the same changes lose somebody\u2019s work', async () => {
  const [A, G] = await people(2), save = (s, f) => s.append('doc=', { id: 'whole', v: JSON.stringify(f(JSON.parse(s.view().filter((e) => e.op === 'doc=').at(-1)?.body.v || '{"fill":0,"pos":0}'))) });
  save(A, (x) => ({ ...x, pos: 1 })); save(G, (x) => ({ ...x, fill: 1 })); await meet([A, G]); const last = JSON.parse(A.view().filter((e) => e.op === 'doc=').at(-1).body.v); assert.equal(last.pos + last.fill, 1, 'one of the two is lost');
});

test('undo takes back one\u2019s own change and leaves the other\u2019s', async () => {
  const [A, G] = await people(2), was = of(A), t = typed(was.all.get('head').L, 'Hello new', id()), did = [{ op: 'elt+', body: { d: 'g1', id: 'head', ...t } }, { op: 'elm=', body: { d: 'g1', id: 'head', k: 'pos', v: [5, 5] } }]; for (const e of did) A.append(e.op, e.body);
  set(G, 'head', 'fill', '#0000ff'); await meet([A, G]); for (const e of undoing(did, was, id)) A.append(e.op, e.body); await meet([A, G]); const x = of(G).els[0]; assert.deepEqual([x.text, x.pos, x.fill], ['Hello world', [10, 10], '#0000ff']);
});
test('a position always has room, and stays in order', () => {
  const R = seeded(5), L = [between(null, null)]; for (let i = 0; i < 2000; i++) { const n = Math.floor(R() * (L.length + 1)), z = between(L[n - 1], L[n]); assert.ok((!n || L[n - 1] < z) && (n === L.length || z < L[n]), `${L[n - 1]} ${z} ${L[n]}`); L.splice(n, 0, z); } assert.ok(between('V', 'V') > 'V');
});
test('what another person\u2019s program wrote is checked: nothing odd is drawn', () => {
  const e = (op, body, n) => ({ id: 'e' + n, op, body, seq: n }), d = designsOf([e('elm=', { d: 'g', id: 'a', k: 'rot', v: 9 }, 0), e('dsg+', { id: 'g', title: { x: 1 }, page: [-5, 1e9], bg: 'url(x)' }, 1), e('elm+', { d: 'g', id: 'a', t: 'text', s: 'ok', p: { font: 'x;}', fill: 'red;', pos: [NaN, 1], __proto__: { z: 1 }, constructor: 1 } }, 2), e('elm+', { d: 'g', id: 'b', t: 'script' }, 3), e('elm=', { d: 'g', id: 'a', k: 'L', v: [] }, 4), e('elm=', { d: 'g', id: 'a', k: 'hash', v: '../x' }, 5), e('elt+', { d: 'g', id: 'a', o: 'q', a: ['none', 0], s: 'lost' }, 6), e('elt+', { d: 'g', id: 'a', o: 5, s: 'x' }, 7), e('dsg=', { id: 'g', k: '__proto__', v: 1 }, 8)])[0];
  assert.deepEqual([d.title, d.w, d.h, d.bg, d.els.length], ['Design', 16, 8000, '#ffffff', 1]); const x = d.els[0]; assert.deepEqual([x.text, x.font, x.fill, x.pos, x.hash, x.rot], ['ok', 'Inter', '#111111', [0, 0], null, 9]); assert.equal(clean('toString', 1), undefined);
});
test('letters outside the basic plane are kept whole', () => { const L = []; const d = designsOf([{ id: '1', op: 'dsg+', body: { id: 'g' } }, { id: '2', op: 'elm+', body: { d: 'g', id: 'a', t: 'text', s: 'a😀b' } }])[0].els[0].L; const t = typed(d, 'a😀😀b', 'n'); assert.equal(t.s, '😀'); assert.equal(typed(d, 'a😀b', 'n'), null); assert.equal(wordsOf(L), ''); });
test('every template fits every format, in fonts that are here', () => {
  for (const t of TEMPLATES) for (const [, w, h] of FORMATS) { const L = fromTemplate(t, w, h); assert.ok(L.length > 2); for (const x of L) { for (const [k, v] of Object.entries(x.p)) assert.deepEqual(clean(k, v), v, `${t.id} ${k}`); if (x.t === 'text') assert.ok(x.p.pos[1] >= 0 && x.p.pos[1] + x.p.size[1] <= h + 1 && x.p.pos[0] + x.p.size[0] <= w + 1, `${t.id} ${w}x${h} ${x.s}`); } }
  const css = fs.readFileSync(new URL('../styles/41-design.css', import.meta.url), 'utf8'); for (const f of FONTS) assert.ok(css.includes(`'${f}'`), f);
});
