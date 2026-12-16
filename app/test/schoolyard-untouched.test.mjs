import test from 'node:test';
import assert from 'node:assert/strict';
import { groundOf, against } from '../schoolyard/untouched.mjs';

const page = (clock, extra = []) => [['BODY/H10', 'H1|Calendar|'], ['BODY/SPAN1', `SPAN|${clock}|`], ['BODY/INPUT2', 'INPUT||value:'], ...extra];

test('what the page does on its own is not a change', () => {
  const g = groundOf([page('10:00:01'), page('10:00:02'), page('10:00:03')]);
  assert.equal(against(g, page('10:00:09')).verdict, 'untouched');
});
test('what is done to it is a change: something appears, goes, or shows something else', () => {
  const g = groundOf([page('10:00:01'), page('10:00:02')]);
  assert.equal(against(g, page('10:00:09', [['BODY/DIV3', 'DIV|New event|']])).verdict, 'changed');
  assert.equal(against(g, page('10:00:09').slice(1)).verdict, 'changed');
  const typed = page('10:00:09'); typed[2] = ['BODY/INPUT2', 'INPUT||value:Dentist'];
  assert.deepEqual(against(g, typed).differs, [{ was: 'INPUT||value:', is: 'INPUT||value:Dentist' }]);
});
test('something that comes and goes by itself is restless', () => {
  const toast = [['BODY/DIV3', 'DIV|Syncing|']];
  const g = groundOf([page('x', toast), page('x'), page('x', toast)]);
  assert.equal(against(g, page('x', toast)).verdict, 'untouched');
  assert.equal(against(g, page('x')).verdict, 'untouched');
});
test('no verdict without a ground', () => {
  assert.throws(() => groundOf([]), /no_ground/);
  assert.throws(() => against(null, page('x')), /no_ground/);
});
