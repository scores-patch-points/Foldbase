// edit.mjs: an edit is woven once, woven anew when it changes, and what comes of it is read off the log. A stand-in log and a stand-in folder: nothing of another repo is used.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkRecipe, readRecipe, fold, foldApart, handed, isRecipe } from '../edit.mjs';

function stand(answer) {
  const log = []; let n = 0; const gone = () => new Set(log.filter((e) => e.kind === 'retract').flatMap((e) => e.of));
  return { log, P: { open: () => ({}), ground: () => ({ kinds: log.filter((e) => e.kind === 'kind').map((e) => ({ name: e.body.name })) }), fold: (_h, { kind }) => ({ entries: log.filter((e) => e.kind === kind && !gone().has(e.id)) }),
    weave: (_h, x) => { const e = { ...x, id: `e${n++}`.padEnd(20, '0') }; log.push(e); if (x.kind === 'placement') queueMicrotask(() => answer(log, e)); return e; } } };
}
const at = { folder: '/disk', project: 'd', sequence: 'cut.fold.json' }, door = { lib: 'x', dir: '/log', door: 'http://127.0.0.1:1' }, recipe = (to) => ({ fold: 1, clips: [{ file: 'a.mov', from: 1, to }, { file: 'b.mov', from: 0, to: 2 }] });

test('an edit is woven one placement a clip, end to end; unchanged it is not woven again; changed, the old is taken back', async () => {
  const made = (log, p) => { if (p.body.clip === 'V1-1') queueMicrotask(() => log.push({ id: `v${log.length}`, kind: 'vfile', body: { project: 'd', sequence: 'cut.fold.json', recipe: 'ab'.repeat(32) }, of: [p.id] })); };
  const { log, P } = stand(made), placed = () => log.filter((e) => e.kind === 'placement');
  const one = await fold(recipe(3), at, door, { P, every: 5, wait: 5000 }); assert.equal(one.url, `http://127.0.0.1:1/v/${'ab'.repeat(8)}.mp4`);
  assert.deepEqual(placed().map((e) => [e.body.s, e.body.e, e.body.in, e.body.out, e.body.path]), [[0, 2, 1, 3, '/disk/a.mov'], [2, 4, 0, 2, '/disk/b.mov']]);
  await fold(recipe(3), at, door, { P, every: 5, wait: 5000 }); assert.equal(placed().length, 2);
  await fold(recipe(4), at, door, { P, every: 5, wait: 5000 }); assert.equal(placed().length, 4); assert.equal(log.find((e) => e.kind === 'retract').of.length, 2);
});
test('an edit that failed is asked again the next time, not left failed', async () => {
  let works = false; const s = stand((log, p) => queueMicrotask(() => log.push(works ? { id: 'v', kind: 'vfile', body: { project: 'd', sequence: 'cut.fold.json', recipe: 'cd'.repeat(32) }, of: [p.id] } : { id: `r${log.length}`, kind: 'vfile-refused', body: { project: 'd', sequence: 'cut.fold.json', why: 'drive not there' }, of: [p.id] })));
  await assert.rejects(fold(recipe(3), at, door, { P: s.P, every: 5 }), /drive not there/); works = true; assert.ok((await fold(recipe(3), at, door, { P: s.P, every: 5 })).url);
});
test('a refusal is said; nobody watching is said; a recipe that reaches outside or is not video is refused before anything is woven', async () => {
  const no = stand((log, p) => queueMicrotask(() => log.push({ id: 'r', kind: 'vfile-refused', body: { project: 'd', sequence: 'cut.fold.json', why: 'no such file' }, of: [p.id] })));
  await assert.rejects(fold(recipe(3), at, door, { P: no.P, every: 5 }), /no such file/);
  await assert.rejects(fold(recipe(3), at, door, { P: stand(() => {}).P, every: 5, wait: 30 }), /is Proteus watching/);
  for (const c of [{ file: '../a.mov', from: 0, to: 1 }, { file: 'a.zip', from: 0, to: 1 }, { file: 'a.mov', from: 2, to: 1 }, { file: 'a.mov' }]) assert.throws(() => checkRecipe({ fold: 1, clips: [c] }), undefined, c.file);
  assert.throws(() => handed({}), /FOLD_LOG_LIB, FOLD_LOG, PROTEUS_DOOR/); assert.equal(isRecipe('A.FOLD.JSON'), true); assert.equal(isRecipe('a.json'), false);
});

