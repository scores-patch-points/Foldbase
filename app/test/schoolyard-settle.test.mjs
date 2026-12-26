import test from 'node:test';
import assert from 'node:assert/strict';
import { settle } from '../schoolyard/settle.mjs';

const form = (behind, buttons = ['Save']) => {
  const opened = [], pressed = [];
  return { pressed, page: {
    has: async () => behind === 'view' || opened.includes(behind),
    openers: async () => ['When', 'Guests', 'More'].map((text) => ({ text })),
    open: async (o) => { opened.push(o.text); pressed.push(o.text); },
    unpressed: async () => buttons,
  } };
};
test('in view: nothing is pressed', async () => {
  const f = form('view');
  assert.equal((await settle('the guest', f.page)).answer, 'here');
  assert.deepEqual(f.pressed, []);
});
test('behind a fold: found, and she stops there', async () => {
  const f = form('Guests');
  assert.deepEqual(await settle('the guest', f.page), { answer: 'behind', opened: ['When', 'Guests'], unpressed: [], question: null });
});
test('nowhere she can open: absent, signed with its extent and the question left', async () => {
  const f = form('never', ['Save', 'Next']);
  const out = await settle('the guest', f.page);
  assert.equal(out.answer, 'absent');
  assert.deepEqual(out.opened, ['When', 'Guests', 'More']);
  assert.equal(out.question, 'is there a place for the guest behind "Save", "Next"?');
});
test('only tabs and folds are ever pressed', async () => {
  const f = form('never', ['Save', 'Cancel']);
  await settle('the place', f.page);
  assert.deepEqual(f.pressed, ['When', 'Guests', 'More']);
});
