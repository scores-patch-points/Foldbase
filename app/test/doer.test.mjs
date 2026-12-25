// doer.mjs: several things from one request. What would show it wrong: a thing only one model saw getting through, the same
// form sent twice, words nobody said going out without the person seeing them, or a name the request never held.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { vote, copied, unbacked, doIt, proposals, own, standIn } from '../schoolyard/doer.mjs';

test('what most models say stands; what one says does not', () => {
  const out = vote([[{ button: 'New event', words: 'a' }], [{ button: 'New event', words: 'b' }, { button: 'Add task', words: 'b' }], [{ button: 'Delete all mail', words: 'c' }]]);
  assert.deepEqual(out.map((x) => x.button), ['New event']);
});

test('lifted words are copied; rewritten words are not', () => {
  assert.ok(copied('llego diez minutos tarde', 'diciendo que llego diez minutos tarde, con el asunto Retraso'));
  assert.ok(!copied('Can we reschedule?', "Send Tom a message saying I can't make lunch"));
});

test('a number or a name the request never held is caught; a pronoun with an ending is not a name', () => {
  assert.deepEqual(unbacked("I'm meeting Sam at 10", 'meet sam at ten'), ['10']);
  assert.deepEqual(unbacked("Bring O'Brien", 'bring a friend'), ["O'Brien"]);
});

const page = () => { const sent = []; let values = {};
  return { sent, async candidates() { return [{ i: 1, role: 'button', text: 'Add task' }]; }, async boxOf() { return {}; }, async click(at) { if (at.send) sent.push({ ...values }); },
    async fields() { values = {}; return [{ i: 1, label: 'Task' }]; }, async type(_i, t) { values.Task = t; }, async submitBox() { return { send: true }; }, async dismiss() {} }; };
const asking = (things, value) => async (prompt) => (prompt.startsWith('A page has') ? { things } : { Task: value });

test('what is proposed is listed once each, in the order asked; one errand keeps no other errand\'s words', () => {
  const out = proposals([[{ button: 'New event', words: 'lunch Monday' }], [{ button: 'New message', words: 'tell Tom' }, { button: 'New event', words: 'lunch' }]], 'tell Tom, then lunch Monday');
  assert.deepEqual(out.map((x) => [x.button, x.votes]), [['New message', 1], ['New event', 2]]);
  assert.equal(own('tell Tom no, then add lunch Monday', ['add lunch Monday']), 'tell Tom no, then');
});

test('when the models disagree the person is asked, and only what they pick is done; unasked, nothing is', async () => {
  const split = () => { let n = 0; return async (prompt) => (prompt.startsWith('A page has') ? { things: [{ button: 'Add task', words: 'milk' }, ...(n++ === 0 ? [{ button: 'Add task', words: 'eggs' }] : [])] } : { Task: 'milk' }); };
  const quiet = page(); const r = await doIt('milk eggs', { driver: quiet, ask: split() });
  assert.equal(quiet.sent.length, 0); assert.ok(r.stoppedToAsk && r.question.length === 2);
  const asked = page(), questions = [];
  await doIt('milk eggs', { driver: asked, ask: split(), confirm: async (_q, info) => { if (info.kind !== 'plan') return true; questions.push(info.options.length); return [0]; } });
  assert.deepEqual(questions, [2]); assert.equal(asked.sent.length, 1);
  assert.deepEqual(await standIn({ want: [{ kind: 'todo' }] })('', { kind: 'plan', options: [{ button: 'Compose email' }, { button: 'Add task' }] }), [1]);
});

test('the same form is not sent twice, and words of the model\'s own wait for the person', async () => {
  const twice = [{ button: 'Add task', words: 'buy milk' }, { button: 'Add task', words: 'milk' }];
  const one = page(); await doIt('buy milk', { driver: one, ask: asking(twice, 'buy milk') });
  assert.equal(one.sent.length, 1);
  const two = page(); const r = await doIt('buy milk', { driver: two, ask: asking(twice.slice(0, 1), 'Please purchase dairy') });
  assert.equal(two.sent.length, 0); assert.equal(r.drafts.length, 1); assert.ok(r.stoppedToAsk);
});
