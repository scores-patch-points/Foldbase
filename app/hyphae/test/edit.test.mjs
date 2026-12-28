// edit.mjs: an edit is woven once, woven anew when it changes, and what comes of it is read off the log. A stand-in log and a stand-in folder: nothing of another repo is used.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkRecipe, fold, handed, isRecipe } from '../edit.mjs';

function stand(answer) {
  const log = []; let n = 0; const gone = () => new Set(log.filter((e) => e.kind === 'retract').flatMap((e) => e.of));
  return { log, P: { open: () => ({}), ground: () => ({ kinds: log.filter((e) => e.kind === 'kind').map((e) => ({ name: e.body.name })) }), fold: (_h, { kind }) => ({ entries: log.filter((e) => e.kind === kind && !gone().has(e.id)) }),
    weave: (_h, x) => { const e = { ...x, id: `e${n++}`.padEnd(20, '0') }; log.push(e); if (x.kind === 'placement') queueMicrotask(() => answer(log, e)); return e; } } };
}
const at = { folder: '/disk', project: 'd', sequence: 'cut.fold.json' }, door = { lib: 'x', dir: '/log', door: 'http://127.0.0.1:1' }, recipe = (to) => ({ fold: 1, clips: [{ file: 'a.mov', from: 1, to }, { file: 'b.mov', from: 0, to: 2 }] });

test('an edit is woven one placement a clip, end to end; unchanged it is not woven again; changed, the old is taken back', async () => {
  const made = (log, p) => { if (p.body.clip === '1') queueMicrotask(() => log.push({ id: `v${log.length}`, kind: 'vfile', body: { project: 'd', sequence: 'cut.fold.json', recipe: 'ab'.repeat(32) }, of: [p.id] })); };
  const { log, P } = stand(made), placed = () => log.filter((e) => e.kind === 'placement');
  const one = await fold(recipe(3), at, door, { P, every: 5 }); assert.equal(one.url, `http://127.0.0.1:1/v/${'ab'.repeat(8)}.mp4`);
  assert.deepEqual(placed().map((e) => [e.body.s, e.body.e, e.body.in, e.body.out, e.body.path]), [[0, 2, 1, 3, '/disk/a.mov'], [2, 4, 0, 2, '/disk/b.mov']]);
  await fold(recipe(3), at, door, { P, every: 5 }); assert.equal(placed().length, 2);
  await fold(recipe(4), at, door, { P, every: 5 }); assert.equal(placed().length, 4); assert.equal(log.find((e) => e.kind === 'retract').of.length, 2);
});
test('a refusal is said; nobody watching is said; a recipe that reaches outside or is not video is refused before anything is woven', async () => {
  const no = stand((log, p) => queueMicrotask(() => log.push({ id: 'r', kind: 'vfile-refused', body: { project: 'd', sequence: 'cut.fold.json', why: 'no such file' }, of: [p.id] })));
  await assert.rejects(fold(recipe(3), at, door, { P: no.P, every: 5 }), /no such file/);
  await assert.rejects(fold(recipe(3), at, door, { P: stand(() => {}).P, every: 5, wait: 30 }), /is Proteus watching/);
  for (const c of [{ file: '../a.mov', from: 0, to: 1 }, { file: 'a.wav', from: 0, to: 1 }, { file: 'a.mov', from: 2, to: 1 }, { file: 'a.mov' }]) assert.throws(() => checkRecipe({ fold: 1, clips: [c] }), undefined, c.file);
  assert.throws(() => handed({}), /PHAROS_LIB, PHAROS, PROTEUS_DOOR/); assert.equal(isRecipe('A.FOLD.JSON'), true); assert.equal(isRecipe('a.json'), false);
});
