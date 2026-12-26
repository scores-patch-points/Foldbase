// Chatting with a model on another device (app/remote-chat.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chosen, messagesFor, share, sharing } from '../remote-chat.mjs';
import { recordAsks } from '../infer.mjs';
const ASKED = []; recordAsks((r) => ASKED.push(r));   // nothing is asked unless it is written down first

test('the far model is used when the person picked it, or when this device cannot answer', () => {
  assert.equal(chosen(['a', 'b'], 'b', true), 'b');
  assert.equal(chosen(['a'], '', true), null, 'a device that can answer keeps its questions');
  assert.equal(chosen(['a'], '', false, ['a']), 'a', 'one of the person\'s own');
  assert.equal(chosen(['a'], '', false), null, 'someone else\'s is never picked for them');
  assert.equal(chosen(['a'], 'here', false), null);
  assert.equal(chosen(['a'], 'gone', true), null);
  assert.equal(chosen([], '', false), null);
});
test('only the conversation, the question and the attached text are sent, the question once', () => {
  const got = messagesFor([{ role: 'user', text: 'hi' }, { role: 'sys', text: 'hello' }, { role: 'user', text: 'why?' }], 'why?', ['FILE']);
  assert.deepEqual(got, [{ role: 'user', content: 'hi' }, { role: 'assistant', content: 'hello' }, { role: 'user', content: 'FILE\n\nwhy?' }]);
});
test('sharing says in words why it cannot', async () => {
  assert.match(await share({}, true, { generate: { models: async () => { throw new Error('refused'); } } }), /Start Ollama/);
  assert.match(await share({}, true, { generate: { models: async () => [] } }), /ollama pull/);
  assert.equal(sharing(), false);
});
