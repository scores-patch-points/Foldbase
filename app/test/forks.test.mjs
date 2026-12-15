// forks.mjs: a fork's changes are found against what the two last agreed on; a place both sides changed is a clash and is never taken by itself; what was
// taken, declined or left for later is remembered from the log; the writes it asks for turn one document into what was chosen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { snapshot, forksOf, baseOf, differences, writesFor, sectionOf, same } from '../forks.mjs';
import { APP_KINDS } from '../kinds.mjs';
import { BRANCHABLE } from '../branches.mjs';

const block = (id, x, t = 'p') => ({ id, x, t });
const doc = (id, title, blocks, more = {}) => ({ id, title, blocks, ...more });
const copy = (d) => JSON.parse(JSON.stringify(d));

/** apply what writesFor asks for, the way the page's fold reads those entries */
function apply(target, writes) {
  const d = copy(target), at = (id) => d.blocks.findIndex((b) => b.id === id), put = (after, b) => d.blocks.splice(after === null ? 0 : at(after) + 1, 0, b);
  for (const [op, b] of writes) {
    if (op === 'blk+') put(b.after, { id: b.id, t: b.t, x: b.x });
    else if (op === 'blk=') Object.assign(d.blocks[at(b.id)], { t: b.t ?? d.blocks[at(b.id)].t, x: b.x ?? d.blocks[at(b.id)].x, ...(b.done !== undefined ? { done: b.done } : {}) });
    else if (op === 'remove') d.blocks.splice(at(b.id), 1);
    else if (op === 'blkm=') { const [m] = d.blocks.splice(at(b.id), 1); put(b.after, m); }
    else if (op === 'doc=') d.title = b.title;
    else if (op === 'shc=') for (const [sid, r, c, v] of b.cells) d.sheet.cells[`${sid}|${r}|${c}`] = v;
  }
  return d;
}
const text = (d) => d.blocks.map((b) => `${b.id}:${b.x}`);
const rec = (base, more = {}) => ({ doc: 'f', of: 'o', base, part: null, held: new Set(), settled: {}, ...more });

const start = doc('o', 'Trip', [block('a', 'one'), block('b', 'two'), block('c', 'three')]);

test('only the fork\'s own changes are offered; a place both changed is a clash', () => {
  const fork = copy(start), original = copy(start);
  fork.id = 'f'; fork.title = 'Trip (fork)';
  const base = snapshot(fork);
  fork.blocks[0].x = 'one, forked'; fork.blocks[1].x = 'two, forked'; fork.blocks.push(block('d', 'four')); fork.blocks.splice(2, 1);
  original.blocks[1].x = 'two, original'; original.blocks[0].x = 'one';
  const found = differences(rec(base), { original, fork });
  assert.deepEqual(found.map((x) => [x.key, x.kind, x.clash]), [['b:a', 'changed', false], ['b:b', 'changed', true], ['b:d', 'added', false], ['b:c', 'removed', false]].sort((p, q) => found.findIndex((x) => x.key === p[0]) - found.findIndex((x) => x.key === q[0])));
  assert.ok(!found.some((x) => x.key === 'title'), 'the fork\'s own title is what it began with: nothing to bring over');
  const merged = apply(original, writesFor(found.filter((x) => !x.clash), { into: original, from: fork }));
  assert.deepEqual(text(merged), ['a:one, forked', 'b:two, original', 'd:four']);
});

test('what only the original changed goes into the fork by updating, and is then no difference', () => {
  const fork = { ...copy(start), id: 'f' }, original = copy(start), base = snapshot(fork);
  original.blocks[2].x = 'three, new'; original.blocks.unshift(block('z', 'zero'));
  assert.deepEqual(differences(rec(base), { original, fork }, 'merge'), []);
  const found = differences(rec(base), { original, fork }, 'update');
  const updated = apply(fork, writesFor(found, { into: fork, from: original }));
  assert.deepEqual(text(updated), ['z:zero', 'a:one', 'b:two', 'c:three, new']);
  const after = rec(base, { settled: Object.fromEntries(found.map((x) => [x.key, x.from])) });
  assert.deepEqual(differences(after, { original, fork: updated }, 'update'), []);
  assert.deepEqual(differences(after, { original, fork: updated }, 'merge'), [], 'and nothing of it is offered back');
});