test('on a thread of its own: the log library is loaded there, and what it says comes back', async (t) => {
  const fs = await import('node:fs'), os = await import('node:os'), path = await import('node:path'), d = fs.mkdtempSync(path.join(os.tmpdir(), 'apart-')); t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  const lib = path.join(d, 'lib.mjs'); fs.writeFileSync(lib, "const log = []; export const open = () => ({}), ground = () => ({ kinds: [] }), weave = (h, x) => { const e = { ...x, id: 'e' + log.length }; log.push(e); if (x.kind === 'placement') log.push({ id: 'v', kind: 'vfile', body: { project: 'd', sequence: 'cut.fold.json', recipe: 'ef'.repeat(32) }, of: [e.id] }); return e; }, fold = (h, { kind }) => ({ entries: log.filter((e) => e.kind === kind) });");
  assert.equal((await foldApart(recipe(3), at, { lib, dir: d, door: 'http://127.0.0.1:1' })).url, `http://127.0.0.1:1/v/${'ef'.repeat(8)}.mp4`);
  await assert.rejects(foldApart({ fold: 2 }, at, { lib, dir: d, door: 'x' }), /a recipe is/);
});

test('each sort goes on its own track; a soundtrack under video; documents by pages, rows or paragraphs', async (t) => {
  assert.equal(readRecipe({ fold: 1, clips: [{ file: 'p.jpg', to: 3 }, { file: 'a.mov', from: 1, to: 2 }] }).kind, 'picture');
  for (const bad of [{ fold: 1, clips: [{ file: 'a.wav', from: 0, to: 1 }, { file: 'a.mov', from: 0, to: 1 }] }, { fold: 1, clips: [{ file: 'a.pdf' }], sound: [{ file: 'm.wav', from: 0, to: 1 }] }, { fold: 1, clips: [{ file: 'a.mov', from: 0, to: 1 }], sound: [{ file: '../m.wav', from: 0, to: 1 }] }, { fold: 1, clips: [{ file: 'a.csv', from: 0.5 }] }]) assert.throws(() => readRecipe(bad), undefined, JSON.stringify(bad));
  const answer = () => stand((log, p) => queueMicrotask(() => { if (!log.some((e) => e.kind === 'vfile' && e.of.includes(p.id))) log.push({ id: `v${log.length}`, kind: 'vfile', body: { project: p.body.project, sequence: p.body.sequence, recipe: '12'.repeat(32) }, of: log.filter((e) => e.kind === 'placement').map((e) => e.id) }); }));
  const go = async (r) => { const s = answer(), out = await fold(r, { folder: '/disk', project: 'd', sequence: 'x.fold.json' }, door, { P: s.P, every: 5, wait: 5000 }); return [out.url.slice(out.url.lastIndexOf('.') + 1), s.log.filter((e) => e.kind === 'placement').map((e) => [e.body.track, e.body.s, e.body.e, e.body.in, e.body.out])]; };
  assert.deepEqual(await go({ fold: 1, clips: [{ file: 'a.mov', from: 1, to: 3 }], sound: [{ file: 'm.wav', from: 5, to: 6, at: 0.5 }] }), ['mp4', [['V1', 0, 2, 1, 3], ['A1', 0.5, 1.5, 5, 6]]]);
  assert.deepEqual(await go({ fold: 1, clips: [{ file: 'a.pdf', from: 2, to: 3 }, { file: 'b.pdf' }] }), ['pdf', [['P1', 0, 1, 2, 3], ['P1', 1, 2, 0, null]]]);
  assert.equal((await go({ fold: 1, clips: [{ file: 'a.csv' }] }))[0], 'csv'); assert.equal((await go({ fold: 1, clips: [{ file: 'a.csv' }, { file: 'b.xlsx' }] }))[0], 'xlsx');
  assert.equal((await go({ fold: 1, clips: [{ file: 'n.md', from: 0, to: 4 }, { file: 'w.docx' }] }))[0], 'docx');
});