test('declining a fork\'s change does not offer it again, and updating still says both sides changed that place', () => {
  const fork = { ...copy(start), id: 'f', title: 'Trip (fork)' }, original = copy(start), base = snapshot(fork);
  fork.blocks[1].x = 'two, forked'; original.blocks[1].x = 'two, original';
  const log = [{ id: '1', op: 'fork+', body: { doc: 'f', of: 'o', base } }];
  const clash = differences(forksOf(log).get('f'), { original, fork });
  log.push({ id: '2', op: 'fork-judge+', body: { doc: 'f', dir: 'merge', kept: [[clash[0].key, clash[0].from]] } });
  assert.deepEqual(differences(forksOf(log).get('f'), { original, fork }), [], 'declined: not offered that way again');
  assert.deepEqual(differences(forksOf(log).get('f'), { original, fork }, 'update').map((x) => [x.key, x.clash]), [['b:b', true]], 'the other way it is still a clash, so nothing is chosen for the person');
  fork.blocks[1].x = 'two, forked again';
  assert.deepEqual(differences(forksOf(log).get('f'), { original, fork }).map((x) => [x.key, x.clash]), [['b:b', true]], 'a new change is offered');
});

test('a fork keeps its own name when updated, and a new name is only ever asked about', () => {
  const fork = { ...copy(start), id: 'f', title: 'Trip (fork)' }, original = copy(start), base = snapshot(fork);
  original.title = 'Trip to the lake';
  assert.deepEqual(differences(rec(base), { original, fork }, 'update'), []);
  fork.title = 'Trip, shorter';
  assert.deepEqual(differences(rec(base), { original, fork }).map((x) => [x.key, x.ask, x.clash]), [['title', true, false]]);
});

test('a line as the app wrote it and as the editor saved it is the same line; bold is a change', () => {
  const plain = { t: 'h1', x: 'Soup', done: false, h: null, bn: null };
  const saved = { ...plain, bn: { id: 'a', type: 'heading', props: { level: 2, textColor: 'default', backgroundColor: 'default', textAlignment: 'left', isToggleable: false }, content: [{ type: 'text', text: 'Soup', styles: {} }], children: [] } };
  assert.ok(same(plain, saved));
  assert.ok(!same(plain, { ...saved, bn: { ...saved.bn, content: [{ type: 'text', text: 'Soup', styles: { bold: true } }] } }));
  assert.ok(!same(plain, { ...saved, bn: { ...saved.bn, props: { ...saved.bn.props, textColor: 'red' } } }));
  assert.ok(same({ t: 'p', x: 'a\nb', h: 'a<br>b' }, { t: 'p', x: 'a\nb', h: null }), 'line breaks are words, not formatting');
});

test('a changed order is one difference and is put back as the fork has it', () => {
  const fork = { ...copy(start), id: 'f' }, original = copy(start), base = snapshot(fork);
  fork.blocks = [fork.blocks[2], fork.blocks[0], fork.blocks[1]];
  const found = differences(rec(base), { original, fork });
  assert.deepEqual(found.map((x) => [x.key, x.kind, x.clash]), [['order', 'moved', false]]);
  assert.deepEqual(text(apply(original, writesFor(found, { into: original, from: fork }))), ['c:three', 'a:one', 'b:two']);
});

test('taken, declined and later are remembered from the log, and a withdrawn record is not', () => {
  const e = (id, op, body) => ({ id, op, body });
  const log = [e('1', 'fork+', { doc: 'f', of: 'o', base: { 'b:a': null } }), e('2', 'fork-name=', { doc: 'f', name: 'shorter' }), e('3', 'fork-flag=', { doc: 'f', ready: true }),
    e('4', 'fork-hold+', { doc: 'f', keys: ['b:a', 'b:b'] }), e('5', 'fork-judge+', { doc: 'f', kept: [['b:a', 'k']] }), e('6', 'fork-merge+', { doc: 'f', took: [['title', 't']] }),
    e('7', 'fork-part+', { doc: 'f', keys: ['b:a'] }), e('8', 'fork-rebase+', { doc: 'f', took: [['b:c', 'r']] })];
  const f = forksOf(log).get('f');
  assert.deepEqual([f.name, f.ready, [...f.held], f.part], ['shorter', true, ['b:b'], ['b:a']]);
  assert.deepEqual(baseOf(f), { 'b:a': null, title: 't', 'b:c': 'r' }, 'what was declined is not agreed');
  assert.deepEqual(f.declined, { merge: { 'b:a': 'k' }, update: {} });
  assert.equal(forksOf([...log, e('9', 'retract', { of: '1' })]).size, 0);
  assert.equal(forksOf([...log, e('9', 'retract', { of: '3' })]).get('f').ready, false);
});

test('a section runs to the next heading at its level, and a forked part offers only its own places and what was written new in it', () => {
  const whole = doc('o', 'Plan', [block('h', 'First', 'h1'), block('p', 'under it'), block('h2', 'Smaller', 'h2'), block('q', 'deeper'), block('n', 'Next', 'h1'), block('r', 'last')]);
  assert.deepEqual(sectionOf(whole, 'h'), ['h', 'p', 'h2', 'q']);
  assert.deepEqual(sectionOf(whole, 'h2'), ['h2', 'q']);
  const fork = doc('f', 'Plan (fork)', copy(whole).blocks.slice(0, 4)), base = snapshot(fork), original = copy(whole);
  fork.blocks[1].x = 'under it, forked'; fork.blocks.push(block('new', 'added in the fork'));
  const part = ['b:h', 'b:p', 'b:h2', 'b:q'], found = differences(rec(base, { part }), { original, fork });
  assert.deepEqual(found.map((x) => x.key).sort(), ['b:new', 'b:p']);
  assert.deepEqual(text(apply(original, writesFor(found, { into: original, from: fork }))).slice(3, 6), ['q:deeper', 'new:added in the fork', 'n:Next']);
  assert.deepEqual(differences(rec(base, { part }), { original: { ...original, blocks: [...original.blocks, block('far', 'elsewhere')] }, fork: doc('f', 'Plan (fork)', copy(whole).blocks.slice(0, 4)) }, 'update'), []);
});

test('two documents with no shared past: only the paragraphs the first does not already say are brought in, at its end', () => {
  const other = doc('f', 'Notes', [block('x', 'two'), block('y', 'five')]), found = differences(rec(null), { original: start, fork: other });
  assert.deepEqual(found.map((x) => [x.key, x.kind, x.clash]), [['b:y', 'added', false]]);
  assert.deepEqual(text(apply(start, writesFor(found, { into: start, from: other, linked: true }))), ['a:one', 'b:two', 'c:three', 'y:five']);
  assert.deepEqual(differences(rec(null), { original: start, fork: other }, 'update'), []);
});

test('sheet cells merge by cell', () => {
  const sheet = { tabs: {}, cells: { 's|0|0': { v: 1 }, 's|0|1': { v: 2 } } };
  const original = doc('o', 'Sums', [], { sheet: copy(sheet) }), fork = doc('f', 'Sums (fork)', [], { sheet: copy(sheet) }), base = snapshot(fork);
  fork.sheet.cells['s|0|0'] = { v: 10 }; original.sheet.cells['s|0|1'] = { v: 20 };
  const found = differences(rec(base), { original, fork });
  assert.deepEqual(found.map((x) => [x.key, x.kind]), [['c:s|0|0', 'cell']]);
  assert.deepEqual(apply(original, writesFor(found, { into: original, from: fork })).sheet.cells, { 's|0|0': { v: 10 }, 's|0|1': { v: 20 } });
});

test('a fork\'s life has a move for each of the nine operators, and its entries travel with a branch', () => {
  const mine = APP_KINDS.filter((k) => k.op.startsWith('fork'));
  const ops = new Set([...mine.map((k) => k.cell.split('·')[0]), APP_KINDS.find((k) => k.op === 'doc+').cell.split('·')[0]]);
  assert.deepEqual([...ops].sort(), ['CON', 'DEF', 'EVA', 'INS', 'NUL', 'REC', 'SEG', 'SIG', 'SYN']);
  for (const k of mine) assert.ok(BRANCHABLE.has(k.op), k.op);
});
